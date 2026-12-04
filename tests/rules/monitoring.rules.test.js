'use strict';

// Firestore security-rules tests. They need the Firestore EMULATOR, so they run with
//   npm run test:rules        (firebase emulators:exec ... node --test tests/rules/*.test.js)
// and on GitHub in .github/workflows/rules-test.yml. They cannot run in a sandbox that blocks the
// emulator download; tests/api/rulesStatic.test.js is the always-on check of the same rules text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs } = require('firebase/firestore');

let env;
const admin = () => env.authenticatedContext('admin1', { admin: true }).firestore();
const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const anon = () => env.unauthenticatedContext().firestore();

const course = (extra = {}) => ({ title: 'Class 10', status: 'published', order: 1, ...extra });
const batch = (extra = {}) => ({ name: 'Board', classId: 'class-10', status: 'published', order: 1, ...extra });
const lecture = (extra = {}) => ({ title: 'L', classId: 'class-10', topicId: 't1', youtubeVideoId: 'dQw4w9WgXcQ', status: 'published', order: 1, ...extra });

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-arya-rules',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
test.after(async () => env && env.cleanup());
test.beforeEach(async () => env.clearFirestore());

test('courses: an admin can classify a course; the free field must be a boolean', async () => {
  const db = admin();
  await assertSucceeds(setDoc(doc(db, 'courses', 'class-10'), course()));
  await assertSucceeds(setDoc(doc(db, 'courses', 'class-10'), course({ free: false, monitoring: 'on' })));
  await assertSucceeds(setDoc(doc(db, 'courses', 'class-9'), course({ title: 'Class 9', free: true, monitoring: 'off' })));
  for (const free of ['false', 0, null, 'paid']) await assertFails(setDoc(doc(db, 'courses', 'bad'), course({ free })));
});

test('courses: monitoring can only be "on" for a course that is explicitly paid', async () => {
  const db = admin();
  await assertFails(setDoc(doc(db, 'courses', 'a'), course({ monitoring: 'on' }))); // free missing = free
  await assertFails(setDoc(doc(db, 'courses', 'b'), course({ free: true, monitoring: 'on' })));
  await assertSucceeds(setDoc(doc(db, 'courses', 'c'), course({ free: false, monitoring: 'on' })));
  await assertSucceeds(setDoc(doc(db, 'courses', 'd'), course({ monitoring: 'off' })));
  await assertFails(setDoc(doc(db, 'courses', 'e'), course({ free: false, monitoring: 'maybe' })));
  // Switching a paid, monitored course to free in one write must also switch monitoring off.
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'courses', 'f'), course({ free: false, monitoring: 'on' })));
  await assertFails(updateDoc(doc(db, 'courses', 'f'), { free: true }));
  await assertSucceeds(updateDoc(doc(db, 'courses', 'f'), { free: true, monitoring: 'off' }));
});

test('courses: students cannot create, classify or delete', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'courses', 'class-10'), course({ free: false })));
  await assertFails(setDoc(doc(alice(), 'courses', 'x'), course()));
  await assertFails(updateDoc(doc(alice(), 'courses', 'class-10'), { free: true }));
  await assertFails(updateDoc(doc(alice(), 'courses', 'class-10'), { monitoring: 'on' }));
  await assertFails(deleteDoc(doc(alice(), 'courses', 'class-10')));
  await assertFails(setDoc(doc(anon(), 'courses', 'x'), course()));
});

// DIAGNOSTIC-ONLY (temporary, to be reverted): logs every write of the next test with its input, then rethrows unchanged.
let diagN = 0;
async function dg(label, data, make) {
  const n = ++diagN;
  console.log(`DIAG #${n} START ${label} data=${JSON.stringify(data)}`);
  try {
    const r = await make();
    console.log(`DIAG #${n} OK    ${label}`);
    return r;
  } catch (e) {
    console.log(`DIAG #${n} ERROR ${label} code=${e && e.code} message=${String(e && e.message).replace(/\n/g, ' | ')}`);
    throw e;
  }
}

test('batches and lectures: monitoring is inherit, on or off and nothing else', async () => {
  // Setup only: "on" needs a published, explicitly paid parent course (courseAllowsMonitoring in firestore.rules), so seed one
  // (rules disabled, like the other tests). No assertion below was changed.
  await seedCourse('class-10', course({ free: false }));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const c = await getDoc(doc(ctx.firestore(), 'courses', 'class-10'));
    console.log(`DIAG seeded courses/class-10 exists=${c.exists()} data=${JSON.stringify(c.data())}`);
  });
  const db = admin();
  for (const m of ['inherit', 'on', 'off']) {
    await dg(`assertSucceeds batches/b-${m}`, batch({ monitoring: m }), () => assertSucceeds(setDoc(doc(db, 'batches', `b-${m}`), batch({ monitoring: m }))));
    await dg(`assertSucceeds lectures/l-${m}`, lecture({ monitoring: m }), () => assertSucceeds(setDoc(doc(db, 'lectures', `l-${m}`), lecture({ monitoring: m }))));
  }
  await dg('assertSucceeds batches/old', batch(), () => assertSucceeds(setDoc(doc(db, 'batches', 'old'), batch()))); // older documents have no field
  await dg('assertSucceeds lectures/old', lecture(), () => assertSucceeds(setDoc(doc(db, 'lectures', 'old'), lecture())));
  for (const m of ['maybe', true, 1, null]) {
    await dg(`assertFails batches/bad monitoring=${String(m)}`, batch({ monitoring: m }), () => assertFails(setDoc(doc(db, 'batches', 'bad'), batch({ monitoring: m }))));
    await dg(`assertFails lectures/bad monitoring=${String(m)}`, lecture({ monitoring: m }), () => assertFails(setDoc(doc(db, 'lectures', 'bad'), lecture({ monitoring: m }))));
  }
  await dg('assertFails alice batches/x', batch({ monitoring: 'on' }), () => assertFails(setDoc(doc(alice(), 'batches', 'x'), batch({ monitoring: 'on' }))));
  await dg('assertFails alice lectures/x', lecture({ monitoring: 'on' }), () => assertFails(setDoc(doc(alice(), 'lectures', 'x'), lecture({ monitoring: 'on' }))));
});

test('lectureSessions: nobody can write from a browser, not even an admin', async () => {
  const s = { uid: 'alice', lectureId: 'L1', watchedSeconds: 10, startedAtMs: 1 };
  await assertFails(setDoc(doc(alice(), 'lectureSessions', 's1'), s));
  await assertFails(setDoc(doc(admin(), 'lectureSessions', 's1'), s));
  await assertFails(setDoc(doc(anon(), 'lectureSessions', 's1'), s));
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'lectureSessions', 's2'), { ...s, status: 'active' }));
  await assertFails(updateDoc(doc(alice(), 'lectureSessions', 's2'), { watchedSeconds: 99999 }));
  await assertFails(updateDoc(doc(admin(), 'lectureSessions', 's2'), { watchedSeconds: 1 }));
  await assertFails(deleteDoc(doc(alice(), 'lectureSessions', 's2')));
});

test('lectureSessions: a student reads only their own; an admin has no direct read; strangers read none', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'lectureSessions', 'a1'), { uid: 'alice', startedAtMs: 1 });
    await setDoc(doc(ctx.firestore(), 'lectureSessions', 'b1'), { uid: 'bob', startedAtMs: 2 });
  });
  await assertSucceeds(getDoc(doc(alice(), 'lectureSessions', 'a1')));
  await assertFails(getDoc(doc(alice(), 'lectureSessions', 'b1')));
  await assertFails(getDoc(doc(admin(), 'lectureSessions', 'b1'))); // no audited admin API for it, so no direct read
  await assertFails(getDocs(collection(admin(), 'lectureSessions')));
  await assertFails(getDoc(doc(anon(), 'lectureSessions', 'a1')));
  await assertSucceeds(getDocs(query(collection(alice(), 'lectureSessions'), where('uid', '==', 'alice'))));
  await assertFails(getDocs(collection(alice(), 'lectureSessions'))); // an unfiltered list would expose other students
  await assertFails(getDocs(query(collection(bob(), 'lectureSessions'), where('uid', '==', 'alice'))));
});

test('unlisted collections and a user profile stay denied', async () => {
  await assertFails(setDoc(doc(alice(), 'lectureSessionsAnything', 'x'), { a: 1 }));
  await assertFails(setDoc(doc(alice(), 'users', 'alice'), { admin: true }));
});

// ---------- Parent-course validation (get()/exists() inside the batch and lecture rules) ----------

async function seedCourse(id, fields) {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'courses', id), fields));
}

test('lecture/batch "on": refused when the parent course is missing, draft, unpublished, free, unclassified or not a boolean', async () => {
  const db = admin();
  const cases = {
    missing: null,
    draft: course({ status: 'draft', free: false, monitoring: 'on' }),
    unpublished: course({ status: 'unpublished', free: false, monitoring: 'on' }),
    free: course({ free: true }),
    unclassified: course(), // no `free` field = FREE
    stringFalse: null, // a non-boolean cannot be stored by the course rule, so seed it with rules disabled below
  };
  for (const [name, fields] of Object.entries(cases)) {
    const id = `c-${name}`;
    if (fields) await seedCourse(id, fields);
    if (name === 'stringFalse') await seedCourse(id, { title: 'x', status: 'published', order: 1, free: 'false' });
    await assertFails(setDoc(doc(db, 'lectures', `l-${name}`), lecture({ classId: id, monitoring: 'on' })));
    await assertFails(setDoc(doc(db, 'batches', `b-${name}`), batch({ classId: id, monitoring: 'on' })));
  }
});

test('lecture/batch "on": accepted only for a published course explicitly marked paid', async () => {
  const db = admin();
  await seedCourse('paid', course({ free: false }));
  await assertSucceeds(setDoc(doc(db, 'lectures', 'l1'), lecture({ classId: 'paid', monitoring: 'on' })));
  await assertSucceeds(setDoc(doc(db, 'batches', 'b1'), batch({ classId: 'paid', monitoring: 'on' })));
});

test('lecture/batch "inherit" and "off" never need the course and are always accepted', async () => {
  const db = admin(); // no course documents exist at all
  for (const m of ['inherit', 'off']) {
    await assertSucceeds(setDoc(doc(db, 'lectures', `l-${m}`), lecture({ classId: 'class-9', monitoring: m })));
    await assertSucceeds(setDoc(doc(db, 'batches', `b-${m}`), batch({ classId: 'class-9', monitoring: m })));
  }
});

test('a lecture cannot borrow another course: the check uses its own classId', async () => {
  await seedCourse('paid', course({ free: false }));
  await seedCourse('free', course({ free: true }));
  const db = admin();
  await assertFails(setDoc(doc(db, 'lectures', 'l1'), lecture({ classId: 'free', monitoring: 'on' })));
  await assertSucceeds(setDoc(doc(db, 'lectures', 'l2'), lecture({ classId: 'paid', monitoring: 'on' })));
  // Moving an existing "on" lecture to a free course in an update is also refused.
  await assertFails(updateDoc(doc(db, 'lectures', 'l2'), { classId: 'free' }));
});

test('switching a lecture or batch to "on" later is checked again against the course', async () => {
  await seedCourse('free', course({ free: true }));
  const db = admin();
  await assertSucceeds(setDoc(doc(db, 'lectures', 'l1'), lecture({ classId: 'free', monitoring: 'inherit' })));
  await assertFails(updateDoc(doc(db, 'lectures', 'l1'), { monitoring: 'on' }));
  await assertSucceeds(setDoc(doc(db, 'batches', 'b1'), batch({ classId: 'free' })));
  await assertFails(updateDoc(doc(db, 'batches', 'b1'), { monitoring: 'on' }));
});

test('students and signed-out visitors cannot write any monitoring setting, even a valid one', async () => {
  await seedCourse('paid', course({ free: false }));
  for (const db of [alice(), anon()]) {
    await assertFails(setDoc(doc(db, 'lectures', 'x'), lecture({ classId: 'paid', monitoring: 'on' })));
    await assertFails(setDoc(doc(db, 'batches', 'x'), batch({ classId: 'paid', monitoring: 'on' })));
    await assertFails(updateDoc(doc(db, 'courses', 'paid'), { monitoring: 'on' }));
  }
});

test('students cannot write lecture sessions, including a made-up monitored one', async () => {
  await assertFails(setDoc(doc(alice(), 'lectureSessions', 'forged'), { uid: 'alice', monitoringMode: 'on', watchedSeconds: 99999, startedAtMs: 1 }));
  await assertFails(setDoc(doc(alice(), 'lectureSessions', 'forged'), { uid: 'alice' }, { merge: true }));
});

test('enrollment: only into a real, published batch of the named course, and only for yourself', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'batches', 'good'), batch());
    await setDoc(doc(ctx.firestore(), 'batches', 'draft'), batch({ status: 'draft' }));
  });
  const enrol = (db, uid, batchId, classId) => setDoc(doc(db, 'users', uid, 'enrollments', batchId), { classId, enrolledAt: new Date() });
  await assertSucceeds(enrol(alice(), 'alice', 'good', 'class-10'));
  await assertFails(enrol(alice(), 'alice', 'made-up', 'class-10'));
  await assertFails(enrol(alice(), 'alice', 'draft', 'class-10'));
  await assertFails(enrol(alice(), 'alice', 'good', 'neet')); // batch belongs to another course
  await assertFails(enrol(alice(), 'bob', 'good', 'class-10')); // someone else's record
  await assertFails(enrol(anon(), 'alice', 'good', 'class-10'));
});
