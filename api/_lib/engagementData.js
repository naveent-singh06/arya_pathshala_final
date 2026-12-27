'use strict';

// Shared rules for camera-tracking DATA: collection names, the lecture "window", and erasure.
// It sits in its own file because both consent.js (withdrawal) and engagement.js (sessions, reports) need it, and
// engagement.js already requires consent.js. A file whose name starts with "_lib/" is not a Vercel function.
//
// What "erasure" means here (and ONLY this):
//   deleted:  the student's engagement sessions, their "active session" pointers, and the lecture snapshots that could
//             contain their data;
//   redacted: uid, sessionId and courseId on tracking_started / tracking_ended audit events (time coarsened to the UTC day),
//             and the student reference on audit-VIEWING events;
//   NOT touched: consent records and their audit events (kept pending legal review), guardian evidence references,
//             lectureSessions (watch time), the Firebase Auth account, anything else.
// Nothing here is automatic or scheduled, and nothing here sets a retention period or an expiry.

const crypto = require('node:crypto');

const SESSIONS = 'engagementSessions';
const POINTERS = 'activeEngagement';
const WINDOWS = 'engagementWindows';
const SNAPSHOTS = 'engagementSnapshots';
const ERASURES = 'engagementErasures';
const META = 'engagementMeta'; // server only: { erasureEpoch: { n } }
const EPOCH_ID = 'erasureEpoch';
const CONSENTS = 'consents';
const AUDIT = 'auditEvents';

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_STUDENTS = 5; // an aggregate is shown only for at least this many DISTINCT students (a policy choice for counsel to confirm)
const MIN_PARTICIPATION_MS = 60 * 1000; // a technical participation threshold only: NOT a measure of attention or learning
// A typo guard for the admin's closing time, NOT a default and NOT a duration: a window never closes on its own unless an
// admin explicitly set a time, and nothing suggests or pre-fills one.
const MAX_WINDOW_AHEAD_DAYS = 400;
const MAX_WINDOW_AHEAD_MS = MAX_WINDOW_AHEAD_DAYS * DAY_MS;
const MAX_DELETES_PER_RUN = 2000;
const TRACKING_EVENT_TYPES = ['tracking_started', 'tracking_ended'];
const VIEW_EVENT_TYPES = ['audit_log_viewed', 'consent_list_viewed'];

const dayFloor = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? Math.floor(ms / DAY_MS) * DAY_MS : null);
const pointerId = (uid, lectureId) => crypto.createHash('sha256').update(`${uid}:${lectureId}`).digest('hex');

/** 'none' (no window: nothing is tracked and no report exists), 'open', or 'closed'. A damaged record counts as closed. */
function windowState(win, now) {
  if (!win || typeof win !== 'object') return 'none';
  if (typeof win.closedAtMs === 'number') return 'closed';
  if (!(typeof win.closesAtMs === 'number' && Number.isFinite(win.closesAtMs))) return 'closed';
  return now >= win.closesAtMs ? 'closed' : 'open';
}
const windowClosedAt = (win) => (typeof win.closedAtMs === 'number' ? win.closedAtMs : win.closesAtMs);

/**
 * The erasure epoch: a counter that only ever goes up. EVERY erasure run raises it BEFORE it deletes anything. A snapshot is
 * created only if the epoch is unchanged since the report request began, so an erasure that starts while a snapshot is being
 * built makes that snapshot be discarded. (The order that makes this sound: an erasure first marks itself pending, then
 * raises the epoch, then deletes snapshots and data.)
 */
async function readEpoch(db) {
  const snap = await db.collection(META).doc(EPOCH_ID).get();
  return snap.exists && Number.isInteger(snap.data().n) ? snap.data().n : 0;
}
async function bumpEpoch(db) {
  const ref = db.collection(META).doc(EPOCH_ID);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const n = snap.exists && Number.isInteger(snap.data().n) ? snap.data().n : 0;
    tx.set(ref, { n: n + 1 });
  });
}

/**
 * True while any erasure that could affect these courses is unfinished. While it is true NO snapshot is served or created,
 * so an aggregate that may still contain a withdrawn student's data is never shown. `courseIds` is a course id or a list of
 * them. If NO course id can be determined the answer is "yes, in progress": it fails closed rather than checking nothing.
 */
async function erasureInProgress(db, courseIds) {
  const ids = [...new Set((Array.isArray(courseIds) ? courseIds : [courseIds]).filter((c) => typeof c === 'string' && c.length > 0))];
  if (ids.length === 0) return true;
  const full = await db.collection(ERASURES).get();
  if (full.docs.length > 0) return true;
  for (const courseId of ids) {
    const course = await db.collection(CONSENTS).where('courseId', '==', courseId).where('erasurePending', '==', true).get();
    if (course.docs.length > 0) return true;
  }
  return false;
}

const redactTracking = (e) => ({ ...e, uid: null, sessionId: null, courseId: null, atMs: dayFloor(e.atMs), erased: true });
const redactView = (e) => ({ ...e, targetUid: null, courseId: null, atMs: dayFloor(e.atMs), erased: true });

/**
 * Deletes one student's camera-tracking data (all courses when courseId is null). Steps run in a fixed order and never
 * rely on remembered state, so a retry after a partial failure simply finds what is left:
 *   1 find sessions  2 delete the affected snapshots FIRST  3 delete sessions  4 delete pointers  5 redact audit  6 verify.
 * It never throws. { complete: true } only when step 6 finds nothing left.
 */
async function eraseStudentData(db, { uid, courseId = null }) {
  const counts = { sessions: 0, pointers: 0, snapshots: 0, auditRedacted: 0 };
  let step = 'start';
  const inScope = (c) => courseId === null || c === courseId;
  try {
    step = 'bump_epoch';
    await bumpEpoch(db); // first of all: any snapshot being built right now is now stale
    step = 'find_sessions';
    const found = await db.collection(SESSIONS).where('uid', '==', uid).get();
    const sessions = found.docs.filter((d) => inScope(d.data().courseId));
    const lectureIds = [...new Set(sessions.map((d) => d.data().lectureId).filter((x) => typeof x === 'string'))];

    step = 'delete_snapshots';
    for (const lectureId of lectureIds) {
      const ref = db.collection(SNAPSHOTS).doc(lectureId);
      if ((await ref.get()).exists) {
        await ref.delete();
        counts.snapshots += 1;
      }
    }

    step = 'delete_sessions';
    let budget = MAX_DELETES_PER_RUN;
    for (const d of sessions) {
      if (budget <= 0) break;
      await db.collection(SESSIONS).doc(d.id).delete();
      counts.sessions += 1;
      budget -= 1;
    }

    step = 'delete_pointers';
    const pointers = await db.collection(POINTERS).where('uid', '==', uid).get();
    for (const d of pointers.docs) {
      if (!inScope(d.data().courseId)) continue;
      await db.collection(POINTERS).doc(d.id).delete();
      counts.pointers += 1;
    }

    step = 'redact_audit';
    const events = await db.collection(AUDIT).where('uid', '==', uid).get();
    for (const d of events.docs) {
      const e = d.data();
      if (!TRACKING_EVENT_TYPES.includes(e.type) || !inScope(e.courseId)) continue;
      await db.collection(AUDIT).doc(d.id).set(redactTracking(e));
      counts.auditRedacted += 1;
    }
    const views = await db.collection(AUDIT).where('targetUid', '==', uid).get();
    for (const d of views.docs) {
      const e = d.data();
      if (!VIEW_EVENT_TYPES.includes(e.type) || !inScope(e.courseId)) continue;
      await db.collection(AUDIT).doc(d.id).set(redactView(e));
      counts.auditRedacted += 1;
    }

    step = 'verify';
    const leftSessions = (await db.collection(SESSIONS).where('uid', '==', uid).get()).docs.filter((d) => inScope(d.data().courseId));
    const leftPointers = (await db.collection(POINTERS).where('uid', '==', uid).get()).docs.filter((d) => inScope(d.data().courseId));
    const leftEvents = (await db.collection(AUDIT).where('uid', '==', uid).get()).docs.filter((d) => TRACKING_EVENT_TYPES.includes(d.data().type) && inScope(d.data().courseId));
    const leftViews = (await db.collection(AUDIT).where('targetUid', '==', uid).get()).docs.filter((d) => VIEW_EVENT_TYPES.includes(d.data().type) && inScope(d.data().courseId));
    let leftSnapshots = 0;
    for (const lectureId of lectureIds) if ((await db.collection(SNAPSHOTS).doc(lectureId).get()).exists) leftSnapshots += 1;
    const left = leftSessions.length + leftPointers.length + leftEvents.length + leftViews.length + leftSnapshots;
    return left === 0 ? { complete: true, counts } : { complete: false, step: 'verify', counts };
  } catch (err) {
    return { complete: false, step, counts }; // the caller keeps "pending"; nothing is reported as deleted
  }
}

/**
 * Marks a course erasure finished, but only after eraseStudentData verified it. ONE transaction clears the flag (only the
 * flag fields, never a copy of the whole record, so a concurrent consent or guardian change is never overwritten) and writes
 * the completion audit event. If either fails the erasure stays pending and is retried: "deleted" is never reported without
 * its audit record.
 */
async function finishCourseErasure(db, { consentDocId, now, audit }) {
  const ref = db.collection(CONSENTS).doc(consentDocId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().erasurePending !== true) return;
    tx.update(ref, { erasurePending: false, erasedAtMs: now });
    if (audit) { const a = audit(); tx.create(db.collection(AUDIT).doc(a.id), a.doc); }
  });
}

/** Course-scoped erasure (consent withdrawal, guardian withdrawal). Returns { complete, counts }. `audit(counts)` builds the completion event. */
async function runCourseErasure(db, { uid, courseId, consentDocId, now, audit }) {
  const r = await eraseStudentData(db, { uid, courseId });
  if (!r.complete) return r;
  try {
    await finishCourseErasure(db, { consentDocId, now, audit: audit ? () => audit(r.counts) : null });
  } catch (err) {
    return { complete: false, step: 'clear_flag', counts: r.counts };
  }
  return r;
}

/** Records that an all-courses erasure is pending (idempotent). While it exists no snapshot is served or created. */
async function beginFullErasure(db, { uid, now }) {
  const ref = db.collection(ERASURES).doc(uid);
  if ((await ref.get()).exists) return;
  await ref.set({ requestedAtMs: now });
}

/** All-courses erasure. The pending record is removed (in the same transaction as the completion audit) only when verification found nothing left. */
async function runFullErasure(db, { uid, audit }) {
  const r = await eraseStudentData(db, { uid, courseId: null });
  if (!r.complete) return r;
  try {
    const ref = db.collection(ERASURES).doc(uid);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      tx.delete(ref);
      if (audit) { const a = audit(r.counts); tx.create(db.collection(AUDIT).doc(a.id), a.doc); }
    });
  } catch (err) {
    return { complete: false, step: 'clear_flag', counts: r.counts };
  }
  return r;
}

module.exports = {
  SESSIONS, POINTERS, WINDOWS, SNAPSHOTS, ERASURES, CONSENTS, AUDIT, META, EPOCH_ID,
  DAY_MS, MIN_STUDENTS, MIN_PARTICIPATION_MS, MAX_WINDOW_AHEAD_DAYS, MAX_WINDOW_AHEAD_MS, MAX_DELETES_PER_RUN,
  TRACKING_EVENT_TYPES, VIEW_EVENT_TYPES,
  dayFloor, pointerId, windowState, windowClosedAt, erasureInProgress, readEpoch, bumpEpoch,
  eraseStudentData, runCourseErasure, finishCourseErasure, beginFullErasure, runFullErasure,
};
