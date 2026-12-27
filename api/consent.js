'use strict';

// POST /api/consent - { action: 'eligibility' | 'record' | 'revoke', ... } for a signed-in student.
// Records consent and answers "may tracking run?". It never starts a camera. All logic: _lib/consent.js.
// Firestore is written only from here (Admin SDK); the browser has no write access (see firestore.rules).

const { createConsentHandler } = require('./_lib/consent');
const admin = require('./_lib/firebaseAdmin');
const { createAppCheckGuard } = require('./_lib/appCheck');

const lazyDb = {
  collection: (name) => admin.getDb().collection(name),
  runTransaction: (fn) => admin.getDb().runTransaction(fn), // erasure bookkeeping is transactional
};

module.exports = createConsentHandler({
  appCheck: createAppCheckGuard({ verifyToken: (t) => admin.getAppCheckAdmin().verifyToken(t) }),
  verifyIdToken: (token) => admin.getAuthAdmin().verifyIdToken(token),
  // Admin actions also reject a revoked or disabled session (checkRevoked), so a removed admin loses access at once.
  verifyAdminToken: (token) => admin.getAuthAdmin().verifyIdToken(token, true),
  // Used to confirm a student account really exists (and is enabled) before paid access is granted to it.
  lookupUser: (uid) => admin.getAuthAdmin().getUser(uid),
  db: lazyDb,
});
