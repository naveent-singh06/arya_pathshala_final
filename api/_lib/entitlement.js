'use strict';

// Paid face-tracker access, decided ONLY from a server-written record.
//
// Why this exists: `users/{uid}/enrollments/{batchId}` is written by the student's own browser (anyone may join any published
// batch), and the repository has no payment system, so neither says "this student paid". An entitlement is written only by
// /api/consent on behalf of a signed-in ADMIN (Admin SDK; the browser has no access, see firestore.rules default deny).
// It carries an expiry and can be revoked; it is re-read on every protected request, so expiry or revocation takes effect at once.
// This does NOT process payments and does not look at any payment data. It records an admin's decision.
//
// Launch scope is NEET only. Class 9 and Class 10 are a later phase: an entitlement for them cannot be granted.

const ENTITLEMENTS = 'entitlements';
const ERASURES = 'entitlementErasures'; // one small record per processed deletion request, keyed by its evidence reference
const MAX_ATOMIC_DOCS = 400; // an erasure is ONE transaction; Firestore allows 500 writes, so a bigger one is refused rather than split
const SETTINGS = 'faceTrackerSettings'; // server-only; holds the one designated demo lecture
const FACE_TRACKER_COURSES = ['neet'];
const MAX_ENTITLEMENT_DAYS = 400;
const DAY_MS = 24 * 60 * 60 * 1000;

// Audit event types that name a student's paid-access record. When that student's account deletion is verified, their copies are
// reduced to the minimum worth keeping: what kind of event, which course, which ADMIN acted, the day it happened and the policy
// version. The student's uid, the free-text reason, the exact expiry and the day count are removed. The events then follow
// RETENTION_AUDIT_DAYS like every other audit event.
const ENTITLEMENT_AUDIT_TYPES = ['entitlement_granted', 'entitlement_revoked'];
const dayFloor = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? Math.floor(ms / DAY_MS) * DAY_MS : null);
const redactEntitlementEvent = (e) => {
  const { uid, reason, days, expiresAtMs, ...kept } = e; // eslint-disable-line no-unused-vars
  return { ...kept, uid: null, atMs: dayFloor(e.atMs), erased: true };
};

const entitlementId = (uid, courseId) => `${uid}_${courseId}`;

/** True only for an active, unexpired record that names exactly this student and course. Anything else is false. */
function isActiveEntitlement(doc, uid, courseId, now = Date.now()) {
  return !!doc
    && typeof doc === 'object'
    && doc.uid === uid
    && doc.courseId === courseId
    && doc.status === 'active'
    && typeof doc.expiresAtMs === 'number'
    && doc.expiresAtMs > now;
}

async function readEntitlement(db, uid, courseId) {
  const snap = await db.collection(ENTITLEMENTS).doc(entitlementId(uid, courseId)).get();
  return snap.exists ? snap.data() : null;
}

module.exports = { ERASURES, MAX_ATOMIC_DOCS, ENTITLEMENT_AUDIT_TYPES, redactEntitlementEvent, ENTITLEMENTS, SETTINGS, FACE_TRACKER_COURSES, MAX_ENTITLEMENT_DAYS, DAY_MS, entitlementId, isActiveEntitlement, readEntitlement };
