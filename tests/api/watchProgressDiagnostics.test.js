'use strict';

// Regression tests for two confirmed watch-progress defects:
//  1. The course name was read from `name`, but the Admin > Courses form stores `title`, so the Course column was blank.
//  2. An empty admin report said only "No watch progress recorded", with no hint why.
// Everything here uses an in-memory fake database and fake users. No real data, no camera.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLectureSessionHandler, loadLectureContext } = require('../../api/_lib/lectureSession');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const tokens = { alice: { uid: 'alice' }, boss: { uid: 'boss', admin: true } };
const verifyIdToken = async (t) => {
  if (!tokens[t]) throw new Error('bad token');
  return tokens[t];
};
const pub = (extra = {}) => ({ status: 'published', ...extra });
const REASON = 'Checking Class 10 progress';

const seed = ({ course = { title: 'Class 10', free: false, monitoring: 'on' }, lecture = { duration: '10:00' }, batches = {}, extra = {} } = {}) => ({
  'subjects/s1': pub({ name: 'Maths' }),
  'chapters/c1': pub({ title: 'Ch' }),
  'topics/t1': pub({ title: 'T' }),
  'courses/class-10': pub(course),
  'lectures/L1': pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 1', youtubeVideoId: 'dQw4w9WgXcQ', ...lecture }),
  'users/alice/enrollments/b1': { joinedAt: 1 },
  ...batches,
  ...extra,
});

function setup(data = seed(), wrap = (d) => d) {
  const db = new FakeDb(data);
  const clock = { t: T0 };
  let n = 0;
  const lookupUsers = async (uids) => new Map(uids.map((u) => [u, { name: u === 'alice' ? 'Alice Sharma' : '' }]));
  const handler = createLectureSessionHandler({ verifyIdToken, db: wrap(db), lookupUsers, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0') });
  const call = async (body, token = 'alice') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call };
}
const admin = (ctx, body = { lectureId: 'L1' }) => ctx.call({ action: 'admin_progress', reason: REASON, ...body }, 'boss');
const reasonsOf = (r) => (r.body.diagnostics ? r.body.diagnostics.reasons : null);

async function watchOnce(ctx) {
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  ctx.clock.t += 20000;
  const r = await ctx.call({ action: 'save', sessionId, watchedSeconds: 10, positionSeconds: 10, coveredRanges: [[0, 10]] });
  assert.equal(r.status, 200);
  return sessionId;
}

test('course name comes from `title` (what the Admin > Courses form stores), for admin and student views', async () => {
  const ctx = setup(); // the course document has `title: "Class 10"` and NO `name`
  await watchOnce(ctx);
  const a = await admin(ctx, { courseId: 'class-10' });
  assert.equal(a.status, 200);
  assert.equal(a.body.items[0].courseName, 'Class 10');
  assert.equal(a.body.aggregates[0].courseName, 'Class 10');
  const mine = await ctx.call({ action: 'my_progress' });
  assert.equal(mine.body.items[0].courseName, 'Class 10');
});

test('an older course document that only has `name` still shows its name, and `title` wins when both exist', async () => {
  const legacy = setup(seed({ course: { name: 'Legacy Ten', free: false, monitoring: 'on' } }));
  await watchOnce(legacy);
  assert.equal((await admin(legacy)).body.items[0].courseName, 'Legacy Ten');
  const both = setup(seed({ course: { title: 'New Title', name: 'Old Name', free: false, monitoring: 'on' } }));
  await watchOnce(both);
  assert.equal((await admin(both)).body.items[0].courseName, 'New Title');
  const none = setup(seed({ course: { title: '   ', free: false, monitoring: 'on' } }));
  await watchOnce(none);
  assert.equal((await admin(none)).body.items[0].courseName, ''); // blank stays blank; the page shows a dash, not "undefined"
});

test('a report with data has no diagnostics block', async () => {
  const ctx = setup();
  await watchOnce(ctx);
  const r = await admin(ctx);
  assert.equal(r.body.items.length, 1);
  assert.equal(r.body.diagnostics, undefined);
});

test('empty report, healthy configuration: only "no session exists" is reported', async () => {
  const ctx = setup();
  const r = await admin(ctx);
  assert.equal(r.status, 200);
  assert.deepEqual(reasonsOf(r), ['no_session_exists']);
  assert.equal(r.body.diagnostics.details.sessionsStarted, 0);
  assert.equal(r.body.diagnostics.details.durationConfigured, true);
  assert.equal(r.body.diagnostics.details.coursePaid, true);
});

test('empty report: a blank or invalid lecture duration is reported', async () => {
  for (const duration of ['', undefined, 'soon']) {
    const ctx = setup(seed({ lecture: { duration } }));
    const reasons = reasonsOf(await admin(ctx));
    assert.ok(reasons.includes('duration_missing'), `duration ${JSON.stringify(duration)}`);
  }
});

test('empty report: monitoring switched off is reported (lecture off, or nothing switches it on)', async () => {
  const lectureOff = setup(seed({ lecture: { duration: '10:00', monitoring: 'off' } }));
  assert.ok(reasonsOf(await admin(lectureOff)).includes('monitoring_disabled'));
  const courseOff = setup(seed({ course: { title: 'Class 10', free: false, monitoring: 'off' } }));
  assert.ok(reasonsOf(await admin(courseOff)).includes('monitoring_disabled'));
  const courseUnset = setup(seed({ course: { title: 'Class 10', free: false } }));
  assert.ok(reasonsOf(await admin(courseUnset)).includes('monitoring_disabled'));
  // A published batch of the course that includes the subject and switches monitoring on is enough.
  const batchOn = setup(seed({ course: { title: 'Class 10', free: false, monitoring: 'off' }, batches: { 'batches/b1': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'B', monitoring: 'on' }) } }));
  assert.ok(!reasonsOf(await admin(batchOn)).includes('monitoring_disabled'));
});

test('empty report: some batches have monitoring off (students in them are not tracked)', async () => {
  const ctx = setup(seed({ batches: { 'batches/b1': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'B1', monitoring: 'off' }) } }));
  const r = await admin(ctx);
  assert.ok(reasonsOf(r).includes('monitoring_off_for_some_batches'));
  assert.equal(r.body.diagnostics.details.monitoring.batchesOff, 1);
});

test('empty report: free, unclassified or unpublished course is reported', async () => {
  const free = setup(seed({ course: { title: 'Class 10', free: true } }));
  assert.ok(reasonsOf(await admin(free)).includes('course_not_paid'));
  const unclassified = setup(seed({ course: { title: 'Class 10' } }));
  assert.ok(reasonsOf(await admin(unclassified)).includes('course_not_paid'));
  const draft = setup(seed({ course: { title: 'Class 10', free: false, status: 'draft' } }));
  draft.db.data.set('courses/class-10', { title: 'Class 10', free: false, status: 'draft' });
  assert.ok(reasonsOf(await admin(draft)).includes('course_not_published'));
});

test('empty report: missing lecture, unpublished lecture and incomplete placement are reported', async () => {
  const ctx = setup();
  assert.ok(reasonsOf(await admin(ctx, { lectureId: 'nope' })).includes('lecture_not_found'));
  const draft = setup(seed());
  draft.db.data.set('lectures/L1', { ...draft.db.data.get('lectures/L1'), status: 'draft' });
  assert.ok(reasonsOf(await admin(draft)).includes('lecture_unpublished'));
  const noTopic = setup(seed());
  const l = { ...noTopic.db.data.get('lectures/L1') };
  delete l.topicId;
  noTopic.db.data.set('lectures/L1', l);
  assert.ok(reasonsOf(await admin(noTopic)).includes('lecture_hierarchy_incomplete'));
  const parentDraft = setup(seed());
  parentDraft.db.data.set('topics/t1', { title: 'T', status: 'draft' });
  assert.ok(reasonsOf(await admin(parentDraft)).includes('lecture_parent_unpublished'));
});

test('empty report: a session that started but never saved progress is told apart from "no session exists"', async () => {
  const ctx = setup();
  assert.equal((await ctx.call({ action: 'start', lectureId: 'L1' })).status, 200);
  const r = await admin(ctx);
  assert.equal(r.body.items.length, 0);
  assert.ok(reasonsOf(r).includes('sessions_without_progress'));
  assert.ok(!reasonsOf(r).includes('no_session_exists'));
  assert.equal(r.body.diagnostics.details.sessionsStarted, 1);
});

test('course scope also explains an empty result', async () => {
  const ctx = setup();
  const r = await admin(ctx, { courseId: 'class-10' });
  assert.equal(r.status, 200);
  assert.deepEqual(reasonsOf(r), ['no_session_exists']);
  assert.equal(r.body.diagnostics.details.scope, 'course');
});

test('diagnostics expose no student data and an unauthorised or reasonless request gets none at all', async () => {
  const ctx = setup();
  await ctx.call({ action: 'start', lectureId: 'L1' }); // alice has a session
  const r = await admin(ctx);
  const text = JSON.stringify(r.body);
  assert.ok(!/alice|Alice Sharma/.test(text), 'no uid or name in the response');
  const noReason = await ctx.call({ action: 'admin_progress', lectureId: 'L1' }, 'boss');
  assert.equal(noReason.status, 400);
  assert.equal(noReason.body.diagnostics, undefined);
  const student = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'alice');
  assert.equal(student.status, 403);
  assert.equal(student.body.diagnostics, undefined);
  assert.equal((await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, null)).status, 401);
});

test('an empty report is still audited, and the audit event holds no student data', async () => {
  const ctx = setup();
  await admin(ctx);
  const events = [...ctx.db.data.entries()].filter(([k]) => k.startsWith('auditEvents/')).map(([, v]) => v);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'watch_progress_viewed');
  assert.equal(events[0].resultCount, 0);
  assert.equal(events[0].by, 'boss');
  assert.ok(!/alice/.test(JSON.stringify(events[0])));
});

test('diagnostics change no data: the database is identical before and after, apart from the audit event', async () => {
  const ctx = setup();
  const before = new Map([...ctx.db.data.entries()].map(([k, v]) => [k, JSON.stringify(v)]));
  await admin(ctx);
  const changed = [...ctx.db.data.entries()].filter(([k, v]) => before.get(k) !== JSON.stringify(v)).map(([k]) => k);
  assert.deepEqual(changed.filter((k) => !k.startsWith('auditEvents/')), []);
});

// ---- M1: a diagnostics failure must not turn a valid empty report into an error ----
test('M1: if reading the diagnostics fails, the empty report is still 200, audited exactly once, and says so', async () => {
  let failing = true;
  const wrap = (db) => new Proxy(db, {
    get(target, prop) {
      if (prop === 'collection') {
        return (name) => {
          if (failing && ['lectures', 'courses', 'batches', 'lectureSessions'].includes(name)) throw new Error(`boom at ${name}/L1 uid alice`);
          return target.collection(name);
        };
      }
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const ctx = setup(seed(), wrap);
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  let r;
  try {
    r = await admin(ctx);
  } finally {
    console.error = orig;
  }
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.body.items, []);
  assert.deepEqual(r.body.diagnostics.reasons, ['diagnostics_unavailable']);
  // exactly one audit event was written by the failed-diagnostics request
  failing = false;
  const before = (await ctx.db.collection('auditEvents').get()).docs.length;
  assert.equal(before, 1);
  assert.ok(logged.length >= 1, 'the failure is logged');
  assert.ok(!/L1|alice|boom/.test(logged.join(' ')), 'the log carries no document path, id or message');
  // The admin does not need to retry; if they do, that is a new, separate view with its own single audit event.
  const again = await admin(ctx);
  assert.equal(again.status, 200);
  assert.ok(again.body.diagnostics.reasons.includes('no_session_exists'));
  assert.equal((await ctx.db.collection('auditEvents').get()).docs.length, 2);
});

test('M1: a diagnostics failure still shows no student data', async () => {
  const wrap = (db) => new Proxy(db, { get: (t, p) => (p === 'collection' ? (n) => { if (n === 'lectures') throw new Error('x'); return t.collection(n); } : (typeof t[p] === 'function' ? t[p].bind(t) : t[p])) });
  const ctx = setup(seed(), wrap);
  const orig = console.error;
  console.error = () => {};
  let r;
  try { r = await admin(ctx); } finally { console.error = orig; }
  assert.ok(!/alice|Alice Sharma/.test(JSON.stringify(r.body)));
});

// ---- M2: monitoring through a batch needs an enrolled student ----
const batchOnly = (batchId, monitoring = 'on') => ({ [`batches/${batchId}`]: pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Batch', monitoring }) });

test('M2: monitoring ON only through a batch the student has not joined: explained, the student is not tracked, no student data', async () => {
  // alice is enrolled in b1 (seed); the monitored batch is b2, which she has not joined.
  const ctx = setup(seed({ course: { title: 'Class 10', free: false, monitoring: 'off' }, batches: batchOnly('b2') }));
  // The Study Hub decides from this same rule (src/engagement/monitoring.js is its mirror): not allowed for alice, so her player is not the tracked one.
  assert.equal((await loadLectureContext(ctx.db, 'alice', 'L1')).monitoring.allowed, false);
  const r = await admin(ctx);
  assert.equal(r.status, 200);
  const reasons = reasonsOf(r);
  assert.ok(reasons.includes('monitoring_needs_enrolled_batch'));
  assert.ok(reasons.includes('no_session_exists'));
  assert.ok(!reasons.includes('monitoring_disabled'));
  assert.ok(!/alice|Alice Sharma/.test(JSON.stringify(r.body)), 'no student identity');
});

test('M2: the same setup tracks a student who HAS joined the batch, and the hint is only about configuration', async () => {
  const ctx = setup(seed({ course: { title: 'Class 10', free: false, monitoring: 'off' }, batches: batchOnly('b1') }));
  const m = (await loadLectureContext(ctx.db, 'alice', 'L1')).monitoring;
  assert.deepEqual([m.allowed, m.source], [true, 'batch']);
});

test('M2: no enrolment hint when the course itself switches monitoring on (everyone is tracked)', async () => {
  const ctx = setup(seed({ batches: batchOnly('b2') })); // course monitoring is 'on'
  assert.ok(!reasonsOf(await admin(ctx)).includes('monitoring_needs_enrolled_batch'));
});

// ---- Precedence (this is the product rule, pinned here; see tests/api/monitoring.test.js): Lecture > Batch > Course ----
test('precedence: lecture ON beats batch OFF; batch OFF applies only when the lecture says "inherit"', async () => {
  // Lecture ON, batch OFF (alice joined it): monitoring IS allowed for her; diagnostics report no batch-off problem.
  const lectureOn = setup(seed({ lecture: { duration: '10:00', monitoring: 'on' }, batches: batchOnly('b1', 'off') }));
  const a = (await loadLectureContext(lectureOn.db, 'alice', 'L1')).monitoring;
  assert.deepEqual([a.allowed, a.source], [true, 'lecture']);
  const rOn = reasonsOf(await admin(lectureOn));
  assert.ok(!rOn.includes('monitoring_disabled'));
  assert.ok(!rOn.includes('monitoring_off_for_some_batches'));
  // Lecture inherits, batch OFF (alice joined it): the batch wins, monitoring is NOT allowed, and the report says why.
  const inherit = setup(seed({ batches: batchOnly('b1', 'off') }));
  const b = (await loadLectureContext(inherit.db, 'alice', 'L1')).monitoring;
  assert.deepEqual([b.allowed, b.source], [false, 'batch']);
  assert.ok(reasonsOf(await admin(inherit)).includes('monitoring_off_for_some_batches'));
});
