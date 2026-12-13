'use strict';

// The attendance transaction against the REAL Firestore emulator (Admin SDK), not the in-memory fake: it proves what the fake can only
// approximate - that the transaction reads the lecture, enrolment and batches and writes the record atomically, and that two completions
// racing each other create exactly one record. The flag is turned on only inside this test, through the handler's own dependency. Needs
// the emulator (FIRESTORE_EMULATOR_HOST, set by `firebase emulators:exec`); locally this file is NOT RUN where the emulator cannot download.

const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run through "npm run test:rules" (firebase emulators:exec).');

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createLectureSessionHandler } = require('../../api/_lib/lectureSession');
const att = require('../../api/_lib/attendance');
const { MockRes } = require('../api/helpers');

const app = initializeApp({ projectId: 'demo-arya-rules' }, 'attendance-tx');
const db = getFirestore(app);

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const PUBLISHED = T0 - 86400000;
const clock = { t: T0 };
let n = 0;
const handler = createLectureSessionHandler({
  verifyIdToken: async (t) => ({ uid: t }),
  db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'), attendanceEnabled: 'true',
});
const call = async (body, token = 'alice') => {
  const res = new MockRes();
  await handler({ method: 'POST', headers: { authorization: `Bearer ${token}` }, body }, res);
  return { status: res.statusCode, body: res.json };
};

async function clearAll() {
  for (const c of ['lectures', 'subjects', 'chapters', 'topics', 'courses', 'batches', 'lectureSessions', 'lectureProgress', 'attendanceRecords']) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  const en = await db.collection('users/alice/enrollments').get();
  await Promise.all(en.docs.map((d) => d.ref.delete()));
}
async function seedAll() {
  const pub = (o = {}) => ({ status: 'published', ...o });
  await db.doc('subjects/s1').set(pub({ name: 'Maths' }));
  await db.doc('chapters/c1').set(pub({ title: 'Ch' }));
  await db.doc('topics/t1').set(pub({ title: 'T' }));
  await db.doc('courses/class-10').set(pub({ name: 'Class 10', free: false, monitoring: 'off' }));
  await db.doc('lectures/L1').set(pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 1', youtubeVideoId: 'dQw4w9WgXcQ', duration: '10:00', publishedAt: Timestamp.fromMillis(PUBLISHED) }));
  await db.doc('batches/b1').set(pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Morning batch' }));
  await db.doc('users/alice/enrollments/b1').set({ classId: 'class-10' });
}
const attendanceDocs = async () => (await db.collection('attendanceRecords').get()).docs;
const startAware = async () => (await call({ action: 'start', lectureId: 'L1', clientFeatures: ['visibility_v1'] })).body.sessionId;
const finish = (sid, extra = {}) => call({
  action: 'end', reason: 'left', sessionId: sid, watchedSeconds: 560, positionSeconds: 560, coveredRanges: [[0, 560]],
  eligibleWatchedSeconds: 560, eligibleRanges: [[0, 560]], hiddenSeconds: 0, ...extra,
});

test.beforeEach(async () => { await clearAll(); await seedAll(); clock.t = T0; });
test.after(async () => { await clearAll(); });

test('a visible, enrolled viewing of 93% creates exactly one record, with the server-decided fields', async () => {
  const sid = await startAware();
  clock.t += 280000;
  const r = await finish(sid);
  assert.equal(r.status, 200);
  const docs = await attendanceDocs();
  assert.equal(docs.length, 1);
  assert.equal(docs[0].id, att.attendanceId('alice', 'L1', 'default'));
  const d = docs[0].data();
  assert.deepEqual([d.uid, d.lectureId, d.occurrenceId, d.status, d.method, d.publishedAtMs, d.batchIds], ['alice', 'L1', 'default', 'present', 'watch_progress_90', PUBLISHED, ['b1']]);
});

// Firestore cannot hold an array inside an array (the emulator answered INVALID_ARGUMENT 3 to the old [[s, e]] form: see diagnoseNestedArrays.emulator.test.js).
// The completing "end" request writes three ranges fields; each must be stored as [{ s, e }] and read back exactly.
const hasNestedArray = (v, inArray = false) => (Array.isArray(v) ? inArray || v.some((x) => hasNestedArray(x, true)) : v !== null && typeof v === 'object' ? Object.values(v).some((x) => hasNestedArray(x, false)) : false);

test('the completing "end" request stores lectureProgress.ranges, lectureProgress.eligibleRanges and attendanceRecords.eligibleRanges as maps, read back exactly', async () => {
  const sid = await startAware();
  clock.t += 280000;
  const r = await finish(sid);
  assert.equal(r.status, 200);
  const progress = (await db.doc('lectureProgress/alice_L1').get()).data();
  const record = (await attendanceDocs())[0].data();
  assert.deepEqual(progress.ranges, [{ s: 0, e: 560 }]);
  assert.deepEqual(progress.eligibleRanges, [{ s: 0, e: 560 }]);
  assert.deepEqual(record.eligibleRanges, [{ s: 0, e: 560 }]);
  for (const d of [progress, record]) assert.equal(hasNestedArray(d), false);
});

test('a later save keeps adding to the stored ranges (the stored maps are read back as ranges)', async () => {
  const sid = await startAware();
  clock.t += 100000;
  assert.equal((await call({ action: 'save', sessionId: sid, watchedSeconds: 200, positionSeconds: 200, coveredRanges: [[0, 200]], eligibleWatchedSeconds: 200, eligibleRanges: [[0, 200]], hiddenSeconds: 0 })).status, 200);
  assert.deepEqual((await db.doc('lectureProgress/alice_L1').get()).data().ranges, [{ s: 0, e: 200 }]);
  clock.t += 200000;
  const r = await finish(sid);
  assert.equal(r.status, 200);
  assert.deepEqual((await db.doc('lectureProgress/alice_L1').get()).data().eligibleRanges, [{ s: 0, e: 560 }]);
  assert.equal((await attendanceDocs()).length, 1);
});

test('two completions racing each other create exactly one record (the second sees it and adds nothing)', async () => {
  const a = await startAware();
  const b = await startAware();
  clock.t += 280000;
  const [ra, rb] = await Promise.all([finish(a), finish(b)]);
  assert.equal(ra.status, 200);
  assert.equal(rb.status, 200);
  assert.equal((await attendanceDocs()).length, 1);
});

test('leaving the batch before completion: progress completes, no attendance record is written', async () => {
  const sid = await startAware();
  await db.doc('users/alice/enrollments/b1').delete();
  clock.t += 280000;
  const r = await finish(sid);
  assert.equal(r.status, 200);
  assert.equal((await attendanceDocs()).length, 0);
});

test('a lecture unpublished before completion earns no record', async () => {
  const sid = await startAware();
  await db.doc('lectures/L1').update({ status: 'unpublished' });
  clock.t += 280000;
  await finish(sid);
  assert.equal((await attendanceDocs()).length, 0);
});

test('a numeric publishedAtMs cannot stand in for the server Timestamp', async () => {
  await db.doc('lectures/L1').update({ publishedAt: require('firebase-admin/firestore').FieldValue.delete(), publishedAtMs: PUBLISHED });
  const sid = await startAware();
  clock.t += 280000;
  await finish(sid);
  assert.equal((await attendanceDocs()).length, 0);
});
