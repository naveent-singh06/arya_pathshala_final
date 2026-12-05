'use strict';

// Server-verified lecture sessions.
//
// The browser reports what the YouTube player did; this module decides what is believed:
//  - the student is the uid inside the verified Firebase ID token (a uid in the body is ignored);
//  - the lecture, its parents and the course are read from Firestore and must be published;
//  - the start time is the SERVER clock, and watch time can never exceed elapsed time at 2x speed;
//  - watch time only ever goes up, a finished session is final, and repeating "end" is harmless;
//  - tracking exists ONLY for an explicitly paid, published course: `start` is refused (403) for a free,
//    unclassified, missing, unpublished or malformed course, and creates nothing; every `save` re-reads the
//    lecture and course, so a course that turns free (or a lecture that is unpublished) stops accepting
//    watch time at once, even while batch and lecture documents still say monitoring "on";
//  - monitoring is decided here (lecture > batch > course > off, free courses never) and a request
//    for monitoring that the setting does not allow is refused with 403, whatever the browser shows.
//
// Stored per session: ids, numbers and timestamps only. No name, email, photo, frame or embedding.

const crypto = require('node:crypto');
const { authenticate } = require('./auth');
const { HttpError } = require('./errors');
const { candidateBatches, resolveMonitoring } = require('./monitoring');

const COLLECTION = 'lectureSessions';
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const SESSION_ID_RE = /^[a-f0-9]{32}$/;

const MAX_SECONDS = 12 * 60 * 60; // no lecture session is credited with more than 12 hours
const MAX_PLAYBACK_RATE = 2; // YouTube plays at up to 2x
const SLACK_SECONDS = 10;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_SAVE_INTERVAL_MS = 2000;
const MAX_STARTS_PER_MINUTE = 10;
const END_REASONS = ['finished', 'left'];

// Consent is NOT verified anywhere yet: there is no verified age and no guardian-consent workflow, and a
// tick-box the student ticks proves nothing. Whether a student is a minor is not decided by the course
// (NEET students can be minors too), so until a real, reviewed workflow exists NO course is exempt and
// every request for camera / biometric monitoring is refused, falling back to ordinary playback.
// This is a server constant on purpose: it cannot be switched on from the browser or the Admin forms.
const CONSENT_WORKFLOW_VERIFIED = false;

function sendJson(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
  res.end(JSON.stringify(body));
}

function parseBody(req) {
  let body = req.body;
  if (body === undefined || body === null || body === '') throw new HttpError(400, 'invalid_request', 'Request body is missing.');
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      throw new HttpError(400, 'invalid_request', 'Request body must be valid JSON.');
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'invalid_request', 'Request body must be a JSON object.');
  return body;
}

const bad = (message) => new HttpError(400, 'invalid_request', message);
const trackingNotAvailable = () => new HttpError(403, 'tracking_not_available', 'Lecture tracking is not available for this course. The lecture plays normally.');
const trackingRevoked = () => new HttpError(403, 'tracking_revoked', 'Lecture tracking is no longer available for this lecture.');

function readId(body, key, { optional = false } = {}) {
  const v = body[key];
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw bad(`${key} is required.`);
  }
  if (typeof v !== 'string' || !ID_RE.test(v)) throw bad(`${key} is not valid.`);
  return v;
}

function readSeconds(body, key, max) {
  const v = body[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw bad(`${key} must be a number between 0 and ${max}.`);
  return Math.round(v * 10) / 10;
}

const published = (snap) => !!(snap && snap.exists && snap.data() && snap.data().status === 'published');

/** In-memory limiter (per server instance): a cheap brake, not a security boundary on its own. */
function createLimiter(now) {
  const starts = new Map();
  const saves = new Map();
  const prune = (map, olderThan) => {
    if (map.size < 5000) return;
    for (const [k, v] of map) if ((Array.isArray(v) ? v[v.length - 1] : v) < olderThan) map.delete(k);
  };
  return {
    start(uid) {
      const t = now();
      prune(starts, t - 60000);
      const recent = (starts.get(uid) || []).filter((x) => t - x < 60000);
      if (recent.length >= MAX_STARTS_PER_MINUTE) return false;
      recent.push(t);
      starts.set(uid, recent);
      return true;
    },
    save(sessionId) {
      const t = now();
      prune(saves, t - MIN_SAVE_INTERVAL_MS);
      const last = saves.get(sessionId);
      if (last !== undefined && t - last < MIN_SAVE_INTERVAL_MS && t >= last) return false;
      saves.set(sessionId, t);
      return true;
    },
  };
}

/** Reads the published content a lecture depends on and resolves monitoring for it. */
async function loadLectureContext(db, uid, lectureId, { withBatches = true } = {}) {
  const lectureSnap = await db.collection('lectures').doc(lectureId).get();
  if (!published(lectureSnap)) throw new HttpError(404, 'lecture_unavailable', 'This lecture is not available.');
  const lecture = lectureSnap.data();
  const { classId, subjectId, chapterId, topicId } = lecture;
  if (![classId, subjectId, chapterId, topicId].every((v) => typeof v === 'string' && ID_RE.test(v))) {
    throw new HttpError(404, 'lecture_unavailable', 'This lecture is not available.');
  }
  // Same visibility rule the Study Hub applies: the subject, chapter and topic must be published too.
  const parents = await Promise.all([
    db.collection('subjects').doc(subjectId).get(),
    db.collection('chapters').doc(chapterId).get(),
    db.collection('topics').doc(topicId).get(),
  ]);
  if (!parents.every(published)) throw new HttpError(404, 'lecture_unavailable', 'This lecture is not available.');

  const courseSnap = await db.collection('courses').doc(classId).get();
  // A missing, draft or unpublished course document is treated as unclassified, which means FREE.
  const course = published(courseSnap) ? courseSnap.data() : null;

  let batches = [];
  if (withBatches && course && course.free === false) {
    const snap = await db.collection('batches').where('classId', '==', classId).where('status', '==', 'published').get();
    const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // Only the batches THIS student joined (users/{uid}/enrollments, uid from the verified token) can set monitoring.
    const enr = await db.collection('users').doc(uid).collection('enrollments').get();
    const enrolledIds = enr.docs.map((d) => d.id);
    batches = candidateBatches({ batches: all, classId, subjectId, enrolledIds });
  }
  return { lecture, course, classId, subjectId, chapterId, topicId, monitoring: resolveMonitoring({ course, batches, lecture }) };
}

function checkMonitoringRequest(body, context) {
  const m = body.monitoring;
  if (m === undefined || m === null) return { requested: false, studentAssent: false };
  if (typeof m !== 'object' || Array.isArray(m)) throw bad('monitoring must be an object.');
  const requested = m.requested === true;
  if (!requested) return { requested: false, studentAssent: false };
  if (!context.monitoring.allowed) {
    throw new HttpError(403, 'monitoring_not_allowed', 'Monitoring is not available for this lecture.');
  }
  if (m.studentAssent !== true) {
    throw new HttpError(403, 'monitoring_without_consent', 'The student has not agreed to monitoring.');
  }
  if (!CONSENT_WORKFLOW_VERIFIED) {
    throw new HttpError(403, 'consent_workflow_unavailable', 'Monitoring needs verified age and guardian consent, which is not available yet. The lecture plays normally.');
  }
  return { requested: true, studentAssent: true };
}

const publicState = (s) => ({ ok: true, status: s.status, watchedSeconds: s.watchedSeconds, positionSeconds: s.positionSeconds });

function createLectureSessionHandler(deps) {
  const { verifyIdToken, db } = deps;
  const now = deps.now || Date.now;
  const appCheck = deps.appCheck || (async () => ({ mode: 'off', result: 'skipped' }));
  const randomId = deps.randomId || (() => crypto.randomBytes(16).toString('hex'));
  const limiter = createLimiter(now);

  async function start(user, body) {
    const lectureId = readId(body, 'lectureId');
    if (!limiter.start(user.uid)) throw new HttpError(429, 'rate_limited', 'Too many lectures were opened too quickly. Please wait a moment.', { 'Retry-After': '30' });
    const context = await loadLectureContext(db, user.uid, lectureId);
    const request = checkMonitoringRequest(body, context);
    // Free, unclassified, missing, unpublished or malformed `free`: no session and no watch-time record at all.
    // (resolveMonitoring reports free === true for all of those.) Nothing has been written at this point.
    if (context.monitoring.free) throw trackingNotAvailable();
    const t = now();
    const sessionId = randomId();
    const session = {
      uid: user.uid, // from the verified token, never from the body
      lectureId,
      courseId: context.classId,
      subjectId: context.subjectId,
      chapterId: context.chapterId,
      topicId: context.topicId,
      monitoringMode: context.monitoring.mode,
      monitoringSource: context.monitoring.source,
      monitoringRequested: request.requested,
      studentAssent: request.studentAssent,
      guardianConsentVerified: false, // no verification process exists yet
      status: 'active',
      startedAtMs: t,
      lastSavedAtMs: t,
      endedAtMs: null,
      endReason: null,
      watchedSeconds: 0,
      positionSeconds: 0,
      saveCount: 0,
    };
    await db.collection(COLLECTION).doc(sessionId).create(session);
    return { sessionId, startedAtMs: t, monitoring: context.monitoring };
  }

  async function update(user, body, ending) {
    const sessionId = body.sessionId;
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) throw bad('sessionId is not valid.');
    const watched = readSeconds(body, 'watchedSeconds', MAX_SECONDS);
    const position = readSeconds(body, 'positionSeconds', MAX_SECONDS);
    let reason = null;
    if (ending) {
      reason = body.reason === undefined ? 'left' : body.reason;
      if (!END_REASONS.includes(reason)) throw bad('reason must be "finished" or "left".');
    } else if (!limiter.save(sessionId)) {
      throw new HttpError(429, 'rate_limited', 'Saving too quickly.', { 'Retry-After': '2' });
    }

    const ref = db.collection(COLLECTION).doc(sessionId);

    // Re-read the CURRENT lecture and course on every save. The ownership check comes first so someone
    // else's session id still looks exactly like a missing one and reveals nothing about the lecture.
    const first = await ref.get();
    if (!first.exists || first.data().uid !== user.uid) throw new HttpError(404, 'session_not_found', 'This lecture session was not found.');
    let revoked = false;
    if (first.data().status !== 'ended') {
      try {
        const ctx = await loadLectureContext(db, user.uid, first.data().lectureId, { withBatches: false });
        revoked = ctx.monitoring.free === true;
      } catch (err) {
        if (!(err instanceof HttpError) || err.status !== 404) throw err; // a real fault stays a 500
        revoked = true; // the lecture, its parents or its course are no longer published
      }
      if (revoked && !ending) throw trackingRevoked();
    }

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      // Someone else's session looks exactly like a missing one.
      if (!snap.exists || snap.data().uid !== user.uid) throw new HttpError(404, 'session_not_found', 'This lecture session was not found.');
      const s = snap.data();
      if (s.status === 'ended') {
        if (ending) return publicState(s); // finishing twice changes nothing
        throw new HttpError(409, 'session_ended', 'This lecture session has already ended.');
      }
      const t = now();
      if (t - s.startedAtMs > SESSION_TTL_MS) throw new HttpError(409, 'session_expired', 'This lecture session has expired.');
      const elapsed = Math.max(0, (t - s.startedAtMs) / 1000);
      if (!(ending && revoked) && watched > elapsed * MAX_PLAYBACK_RATE + SLACK_SECONDS) {
        throw new HttpError(400, 'implausible_watch_time', 'The reported watch time is longer than the session.');
      }
      const next = {
        // Watch time never goes down: a late, older save cannot erase a newer one.
        // After access is revoked, `end` only closes the session: reported time and position are ignored.
        watchedSeconds: ending && revoked ? s.watchedSeconds : Math.max(s.watchedSeconds, watched),
        positionSeconds: ending && revoked ? s.positionSeconds : position,
        lastSavedAtMs: t,
        saveCount: (s.saveCount || 0) + 1,
      };
      if (ending) Object.assign(next, { status: 'ended', endedAtMs: t, endReason: reason });
      tx.update(ref, next);
      return publicState({ ...s, ...next });
    });
  }

  return async function lectureSessionHandler(req, res) {
    try {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' }, { Allow: 'POST' });
      await appCheck(req, 'lecture-session');
      const user = await authenticate(req, verifyIdToken, 'lecture tracking');
      const body = parseBody(req);
      if (body.action === 'start') return sendJson(res, 200, { ok: true, ...(await start(user, body)) });
      if (body.action === 'save') return sendJson(res, 200, await update(user, body, false));
      if (body.action === 'end') return sendJson(res, 200, await update(user, body, true));
      throw bad('action must be start, save or end.');
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, code: err.code }, err.headers);
      console.error('[lecture-session] unexpected error:', (err && (err.code || err.name)) || 'unknown'); // never the message: it can contain document paths with student ids
      return sendJson(res, 500, { error: 'Something went wrong. Please try again.', code: 'internal_error' });
    }
  };
}

module.exports = {
  createLectureSessionHandler,
  loadLectureContext,
  COLLECTION,
  CONSENT_WORKFLOW_VERIFIED,
  MAX_SECONDS,
  MAX_PLAYBACK_RATE,
  SLACK_SECONDS,
  SESSION_TTL_MS,
};
