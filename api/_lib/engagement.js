'use strict';

// Camera-based presence and attention ESTIMATES for monitored lectures: server side.
//
// The browser only ever sends TIME COUNTERS (milliseconds per coarse state) and a short list of presence intervals.
// No image, video, landmark, embedding or identity ever reaches this module, and nothing here can store one.
// What is believed:
//   - the student is the uid inside the verified ID token;
//   - tracking is allowed ONLY if, on every call, the server says so: the env flag is on, the course is explicitly paid
//     and published, monitoring resolves to ON, consent is current, age is VERIFIED, a guardian is VERIFIED for under-18s,
//     and both legal switches are true (CONSENT_WORKFLOW_VERIFIED and MINORS_TRACKING_PERMITTED are false today, so in
//     production nobody is eligible);
//   - counters can never exceed the server's own clock, never decrease, and any percentage the browser sends is ignored:
//     every percentage is calculated here, from counters, when a report is requested.
// These numbers are estimates of where a face pointed. They do not measure study or learning, and nothing here may be
// used for marks, attendance or discipline.

const crypto = require('node:crypto');
const { HttpError } = require('./errors');
const { authenticate } = require('./auth');
const { requireAdmin } = require('./requireAdmin');
const { loadLectureContext, CONSENT_WORKFLOW_VERIFIED } = require('./lectureSession');
const { isActiveEntitlement, readEntitlement } = require('./entitlement');
const { evaluateTracking, consentId, POLICY_VERSION, MINORS_TRACKING_PERMITTED } = require('./consent');
const data = require('./engagementData');

const COLLECTION = data.SESSIONS;
const { CONSENTS, AUDIT, WINDOWS, SNAPSHOTS, POINTERS, ERASURES } = data;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const SESSION_ID_RE = /^[a-f0-9]{32}$/;
const MAX_MS = 12 * 60 * 60 * 1000;
const SLACK_MS = 10000;
// After this long a session accepts no more saves. This is NOT a retention period and deletes nothing: how long engagement
// data may be kept is PENDING LEGAL APPROVAL, and nothing here sets or implies one.
const SESSION_ACCEPT_MS = 24 * 60 * 60 * 1000;
const STALE_MS = 2 * 60 * 1000; // an "active" session with no save for this long is treated as abandoned (saves arrive about every 15 s)
const MAX_SNAPSHOT_SESSIONS = 5000;
const MIN_SAVE_INTERVAL_MS = 5000;
const MAX_STARTS_PER_MINUTE = 6;
const MAX_CALLS_PER_MINUTE = 60;
const MAX_REPORT_VIEWS_PER_MINUTE = 10;
const MAX_ERASE_PER_MINUTE = 5;
const MAX_INTERVALS = 200;
const MAX_REPORTS = 20;
const ESTIMATOR_VERSION = 'attention-v1';
const STATE_KEYS = ['facingMs', 'awayMs', 'noFaceMs', 'lowConfidenceMs', 'multiFaceMs']; // partition of tracked time
const OTHER_KEYS = ['pausedMs', 'interruptedMs'];
const COUNT_KEYS = ['interruptions'];
const END_REASONS = ['student_stopped', 'page_left', 'lecture_ended', 'eligibility_failed', 'camera_lost', 'session_closed', 'left', 'finished'];

const DISCLAIMER = 'These are estimates from webcam readings processed on the student\'s own device. They show roughly where a face pointed. They do not show whether the student studied, understood or learned, and they are not used for marks, attendance or discipline.';
const PARTICIPATION_NOTE = 'A student is counted only with at least one finished session of 60 or more tracked seconds. This is a technical threshold, not proof of attention, understanding or learning.';
const LIMITATIONS = [
  'Glasses, poor light, a small or partly hidden face and unusual angles make readings unreliable. Unreliable moments are counted as "not enough confidence", never as looking away.',
  'Looking down (for example to take notes) is not treated as looking away.',
  'Other people in view are only counted as "more than one face"; nobody is identified.',
  'The thresholds have not been validated on real students.',
];

/** A short human reason for an admin action. Kept in the audit log only; no personal details should be typed here. */
function readReason(body) {
  const r = body.reason;
  if (typeof r !== 'string') throw new HttpError(400, 'invalid_request', 'reason is required.');
  const t = r.trim();
  if (t.length < 3 || t.length > 200) throw new HttpError(400, 'invalid_request', 'reason must be 3 to 200 characters.');
  if (/[\u0000-\u001f\u007f]/.test(t)) throw new HttpError(400, 'invalid_request', 'reason must be plain text.');
  return t;
}

const STUDENT_ACTIONS = ['start', 'save', 'end', 'report', 'my_reports', 'delete_my_reports'];
const ADMIN_ACTIONS = ['admin_reports', 'admin_window', 'admin_set_window', 'admin_close_window', 'admin_erase_student_engagement', 'admin_retry_erasures'];

const bad = (m) => new HttpError(400, 'invalid_request', m);
class Refusal extends HttpError {
  constructor(status, code, message, reasons) {
    super(status, code, message);
    this.reasons = reasons;
  }
}

const zeros = () => ({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0 });
const sum = (c, keys) => keys.reduce((a, k) => a + (c[k] || 0), 0);

/** "24:30" or "1:02:03" -> seconds, else null. */
function parseDuration(text) {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})$/);
  if (!m) return null;
  const secs = (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]);
  return secs > 0 && secs <= 12 * 3600 ? secs : null;
}

/** Validates what the browser sent. Anything unexpected is ignored; anything impossible is refused. */
function readEngagement(raw, elapsedMs) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('engagement must be an object.');
  const c = raw.counters;
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad('engagement.counters must be an object.');
  const counters = zeros();
  [...STATE_KEYS, ...OTHER_KEYS].forEach((k) => {
    const v = c[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_MS) throw bad(`engagement.counters.${k} must be a number of milliseconds between 0 and 12 hours.`);
    counters[k] = Math.round(v);
  });
  COUNT_KEYS.forEach((k) => {
    const v = c[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10000) throw bad(`engagement.counters.${k} must be a whole number.`);
    counters[k] = v;
  });
  const tracked = sum(counters, STATE_KEYS);
  const all = tracked + sum(counters, OTHER_KEYS);
  if (all > elapsedMs + SLACK_MS) throw new HttpError(400, 'implausible_engagement', 'The reported tracking time is longer than the session.');

  const list = raw.intervals === undefined ? [] : raw.intervals;
  if (!Array.isArray(list) || list.length > MAX_INTERVALS) throw bad(`engagement.intervals must be a list of at most ${MAX_INTERVALS}.`);
  const maxSec = Math.ceil((elapsedMs + SLACK_MS) / 1000);
  let last = 0;
  let covered = 0;
  const intervals = list.map((x) => {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.s) || !Number.isInteger(x.e) || !['p', 'a'].includes(x.k)) throw bad('Each interval needs whole-second s and e and a kind of p or a.');
    if (x.s < 0 || x.e <= x.s || x.e > maxSec || x.s < last) throw new HttpError(400, 'implausible_engagement', 'Presence intervals are out of order or longer than the session.');
    last = x.e;
    covered += x.e - x.s;
    return { s: x.s, e: x.e, k: x.k };
  });
  if (covered * 1000 > elapsedMs + SLACK_MS) throw new HttpError(400, 'implausible_engagement', 'Presence intervals are longer than the session.');
  return { counters, intervals };
}

/** Everything a report shows is calculated here from counters. Browser-supplied percentages never exist. */
function buildReport(s) {
  const c = { ...zeros(), ...(s.counters || {}) };
  const tracked = sum(c, STATE_KEYS);
  const overall = tracked + sum(c, OTHER_KEYS);
  const present = c.facingMs + c.awayMs + c.lowConfidenceMs + c.multiFaceMs;
  const unknown = c.lowConfidenceMs + c.multiFaceMs;
  const secs = (ms) => Math.round(ms / 1000);
  const pct = (ms, of) => (of > 0 ? Math.round((ms / of) * 1000) / 10 : null);
  const duration = Number.isFinite(s.lectureDurationSec) ? s.lectureDurationSec : null;
  const block = (ms) => ({ seconds: secs(ms), percent: pct(ms, tracked) });
  return {
    lectureId: s.lectureId,
    lectureTitle: s.lectureTitle || null,
    courseId: s.courseId,
    status: s.status,
    startedAtMs: s.startedAtMs,
    endedAtMs: s.endedAtMs || null,
    endReason: s.endReason || null,
    lectureDurationSec: duration,
    trackedSeconds: secs(tracked),
    trackedPercentOfLecture: duration ? Math.min(100, pct(tracked, duration * 1000)) : null,
    percentBasis: 'Percentages are shares of the time the video was playing and tracking was on.',
    facePresent: block(present),
    faceAbsent: block(c.noFaceMs),
    screenFacing: block(c.facingMs),
    lookingAway: block(c.awayMs),
    unknown: block(unknown),
    multipleFaces: block(c.multiFaceMs),
    estimableSharePercent: pct(c.facingMs + c.awayMs, tracked), // how much of the time a facing / away call could be made at all
    pausedSeconds: secs(c.pausedMs),
    interruptedSeconds: secs(c.interruptedMs),
    interruptions: c.interruptions,
    trackingUptimePercent: pct(tracked, overall),
    estimatorVersion: s.estimatorVersion || ESTIMATOR_VERSION,
    disclaimer: DISCLAIMER,
    limitations: LIMITATIONS,
  };
}

function createEngagementHandler(deps) {
  const { verifyIdToken, db } = deps;
  const verifyAdminToken = deps.verifyAdminToken || verifyIdToken;
  const now = deps.now || Date.now;
  const env = deps.env || process.env;
  const appCheck = deps.appCheck || (async () => ({ mode: 'off', result: 'skipped' }));
  const randomId = deps.randomId || (() => crypto.randomBytes(16).toString('hex'));
  const workflowVerified = deps.workflowVerified === undefined ? CONSENT_WORKFLOW_VERIFIED : deps.workflowVerified;
  const minorsPermitted = deps.minorsPermitted === undefined ? MINORS_TRACKING_PERMITTED : deps.minorsPermitted;
  // Third lock, read on every call so it can be switched off without a deploy of code: exactly the word "true".
  // It gates STARTING and SAVING camera tracking only. Deleting a student's data never depends on it.
  const enabled = () => String((deps.engagementEnabled !== undefined ? deps.engagementEnabled : env.FACE_TRACKER_ENGAGEMENT_ENABLED) || '').trim() === 'true';

  const send = (res, status, body, headers = {}) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
    res.end(JSON.stringify(body));
  };

  const callLog = new Map();
  const startLog = new Map();
  const saveLog = new Map();
  const reportLog = new Map();
  const eraseLog = new Map();
  const within = (map, key, limit, windowMs) => {
    const t = now();
    const recent = (map.get(key) || []).filter((x) => t - x < windowMs);
    if (recent.length >= limit) return false;
    recent.push(t);
    map.set(key, recent);
    if (map.size > 5000) for (const [k, v] of map) if (t - v[v.length - 1] > windowMs) map.delete(k);
    return true;
  };

  async function audit(type, uid, courseId, extra = {}) {
    await db.collection(AUDIT).doc(randomId()).create({ type, uid, courseId, atMs: now(), policyVersion: POLICY_VERSION, ...extra });
  }
  const readWindow = async (lectureId) => {
    const snap = await db.collection(WINDOWS).doc(lectureId).get();
    return snap.exists ? snap.data() : null;
  };
  const validId = (v, name) => {
    if (typeof v !== 'string' || !ID_RE.test(v)) throw bad(`${name} is not valid.`);
    return v;
  };

  /**
   * The one question: may tracking run for this student on this lecture, right now? Always asked of the server's own data.
   * There must also be an OPEN window for the lecture; no window or a closed one means no tracking (fail closed).
   */
  async function check(uid, lectureId) {
    if (!enabled()) return { ok: false, code: 'engagement_disabled', reasons: ['workflow_unavailable'] };
    let ctx;
    try {
      ctx = await loadLectureContext(db, uid, lectureId);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return { ok: false, code: 'tracking_not_available', reasons: ['not_available'] };
      throw err;
    }
    if (ctx.monitoring.free) return { ok: false, code: 'tracking_not_available', reasons: ['not_available'] };
    const snap = await db.collection(CONSENTS).doc(consentId(uid, ctx.classId)).get();
    const entitled = isActiveEntitlement(await readEntitlement(db, uid, ctx.classId), uid, ctx.classId, now());
    const verdict = evaluateTracking({ monitoring: ctx.monitoring, consent: snap.exists ? snap.data() : null, entitled, workflowVerified, minorsPermitted, now: now() });
    if (!verdict.eligible) return { ok: false, code: 'not_eligible', reasons: verdict.reasons };
    const state = data.windowState(await readWindow(lectureId), now());
    if (state !== 'open') return { ok: false, code: 'window_not_open', reasons: [state === 'none' ? 'window_not_set' : 'window_closed'] };
    return { ok: true, ctx, reasons: [] };
  }

  /** Ends this student's sessions that were abandoned (no save for STALE_MS). Uses the last saved counters; invents nothing. */
  async function closeStale(uid) {
    const snap = await db.collection(COLLECTION).where('uid', '==', uid).where('status', '==', 'active').get();
    for (const d of snap.docs) {
      const ref = db.collection(COLLECTION).doc(d.id);
      const ended = await db.runTransaction(async (tx) => {
        const cur = await tx.get(ref);
        if (!cur.exists) return null;
        const s = cur.data();
        const last = typeof s.lastSavedAtMs === 'number' ? s.lastSavedAtMs : s.startedAtMs;
        if (s.status !== 'active' || now() - last < STALE_MS) return null;
        tx.update(ref, { status: 'ended', endedAtMs: last, endReason: 'stale' });
        return s;
      });
      if (ended) await audit('tracking_ended', uid, ended.courseId, { sessionId: d.id, reasonCode: 'stale' });
    }
  }

  async function start(user, body) {
    const lectureId = validId(body.lectureId, 'lectureId');
    if (!within(startLog, user.uid, MAX_STARTS_PER_MINUTE, 60000)) throw new HttpError(429, 'rate_limited', 'Too many tracking starts. Please wait a moment.', { 'Retry-After': '30' });
    const verdict = await check(user.uid, lectureId);
    if (!verdict.ok) throw new Refusal(403, verdict.code, 'Camera tracking is not available for this lecture. The lecture plays normally.', verdict.reasons);
    try { await closeStale(user.uid); } catch (err) { /* tidying only; a failure must not block or allow anything */ }
    const { ctx } = verdict;
    const t = now();
    const sessionId = randomId();
    const session = {
      schemaVersion: 1,
      uid: user.uid, // from the verified token, never the body
      lectureId,
      courseId: ctx.classId,
      lectureTitle: typeof ctx.lecture.title === 'string' ? ctx.lecture.title.slice(0, 120) : null,
      lectureDurationSec: parseDuration(ctx.lecture.duration),
      consentPolicyVersion: POLICY_VERSION,
      estimatorVersion: ESTIMATOR_VERSION,
      status: 'active',
      startedAtMs: t,
      lastSavedAtMs: t,
      endedAtMs: null,
      endReason: null,
      saveCount: 0,
      counters: zeros(),
      intervals: [],
    };
    const sessionRef = db.collection(COLLECTION).doc(sessionId);
    const pointerRef = db.collection(POINTERS).doc(data.pointerId(user.uid, lectureId));
    const consentRef = db.collection(CONSENTS).doc(consentId(user.uid, ctx.classId));
    const windowRef = db.collection(WINDOWS).doc(lectureId);
    const erasureRef = db.collection(ERASURES).doc(user.uid);
    let superseded = null;
    // One transaction: consent, any erasure in progress and the window are read AGAIN here, so a withdrawal or a closed
    // window that landed a moment ago cannot be raced. The student's older active session for this lecture (another tab,
    // or a refresh whose "end" never arrived) is closed, so only ONE session per student and lecture is ever active.
    await db.runTransaction(async (tx) => {
      const c = await tx.get(consentRef);
      const w = await tx.get(windowRef);
      const er = await tx.get(erasureRef);
      const p = await tx.get(pointerRef);
      const oldId = p.exists && typeof p.data().sessionId === 'string' ? p.data().sessionId : null;
      const oldRef = oldId ? db.collection(COLLECTION).doc(oldId) : null;
      const old = oldRef ? await tx.get(oldRef) : null;
      if (!c.exists || c.data().status === 'revoked' || c.data().erasurePending === true || er.exists) throw new Refusal(403, 'not_eligible', 'Camera tracking is not available for this lecture. The lecture plays normally.', ['consent_revoked']);
      if (data.windowState(w.exists ? w.data() : null, t) !== 'open') throw new Refusal(403, 'window_not_open', 'Camera tracking is not available for this lecture. The lecture plays normally.', ['window_closed']);
      superseded = null;
      if (old && old.exists && old.data().status === 'active') {
        tx.update(oldRef, { status: 'ended', endedAtMs: t, endReason: 'superseded' });
        superseded = { id: oldId, courseId: old.data().courseId };
      }
      tx.create(sessionRef, session);
      tx.set(pointerRef, { uid: user.uid, courseId: ctx.classId, lectureId, sessionId, updatedAtMs: t });
    });
    if (superseded) await audit('tracking_ended', user.uid, superseded.courseId, { sessionId: superseded.id, reasonCode: 'superseded' });
    await audit('tracking_started', user.uid, ctx.classId, { sessionId });
    return { ok: true, sessionId, startedAtMs: t, estimatorVersion: ESTIMATOR_VERSION };
  }

  async function update(user, body, ending) {
    const sessionId = body.sessionId;
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) throw bad('sessionId is not valid.');
    let reason = null;
    if (ending) {
      reason = body.reason === undefined ? 'left' : body.reason;
      if (!END_REASONS.includes(reason)) throw bad('reason is not valid.');
    } else if (!within(saveLog, sessionId, 1, MIN_SAVE_INTERVAL_MS)) {
      throw new HttpError(429, 'rate_limited', 'Saving too quickly.', { 'Retry-After': '5' });
    }
    const ref = db.collection(COLLECTION).doc(sessionId);
    const first = await ref.get();
    if (!first.exists || first.data().uid !== user.uid) throw new HttpError(404, 'session_not_found', 'This tracking session was not found.');
    let revoked = false;
    if (first.data().status !== 'ended') {
      const verdict = await check(user.uid, first.data().lectureId); // consent, age, guardian, course, window and switches, again
      revoked = !verdict.ok;
      if (revoked && !ending) throw new Refusal(403, 'tracking_revoked', 'Camera tracking is no longer available for this lecture.', verdict.code === 'window_not_open' ? verdict.reasons : verdict.reasons.includes('not_entitled') ? ['not_entitled'] : ['consent_revoked']);
    }
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().uid !== user.uid) throw new HttpError(404, 'session_not_found', 'This tracking session was not found.');
      const s = snap.data();
      if (s.status === 'ended') {
        if (ending) return { session: s, changed: false };
        throw new HttpError(409, 'session_ended', 'This tracking session has already ended.');
      }
      const t = now();
      if (t - s.startedAtMs > SESSION_ACCEPT_MS) throw new HttpError(409, 'session_expired', 'This tracking session has expired.');
      const next = { lastSavedAtMs: t, saveCount: (s.saveCount || 0) + 1 };
      if (!(ending && revoked)) {
        const e = readEngagement(body.engagement, t - s.startedAtMs);
        const merged = { ...zeros() };
        [...STATE_KEYS, ...OTHER_KEYS, ...COUNT_KEYS].forEach((k) => { merged[k] = Math.max((s.counters || {})[k] || 0, e.counters[k]); }); // never decreases
        const gain = sum(merged, [...STATE_KEYS, ...OTHER_KEYS]) - sum(s.counters || {}, [...STATE_KEYS, ...OTHER_KEYS]);
        if (gain > t - s.lastSavedAtMs + SLACK_MS) throw new HttpError(400, 'implausible_engagement', 'The reported tracking time grew faster than real time.');
        next.counters = merged;
        next.intervals = e.intervals;
      }
      if (ending) Object.assign(next, { status: 'ended', endedAtMs: t, endReason: reason });
      tx.update(ref, next);
      return { session: { ...s, ...next }, changed: true };
    });
    if (ending && result.changed) await audit('tracking_ended', user.uid, result.session.courseId, { sessionId, reasonCode: reason });
    return ending ? { ok: true, status: 'ended', report: buildReport(result.session) } : { ok: true, status: 'active' };
  }

  async function report(user, body) {
    const sessionId = body.sessionId;
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) throw bad('sessionId is not valid.');
    const snap = await db.collection(COLLECTION).doc(sessionId).get();
    if (!snap.exists || snap.data().uid !== user.uid) throw new HttpError(404, 'session_not_found', 'This tracking session was not found.');
    return { ok: true, report: { ...buildReport(snap.data()), intervals: snap.data().intervals || [] } };
  }

  /** Best effort: finish any erasure of THIS student's data that an earlier failure left pending. */
  async function retryOwnErasures(uid) {
    try {
      const mine = await db.collection(CONSENTS).where('uid', '==', uid).where('erasurePending', '==', true).get();
      for (const d of mine.docs) {
        const c = d.data();
        await data.runCourseErasure(db, { uid, courseId: c.courseId, consentDocId: d.id, now: now(), audit: erasedEvent({}) });
      }
      if ((await db.collection(ERASURES).doc(uid).get()).exists) await data.runFullErasure(db, { uid, audit: erasedEvent({}) });
    } catch (err) { /* stays pending; the next call or an admin retry tries again */ }
  }

  async function myReports(user) {
    try { await closeStale(user.uid); } catch (err) { /* tidying only */ }
    await retryOwnErasures(user.uid);
    // While a deletion of this student's data is unfinished, their reports are not shown at all.
    if ((await db.collection(ERASURES).doc(user.uid).get()).exists) return { ok: true, reports: [], truncated: false };
    const pending = new Set((await db.collection(CONSENTS).where('uid', '==', user.uid).where('erasurePending', '==', true).get()).docs.map((d) => d.data().courseId));
    const snap = await db.collection(COLLECTION).where('uid', '==', user.uid).get();
    const rows = snap.docs.filter((d) => !pending.has(d.data().courseId)).map((d) => ({ id: d.id, ...buildReport(d.data()) })).sort((a, b) => b.startedAtMs - a.startedAtMs);
    return { ok: true, reports: rows.slice(0, MAX_REPORTS), truncated: rows.length > MAX_REPORTS };
  }

  // ---------- the lecture "window" (admin only; server-side; never reopened) ----------

  const windowPublic = (w, t) => {
    const state = data.windowState(w, t);
    return { ok: true, state, closesAtMs: state === 'none' ? null : w.closesAtMs, closedAtMs: state === 'closed' ? data.windowClosedAt(w) : null };
  };

  async function adminWindow(admin, body) {
    const lectureId = validId(body.lectureId, 'lectureId');
    return windowPublic(await readWindow(lectureId), now());
  }

  async function adminSetWindow(admin, body) {
    const lectureId = validId(body.lectureId, 'lectureId');
    const reason = readReason(body);
    const t = now();
    const closesAtMs = body.closesAtMs;
    if (!Number.isInteger(closesAtMs)) throw bad('closesAtMs must be a time in milliseconds.');
    if (closesAtMs <= t) throw new HttpError(400, 'window_in_past', 'The closing time must be in the future.');
    // A typo guard only (for example a wrong year). It is NOT a default and NOT a suggested length.
    if (closesAtMs > t + data.MAX_WINDOW_AHEAD_MS) throw new HttpError(400, 'window_too_far', `The closing time cannot be more than ${data.MAX_WINDOW_AHEAD_DAYS} days ahead. Please check the date.`);
    const ctx = await loadLectureContext(db, admin.uid, lectureId, { withBatches: false });
    if (!ctx.course || ctx.course.free !== false) throw new HttpError(404, 'tracking_not_available', 'This lecture is not in a paid course.');
    const ref = db.collection(WINDOWS).doc(lectureId);
    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        tx.create(ref, { lectureId, courseId: ctx.classId, closesAtMs, closedAtMs: null, setBy: admin.uid, setAtMs: t });
        return 'created';
      }
      const w = snap.data();
      if (data.windowState(w, t) === 'closed') throw new HttpError(409, 'window_closed', 'This window is closed and cannot be reopened or changed.');
      if (closesAtMs > w.closesAtMs) throw new HttpError(409, 'window_extension_not_allowed', 'An open window can only be shortened or closed, never extended.');
      if (closesAtMs === w.closesAtMs) return 'unchanged';
      tx.update(ref, { closesAtMs, setBy: admin.uid, setAtMs: t });
      return 'shortened';
    });
    if (outcome !== 'unchanged') await audit('engagement_window_set', null, ctx.classId, { by: admin.uid, lectureId, reason, closesAtMs, outcome });
    return windowPublic(await readWindow(lectureId), now());
  }

  async function adminCloseWindow(admin, body) {
    const lectureId = validId(body.lectureId, 'lectureId');
    const reason = readReason(body);
    const t = now();
    const ref = db.collection(WINDOWS).doc(lectureId);
    let courseId = null;
    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, 'window_not_set', 'No window has been set for this lecture.');
      const w = snap.data();
      courseId = w.courseId || null;
      if (data.windowState(w, t) === 'closed') return 'already_closed'; // idempotent: a closed window is never touched again
      tx.update(ref, { closedAtMs: t, closesAtMs: Math.min(w.closesAtMs, t), setBy: admin.uid, setAtMs: t });
      return 'closed';
    });
    if (outcome === 'closed') await audit('engagement_window_closed', null, courseId, { by: admin.uid, lectureId, reason });
    return windowPublic(await readWindow(lectureId), now());
  }

  /** Ends every session still active in a closed window, using the counters last saved. Idempotent; returns how many remain. */
  async function finalizeWindow(lectureId, win) {
    const closedAt = data.windowClosedAt(win);
    const snap = await db.collection(COLLECTION).where('lectureId', '==', lectureId).where('status', '==', 'active').get();
    let budget = data.MAX_DELETES_PER_RUN;
    let remaining = 0;
    for (const d of snap.docs) {
      if (budget <= 0) { remaining += 1; continue; }
      budget -= 1;
      const ref = db.collection(COLLECTION).doc(d.id);
      const ended = await db.runTransaction(async (tx) => {
        const cur = await tx.get(ref);
        if (!cur.exists || cur.data().status !== 'active') return null;
        const s = cur.data();
        tx.update(ref, { status: 'ended', endedAtMs: Math.max(s.startedAtMs, Math.min(now(), closedAt)), endReason: 'window_closed' });
        return s;
      });
      if (ended) await audit('tracking_ended', ended.uid, ended.courseId, { sessionId: d.id, reasonCode: 'window_closed' });
    }
    return remaining;
  }

  // ---------- admin aggregate report: ONE frozen snapshot per lecture, only after the window closed ----------

  const roundPct = (b) => (b && typeof b.percent === 'number' ? { ...b, percent: Math.round(b.percent) } : b);

  async function buildSnapshot(lectureId, win, t) {
    const snap = await db.collection(COLLECTION).where('lectureId', '==', lectureId).where('status', '==', 'ended').limit(MAX_SNAPSHOT_SESSIONS + 1).get();
    if (snap.docs.length > MAX_SNAPSHOT_SESSIONS) throw new HttpError(413, 'snapshot_too_large', 'Too many sessions to summarise safely.');
    const erasing = new Set((await db.collection(ERASURES).get()).docs.map((d) => d.id));
    const byStudent = new Map();
    snap.docs.forEach((d) => {
      const s = d.data();
      if (!byStudent.has(s.uid)) byStudent.set(s.uid, []);
      byStudent.get(s.uid).push(s);
    });
    const counted = [];
    for (const [uid, list] of byStudent) {
      if (erasing.has(uid)) continue;
      const c = await db.collection(CONSENTS).doc(consentId(uid, list[0].courseId || win.courseId)).get();
      if (!c.exists || c.data().status === 'revoked' || c.data().erasurePending === true) continue; // a withdrawn student's data is never pooled
      if (list.some((s) => sum(s.counters || {}, STATE_KEYS) >= data.MIN_PARTICIPATION_MS)) counted.push(...list);
    }
    const students = new Set(counted.map((s) => s.uid)).size;
    if (students < data.MIN_STUDENTS) return null;
    const pooled = { ...zeros() };
    counted.forEach((s) => Object.keys(pooled).forEach((k) => { pooled[k] += (s.counters || {})[k] || 0; }));
    const r = buildReport({ counters: pooled, lectureId, courseId: win.courseId || null, status: 'summary', startedAtMs: 0 });
    return {
      schemaVersion: 1,
      lectureId,
      courseId: win.courseId || null,
      distinctStudents: students,
      windowClosedAtMs: data.windowClosedAt(win),
      computedAtMs: t,
      estimatorVersion: ESTIMATOR_VERSION,
      percentBasis: r.percentBasis,
      trackedSeconds: r.trackedSeconds,
      facePresent: roundPct(r.facePresent),
      faceAbsent: roundPct(r.faceAbsent),
      screenFacing: roundPct(r.screenFacing),
      lookingAway: roundPct(r.lookingAway),
      unknown: roundPct(r.unknown),
      multipleFaces: roundPct(r.multipleFaces),
      pausedSeconds: r.pausedSeconds,
      interruptedSeconds: r.interruptedSeconds,
      interruptions: r.interruptions,
      trackingUptimePercent: typeof r.trackingUptimePercent === 'number' ? Math.round(r.trackingUptimePercent) : r.trackingUptimePercent,
      participationNote: PARTICIPATION_NOTE,
      disclaimer: DISCLAIMER,
      limitations: LIMITATIONS,
    };
  }

  const unavailable = () => new HttpError(409, 'report_unavailable', 'This report is temporarily unavailable.');

  /**
   * Every course the pending-erasure check must cover for this lecture. The window record is only ONE source: the lecture's
   * own course (if it still resolves) and the course recorded on each stored session are added, so a damaged or outdated
   * window record cannot make the check look at the wrong course or at none.
   */
  async function reportCourseIds(adminUid, lectureId, win) {
    const ids = new Set();
    if (win && typeof win.courseId === 'string') ids.add(win.courseId);
    try {
      const ctx = await loadLectureContext(db, adminUid, lectureId, { withBatches: false });
      if (ctx && typeof ctx.classId === 'string') ids.add(ctx.classId);
    } catch (err) { /* the lecture may be gone or unpublished: the other sources still count */ }
    const some = await db.collection(COLLECTION).where('lectureId', '==', lectureId).limit(MAX_SNAPSHOT_SESSIONS + 1).get();
    some.docs.forEach((d) => { const c = d.data().courseId; if (typeof c === 'string') ids.add(c); });
    return [...ids];
  }

  async function adminReports(admin, body) {
    const lectureId = validId(body.lectureId, 'lectureId');
    const reason = readReason(body);
    if (!within(reportLog, `${admin.uid}:${lectureId}`, MAX_REPORT_VIEWS_PER_MINUTE, 60000)) throw new HttpError(429, 'rate_limited', 'Too many report requests. Please wait a moment.', { 'Retry-After': '30' });
    const win = await readWindow(lectureId);
    const state = data.windowState(win, now());
    if (state === 'none') throw new HttpError(404, 'window_not_set', 'No window has been set for this lecture, so there is no report.');
    if (state === 'open') throw new HttpError(409, 'window_open', 'The window for this lecture is still open. A report is available only after it closes.');
    const courseId = win.courseId || null;
    const courseIds = await reportCourseIds(admin.uid, lectureId, win);
    // The erasure epoch is read BEFORE anything else. Every erasure run raises it before it deletes anything, and a snapshot is
    // stored only inside a transaction that re-reads it, so a snapshot built while an erasure started is discarded, never stored.
    const epoch0 = await data.readEpoch(db);
    if (await data.erasureInProgress(db, courseIds)) throw unavailable(); // never serve a snapshot while a deletion is unfinished
    if ((await finalizeWindow(lectureId, win)) > 0) throw new HttpError(409, 'finalizing', 'The window is still being closed. Please try again in a moment.');
    const ref = db.collection(SNAPSHOTS).doc(lectureId);
    const epochRef = db.collection(data.META).doc(data.EPOCH_ID);
    let snapshot = null;
    let created = false;
    const existing = await ref.get();
    if (existing.exists) snapshot = existing.data();
    else {
      const built = await buildSnapshot(lectureId, win, now());
      if (built) {
        await db.runTransaction(async (tx) => {
          const e = await tx.get(epochRef);
          const n = e.exists && Number.isInteger(e.data().n) ? e.data().n : 0;
          if (n !== epoch0) throw unavailable(); // an erasure began while this was being built: discard it, store nothing
          const cur = await tx.get(ref);
          if (cur.exists) { snapshot = cur.data(); created = false; return; } // another admin froze it first: the first one wins
          tx.create(ref, built);
          snapshot = built;
          created = true;
        });
      }
    }
    // A deletion may have started while this ran (epoch raised, or a pending marker). Then drop what this call created and serve nothing.
    if ((await data.readEpoch(db)) !== epoch0 || (await data.erasureInProgress(db, courseIds))) {
      if (created) await ref.delete();
      throw unavailable();
    }
    // Looking at other people's tracking data is itself recorded, BEFORE anything is returned: if the event cannot be
    // written, no data leaves.
    await audit('engagement_report_viewed', null, courseId, { by: admin.uid, lectureId, reason, resultType: snapshot ? 'snapshot' : 'too_few_students' });
    if (!snapshot) return { ok: true, available: false, reason: 'too_few_students', minStudents: data.MIN_STUDENTS };
    const { courseId: omit, computedAtMs, ...publicSnapshot } = snapshot; // no identifiers of any kind
    return { ok: true, available: true, lectureId, snapshot: publicSnapshot };
  }

  // ---------- "Delete camera-tracking data" (camera-engagement data ONLY) ----------

  const ERASE_SCOPE = 'camera_tracking_data_only';

  // The completion event is created INSIDE the transaction that clears the pending marker (see engagementData.js), so "deleted"
  // and its audit record exist together or not at all. If that transaction fails the erasure stays pending although the data is
  // already gone; the next retry (student, admin or my_reports) finishes it and writes the record. Nothing says "deleted" until then.
  const erasedEvent = (extra) => (counts) => ({
    id: randomId(),
    doc: { type: 'engagement_erased', uid: null, courseId: null, atMs: now(), policyVersion: POLICY_VERSION, ...extra, sessions: counts.sessions, pointers: counts.pointers, snapshots: counts.snapshots, auditRedacted: counts.auditRedacted, complete: true },
  });

  async function finishErasure(result, extra) {
    if (!result.complete) {
      try { await audit('engagement_erasure_incomplete', null, null, { ...extra, complete: false }); } catch (err) { /* the retry will try again */ }
    }
    return {
      ok: true,
      scope: ERASE_SCOPE,
      engagementData: result.complete ? 'deleted' : 'pending',
      message: result.complete
        ? 'Your camera-tracking data was deleted. Consent records, guardian evidence, lecture watch time and your account are not part of this and were not deleted.'
        : 'Deleting your camera-tracking data has started but is not finished yet. Nothing is shown to anyone in the meantime, and it will be retried.',
    };
  }

  async function deleteMyReports(user) {
    if (!within(eraseLog, user.uid, MAX_ERASE_PER_MINUTE, 60000)) throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait a moment.', { 'Retry-After': '30' });
    await data.beginFullErasure(db, { uid: user.uid, now: now() });
    const result = await data.runFullErasure(db, { uid: user.uid, audit: erasedEvent({}) });
    return finishErasure(result, {});
  }

  async function adminEraseStudent(admin, body) {
    const targetUid = validId(body.targetUid, 'targetUid');
    const evidenceRef = validId(body.evidenceRef, 'evidenceRef');
    const reason = readReason(body);
    await data.beginFullErasure(db, { uid: targetUid, now: now() });
    const result = await data.runFullErasure(db, { uid: targetUid, audit: erasedEvent({ by: admin.uid, reason, evidenceRef }) });
    return finishErasure(result, { by: admin.uid, reason, evidenceRef }); // the audit event names the admin, never the student
  }

  /** Admin: retry every unfinished erasure. Each is independent; a failure never stops the others. Counts only. */
  async function adminRetryErasures(admin) {
    let found = 0;
    let completed = 0;
    const courseLevel = await db.collection(CONSENTS).where('erasurePending', '==', true).get();
    for (const d of courseLevel.docs) {
      found += 1;
      const c = d.data();
      try {
        const r = await data.runCourseErasure(db, { uid: c.uid, courseId: c.courseId, consentDocId: d.id, now: now(), audit: erasedEvent({ by: admin.uid }) });
        if (r.complete) completed += 1;
      } catch (err) { /* counted as still pending */ }
    }
    const full = await db.collection(ERASURES).get();
    for (const d of full.docs) {
      found += 1;
      try {
        const r = await data.runFullErasure(db, { uid: d.id, audit: erasedEvent({ by: admin.uid }) });
        if (r.complete) completed += 1;
      } catch (err) { /* counted as still pending */ }
    }
    await audit('engagement_erasure_retry', null, null, { by: admin.uid, found, completed, stillPending: found - completed });
    return { ok: true, found, completed, stillPending: found - completed };
  }

  return async function engagementHandler(req, res) {
    try {
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' }, { Allow: 'POST' });
      await appCheck(req, 'engagement');
      let body = req.body;
      if (Buffer.isBuffer(body)) body = body.toString('utf8');
      let parseError = null;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { parseError = 'Request body must be valid JSON.'; }
      }
      const isAdmin = !parseError && body && typeof body === 'object' && ADMIN_ACTIONS.includes(body.action);
      const user = isAdmin ? await requireAdmin(req, verifyAdminToken) : await authenticate(req, verifyIdToken, 'lecture tracking');
      if (!within(callLog, user.uid, MAX_CALLS_PER_MINUTE, 60000)) throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait a moment.', { 'Retry-After': '30' });
      if (parseError) throw bad(parseError);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object.');
      switch (body.action) {
        case 'start': return send(res, 200, await start(user, body));
        case 'save': return send(res, 200, await update(user, body, false));
        case 'end': return send(res, 200, await update(user, body, true));
        case 'report': return send(res, 200, await report(user, body));
        case 'my_reports': return send(res, 200, await myReports(user));
        case 'delete_my_reports': return send(res, 200, await deleteMyReports(user));
        case 'admin_reports': return send(res, 200, await adminReports(user, body));
        case 'admin_window': return send(res, 200, await adminWindow(user, body));
        case 'admin_set_window': return send(res, 200, await adminSetWindow(user, body));
        case 'admin_close_window': return send(res, 200, await adminCloseWindow(user, body));
        case 'admin_erase_student_engagement': return send(res, 200, await adminEraseStudent(user, body));
        case 'admin_retry_erasures': return send(res, 200, await adminRetryErasures(user));
        default: throw bad('Unknown action.');
      }
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message, code: err.code, ...(err.reasons ? { reasons: err.reasons } : {}) }, err.headers);
      console.error('[engagement] unexpected error:', (err && (err.code || err.name)) || 'unknown'); // never the message: it can contain document paths with student ids
      return send(res, 500, { error: 'Something went wrong. Please try again.', code: 'internal_error' });
    }
  };
}

module.exports = { createEngagementHandler, buildReport, parseDuration, readEngagement, COLLECTION, DISCLAIMER, ESTIMATOR_VERSION, STATE_KEYS, MAX_INTERVALS, ADMIN_ACTIONS, STUDENT_ACTIONS };
