'use strict';

// attendanceRecords/{att1_<hash>}: watch-progress attendance. Written ONLY by the server (Admin SDK bypasses rules).
// A student may read their own record; nobody can create, change or delete one from a browser (a student, an admin or a
// visitor), and nobody can read someone else's. Admins will read through an audited API. Needs the Firestore emulator
// (run in CI by .github/workflows/rules-test.yml); it cannot run where the emulator download is blocked.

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

const ALICE_ID = 'att1_121d3557f5c6e1b5452950ef0f8a2a11d4f1588d0d3f31bd0f0e5d763fd9a019';
const BOB_ID = 'att1_60c397a4423d9bd9658c54dd939001c0fb3e3c819b4bc47a1cff2ea7ba2b3bf2';
const record = (uid) => ({
  uid, lectureId: 'L1', occurrenceId: 'default', courseId: 'class-10', batchIds: ['b1'], status: 'present', method: 'watch_progress_90',
  ruleVersion: 1, evidenceLevel: 'browser_reported', percentAtMark: 95, eligibleWatchedSecondsTotal: 580, durationSeconds: 600, completedAtMs: 1, markedAtMs: 1,
});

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
    await setDoc(doc(ctx.firestore(), 'attendanceRecords', ALICE_ID), record('alice'));
    await setDoc(doc(ctx.firestore(), 'attendanceRecords', BOB_ID), record('bob'));
  });
});

test('attendanceRecords 1: the owner can read their own record', async () => {
  await assertSucceeds(getDoc(doc(alice(), 'attendanceRecords', ALICE_ID)));
  await assertSucceeds(getDocs(query(collection(alice(), 'attendanceRecords'), where('uid', '==', 'alice'))));
});

test('attendanceRecords 2: another student cannot read it', async () => {
  await assertFails(getDoc(doc(bob(), 'attendanceRecords', ALICE_ID)));
  await assertFails(getDocs(query(collection(bob(), 'attendanceRecords'), where('uid', '==', 'alice'))));
  await assertFails(getDocs(collection(alice(), 'attendanceRecords'))); // an unfiltered list would include bob's record
});

test('attendanceRecords 3: a signed-out visitor cannot read it', async () => {
  await assertFails(getDoc(doc(anon(), 'attendanceRecords', ALICE_ID)));
});

test('attendanceRecords 4: no client can create a record (student, admin or visitor)', async () => {
  for (const db of [alice(), bob(), admin(), anon()]) {
    await assertFails(setDoc(doc(db, 'attendanceRecords', 'att1_forged'), record('alice')));
    await assertFails(setDoc(doc(db, 'attendanceRecords', 'att1_forged2'), record('bob')));
  }
});

test('attendanceRecords 5: no client can update a record, so a status or time cannot be changed from a page', async () => {
  for (const db of [alice(), bob(), admin(), anon()]) {
    await assertFails(updateDoc(doc(db, 'attendanceRecords', ALICE_ID), { status: 'voided' }));
    await assertFails(updateDoc(doc(db, 'attendanceRecords', ALICE_ID), { markedAtMs: 2, percentAtMark: 100 }));
  }
});

test('attendanceRecords 6: no client can delete a record, and the stored record is unchanged', async () => {
  for (const db of [alice(), bob(), admin(), anon()]) await assertFails(deleteDoc(doc(db, 'attendanceRecords', ALICE_ID)));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = (await getDoc(doc(ctx.firestore(), 'attendanceRecords', ALICE_ID))).data();
    if (d.status !== 'present' || d.markedAtMs !== 1 || d.percentAtMark !== 95) throw new Error('the stored attendance record changed');
  });
});

test('attendanceRecords: an admin has no direct browser read (reports go through the audited API)', async () => {
  await assertFails(getDoc(doc(admin(), 'attendanceRecords', ALICE_ID)));
});
