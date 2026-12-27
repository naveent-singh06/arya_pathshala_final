// Emulator ONLY. Dedicated demo project; no Google/Firebase credentials required or read.
const admin = require('firebase-admin');
const { build } = require('./demo-content');
const PROJECT = 'demo-arya-local';
const PASSWORD = 'LocalDemo123!';
async function main() {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
      process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080') {
    throw new Error('Run only with the two localhost Firebase emulator variables specified in docs/LOCAL_DEVELOPMENT.md.');
  }
  const app = admin.initializeApp({ projectId: PROJECT });
  const auth = admin.auth(app);
  for (const [email, adminClaim] of [['admin@arya.test', true], ['student@arya.test', false]]) {
    let user;
    try { user = await auth.getUserByEmail(email); }
    catch (e) { if (e.code !== 'auth/user-not-found') throw e; user = await auth.createUser({ email, password: PASSWORD, displayName: adminClaim ? 'Local Test Admin' : 'Local Test Student' }); }
    await auth.setCustomUserClaims(user.uid, adminClaim ? { admin: true } : {});
  }
  const db = admin.firestore(app);
  const docs = build();
  const neet = docs.find((d) => d.collection === 'batches' && d.data.classId === 'neet');
  if (neet) {
    neet.data.name = 'NEET Topic-wise (Demo)';
    neet.data.catalogKey = 'neet-topic-wise';
    for (const [key, name] of [['neet-pyq-series','NEET PYQ Series (Demo)'], ['neet-practice','NEET Chapter-wise Practice (Demo)']]) {
      docs.push({ collection: 'batches', id: 'emulator-' + key, data: { ...neet.data, name, catalogKey: key } });
    }
  }
  const batch = db.batch();
  docs.forEach((d) => batch.set(db.collection(d.collection).doc(d.id), { ...d.data, createdBy: 'local-test', createdAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }));
  await batch.commit();
  console.log('Local emulator data seeded. Demo login: admin@arya.test or student@arya.test, password LocalDemo123! (local-only test accounts).');
  await app.delete();
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
