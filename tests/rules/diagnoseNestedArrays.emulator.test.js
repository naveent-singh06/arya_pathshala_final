'use strict';

// DIAGNOSTIC ONLY. Changes no production code, data format or rule. It answers one question against the REAL Firestore emulator:
// what exactly makes the lecture-session "end" request answer 500 (gRPC code 3, INVALID_ARGUMENT)?
//   A. isolated: is a nested array ([[0, 560]]) refused with code 3, and are Firestore-safe shapes accepted? (control)
//   B. the original request: record every write the handler makes inside its transaction, capture the error the commit throws
//      (code, message, details, stack), then replay each recorded write on its own, and each of its top-level fields on its own,
//      to name the exact failing write and field. It does not assume the nested array is the cause: the replay decides.
// Every finding is printed as a "DIAG:" line. Needs the emulator (FIRESTORE_EMULATOR_HOST, set by `firebase emulators:exec`).

const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run through "npm run test:rules" (firebase emulators:exec).');

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createLectureSessionHandler } = require('../../api/_lib/lectureSession');
const { MockRes } = require('../api/helpers');

const db = getFirestore(initializeApp({ projectId: 'demo-arya-rules' }, 'diag-nested'));
const say = (...a) => console.log('DIAG:', ...a);
const info = (e) => ({ code: e && e.code, name: e && e.name, message: e && e.message && String(e.message).slice(0, 300), details: e && e.details && String(e.details).slice(0, 300) });

/** Paths of nested arrays and other values Firestore refuses, anywhere in a plain data object. */
function problems(value, path = '', inArray = false, out = []) {
  if (Array.isArray(value)) {
    if (inArray) out.push(`${path}: array directly inside an array`);
    value.forEach((v, i) => problems(v, `${path}[${i}]`, true, out));
  } else if (value !== null && typeof value === 'object' && !(value instanceof Timestamp) && typeof value.isEqual !== 'function') {
    for (const [k, v] of Object.entries(value)) problems(v, path ? `${path}.${k}` : k, false, out);
  } else if (value === undefined) out.push(`${path}: undefined`);
  else if (typeof value === 'number' && !Number.isFinite(value)) out.push(`${path}: non-finite number`);
  return out;
}

// ---------- A. isolated ----------
const observed = {}; // what the emulator really did; nothing below asserts an expected outcome of A1 to A3

test('A1: what does Firestore do with a nested array? (observation: nothing is assumed)', async () => {
  let err = null;
  try { await db.doc('diag_a/nested').set({ ranges: [[0, 560]] }); } catch (e) { err = e; }
  say('A1 nested array write ->', err ? `REFUSED ${JSON.stringify(info(err))}` : 'ACCEPTED');
  observed.a1 = err ? { refused: true, code: err.code } : { refused: false };
});

test('A2 (control): are Firestore-safe shapes of the same ranges accepted? (observation)', async () => {
  const shapes = { maps: [{ s: 0, e: 560 }], flat: [0, 560], pairs: ['0-560'] };
  const result = {};
  for (const [id, ranges] of Object.entries(shapes)) {
    try { await db.doc(`diag_a/${id}`).set({ ranges }); result[id] = (await db.doc(`diag_a/${id}`).get()).exists ? 'accepted' : 'not stored'; } catch (e) { result[id] = `REFUSED ${JSON.stringify(info(e))}`; }
  }
  say('A2 control shapes ({s,e} maps, flat [s,e], "s-e" strings) ->', JSON.stringify(result));
  observed.a2 = result;
});

test('A3: the same nested array inside a transaction commit (observation)', async () => {
  let err = null;
  try { await db.runTransaction(async (tx) => { await tx.get(db.doc('diag_a/tx')); tx.set(db.doc('diag_a/tx'), { ranges: [[0, 560]], n: 1 }); }); } catch (e) { err = e; }
  say('A3 nested array in a transaction ->', err ? `REFUSED ${JSON.stringify(info(err))}` : 'ACCEPTED');
  observed.a3 = err ? { refused: true, code: err.code } : { refused: false };
});

// ---------- B. the original request ----------

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const PUBLISHED = T0 - 86400000;
const clock = { t: T0 };
const recorded = [];
let commitError = null;

/** The real Admin db, wrapped only to LOOK: the handler gets the same behaviour, we keep a copy of every transactional write and of the commit error. */
const recordingDb = {
  collection: (n) => db.collection(n),
  runTransaction: async (fn) => {
    try {
      return await db.runTransaction(async (tx) => fn({
        get: (...a) => tx.get(...a),
        set: (ref, data, ...r) => { recorded.push({ op: 'set', path: ref.path, data }); return tx.set(ref, data, ...r); },
        create: (ref, data) => { recorded.push({ op: 'create', path: ref.path, data }); return tx.create(ref, data); },
        update: (ref, data) => { recorded.push({ op: 'update', path: ref.path, data }); return tx.update(ref, data); },
        delete: (ref) => { recorded.push({ op: 'delete', path: ref.path }); return tx.delete(ref); },
      }));
    } catch (e) { commitError = e; throw e; }
  },
};
let n = 0;
const handler = createLectureSessionHandler({
  verifyIdToken: async (t) => ({ uid: t }), db: recordingDb, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'), attendanceEnabled: 'true',
});
const call = async (body) => {
  const res = new MockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer alice' }, body }, res);
  return { status: res.statusCode, body: res.json };
};

async function seed() {
  const pub = (o = {}) => ({ status: 'published', ...o });
  await db.doc('subjects/s1').set(pub({ name: 'Maths' }));
  await db.doc('chapters/c1').set(pub({ title: 'Ch' }));
  await db.doc('topics/t1').set(pub({ title: 'T' }));
  await db.doc('courses/class-10').set(pub({ name: 'Class 10', free: false, monitoring: 'off' }));
  await db.doc('lectures/L1').set(pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 1', youtubeVideoId: 'dQw4w9WgXcQ', duration: '10:00', publishedAt: Timestamp.fromMillis(PUBLISHED) }));
  await db.doc('batches/b1').set(pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Morning batch' }));
  await db.doc('users/alice/enrollments/b1').set({ classId: 'class-10' });
}

test('B: which write of the original "end" request fails, and which field in it?', async () => {
  await seed();
  const start = await call({ action: 'start', lectureId: 'L1', clientFeatures: ['visibility_v1'] });
  say('B start ->', start.status, start.status === 200 ? 'ok' : JSON.stringify(start.body));
  assert.equal(start.status, 200);
  recorded.length = 0;
  commitError = null;
  clock.t += 280000;
  const end = await call({
    action: 'end', reason: 'left', sessionId: start.body.sessionId, watchedSeconds: 560, positionSeconds: 560, coveredRanges: [[0, 560]],
    eligibleWatchedSeconds: 560, eligibleRanges: [[0, 560]], hiddenSeconds: 0,
  });
  say('B end -> HTTP', end.status);
  say('B commit error ->', commitError ? JSON.stringify(info(commitError)) : 'none');
  if (commitError) say('B commit error stack ->', String(commitError.stack).split('\n').slice(0, 8).join(' | '));
  say('B writes recorded in the transaction ->', JSON.stringify(recorded.map((r) => `${r.op} ${r.path}`)));

  const failing = [];
  for (const [i, w] of recorded.entries()) {
    if (w.op === 'delete' || !w.data) continue;
    const found = problems(w.data);
    say(`B write ${i} ${w.op} ${w.path}: statically invalid values ->`, JSON.stringify(found));
    // Replay the whole write on its own, then each top-level field on its own, in a scratch collection (never the real path).
    let whole = null;
    try { await db.doc(`diag_replay/w${i}`).set(w.data); } catch (e) { whole = e; }
    say(`B write ${i} replayed whole ->`, whole ? `REFUSED ${JSON.stringify(info(whole))}` : 'accepted');
    if (whole) {
      for (const [k, v] of Object.entries(w.data)) {
        try { await db.doc(`diag_replay/w${i}_${k}`).set({ [k]: v }); } catch (e) { failing.push({ write: i, path: w.path, field: k, ...info(e) }); }
      }
    }
  }
  say('B FAILING FIELDS (each refused when written alone) ->', JSON.stringify(failing));
  if (end.status === 200) say('B the request SUCCEEDED this time: the 500 was not reproduced');
  // Verdict from evidence only: CONFIRMED when the commit error is code 3 AND replaying the recorded writes isolates at least one field that
  // Firestore refuses on its own AND that field is one the static scan flagged; otherwise INCONCLUSIVE (never guessed).
  const flagged = new Set(recorded.flatMap((w) => (w.data ? problems(w.data).map((p) => p.split(/[.[:]/)[0]) : [])));
  const isolated = failing.filter((f) => flagged.has(f.field));
  const verdict = commitError && commitError.code === 3 && failing.length > 0 && isolated.length === failing.length ? 'CONFIRMED' : 'INCONCLUSIVE';
  say('B VERDICT ->', verdict, JSON.stringify({ commitErrorCode: commitError ? commitError.code : null, httpStatus: end.status, failingWrites: [...new Set(failing.map((f) => f.path))], failingFields: failing.map((f) => `${f.path}#${f.field}`), observedA: observed }));
  // Only the harness is guarded: a 500 with no commit error means the failure was outside the commit (see the DIAG lines).
  assert.ok(commitError || end.status === 200, 'a 500 with no commit error means the failure is outside the transaction commit: see the DIAG lines for the handler path');
});
