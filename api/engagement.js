'use strict';

// POST /api/engagement - { action, ... } with one of these 12 actions (the source of truth is STUDENT_ACTIONS / ADMIN_ACTIONS
// in _lib/engagement.js; a test keeps this list in sync):
//   student: start | save | end | report | my_reports | delete_my_reports
//   admin:   admin_reports | admin_window | admin_set_window | admin_close_window | admin_erase_student_engagement | admin_retry_erasures
// Camera-based presence/attention ESTIMATES for monitored lectures. Receives time counters only; never an image.
// Off unless the server env FACE_TRACKER_ENGAGEMENT_ENABLED is exactly "true", AND the consent/eligibility rules pass
// (they refuse everyone today). All logic: _lib/engagement.js.

const { createEngagementHandler } = require('./_lib/engagement');
const admin = require('./_lib/firebaseAdmin');
const { createAppCheckGuard } = require('./_lib/appCheck');

const lazyDb = {
  collection: (name) => admin.getDb().collection(name),
  runTransaction: (fn) => admin.getDb().runTransaction(fn),
};

module.exports = createEngagementHandler({
  appCheck: createAppCheckGuard({ verifyToken: (t) => admin.getAppCheckAdmin().verifyToken(t) }),
  verifyIdToken: (token) => admin.getAuthAdmin().verifyIdToken(token),
  verifyAdminToken: (token) => admin.getAuthAdmin().verifyIdToken(token, true), // also rejects a revoked admin session
  db: lazyDb,
});
