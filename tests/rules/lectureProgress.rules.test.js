'use strict';

// lectureProgress/{uid_lectureId}: verified watch coverage, completion and resume position.
// Written ONLY by the server (Admin SDK bypasses rules). A student may read their own document; nobody can write it
// from a browser (a student, an admin or a visitor), and nobody can read someone else's. Admins read through the API.

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where } = require('firebase/firestore');

let env;
const admin = () => env.authenticatedContext('admin1', { admin: true }).firestore();
const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const anon = () => env.unauthenticatedContext().firestore();

const progress = (uid) => ({ uid, lectureId: 'L1', courseId: 'c1', percent: 95, completed: true, coveredSeconds: 570, durationSeconds: 600, watchedSecondsTotal: 580 });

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
    await setDoc(doc(ctx.firestore(), 'lectureProgress', 'alice_L1'), progress('alice'));
    await setDoc(doc(ctx.firestore(), 'lectureProgress', 'bob_L1'), progress('bob'));
  });
});

test('lectureProgress: a student reads only their own progress', async () => {
  await assertSucceeds(getDoc(doc(alice(), 'lectureProgress', 'alice_L1')));
  await assertFails(getDoc(doc(alice(), 'lectureProgress', 'bob_L1')));
  await assertFails(getDoc(doc(anon(), 'lectureProgress', 'alice_L1')));
});

test('lectureProgress: listing is limited to the signed-in student\'s own documents', async () => {
  await assertSucceeds(getDocs(query(collection(alice(), 'lectureProgress'), where('uid', '==', 'alice'))));
  await assertFails(getDocs(collection(alice(), 'lectureProgress')));
  await assertFails(getDocs(query(collection(alice(), 'lectureProgress'), where('uid', '==', 'bob'))));
});

test('lectureProgress: an admin has no direct browser read (admins use the role-checked API)', async () => {
  await assertFails(getDoc(doc(admin(), 'lectureProgress', 'alice_L1')));
});

test('lectureProgress: nobody can create, change or delete it from a browser, so completion cannot be forged', async () => {
  for (const db of [alice(), bob(), admin(), anon()]) {
    await assertFails(setDoc(doc(db, 'lectureProgress', 'alice_L2'), progress('alice')));
    await assertFails(updateDoc(doc(db, 'lectureProgress', 'alice_L1'), { completed: true, percent: 100 }));
    await assertFails(deleteDoc(doc(db, 'lectureProgress', 'alice_L1')));
  }
  // The stored document is unchanged.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = (await getDoc(doc(ctx.firestore(), 'lectureProgress', 'alice_L1'))).data();
    if (d.percent !== 95 || d.completed !== true) throw new Error('the stored progress changed');
  });
});
