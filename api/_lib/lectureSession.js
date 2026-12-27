'use strict';

// Server-checked lecture sessions (the server checks plausibility; it cannot prove that anyone watched).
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
const { candidateBatches, resolveMonitoring, normalizeSetting } = require('./monitoring');
const { requireAdmin } = require('./requireAdmin');
const cov = require('./watchCoverage');
const att = require('./attendance');

const COLLECTION = 'lectureSessions';
const SESSION_COUNT_CAP = 20; // admin diagnostics only count up to this many sessions
// One server-written document per student and lecture: verified coverage, completion and the resume position.
// Browsers can read their OWN document (firestore.rules) and can never write it.
const PROGRESS_COLLECTION = 'lectureProgress';
const progressId = (uid, lectureId) => `${uid}_${lectureId}`;
const MAX_PROGRESS_ROWS = 200;
const MAX_ENROLLED_BATCH_READS = 100; // the most enrolled batches read inside one attendance decision
// Credit for newly covered video can never outrun real time. One time budget per student and lecture (stored in the progress
// document, updated in the same transaction) grows at most 2x playback speed with the real time that has passed, counted once
// however many sessions are open, and total credit is capped at that budget plus ONE fixed slack (not a slack per save), so
// neither many tabs nor many saves can add up to more than the clock allows. See watchCoverage.accrueBudget.
const BUDGET_SLACK_SECONDS = cov.BUDGET_SLACK_SECONDS;
const COVERAGE_MARGIN_SECONDS = cov.COVERAGE_MARGIN_SECONDS;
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

/** A short plain-text reason for opening individual student records. Kept in the audit log; it must not contain personal details. */
function readReason(body) {
  const r = body.reason;
  if (typeof r !== 'string') throw bad('reason is required.');
  const t = r.trim();
  if (t.length < 3 || t.length > 200) throw bad('reason must be 3 to 200 characters.');
  if (/[\u0000-\u001f\u007f]/.test(t)) throw bad('reason must be plain text.');
  return t;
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
  // candidateBatchIds: the matching published batches this student joined right now (used by attendance E2 at session start).
  return { lecture, course, classId, subjectId, chapterId, topicId, monitoring: resolveMonitoring({ course, batches, lecture }), candidateBatchIds: batches.map((b) => b.id).sort() };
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

/**
 * The durable per-lecture record. Pure: everything it believes comes from the server's own session record, the
 * lecture's admin-entered Duration, and evidence already checked against the clock.
 *  - COMPLETE needs a valid admin Duration. Without one, progress and the resume position are saved, but the lecture
 *    can never be completed (completionStatus 'duration_not_configured').
 *  - COMPLETE also needs the union of the parts really played to cover 90% of that Duration, plus as much credited
 *    watch time. Seeking to the end or replaying one minute many times never gets there. Never taken back.
 *  - New coverage and watch time are credited from ONE time budget per student and lecture: it grows at most 2x real time (counted
 *    once, however many sessions are open) and total credit is capped at it plus a single fixed slack, never a slack per save.
 *    Coverage that outruns the budget is ignored, not stored.
 */
function nextProgress({ prev, session, user, watchedDelta, coveredIn, adminDuration, position, t }) {
  const duration = adminDuration || 0;
  const used = prev ? Math.max(0, Number(prev.watchedSecondsTotal) || 0) : 0;
  const budget = cov.accrueBudget({
    stored: prev ? { seconds: prev.budgetSeconds, clockMs: prev.budgetClockMs } : null,
    legacy: { usedSeconds: used, lastCreditAtMs: prev && prev.lastCreditAtMs },
    startedAtMs: session.startedAtMs,
    t,
    rate: MAX_PLAYBACK_RATE,
  });
  const remaining = cov.budgetRemaining(budget.seconds, used);

  const prevRanges = cov.fromStored(prev ? prev.ranges : undefined); // throws StoredRangesError on a damaged list: nothing is computed or written from it
  const merged = cov.mergeRanges([...prevRanges, ...coveredIn]);
  const growth = cov.totalLength(merged) - cov.totalLength(prevRanges);
  const watchedCredit = Math.min(Math.max(0, watchedDelta), remaining);
  const watchedSecondsTotal = Math.min(MAX_SECONDS * 20, Math.round((used + watchedCredit) * 10) / 10);
  const coverageOk = merged.length <= cov.MAX_STORED_RANGES
    && cov.coverageAllowed({ growth, remaining, mergedLength: cov.totalLength(merged), mergedCount: merged.length, watchedTotal: watchedSecondsTotal });
  const ranges = coverageOk ? merged : prevRanges;
  const coveredSeconds = duration > 0 ? cov.totalLength(cov.clipRanges(ranges, duration)) : 0;

  const wasCompleted = !!(prev && prev.completed);
  const completed = wasCompleted || (duration > 0 && cov.isComplete(coveredSeconds, watchedSecondsTotal, duration));
  const resume = duration > 0 ? Math.min(Math.max(0, position), Math.max(0, duration - 5)) : Math.max(0, position);
  return {
    uid: user.uid, // from the verified token
    lectureId: session.lectureId,
    courseId: session.courseId,
    subjectId: session.subjectId || null,
    chapterId: session.chapterId || null,
    topicId: session.topicId || null,
    durationSeconds: duration || null, // the admin's value at the time of this save; never from the browser
    ranges: cov.toStored(ranges), // stored as [{ s, e }]: Firestore cannot hold an array inside an array
    coveredSeconds,
    percent: duration > 0 ? cov.percentOf(coveredSeconds, duration) : null,
    watchedSecondsTotal,
    completed,
    completionStatus: completed ? 'completed' : duration > 0 ? 'in_progress' : 'duration_not_configured',
    completedAtMs: completed ? (prev && prev.completedAtMs) || t : null,
    resumePositionSeconds: completed ? 0 : resume,
    firstWatchedAtMs: (prev && prev.firstWatchedAtMs) || t,
    lastWatchedAtMs: t,
    lastCreditAtMs: t,
    budgetSeconds: budget.seconds, // server-only: the shared time budget (see watchCoverage.accrueBudget)
    budgetClockMs: budget.clockMs,
    coverageRejections: ((prev && prev.coverageRejections) || 0) + (coverageOk ? 0 : 1),
    updatedAtMs: t,
  };
}

function createLectureSessionHandler(deps) {
  const { verifyIdToken, db } = deps;
  const now = deps.now || Date.now;
  const appCheck = deps.appCheck || (async () => ({ mode: 'off', result: 'skipped' }));
  const randomId = deps.randomId || (() => crypto.randomBytes(16).toString('hex'));
  const auditId = deps.auditId || (() => crypto.randomBytes(16).toString('hex'));
  const limiter = createLimiter(now);
  // Attendance is OFF unless the server value ATTENDANCE_WATCH_PROGRESS_ENABLED is exactly "true". Read per request.
  const attendanceOn = () => att.attendanceEnabled(deps);
  const attendanceRef = (uid, lectureId) => {
    try { return db.collection(att.ATTENDANCE_COLLECTION).doc(att.attendanceId(uid, lectureId, att.DEFAULT_OCCURRENCE)); } catch (e) { return null; }
  };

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
    // Attendance (OFF by default): only a client that declares visibility reporting can ever earn eligible credit, and only a session
    // that STARTED while the student was enrolled in a matching published batch (E2). Both facts are fixed here, from data this call
    // already read, and are never changed by the browser. Enrolment is read again at completion, inside the transaction.
    if (attendanceOn() && att.readClientFeatures(body).visibilityAware) {
      Object.assign(session, {
        visibilityAware: true,
        eligibleWatchedSeconds: 0,
        hiddenSecondsReported: 0,
        attendanceEligibleSession: context.candidateBatchIds.length > 0,
        enrolledBatchIdsAtStart: context.candidateBatchIds,
      });
    }
    // The progress is read, and the percentage worked out from it, BEFORE the session is created: a damaged stored range list raises
    // StoredRangesError here, so no session is created for a lecture whose progress cannot be read honestly.
    const pSnap = await db.collection(PROGRESS_COLLECTION).doc(progressId(user.uid, lectureId)).get();
    const p = pSnap.exists && pSnap.data().uid === user.uid ? pSnap.data() : null;
    // The length comes ONLY from the lecture document (admin-entered). No browser value is ever used for it.
    const adminDuration = cov.parseDurationText(context.lecture.duration);
    const percentSoFar = adminDuration ? (p ? cov.percentOf(cov.totalLength(cov.clipRanges(cov.fromStored(p.ranges), adminDuration)), adminDuration) : 0) : null;
    await db.collection(COLLECTION).doc(sessionId).create(session);
    // Attendance state for the student (only when the feature is ON; with it OFF the response is exactly what it always was).
    let attendance = null;
    if (attendanceOn()) {
      const aRef0 = attendanceRef(user.uid, lectureId);
      const marked = aRef0 ? (await aRef0.get()).exists : false; // informational, not part of any decision
      attendance = att.attendanceState({
        marked,
        clientAware: session.visibilityAware === true,
        eligibleSession: session.attendanceEligibleSession === true,
        durationOk: !!adminDuration,
        publicationOk: att.publicationBasis(context.lecture, t).ok,
        complete: false,
      });
    }
    return {
      sessionId,
      startedAtMs: t,
      monitoring: context.monitoring,
      ...(attendance ? { attendance } : {}),
      // Where to resume (0 for a completed or new lecture) and how far the student really got.
      progress: {
        resumePositionSeconds: p && !p.completed ? p.resumePositionSeconds || 0 : 0,
        completed: !!(p && p.completed),
        percent: percentSoFar,
        durationSeconds: adminDuration,
        completionAvailable: !!adminDuration,
      },
    };
  }

  async function update(user, body, ending) {
    const sessionId = body.sessionId;
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) throw bad('sessionId is not valid.');
    const watched = readSeconds(body, 'watchedSeconds', MAX_SECONDS);
    const position = readSeconds(body, 'positionSeconds', MAX_SECONDS);
    // Optional progress evidence: the parts of the video really played, and the player's own length.
    const rawRanges = cov.readRanges(body.coveredRanges, MAX_SECONDS);
    if (rawRanges === null) throw bad('coveredRanges is not valid.');
    const coveredIn = cov.mergeRanges(rawRanges); // repeated or overlapping pieces count once
    if (cov.totalLength(coveredIn) > watched + SLACK_SECONDS + coveredIn.length * 0.2) throw bad('coveredRanges is longer than the watch time.');
    // A browser-reported length is accepted as a field only so old clients keep working. It is NEVER used: the lecture's
    // own admin-entered Duration is the only length the server believes.
    if (body.durationSeconds !== undefined && (typeof body.durationSeconds !== 'number' || !Number.isFinite(body.durationSeconds))) throw bad('durationSeconds is not valid.');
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
    // Attendance (OFF by default). The extra evidence is read only for a session that declared visibility reporting at start.
    const attendanceMode = attendanceOn() && first.data().visibilityAware === true;
    const evidence = attendanceMode ? att.readEligibleEvidence(body, { watched, coveredIn }) : null;
    let revoked = false;
    let adminDuration = null;
    if (first.data().status !== 'ended') {
      try {
        const ctx = await loadLectureContext(db, user.uid, first.data().lectureId, { withBatches: false });
        revoked = ctx.monitoring.free === true;
        adminDuration = cov.parseDurationText(ctx.lecture.duration);
      } catch (err) {
        if (!(err instanceof HttpError) || err.status !== 404) throw err; // a real fault stays a 500
        revoked = true; // the lecture, its parents or its course are no longer published
      }
      if (revoked && !ending) throw trackingRevoked();
    }

    // Every decision below is made from data read INSIDE this transaction, so a retried transaction decides again from fresh data:
    // there is no value carried over from an earlier attempt. All reads come before the first write.
    const attempt = () => db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      // Someone else's session looks exactly like a missing one.
      if (!snap.exists || snap.data().uid !== user.uid) throw new HttpError(404, 'session_not_found', 'This lecture session was not found.');
      const s = snap.data();
      const pRef = db.collection(PROGRESS_COLLECTION).doc(progressId(user.uid, s.lectureId));
      const pSnap = await tx.get(pRef);
      const aRef = attendanceMode ? attendanceRef(user.uid, s.lectureId) : null;
      const aSnap = aRef ? await tx.get(aRef) : null;
      // The CURRENT lecture (status, Duration, publication time): attendance is judged on this, not on the read made before the transaction.
      const lSnap = aRef && evidence ? await tx.get(db.collection('lectures').doc(s.lectureId)) : null;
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

      // ---- attendance (OFF by default; separate from lecture progress, which is computed exactly as before) ----
      const prev = pSnap.exists && pSnap.data().uid === user.uid ? pSnap.data() : null;
      const dataOf = (x) => (x && x.exists ? x.data() : null);
      const lectureNow = dataOf(lSnap);
      const lectureLive = !!(lectureNow && lectureNow.status === 'published');
      const durationNow = lectureNow ? cov.parseDurationText(lectureNow.duration) : null;
      let eligible = null;
      let gate = null;
      let mark = false;
      if (aRef && evidence && !(ending && revoked) && lectureLive) {
        // Visible time cannot exceed the time that has passed minus the time the browser says it was hidden. The hidden figure
        // only ever grows (a late older save cannot lower it). It is client-reported: a modified client can lie about it.
        const hidden = Math.max(Number(s.hiddenSecondsReported) || 0, evidence.hiddenSeconds);
        if (hidden > elapsed + SLACK_SECONDS) throw new HttpError(400, 'implausible_watch_time', 'The reported hidden time is longer than the session.');
        if (evidence.eligibleWatched > Math.max(0, elapsed - hidden) * MAX_PLAYBACK_RATE + SLACK_SECONDS) {
          throw new HttpError(400, 'implausible_watch_time', 'The reported visible watch time is longer than the session.');
        }
        // E2: only a session that started while enrolled in a matching published batch is credited. Others are validated and advance
        // the session counters (so nothing can be replayed later) but add nothing to the eligible counters.
        eligible = att.nextEligible({ prev, session: s, evidence, adminDuration: durationNow, t, creditEligible: s.attendanceEligibleSession === true });
        Object.assign(next, eligible.sessionFields);
        // The SERVER decides: eligible coverage and eligible watch time must both reach 90% of the CURRENT admin Duration, and no record exists yet.
        if (eligible.complete && aSnap && !aSnap.exists) {
          // Every remaining read still comes before the first write.
          const ids = [lectureNow.classId, lectureNow.subjectId, lectureNow.chapterId, lectureNow.topicId];
          if (!ids.every((v) => typeof v === 'string' && ID_RE.test(v))) {
            gate = { ok: false, reason: 'lecture_unavailable' };
          } else {
            const [subj, chap, top, courseSnap, enr] = await Promise.all([
              tx.get(db.collection('subjects').doc(lectureNow.subjectId)),
              tx.get(db.collection('chapters').doc(lectureNow.chapterId)),
              tx.get(db.collection('topics').doc(lectureNow.topicId)),
              tx.get(db.collection('courses').doc(lectureNow.classId)),
              tx.get(db.collection('users').doc(user.uid).collection('enrollments')),
            ]);
            const enrolledIds = enr.docs.map((d) => d.id).slice(0, MAX_ENROLLED_BATCH_READS);
            const batchSnaps = await Promise.all(enrolledIds.map((id) => tx.get(db.collection('batches').doc(id))));
            gate = att.evaluateAttendanceGate({
              lecture: lectureNow,
              parents: [subj, chap, top].map(dataOf),
              course: dataOf(courseSnap),
              enrolledIds,
              batchDocs: batchSnaps.map((b) => (b.exists ? { id: b.id, ...b.data() } : null)),
              enrolledBatchIdsAtStart: s.enrolledBatchIdsAtStart,
              nowMs: t,
            });
          }
          mark = gate.ok === true;
        }
      }

      tx.update(ref, next);
      let progress = null;
      if (!(ending && revoked)) {
        const doc = nextProgress({ prev, session: s, user, watchedDelta: next.watchedSeconds - s.watchedSeconds, coveredIn, adminDuration, position, t });
        // set() replaces the whole document, so eligible fields already stored are carried over untouched.
        tx.set(pRef, eligible ? { ...doc, ...eligible.progressFields } : { ...doc, ...att.carryEligible(prev) });
        if (mark) tx.create(aRef, att.buildAttendanceRecord({ uid: user.uid, session: s, sessionId, gate, eligible, t })); // the id is deterministic: a second record is impossible
        progress = { completed: doc.completed, percent: doc.percent };
      }
      let attendance = null;
      if (attendanceOn()) {
        attendance = att.attendanceState({
          marked: mark || !!(aSnap && aSnap.exists),
          clientAware: s.visibilityAware === true,
          lectureAvailable: !(ending && revoked) && (lSnap ? lectureLive : true),
          eligibleSession: s.attendanceEligibleSession === true,
          durationOk: lSnap ? !!durationNow : !!adminDuration,
          publicationOk: lectureNow ? att.publicationBasis(lectureNow, t).ok : true,
          complete: !!(eligible && eligible.complete),
          gateReason: gate && !gate.ok ? gate.reason : undefined,
        });
      }
      return { ...publicState({ ...s, ...next }), ...(progress ? { progress } : {}), ...(attendance ? { attendance } : {}) };
    });
    return attempt();
  }

  // ---------- reading progress back ----------
  /** The attendance state a stored progress document supports. It never creates a "marked": only an existing record does. */
  const progressAttendance = (d, marked) => {
    if (marked) return { state: 'marked' };
    if (d.eligibleWatchedSecondsTotal === undefined) return { state: 'unavailable', reason: 'no_eligible_watching' };
    const done = d.durationSeconds > 0 && cov.isComplete(d.eligibleCoveredSeconds || 0, d.eligibleWatchedSecondsTotal || 0, d.durationSeconds);
    return { state: done ? 'eligible' : 'pending' };
  };
  const rowOf = (d) => ({
    lectureId: d.lectureId,
    courseId: d.courseId,
    percent: typeof d.percent === 'number' ? d.percent : null, // null = no valid lecture Duration, so no percentage
    completed: !!d.completed,
    completionStatus: d.completionStatus || (d.completed ? 'completed' : 'in_progress'),
    watchedSeconds: Math.round(d.watchedSecondsTotal || 0),
    coveredSeconds: Math.round(d.coveredSeconds || 0),
    durationSeconds: d.durationSeconds || null,
    resumePositionSeconds: d.resumePositionSeconds || 0,
    lastWatchedAtMs: d.lastWatchedAtMs || null,
    completedAtMs: d.completedAtMs || null,
  });

  // Courses store their name as `title` (Admin > Courses form); an older `name` field is still read as a fallback.
  async function titles(collection, ids, ...fields) {
    const unique = [...new Set(ids.filter(Boolean))];
    const snaps = await Promise.all(unique.map((id) => db.collection(collection).doc(id).get()));
    const map = new Map();
    snaps.forEach((snap, i) => {
      if (!snap.exists) return;
      const data = snap.data() || {};
      const first = fields.map((f) => data[f]).find((v) => typeof v === 'string' && v.trim() !== '');
      map.set(unique[i], first ? first.trim() : '');
    });
    return map;
  }

  /** A student's OWN progress. The uid comes from the verified token; nothing in the body can widen it. */
  async function myProgress(user) {
    const snap = await db.collection(PROGRESS_COLLECTION).where('uid', '==', user.uid).limit(MAX_PROGRESS_ROWS).get();
    const docs = snap.docs.map((d) => d.data()).filter((d) => d.uid === user.uid);
    const rows = docs.map(rowOf);
    // Attendance state per lecture (only when the feature is ON; with it OFF the response is exactly what it always was).
    let attendanceOf = null;
    if (attendanceOn()) {
      const aSnap = await db.collection(att.ATTENDANCE_COLLECTION).where('uid', '==', user.uid).limit(MAX_PROGRESS_ROWS).get();
      const marked = new Set(aSnap.docs.map((d) => d.data()).filter((d) => d.uid === user.uid).map((d) => d.lectureId));
      attendanceOf = new Map(docs.map((d) => [d.lectureId, progressAttendance(d, marked.has(d.lectureId))]));
    }
    const [lt, ct] = await Promise.all([titles('lectures', rows.map((r) => r.lectureId), 'title'), titles('courses', rows.map((r) => r.courseId), 'title', 'name')]);
    rows.sort((a, b) => (b.lastWatchedAtMs || 0) - (a.lastWatchedAtMs || 0));
    return { ok: true, items: rows.map((r) => ({ ...r, lectureTitle: lt.get(r.lectureId) || 'Lecture', courseName: ct.get(r.courseId) || '', ...(attendanceOf ? { attendance: attendanceOf.get(r.lectureId) } : {}) })) };
  }

  /**
   * Why an admin report is empty. Reads configuration and COUNTS only: no student id, name or progress is read or returned.
   * It reports what the server can know. It cannot see a request that never arrived (for example a blocked browser), so
   * `no_session_exists` only says that no session was ever started here.
   */
  async function diagnose({ lectureId, courseId }) {
    const reasons = [];
    const details = { scope: lectureId ? 'lecture' : 'course' };
    let classId = courseId || null;
    let lecture = null;
    if (lectureId) {
      const ls = await db.collection('lectures').doc(lectureId).get();
      if (!ls.exists) {
        reasons.push('lecture_not_found');
      } else {
        lecture = ls.data() || {};
        classId = typeof lecture.classId === 'string' ? lecture.classId : null;
        details.durationConfigured = !!cov.parseDurationText(lecture.duration);
        if (lecture.status !== 'published') reasons.push('lecture_unpublished');
        if (!details.durationConfigured) reasons.push('duration_missing');
        const ids = [lecture.classId, lecture.subjectId, lecture.chapterId, lecture.topicId];
        if (!ids.every((v) => typeof v === 'string' && ID_RE.test(v))) {
          reasons.push('lecture_hierarchy_incomplete');
        } else {
          const parents = await Promise.all([
            db.collection('subjects').doc(lecture.subjectId).get(),
            db.collection('chapters').doc(lecture.chapterId).get(),
            db.collection('topics').doc(lecture.topicId).get(),
          ]);
          if (!parents.every(published)) reasons.push('lecture_parent_unpublished');
        }
      }
    }
    if (classId && ID_RE.test(classId)) {
      const cs = await db.collection('courses').doc(classId).get();
      if (!published(cs)) {
        reasons.push('course_not_published');
      } else {
        const course = cs.data() || {};
        details.coursePaid = course.free === false;
        if (course.free !== false) {
          reasons.push('course_not_paid');
        } else {
          // Configuration only. A student's own batches are not read here, so this is "what would apply", not a verdict for one student.
          const lectureSetting = normalizeSetting(lecture && lecture.monitoring);
          const bs = await db.collection('batches').where('classId', '==', classId).where('status', '==', 'published').get();
          const forSubject = bs.docs.map((d) => d.data() || {}).filter((b) => !lecture || (Array.isArray(b.subjectIds) && b.subjectIds.includes(lecture.subjectId)));
          const batchesOn = forSubject.filter((b) => normalizeSetting(b.monitoring) === 'on').length;
          const batchesOff = forSubject.filter((b) => normalizeSetting(b.monitoring) === 'off').length;
          details.monitoring = { lecture: lectureSetting, course: normalizeSetting(course.monitoring), batchesOn, batchesOff };
          const nobody = lectureSetting === 'off' || (lectureSetting === 'inherit' && batchesOn === 0 && course.monitoring !== 'on');
          if (nobody) reasons.push('monitoring_disabled');
          else {
            if (lectureSetting === 'inherit' && batchesOff > 0) reasons.push('monitoring_off_for_some_batches');
            // Monitoring comes only from batches (the course itself is not 'on'): a student is tracked only if they joined such a batch.
            if (lectureSetting === 'inherit' && batchesOn > 0 && course.monitoring !== 'on') reasons.push('monitoring_needs_enrolled_batch');
          }
        }
      }
    } else if (!lectureId) {
      reasons.push('course_not_published');
    }
    // How many sessions were ever started for this selection (a count; capped so a huge collection is never read in full).
    const field = lectureId ? 'lectureId' : 'courseId';
    const started = await db.collection(COLLECTION).where(field, '==', lectureId || courseId).limit(SESSION_COUNT_CAP + 1).get();
    details.sessionsStarted = Math.min(started.docs.length, SESSION_COUNT_CAP);
    details.sessionsStartedCapped = started.docs.length > SESSION_COUNT_CAP;
    reasons.push(started.docs.length === 0 ? 'no_session_exists' : 'sessions_without_progress');
    return { reasons, details };
  }

  /** Admin view: one row per student and lecture, plus per-lecture totals. Role-checked by the caller. */
  async function adminProgress(admin, body) {
    const lectureId = readId(body, 'lectureId', { optional: true });
    const courseId = readId(body, 'courseId', { optional: true });
    // Least privilege: individual student records are only ever listed for ONE named lecture or course, never "everything".
    if (!lectureId && !courseId) throw bad('Choose a course or a lecture.');
    // A reason is mandatory and checked BEFORE anything is read, so a request without a valid one returns no student data at all.
    const reason = readReason(body);
    let q = db.collection(PROGRESS_COLLECTION);
    q = lectureId ? q.where('lectureId', '==', lectureId) : q.where('courseId', '==', courseId);
    const snap = await q.limit(MAX_PROGRESS_ROWS + 1).get();
    const truncated = snap.docs.length > MAX_PROGRESS_ROWS;
    const docs = snap.docs.slice(0, MAX_PROGRESS_ROWS).map((d) => d.data());
    const uids = [...new Set(docs.map((d) => d.uid))];
    const [lt, ct, users, enrolments] = await Promise.all([
      titles('lectures', docs.map((d) => d.lectureId), 'title'),
      titles('courses', docs.map((d) => d.courseId), 'title', 'name'),
      deps.lookupUsers ? deps.lookupUsers(uids) : Promise.resolve(new Map()),
      Promise.all(uids.map(async (uid) => [uid, (await db.collection('users').doc(uid).collection('enrollments').get()).docs.map((e) => e.id)])),
    ]);
    const enrolledBy = new Map(enrolments);
    const batchIds = [...new Set(enrolments.flatMap(([, ids]) => ids))];
    const batchSnaps = await Promise.all(batchIds.map((id) => db.collection('batches').doc(id).get()));
    const batches = new Map(batchSnaps.filter((b) => b.exists).map((b) => [b.id, b.data()]));
    const items = docs.map((d) => {
      const mine = (enrolledBy.get(d.uid) || []).map((id) => batches.get(id)).filter((b) => b && b.classId === d.courseId);
      const u = (users && users.get && users.get(d.uid)) || {};
      return {
        ...rowOf(d),
        // Name only (no email, no phone). An account without a name is shown as "Student …" plus the last 6 characters of its id.
        studentName: u.name || `Student …${String(d.uid).slice(-6)}`,
        lectureTitle: lt.get(d.lectureId) || 'Lecture',
        courseName: ct.get(d.courseId) || '',
        batchNames: mine.map((b) => String(b.name || '')).filter(Boolean),
      };
    });
    items.sort((a, b) => (b.lastWatchedAtMs || 0) - (a.lastWatchedAtMs || 0));
    const byLecture = new Map();
    for (const r of items) {
      const a = byLecture.get(r.lectureId) || { lectureId: r.lectureId, lectureTitle: r.lectureTitle, courseName: r.courseName, students: 0, completed: 0, percentSum: 0, withPercent: 0, withoutDuration: 0, watchedSeconds: 0 };
      a.students += 1;
      a.completed += r.completed ? 1 : 0;
      if (typeof r.percent === 'number') { a.percentSum += r.percent; a.withPercent += 1; } else a.withoutDuration += 1;
      a.watchedSeconds += r.watchedSeconds;
      byLecture.set(r.lectureId, a);
    }
    const aggregates = [...byLecture.values()].map(({ percentSum, withPercent, ...a }) => ({ ...a, averagePercent: withPercent ? Math.round((percentSum / withPercent) * 10) / 10 : null }));
    // Audit BEFORE any student data is returned: if the record cannot be written, nothing is shown (fail closed).
    // It names the admin, the scope and how many records were shown. No student id, name or camera data.
    await db.collection('auditEvents').doc(auditId()).create({
      type: 'watch_progress_viewed', uid: null, courseId: courseId || (docs[0] ? docs[0].courseId : null), by: admin.uid,
      scopeKind: lectureId ? 'lecture' : 'course', lectureId: lectureId || null, reason, resultCount: items.length, atMs: now(),
    });
    // An empty report explains itself, from configuration and counts only (see diagnose). It is read after the audit event is written.
    // The audit event above is already written, so a failure here must not turn a valid empty report into a 500 (a retry would audit it twice).
    let diagnostics;
    if (items.length === 0) {
      try {
        diagnostics = await diagnose({ lectureId, courseId });
      } catch (err) {
        console.error('[lecture-session] diagnostics unavailable:', (err && (err.code || err.name)) || 'unknown'); // never the message: it can contain document paths
        diagnostics = { reasons: ['diagnostics_unavailable'], details: {} };
      }
    }
    return { ok: true, items, aggregates, truncated, ...(diagnostics ? { diagnostics } : {}) };
  }

  return async function lectureSessionHandler(req, res) {
    try {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' }, { Allow: 'POST' });
      await appCheck(req, 'lecture-session');
      const body0 = parseBody(req);
      // Admin reads: the signed `admin` claim is checked on the server (and a revoked session is refused).
      if (body0.action === 'admin_progress') {
        const adminUser = await requireAdmin(req, deps.verifyAdminToken || verifyIdToken);
        return sendJson(res, 200, await adminProgress(adminUser, body0));
      }
      const user = await authenticate(req, verifyIdToken, 'lecture tracking');
      const body = body0;
      if (body.action === 'my_progress') return sendJson(res, 200, await myProgress(user));
      if (body.action === 'start') return sendJson(res, 200, { ok: true, ...(await start(user, body)) });
      if (body.action === 'save') return sendJson(res, 200, await update(user, body, false));
      if (body.action === 'end') return sendJson(res, 200, await update(user, body, true));
      throw bad('action must be start, save, end or my_progress.');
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
  PROGRESS_COLLECTION,
  nextProgress,
  CONSENT_WORKFLOW_VERIFIED,
  MAX_SECONDS,
  MAX_PLAYBACK_RATE,
  SLACK_SECONDS,
  BUDGET_SLACK_SECONDS,
  COVERAGE_MARGIN_SECONDS,
  SESSION_TTL_MS,
};
