'use strict';

// Verified lecture progress: coverage-based completion (90%), no completion by seeking, resume position,
// own-progress-only reads and role-checked admin reports. Camera data is not involved anywhere in this file.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLectureSessionHandler, BUDGET_SLACK_SECONDS } = require('../../api/_lib/lectureSession');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' }, boss: { uid: 'boss', admin: true } };
const verifyIdToken = async (t) => {
  if (!tokens[t]) throw new Error('bad token');
  return tokens[t];
};
const pub = (extra = {}) => ({ status: 'published', ...extra });
const seed = (lectureExtra = { duration: '10:00' }) => ({
  'subjects/s1': pub({ name: 'Maths' }),
  'chapters/c1': pub({ title: 'Ch' }),
  'topics/t1': pub({ title: 'T' }),
  'courses/class-10': pub({ name: 'Class 10', free: false, monitoring: 'off' }),
  'lectures/L1': pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 1', youtubeVideoId: 'dQw4w9WgXcQ', ...lectureExtra }),
  'lectures/L2': pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 2', youtubeVideoId: 'dQw4w9WgXcQ' }),
  'batches/b1': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Morning batch' }),
  'users/alice/enrollments/b1': { joinedAt: 1 },
});

function setup(data = seed()) {
  const db = new FakeDb(data);
  const clock = { t: T0 };
  let n = 0;
  const lookupUsers = async (uids) => new Map(uids.map((u) => [u, { name: u === 'alice' ? 'Alice Sharma' : '' }]));
  const handler = createLectureSessionHandler({ verifyIdToken, db, lookupUsers, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0') });
  const call = async (body, token = 'alice') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call };
}

/** Plays a lecture for `playSeconds` of real time covering [from, from+played] and saves. */
async function playAndSave(ctx, sessionId, { watched, ranges, duration, position, end = false, token = 'alice' }) {
  ctx.clock.t += Math.ceil(watched / 2) * 1000 + 3000; // at most 2x playback speed keeps the server's time check happy
  return ctx.call({ action: end ? 'end' : 'save', sessionId, watchedSeconds: watched, positionSeconds: position === undefined ? ranges[ranges.length - 1][1] : position, coveredRanges: ranges, ...(duration === undefined ? {} : { durationSeconds: duration }), ...(end ? { reason: 'left' } : {}) }, token);
}

const REASON = 'Checking batch attendance';
const progressDoc = (ctx, uid = 'alice', lecture = 'L1') => ctx.db.data.get(`lectureProgress/${uid}_${lecture}`);

test('a lecture is complete only when 90% of it was really played', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  let r = await playAndSave(ctx, sessionId, { watched: 300, ranges: [[0, 300]] });
  assert.equal(r.status, 200);
  assert.deepEqual([progressDoc(ctx).completed, progressDoc(ctx).percent], [false, 50]);
  r = await playAndSave(ctx, sessionId, { watched: 530, ranges: [[0, 530]] });
  assert.equal(progressDoc(ctx).completed, false); // 88.3%
  r = await playAndSave(ctx, sessionId, { watched: 545, ranges: [[0, 545]] });
  assert.equal(progressDoc(ctx).completed, true); // 90.8%
  assert.ok(progressDoc(ctx).completedAtMs);
  assert.deepEqual(r.body.progress, { completed: true, percent: 90.8 });
});

test('seeking straight to the end never completes a lecture', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  // The student watched 20 seconds, then jumped to the last seconds and watched those too: 20 + 10 of 600.
  await playAndSave(ctx, sessionId, { watched: 30, ranges: [[0, 20], [590, 600]], position: 600 });
  assert.equal(progressDoc(ctx).completed, false);
  assert.equal(progressDoc(ctx).percent, 5);
  // Pressing "finished" (video ended) does not change that.
  await playAndSave(ctx, sessionId, { watched: 30, ranges: [[0, 20], [590, 600]], position: 600, end: true });
  assert.equal(progressDoc(ctx).completed, false);
});

test('claiming more played video than the watch time (a forged range) is refused and stores nothing', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  ctx.clock.t += 20000;
  const r = await ctx.call({ action: 'save', sessionId, watchedSeconds: 10, positionSeconds: 600, coveredRanges: [[0, 600]] });
  assert.equal(r.status, 400);
  assert.equal(progressDoc(ctx), undefined);
});

test('watch time cannot be faster than real time: a 10 minute lecture cannot be completed in 20 seconds', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  ctx.clock.t += 20000;
  const r = await ctx.call({ action: 'save', sessionId, watchedSeconds: 560, positionSeconds: 560, coveredRanges: [[0, 560]] });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'implausible_watch_time');
  assert.equal(progressDoc(ctx), undefined);
});

test('invalid ranges and durations are refused', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  ctx.clock.t += 60000;
  const bad = [
    { coveredRanges: [[5, 5]] }, { coveredRanges: [[10, 2]] }, { coveredRanges: [[-1, 4]] }, { coveredRanges: 'all' }, { coveredRanges: [[0, 'x']] },
    { coveredRanges: [[0, 10]], durationSeconds: 'long' }, { coveredRanges: [[0, 10]], durationSeconds: null }, { coveredRanges: [[0, 10]], durationSeconds: Infinity },
  ];
  for (const extra of bad) {
    const r = await ctx.call({ action: 'save', sessionId, watchedSeconds: 10, positionSeconds: 10, ...extra });
    assert.equal(r.status, 400, JSON.stringify(extra));
    ctx.clock.t += 3000;
  }
  assert.equal(progressDoc(ctx), undefined);
});

test('replaying the same part across sessions adds watch time but not coverage', async () => {
  const ctx = setup();
  for (let i = 0; i < 3; i += 1) {
    const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
    await playAndSave(ctx, sessionId, { watched: 200, ranges: [[0, 200]], end: true });
  }
  const p = progressDoc(ctx);
  assert.equal(p.percent, 33.3);
  assert.equal(p.completed, false);
  assert.ok(p.watchedSecondsTotal >= 600);
});

test('coverage from different sessions is combined (watching in two sittings completes it)', async () => {
  const ctx = setup();
  let s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s, { watched: 300, ranges: [[0, 300]], end: true });
  s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s, { watched: 250, ranges: [[290, 540]], end: true });
  assert.equal(progressDoc(ctx).completed, true); // [0,540] = 90%
});

test('resume: start returns the last saved position, and 0 once the lecture is complete', async () => {
  const ctx = setup();
  let r = await ctx.call({ action: 'start', lectureId: 'L1' });
  assert.deepEqual(r.body.progress, { resumePositionSeconds: 0, completed: false, percent: 0, durationSeconds: 600, completionAvailable: true });
  await playAndSave(ctx, r.body.sessionId, { watched: 120, ranges: [[0, 120]], end: true });
  r = await ctx.call({ action: 'start', lectureId: 'L1' });
  assert.equal(r.body.progress.resumePositionSeconds, 120);
  assert.equal(r.body.progress.percent, 20);
  assert.equal(r.body.progress.durationSeconds, 600);
  await playAndSave(ctx, r.body.sessionId, { watched: 440, ranges: [[120, 560]], end: true });
  r = await ctx.call({ action: 'start', lectureId: 'L1' });
  assert.equal(r.body.progress.completed, true);
  assert.equal(r.body.progress.resumePositionSeconds, 0);
});

test('resume position is clamped to the lecture length', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  await playAndSave(ctx, sessionId, { watched: 60, ranges: [[0, 60]], position: 40000, end: true });
  assert.equal(progressDoc(ctx).resumePositionSeconds, 595);
});

test('manipulated browser duration: the admin Duration is the only length, whatever the browser claims', async () => {
  const ctx = setup(seed({ duration: '20:00' }));
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  // The browser claims a 60 second video (to make completion easy); the lecture's own duration is 20:00.
  await playAndSave(ctx, sessionId, { watched: 60, ranges: [[0, 60]], duration: 60, end: true });
  const p = progressDoc(ctx);
  assert.equal(p.durationSeconds, 1200);
  assert.equal(p.completed, false);
  assert.equal(p.percent, 5);
  // A huge claim does not change it either.
  const s2 = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s2, { watched: 30, ranges: [[100, 130]], duration: 40000, end: true });
  assert.equal(progressDoc(ctx).durationSeconds, 1200);
  assert.equal(JSON.stringify(progressDoc(ctx)).includes('40000'), false);
});

test('missing duration: watching is saved and resumable, but the lecture can never be completed', async () => {
  const ctx = setup(seed({})); // the admin has not set a duration
  let r = await ctx.call({ action: 'start', lectureId: 'L1' });
  assert.deepEqual(r.body.progress, { resumePositionSeconds: 0, completed: false, percent: null, durationSeconds: null, completionAvailable: false });
  // Even a browser that reports a 10 minute video and 100% covered cannot complete it.
  r = await playAndSave(ctx, r.body.sessionId, { watched: 700, ranges: [[0, 700]], duration: 600, position: 650, end: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.progress, { completed: false, percent: null });
  const p = progressDoc(ctx);
  assert.deepEqual([p.completed, p.completionStatus, p.durationSeconds, p.percent], [false, 'duration_not_configured', null, null]);
  assert.ok(p.watchedSecondsTotal >= 600); // the watching itself is still recorded
  assert.equal(p.resumePositionSeconds, 650); // and the student can still resume
  r = await ctx.call({ action: 'start', lectureId: 'L1' });
  assert.equal(r.body.progress.resumePositionSeconds, 650);
  assert.equal(r.body.progress.completed, false);
});

test('invalid duration values never allow completion', async () => {
  const invalid = ['', ' ', 'abc', '10', '10:5', '10:60', '99:99', '0:05', '0:09', '1:2:3', '1:60:00', '13:00:00', '-5:00', '10:00:00:00', '1e3:00', 600, null, true, ['10:00']];
  for (const duration of invalid) {
    const ctx = setup(seed({ duration }));
    const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
    await playAndSave(ctx, sessionId, { watched: 590, ranges: [[0, 590]], duration: 600, end: true });
    const p = progressDoc(ctx);
    assert.equal(p.completed, false, `duration ${JSON.stringify(duration)}`);
    assert.equal(p.completionStatus, 'duration_not_configured', `duration ${JSON.stringify(duration)}`);
  }
});

test('valid duration formats are accepted: mm:ss, h:mm:ss', async () => {
  for (const [duration, seconds] of [['10:00', 600], ['0:10', 10], ['105:30', 6330], ['1:05:00', 3900], ['12:00:00', 43200], [' 24:30 ', 1470]]) {
    const ctx = setup(seed({ duration }));
    const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
    await playAndSave(ctx, sessionId, { watched: 5, ranges: [[0, 5]], end: true });
    assert.equal(progressDoc(ctx).durationSeconds, seconds, duration);
  }
});

test('adding a valid duration later completes from the coverage already proven', async () => {
  const ctx = setup(seed({}));
  let s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s, { watched: 580, ranges: [[0, 580]], end: true });
  assert.equal(progressDoc(ctx).completed, false);
  ctx.db.data.set('lectures/L1', { ...ctx.db.data.get('lectures/L1'), duration: '10:00' }); // the admin sets it
  s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s, { watched: 5, ranges: [[580, 585]], end: true });
  assert.equal(progressDoc(ctx).completed, true);
  assert.equal(progressDoc(ctx).completionStatus, 'completed');
});

// ---- crediting: nothing can inflate coverage or watch time beyond what the clock allows ----

test('several sessions at the same time cannot add up to more than real time (parallel-session inflation)', async () => {
  const ctx = setup();
  const a = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  const b = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  const c = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  ctx.clock.t += 60000; // one real minute passes
  assert.equal((await ctx.call({ action: 'save', sessionId: a, watchedSeconds: 100, positionSeconds: 100, coveredRanges: [[0, 100]] })).status, 200);
  ctx.clock.t += 1000;
  // Each of the other two sessions claims 100 more NEW seconds one second later: together far more than the clock allows.
  assert.equal((await ctx.call({ action: 'save', sessionId: b, watchedSeconds: 100, positionSeconds: 300, coveredRanges: [[200, 300]] })).status, 200);
  ctx.clock.t += 1000;
  assert.equal((await ctx.call({ action: 'save', sessionId: c, watchedSeconds: 100, positionSeconds: 500, coveredRanges: [[400, 500]] })).status, 200);
  const p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 100); // only the first claim was believed
  assert.deepEqual(p.ranges, [{ s: 0, e: 100 }]); // stored as maps: Firestore cannot hold an array inside an array
  assert.equal(p.coverageRejections, 2);
  // 62 real seconds in all: at most 2 x 62 plus ONE fixed slack, however many sessions saved (the old bound counted a 3 s slack per save).
  assert.ok(p.watchedSecondsTotal <= 2 * 62 + BUDGET_SLACK_SECONDS, `watch time ${p.watchedSecondsTotal} outran the clock`);
  assert.equal(p.completed, false);
});

test('nine parallel sessions cannot complete a lecture in a few seconds', async () => {
  const ctx = setup();
  const ids = [];
  for (let i = 0; i < 9; i += 1) ids.push((await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId);
  ctx.clock.t += 30000;
  for (let i = 0; i < ids.length; i += 1) {
    ctx.clock.t += 500;
    await ctx.call({ action: 'save', sessionId: ids[i], watchedSeconds: 60, positionSeconds: i * 60 + 60, coveredRanges: [[i * 60, i * 60 + 60]] });
  }
  assert.equal(progressDoc(ctx).completed, false);
  assert.ok(progressDoc(ctx).coveredSeconds <= 70, `covered ${progressDoc(ctx).coveredSeconds}s in about 35 real seconds`);
});

test('a second tab\'s overlapping claim never adds coverage twice', async () => {
  const ctx = setup();
  const a = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  const b = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  ctx.clock.t += 40000;
  await ctx.call({ action: 'save', sessionId: a, watchedSeconds: 40, positionSeconds: 40, coveredRanges: [[0, 40]] });
  ctx.clock.t += 3000;
  await ctx.call({ action: 'save', sessionId: b, watchedSeconds: 40, positionSeconds: 40, coveredRanges: [[0, 40]] }); // the same 40 seconds again
  assert.equal(progressDoc(ctx).coveredSeconds, 40);
  assert.equal(progressDoc(ctx).coverageRejections, 0); // an overlap grows nothing, so it is not even suspicious
});

test('coverage cannot be larger than the watch time reported for the same save', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  ctx.clock.t += 120000; // plenty of real time has passed
  // watchedSeconds says 10, but the ranges claim 100 seconds: refused as inconsistent before anything is stored.
  const r = await ctx.call({ action: 'save', sessionId: s, watchedSeconds: 10, positionSeconds: 100, coveredRanges: [[0, 100]] });
  assert.equal(r.status, 400);
  assert.equal(progressDoc(ctx), undefined);
});

test('repeated and overlapping intervals in one request add their union only', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  ctx.clock.t += 60000;
  const r = await ctx.call({ action: 'save', sessionId: s, watchedSeconds: 60, positionSeconds: 60, coveredRanges: [[0, 30], [0, 30], [10, 40], [20, 50], [30, 60]] });
  assert.equal(r.status, 200);
  assert.deepEqual(progressDoc(ctx).ranges, [{ s: 0, e: 60 }]);
  assert.equal(progressDoc(ctx).coveredSeconds, 60);
});

test('re-sending the same ranges again and again never inflates anything', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  for (let i = 0; i < 8; i += 1) {
    ctx.clock.t += 20000;
    await ctx.call({ action: 'save', sessionId: s, watchedSeconds: 30, positionSeconds: 30, coveredRanges: [[0, 30]] });
  }
  assert.equal(progressDoc(ctx).coveredSeconds, 30);
  assert.ok(progressDoc(ctx).watchedSecondsTotal <= 30);
});

test('completion is never taken back', async () => {
  const ctx = setup();
  let s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s, { watched: 560, ranges: [[0, 560]], end: true });
  assert.equal(progressDoc(ctx).completed, true);
  s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(ctx, s, { watched: 10, ranges: [[0, 10]], end: true });
  assert.equal(progressDoc(ctx).completed, true);
});

test('a free course creates no progress record at all', async () => {
  const ctx = setup({ ...seed(), 'courses/class-10': pub({ name: 'Class 10', free: true }) });
  const r = await ctx.call({ action: 'start', lectureId: 'L1' });
  assert.equal(r.status, 403);
  assert.equal(progressDoc(ctx), undefined);
});

test('a student sees only their own progress, whatever the request says', async () => {
  const ctx = setup();
  let s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 300, ranges: [[0, 300]], end: true });
  s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'bob')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true, token: 'bob' });

  const mine = await ctx.call({ action: 'my_progress', uid: 'bob', lectureId: 'L1' }, 'alice');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.items.length, 1);
  assert.equal(mine.body.items[0].percent, 50);
  assert.equal(mine.body.items[0].lectureTitle, 'Algebra 1');
  assert.equal(mine.body.items[0].courseName, 'Class 10');
  assert.equal(JSON.stringify(mine.body).includes('bob'), false);

  assert.equal((await ctx.call({ action: 'my_progress' }, null)).status, 401);
  assert.equal((await ctx.call({ action: 'my_progress' }, 'nope')).status, 401);
});

test('admin progress is role-checked: no token 401, a student 403, an admin sees student details and aggregates', async () => {
  const ctx = setup();
  let s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 560, ranges: [[0, 560]], end: true });
  s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'bob')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true, token: 'bob' });

  assert.equal((await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, null)).status, 401);
  assert.equal((await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, 'nope')).status, 401);
  const student = await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, 'alice');
  assert.equal(student.status, 403);
  assert.equal(JSON.stringify(student.body).includes('Alice'), false);

  const r = await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, 'boss');
  assert.equal(r.status, 200);
  const alice = r.body.items.find((i) => i.studentName === 'Alice Sharma');
  assert.ok(alice);
  assert.deepEqual([alice.lectureTitle, alice.courseName, alice.batchNames, alice.percent, alice.completed, alice.watchedSeconds], ['Algebra 1', 'Class 10', ['Morning batch'], 93.3, true, 560]);
  assert.ok(alice.lastWatchedAtMs > 0);
  const bob = r.body.items.find((i) => i.studentName === 'Student …bob'); // no display name: a neutral label, never the email
  assert.deepEqual([bob.percent, bob.completed, bob.batchNames], [16.7, false, []]);
  assert.deepEqual(r.body.aggregates, [{ lectureId: 'L1', lectureTitle: 'Algebra 1', courseName: 'Class 10', students: 2, completed: 1, withoutDuration: 0, watchedSeconds: 660, averagePercent: 55 }]);
  assert.equal(r.body.truncated, false);
});

test('admin progress needs a course or a lecture: there is no "everyone" listing', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true });
  const before = [...ctx.db.data.keys()].filter((k) => k.startsWith('auditEvents/')).length;
  for (const body of [{ action: 'admin_progress' }, { action: 'admin_progress', courseId: '' }, { action: 'admin_progress', courseId: '../x', reason: REASON }]) {
    assert.equal((await ctx.call(body, 'boss')).status, 400, JSON.stringify(body));
  }
  assert.equal([...ctx.db.data.keys()].filter((k) => k.startsWith('auditEvents/')).length, before); // a refused request is not a "view"
});

test('admin views of student watch progress are audited, without student identities or camera data', async () => {
  const ctx = setup();
  for (const who of ['alice', 'bob']) {
    const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, who)).body.sessionId;
    await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true, token: who });
  }
  ctx.clock.t += 5000;
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'boss');
  assert.equal(r.status, 200);
  const events = [...ctx.db.data.entries()].filter(([k]) => k.startsWith('auditEvents/')).map(([, v]) => v);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { type: 'watch_progress_viewed', uid: null, courseId: 'class-10', by: 'boss', scopeKind: 'lecture', lectureId: 'L1', reason: REASON, resultCount: 2, atMs: ctx.clock.t });
  const text = JSON.stringify(events[0]).toLowerCase();
  for (const word of ['alice', 'bob', 'camera', 'face', 'engagement', 'attention', 'email']) assert.equal(text.includes(word), false, word);
  await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, 'boss');
  assert.equal([...ctx.db.data.keys()].filter((k) => k.startsWith('auditEvents/')).length, 2); // every view, not just the first
  assert.equal([...ctx.db.data.values()].filter((v) => v && v.type === 'watch_progress_viewed' && v.scopeKind === 'course').length, 1);
});

test('students and signed-out callers leave no audit record and see no student data', async () => {
  const ctx = setup();
  await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, 'alice');
  await ctx.call({ action: 'admin_progress', courseId: 'class-10', reason: REASON }, null);
  assert.equal([...ctx.db.data.keys()].filter((k) => k.startsWith('auditEvents/')).length, 0);
});

test('if the audit record cannot be written, no student data is returned (fail closed)', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true });
  ctx.db.fail = (op, path) => path.startsWith('auditEvents/');
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'boss');
  assert.equal(r.status, 500);
  assert.equal(JSON.stringify(r.body).includes('Alice'), false);
});

test('admin progress returns names only: no email, no uid, no phone', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true });
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'boss');
  const text = JSON.stringify(r.body);
  assert.equal(text.includes('@'), false);
  assert.equal(/"uid"|"email"|"phone"/.test(text), false);
});

test('admin progress never returns ranges, ids of sessions or camera data', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true });
  const text = JSON.stringify((await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'boss')).body);
  for (const word of ['ranges', 'sessionId', 'engagement', 'face', 'camera', 'attention']) assert.equal(text.toLowerCase().includes(word.toLowerCase()), false, word);
});

test('lectures without a duration are visible to admins as "cannot complete", with no percentage', async () => {
  const ctx = setup(seed({}));
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true });
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'boss');
  assert.deepEqual([r.body.items[0].percent, r.body.items[0].completionStatus, r.body.items[0].completed], [null, 'duration_not_configured', false]);
  assert.deepEqual([r.body.aggregates[0].averagePercent, r.body.aggregates[0].withoutDuration], [null, 1]);
});

test('a revoked admin session is refused (the admin check uses the revocation-aware verifier)', async () => {
  const db = new FakeDb(seed());
  const handler = createLectureSessionHandler({
    verifyIdToken,
    verifyAdminToken: async () => { throw new Error('revoked'); },
    db,
  });
  const res = new MockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer boss' }, body: { action: 'admin_progress', courseId: 'class-10', reason: REASON } }, res);
  assert.equal(res.statusCode, 401);
});

// ---- the mandatory audit reason ----

const seeded = async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' }, 'alice')).body.sessionId;
  await playAndSave(ctx, s, { watched: 100, ranges: [[0, 100]], end: true });
  return ctx;
};
const auditCount = (ctx) => [...ctx.db.data.keys()].filter((k) => k.startsWith('auditEvents/')).length;

test('a missing reason is refused: no student data, no audit record', async () => {
  const ctx = await seeded();
  for (const extra of [{}, { reason: undefined }, { reason: null }, { reason: '' }, { reason: '   ' }]) {
    const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', ...extra }, 'boss');
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.equal(JSON.stringify(r.body).includes('Alice'), false);
    assert.equal(r.body.items, undefined);
  }
  assert.equal(auditCount(ctx), 0);
});

test('an invalid reason is refused: wrong type, too short, too long, control characters', async () => {
  const ctx = await seeded();
  const invalid = [123, true, ['a reason'], { a: 1 }, 'ab', '  a ', 'x'.repeat(201), 'line one\nline two', 'tab\there', 'null\u0000byte', 'bell\u0007 ring'];
  for (const reason of invalid) {
    const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason }, 'boss');
    assert.equal(r.status, 400, JSON.stringify(reason));
    assert.equal(r.body.items, undefined);
  }
  assert.equal(auditCount(ctx), 0);
});

test('valid reasons are accepted, trimmed and stored in the audit event', async () => {
  const ctx = await seeded();
  for (const reason of ['abc', '  Parent asked about progress  ', 'x'.repeat(200), 'Weekly review: Class 10 / Algebra']) {
    const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason }, 'boss');
    assert.equal(r.status, 200, reason);
  }
  const reasons = [...ctx.db.data.values()].filter((v) => v && v.type === 'watch_progress_viewed').map((v) => v.reason);
  assert.deepEqual(reasons.sort(), ['Parent asked about progress', 'Weekly review: Class 10 / Algebra', 'abc', 'x'.repeat(200)].sort());
});

test('the reason is validated before anything is read: an invalid one touches no student data', async () => {
  const ctx = await seeded();
  const reads = [];
  ctx.db.beforeRead = async (path) => { reads.push(path); };
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: 'no' }, 'boss');
  assert.equal(r.status, 400);
  assert.deepEqual(reads, []);
});

test('a student sending a reason still gets 403 and no audit record', async () => {
  const ctx = await seeded();
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: 'Checking batch attendance' }, 'alice');
  assert.equal(r.status, 403);
  assert.equal(auditCount(ctx), 0);
});

test('audit failure returns no report data, for every kind of failure', async () => {
  for (const failure of [(op, path) => path.startsWith('auditEvents/'), (op, path) => op === 'create' && path.startsWith('auditEvents/')]) {
    const ctx = await seeded();
    ctx.db.fail = failure;
    const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: REASON }, 'boss');
    assert.equal(r.status, 500);
    assert.equal(r.body.items, undefined);
    assert.equal(r.body.aggregates, undefined);
    const text = JSON.stringify(r.body);
    assert.equal(/Alice|Algebra|Class 10|Student/.test(text), false);
    assert.equal(auditCount(ctx), 0);
  }
});

test('the reason is stored only in the audit log, never returned in the report or kept with student progress', async () => {
  const ctx = await seeded();
  const r = await ctx.call({ action: 'admin_progress', lectureId: 'L1', reason: 'Parent asked about progress' }, 'boss');
  assert.equal(JSON.stringify(r.body).includes('Parent asked'), false);
  assert.equal(JSON.stringify(progressDoc(ctx)).includes('Parent asked'), false);
});

test('the deployed entry point wires the revocation-aware admin verifier and returns names only', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../api/lecture-session.js'), 'utf8');
  assert.match(src, /verifyAdminToken: \(token\) => admin\.getAuthAdmin\(\)\.verifyIdToken\(token, true\)/);
  assert.match(src, /map\.set\(u\.uid, \{ name: u\.displayName \|\| '' \}\)/);
  assert.doesNotMatch(src, /email|phoneNumber/i.source ? /u\.email|phoneNumber/ : /x/);
});

// ================= how ranges are stored (Firestore cannot hold an array inside an array) =================

const cov = require('../../api/_lib/watchCoverage');

/** Runs fn while capturing console.error lines. */
async function logged(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.map(String).join(' '));
  try { await fn(); } finally { console.error = orig; }
  return lines;
}
const snapshot = (ctx) => JSON.stringify([...ctx.db.data.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

/** One saved viewing of [0,100], then the stored list replaced by `stored` (simulating older or damaged data); returns the context. */
async function withStoredRanges(stored) {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  await playAndSave(ctx, sessionId, { watched: 100, ranges: [[0, 100]] });
  ctx.db.data.get('lectureProgress/alice_L1').ranges = stored;
  return { ctx };
}

test('storage: the server stores ranges as maps and the browser wire format is unchanged (pairs in, no ranges out)', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  const r = await playAndSave(ctx, sessionId, { watched: 100, ranges: [[0, 60], [80, 120]] }); // pairs from the browser
  assert.equal(r.status, 200);
  assert.deepEqual(progressDoc(ctx).ranges, [{ s: 0, e: 60 }, { s: 80, e: 120 }]);
  const mine = await ctx.call({ action: 'my_progress' });
  assert.equal(JSON.stringify(mine.body).includes('"ranges"'), false);
});

test('storage: an older pair-shaped stored list is read, gives the same coverage, and the next normal save writes maps', async () => {
  const control = setup();
  const c = (await control.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(control, c, { watched: 100, ranges: [[0, 100]] });
  const ctlSid = (await control.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(control, ctlSid, { watched: 100, ranges: [[100, 200]] });

  const legacy = setup();
  const l = (await legacy.call({ action: 'start', lectureId: 'L1' })).body.sessionId;
  await playAndSave(legacy, l, { watched: 100, ranges: [[0, 100]] });
  legacy.db.data.get('lectureProgress/alice_L1').ranges = [[0, 100]]; // the older shape
  const s2 = (await legacy.call({ action: 'start', lectureId: 'L1' })).body;
  assert.equal(s2.progress.percent, 16.7); // read from the older shape: 100 of 600 seconds
  await playAndSave(legacy, s2.sessionId, { watched: 100, ranges: [[100, 200]] });
  const [a, b] = [progressDoc(control), progressDoc(legacy)];
  assert.deepEqual([b.coveredSeconds, b.percent, b.watchedSecondsTotal], [a.coveredSeconds, a.percent, a.watchedSecondsTotal]);
  assert.deepEqual(b.ranges, [{ s: 0, e: 200 }]);
});

test('storage: damaged stored ranges stop the save before anything is computed or written (no wrong coverage, nothing changed)', async () => {
  const damaged = [
    'x', [5], [{ s: 1 }], [{ s: 5, e: 2 }], [{ s: 0, e: 100, extra: 1 }], [null], [[0, 100], { s: 100, e: 200 }], [{ s: 'a', e: 'b' }],
  ];
  for (const stored of damaged) {
    const { ctx } = await withStoredRanges(stored);
    const { sessionId } = (() => { // a session that started before the data was damaged
      const s = [...ctx.db.data.entries()].find(([k]) => k.startsWith('lectureSessions/'));
      return { sessionId: s[0].split('/')[1] };
    })();
    const before = snapshot(ctx);
    const writes = ctx.db.writes.length;
    const lines = await logged(async () => {
      const r = await playAndSave(ctx, sessionId, { watched: 100, ranges: [[100, 200]] });
      assert.equal(r.status, 500, JSON.stringify(stored));
      assert.equal(r.body.code, 'internal_error');
    });
    assert.equal(snapshot(ctx), before, `nothing may change: ${JSON.stringify(stored)}`);
    assert.equal(ctx.db.writes.length, writes);
    assert.ok(lines.some((l) => l.includes('stored_ranges_invalid')), 'the fixed code is logged');
    assert.equal(lines.join(' ').includes('Alice'), false);
  }
});

test('storage: more than MAX_STORED_RANGES stored ranges are refused, not cut down', async () => {
  const many = Array.from({ length: cov.MAX_STORED_RANGES + 1 }, (_, i) => ({ s: i * 2, e: i * 2 + 1 }));
  const { ctx } = await withStoredRanges(many);
  const sid = [...ctx.db.data.keys()].find((k) => k.startsWith('lectureSessions/')).split('/')[1];
  const before = snapshot(ctx);
  const lines = await logged(async () => {
    const r = await playAndSave(ctx, sid, { watched: 10, ranges: [[3000, 3010]] });
    assert.equal(r.status, 500);
  });
  assert.equal(snapshot(ctx), before);
  assert.equal(progressDoc(ctx).ranges.length, cov.MAX_STORED_RANGES + 1);
  assert.ok(lines.some((l) => l.includes('stored_ranges_invalid')));
});

test('storage: start with damaged stored ranges creates no session and reports no percentage', async () => {
  const ctx = setup();
  const { sessionId } = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  await playAndSave(ctx, sessionId, { watched: 100, ranges: [[0, 100]] });
  ctx.db.data.get('lectureProgress/alice_L1').ranges = [{ s: 'bad' }];
  const before = snapshot(ctx);
  const lines = await logged(async () => {
    const r = await ctx.call({ action: 'start', lectureId: 'L1' });
    assert.equal(r.status, 500);
    assert.equal(r.body.progress, undefined);
  });
  assert.equal(snapshot(ctx), before); // no new session document
  assert.ok(lines.some((l) => l.includes('stored_ranges_invalid')));
});

test('storage: a student with no stored ranges yet (a first save) is unaffected', async () => {
  const ctx = setup();
  const s = (await ctx.call({ action: 'start', lectureId: 'L1' })).body;
  assert.equal(s.progress.percent, 0);
  assert.equal((await playAndSave(ctx, s.sessionId, { watched: 30, ranges: [[0, 30]] })).status, 200);
});
