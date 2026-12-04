'use strict';

// Extra rules tests (added for the emulator run). They only ADD coverage; no existing assertion was changed.
//   1. The catch-all (`match /{document=**}`) denies every read and write to a collection the rules do not list, for
//      signed-out visitors, ordinary students AND admins.
//   2. An admin cannot write auditEvents from a browser (create, update or delete); the audited server API is the only writer.
// Run with `npm run test:rules` (needs the emulator) or through .github/workflows/rules-test.yml.

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs } = require('firebase/firestore');

let env;
const admin = () => env.authenticatedContext('admin1', { admin: true }).firestore();
const alice = () => env.authenticatedContext('alice').firestore();
const anon = () => env.unauthenticatedContext().firestore();

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-arya-rules',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
test.after(async () => env && env.cleanup());
test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'someUnlistedCollection', 'x1'), { a: 1 });
    await setDoc(doc(db, 'auditEvents', 'e1'), { type: 'age_verified', uid: 'alice', by: 'admin1', atMs: 1 });
  });
});

test('catch-all: signed-out visitors, students and admins cannot read, list, create, update or delete an unlisted collection', async () => {
  for (const db of [anon(), alice(), admin()]) {
    await assertFails(getDoc(doc(db, 'someUnlistedCollection', 'x1')));
    await assertFails(getDocs(collection(db, 'someUnlistedCollection')));
    await assertFails(setDoc(doc(db, 'someUnlistedCollection', 'new'), { a: 1 }));
    await assertFails(updateDoc(doc(db, 'someUnlistedCollection', 'x1'), { a: 2 }));
    await assertFails(deleteDoc(doc(db, 'someUnlistedCollection', 'x1')));
  }
});

test('catch-all: a nested unlisted path is denied too, admin included', async () => {
  for (const db of [anon(), alice(), admin()]) {
    await assertFails(getDoc(doc(db, 'someUnlistedCollection', 'x1', 'child', 'c1')));
    await assertFails(setDoc(doc(db, 'someUnlistedCollection', 'x1', 'child', 'c1'), { a: 1 }));
  }
});

test('auditEvents: an admin cannot create, update or delete an audit event directly (and neither can a student or a visitor)', async () => {
  for (const db of [admin(), alice(), anon()]) {
    await assertFails(setDoc(doc(db, 'auditEvents', 'forged'), { type: 'age_verified', uid: 'alice', by: 'admin1', atMs: 2 }));
    await assertFails(updateDoc(doc(db, 'auditEvents', 'e1'), { type: 'forged' }));
    await assertFails(deleteDoc(doc(db, 'auditEvents', 'e1')));
  }
});

test('auditEvents: the admin cannot list the collection directly either', async () => {
  await assertFails(getDocs(collection(admin(), 'auditEvents')));
});
