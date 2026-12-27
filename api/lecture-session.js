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
  verifyAdminToken: (token) => admin.getAuthAdmin().verifyIdToken(token, true), // also rejects a revoked admin session
  // Display names for the admin progress report only. Email and phone are deliberately NOT returned; nothing is stored by this API.
  lookupUsers: async (uids) => {
    const map = new Map();
    for (let i = 0; i < uids.length; i += 100) {
      const res = await admin.getAuthAdmin().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
      res.users.forEach((u) => map.set(u.uid, { name: u.displayName || '' }));
    }
    return map;
  },
  db: lazyDb,
});
