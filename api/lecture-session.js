'use strict';

// POST /api/lecture-session - { action: 'start' | 'save' | 'end', ... } for a signed-in student.
// All checks live in _lib/lectureSession.js. Firestore is written only from here (Admin SDK);
// the browser has no write access to lectureSessions (see firestore.rules).

const { createLectureSessionHandler } = require('./_lib/lectureSession');
const admin = require('./_lib/firebaseAdmin');
const { createAppCheckGuard } = require('./_lib/appCheck');

const lazyDb = {
  collection: (name) => admin.getDb().collection(name),
  runTransaction: (fn) => admin.getDb().runTransaction(fn),
};

module.exports = createLectureSessionHandler({
  appCheck: createAppCheckGuard({ verifyToken: (t) => admin.getAppCheckAdmin().verifyToken(t) }),
  verifyIdToken: (token) => admin.getAuthAdmin().verifyIdToken(token),
  db: lazyDb,
});
