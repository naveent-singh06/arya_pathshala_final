'use strict';

// lectures/{id}: publishedAt / unpublishedAt can only ever be the SERVER clock (request.time), only an admin writes, and publishedAt is
// written once and never changed. Needs the Firestore emulator (run in CI by .github/workflows/rules-test.yml); it cannot run where
// the emulator download is blocked, so locally this file is NOT RUN.

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, setDoc, updateDoc, serverTimestamp, deleteField, Timestamp } = require('firebase/firestore');

let env;
const admin = () => env.authenticatedContext('admin1', { admin: true }).firestore();
const alice = () => env.authenticatedContext('alice').firestore();

const lecture = (o = {}) => ({ status: 'draft', order: 1, classId: 'class-10', title: 'Algebra 1', topicId: 't1', youtubeVideoId: 'dQw4w9WgXcQ', ...o });
const seed = (id, data) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'lectures', id), data));
const PAST = Timestamp.fromMillis(Date.UTC(2026, 0, 2));
const OTHER = Timestamp.fromMillis(Date.UTC(2026, 5, 6));

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-arya-rules',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
test.after(async () => env && env.cleanup());
test.beforeEach(async () => env.clearFirestore());

test('create 1: a published lecture needs publishedAt == server time and no unpublishedAt', async () => {
  await assertSucceeds(setDoc(doc(admin(), 'lectures', 'n1'), lecture({ status: 'published', publishedAt: serverTimestamp() })));
  await assertFails(setDoc(doc(admin(), 'lectures', 'n2'), lecture({ status: 'published' })));
  await assertFails(setDoc(doc(admin(), 'lectures', 'n3'), lecture({ status: 'published', publishedAt: PAST })));
  await assertFails(setDoc(doc(admin(), 'lectures', 'n4'), lecture({ status: 'published', publishedAt: Date.now() })));
  await assertFails(setDoc(doc(admin(), 'lectures', 'n5'), lecture({ status: 'published', publishedAt: serverTimestamp(), unpublishedAt: serverTimestamp() })));
});

test('create 2: a draft or unpublished lecture carries neither time', async () => {
  await assertSucceeds(setDoc(doc(admin(), 'lectures', 'd1'), lecture()));
  await assertSucceeds(setDoc(doc(admin(), 'lectures', 'u1'), lecture({ status: 'unpublished' })));
  await assertFails(setDoc(doc(admin(), 'lectures', 'd2'), lecture({ publishedAt: serverTimestamp() })));
  await assertFails(setDoc(doc(admin(), 'lectures', 'd3'), lecture({ unpublishedAt: serverTimestamp() })));
});

test('update 1: draft -> published stamps publishedAt with the server time only', async () => {
  await seed('l1', lecture());
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l1'), { status: 'published' }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l1'), { status: 'published', publishedAt: PAST }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'l1'), { status: 'published', publishedAt: serverTimestamp() }));
});

test('update 2: once stamped, publishedAt can never change (edit, republish, or an attempt to rewrite it)', async () => {
  await seed('l2', lecture({ status: 'published', publishedAt: PAST }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'l2'), { title: 'Algebra 1 (edited)' }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l2'), { publishedAt: OTHER }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l2'), { publishedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l2'), { publishedAt: deleteField() }));
});

test('update 3: leaving published sets unpublishedAt to the server time (to draft or to unpublished)', async () => {
  await seed('l3', lecture({ status: 'published', publishedAt: PAST }));
  await seed('l4', lecture({ status: 'published', publishedAt: PAST }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l3'), { status: 'unpublished' }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l3'), { status: 'unpublished', unpublishedAt: OTHER }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'l3'), { status: 'unpublished', unpublishedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'l4'), { status: 'draft', unpublishedAt: serverTimestamp() }));
});

test('update 4: republish keeps publishedAt and clears unpublishedAt', async () => {
  await seed('l5', lecture({ status: 'unpublished', publishedAt: PAST, unpublishedAt: OTHER }));
  await seed('l6', lecture({ status: 'unpublished', publishedAt: PAST, unpublishedAt: OTHER }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l5'), { status: 'published' })); // unpublishedAt would stay
  await assertFails(updateDoc(doc(admin(), 'lectures', 'l5'), { status: 'published', unpublishedAt: deleteField(), publishedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'l6'), { status: 'published', unpublishedAt: deleteField() }));
});

test('update 5: a legacy lecture (never stamped) is stamped only when it first becomes published again', async () => {
  await seed('g1', lecture({ status: 'published' }));
  await seed('g2', lecture({ status: 'unpublished' }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'g1'), { title: 'edit while published' })); // stays unstamped
  await assertFails(updateDoc(doc(admin(), 'lectures', 'g1'), { publishedAt: serverTimestamp() })); // no stamping while already published
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'g2'), { status: 'published', publishedAt: serverTimestamp() }));
});

test('update 6: moves between draft and unpublished leave both times unchanged', async () => {
  await seed('m1', lecture({ status: 'unpublished', publishedAt: PAST, unpublishedAt: OTHER }));
  await assertSucceeds(updateDoc(doc(admin(), 'lectures', 'm1'), { status: 'draft' }));
  await assertFails(updateDoc(doc(admin(), 'lectures', 'm1'), { unpublishedAt: serverTimestamp() }));
});

test('access: a student cannot write a lecture and reads published ones only', async () => {
  await seed('p1', lecture({ status: 'published', publishedAt: PAST }));
  await seed('p2', lecture());
  await assertFails(updateDoc(doc(alice(), 'lectures', 'p1'), { title: 'x' }));
  await assertFails(setDoc(doc(alice(), 'lectures', 'x1'), lecture({ status: 'published', publishedAt: serverTimestamp() })));
  const { getDoc } = require('firebase/firestore');
  await assertSucceeds(getDoc(doc(alice(), 'lectures', 'p1')));
  await assertFails(getDoc(doc(alice(), 'lectures', 'p2')));
});
