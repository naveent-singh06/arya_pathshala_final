'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLectureSessionHandler } = require('../../api/_lib/lectureSession');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' } };
const verifyIdToken = async (t) => {
  if (!tokens[t]) throw new Error('bad token');
  return tokens[t];
};

const pub = (extra = {}) => ({ status: 'published', ...extra });
const lecture = (classId, extra = {}) => pub({ classId, subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'L', youtubeVideoId: 'dQw4w9WgXcQ', ...extra });

function seed(extra = {}) {
  return {
    'subjects/s1': pub({ name: 'Maths' }),
    'chapters/c1': pub({ title: 'Ch' }),
    'topics/t1': pub({ title: 'T' }),
    // class-10: paid, monitoring on. neet: paid, monitoring on. class-9: paid, monitoring off.
    // class-free: no course document at all (an unclassified course, which means FREE).
    'courses/class-10': pub({ title: 'Class 10', free: false, monitoring: 'on' }),
    'courses/neet': pub({ title: 'NEET', free: false, monitoring: 'on' }),
    'courses/class-9': pub({ title: 'Class 9', free: false, monitoring: 'off' }),
    'lectures/L10': lecture('class-10'),
    'lectures/LNEET': lecture('neet'),
    'lectures/L9': lecture('class-9'),
    'lectures/LFREE': lecture('class-free', { monitoring: 'on' }),
    'lectures/LDRAFT': lecture('neet', { status: 'draft' }),
    ...extra,
  };
}

function setup(data = seed()) {
  const db = new FakeDb(data);
  const clock = { t: T0 };
  let n = 0;
  const handler = createLectureSessionHandler({ verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0') });
  const call = async (body, token = 'alice', method = 'POST') => {
    const res = new MockRes();
    await handler({ method, headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call };
}

const start = (call, lectureId, extra = {}, token) => call({ action: 'start', lectureId, ...extra }, token);

test('rejects missing and invalid tokens and the wrong method', async () => {
  const { call, db } = setup();
  assert.equal((await call({ action: 'start', lectureId: 'L10' }, null)).status, 401);
  assert.equal((await call({ action: 'start', lectureId: 'L10' }, 'nope')).status, 401);
  assert.equal((await call({}, 'alice', 'GET')).status, 405);
  assert.deepEqual(db.writes, []);
});

test('rejects malformed bodies', async () => {
  const { call } = setup();
  for (const body of [undefined, '', 'not json', [], { action: 'jump' }, { action: 'start' }, { action: 'start', lectureId: '../x' }, { action: 'start', lectureId: 5 }]) {
    const r = await call(body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test('start: the uid comes from the token, the clock from the server, and nothing personal is stored', async () => {
  const { call, db } = setup();
  const r = await start(call, 'L10', { uid: 'bob', startedAtMs: 1, watchedSeconds: 999, email: 'x@y.z', name: 'Kid' });
  assert.equal(r.status, 200);
  assert.match(r.body.sessionId, /^[a-f0-9]{32}$/);
  assert.equal(r.body.startedAtMs, T0);
  const s = db.data.get(`lectureSessions/${r.body.sessionId}`);
  assert.equal(s.uid, 'alice');
  assert.equal(s.startedAtMs, T0);
  assert.equal(s.watchedSeconds, 0);
  assert.deepEqual(Object.keys(s).sort(), [
    'chapterId', 'courseId', 'endReason', 'endedAtMs', 'guardianConsentVerified', 'lastSavedAtMs', 'lectureId', 'monitoringMode',
    'monitoringRequested', 'monitoringSource', 'positionSeconds', 'saveCount', 'startedAtMs', 'status', 'studentAssent', 'subjectId', 'topicId', 'uid', 'watchedSeconds',
  ]);
});

test('start: unknown, draft and orphaned lectures are not available', async () => {
  const { call } = setup(seed({ 'subjects/s1': { status: 'unpublished' } }));
  assert.equal((await start(call, 'nope')).status, 404);
  assert.equal((await start(call, 'LDRAFT')).status, 404);
  assert.equal((await start(call, 'L10')).status, 404); // its subject is unpublished
});

test('FREE COURSE: a lecture in a course with no document is FREE, even if the lecture says monitoring on', async () => {
  const { call, db } = setup();
  const before = db.writes.length;
  const plain = await start(call, 'LFREE');
  assert.equal(plain.status, 403);
  assert.equal(plain.body.code, 'tracking_not_available');
  const asked = await start(call, 'LFREE', { monitoring: { requested: true, studentAssent: true } });
  assert.equal(asked.status, 403);
  assert.equal(asked.body.code, 'monitoring_not_allowed');
  assert.equal(db.writes.length, before); // nothing was written
});

const COURSE_STATES = {
  'free: true': pub({ free: true, monitoring: 'off' }),
  'free field missing (unclassified)': pub({ title: 'K' }),
  'free is the string "false"': pub({ free: 'false', monitoring: 'on' }),
  'free is 0': pub({ free: 0, monitoring: 'on' }),
  'free is null': pub({ free: null, monitoring: 'on' }),
  'free is an object': pub({ free: {}, monitoring: 'on' }),
  'course document missing': null,
  'course is a draft': { status: 'draft', free: false, monitoring: 'on' },
  'course is unpublished': { status: 'unpublished', free: false, monitoring: 'on' },
};
const seedK = (course, extra = {}) => seed({ ...(course ? { 'courses/k': course } : {}), 'lectures/LK': lecture('k', { monitoring: 'on' }), 'batches/bk': pub({ classId: 'k', subjectIds: ['s1'], monitoring: 'on' }), 'users/alice/enrollments/bk': { classId: 'k' }, ...extra });
const sessionDocs = (db) => [...db.data.keys()].filter((k) => k.startsWith('lectureSessions/'));

test('start: 403 and NO session record for every free, unclassified, missing, invalid or unpublished course', async () => {
  for (const [name, course] of Object.entries(COURSE_STATES)) {
    const { call, db } = setup(seedK(course)); // the lecture and the batch both say monitoring "on"
    const r = await start(call, 'LK');
    assert.equal(r.status, 403, name);
    assert.equal(r.body.code, 'tracking_not_available', name);
    assert.equal(r.body.sessionId, undefined, name);
    assert.deepEqual(sessionDocs(db), [], name);
    assert.deepEqual(db.writes, [], name);
  }
});

test('start: a paid course with monitoring off still tracks plain watch time (only free courses are refused)', async () => {
  const { call } = setup(seedK(pub({ free: false, monitoring: 'off' }), { 'lectures/LK': lecture('k', { monitoring: 'off' }) }));
  assert.equal((await start(call, 'LK')).status, 200);
});

test('FREE COURSE: free true, free missing, free as a string, draft course - always refused', async () => {
  for (const course of [pub({ free: true, monitoring: 'on' }), pub({ monitoring: 'on' }), pub({ free: 'false', monitoring: 'on' }), { status: 'draft', free: false, monitoring: 'on' }]) {
    const { call } = setup(seed({ 'courses/neet': course, 'lectures/LNEET': lecture('neet', { monitoring: 'on' }), 'batches/b1': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'on' }) }));
    const r = await start(call, 'LNEET', { monitoring: { requested: true, studentAssent: true } });
    assert.equal(r.status, 403, JSON.stringify(course));
    assert.equal(r.body.code, 'monitoring_not_allowed');
  }
});

test('a paid course whose setting is off refuses monitoring; lecture "on" overrides a batch "off"', async () => {
  const ask = { monitoring: { requested: true, studentAssent: true } };
  const offByBatch = setup(seed({ 'batches/b1': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'off' }), 'users/alice/enrollments/b1': { classId: 'neet' } }));
  assert.equal((await start(offByBatch.call, 'LNEET', ask)).body.code, 'monitoring_not_allowed');
  // A lecture set to "on" beats the batch "off". The result is allowed by the setting; consent still blocks the camera.
  const lectureOn = setup(seed({
    'batches/b1': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'off' }),
    'users/alice/enrollments/b1': { classId: 'neet' },
    'lectures/LNEET': lecture('neet', { monitoring: 'on' }),
  }));
  const r = await start(lectureOn.call, 'LNEET');
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.monitoring.allowed, r.body.monitoring.source], [true, 'lecture']);
});

test('the student\'s own batch decides when several batches disagree', async () => {
  const data = seed({
    'courses/neet': pub({ free: false, monitoring: 'off' }),
    'batches/on': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'on' }),
    'batches/off': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'off' }),
    'users/alice/enrollments/on': { classId: 'neet' },
    'users/bob/enrollments/off': { classId: 'neet' },
  });
  const { call } = setup(data);
  const ask = { monitoring: { requested: true, studentAssent: true } };
  // Alice joined the "on" batch, so the setting allows monitoring; consent (below) is a separate gate.
  assert.equal((await start(call, 'LNEET', {}, 'alice')).body.monitoring.allowed, true);
  assert.equal((await start(call, 'LNEET', ask, 'bob')).body.code, 'monitoring_not_allowed');
});

test('a student gains nothing from a batch they did not join, in either direction', async () => {
  const batches = {
    'batches/on': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'on' }),
    'batches/off': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'off' }),
  };
  // Course OFF + someone else's "on" batch: a student who joined nothing is NOT monitored.
  const a = setup(seed({ 'courses/neet': pub({ free: false, monitoring: 'off' }), ...batches }));
  const r1 = await start(a.call, 'LNEET', {}, 'alice');
  assert.deepEqual([r1.body.monitoring.allowed, r1.body.monitoring.source], [false, 'course']);
  // Course ON + a batch "off" the student never joined: the course setting applies.
  const b = setup(seed({ 'courses/neet': pub({ free: false, monitoring: 'on' }), ...batches }));
  const r2 = await start(b.call, 'LNEET', {}, 'alice');
  assert.deepEqual([r2.body.monitoring.allowed, r2.body.monitoring.source], [true, 'course']);
  // An enrollment in a batch of another course, a draft batch, or a made-up id changes nothing.
  const c = setup(seed({
    'courses/neet': pub({ free: false, monitoring: 'off' }),
    'batches/other': pub({ classId: 'class-10', subjectIds: ['s1'], monitoring: 'on' }),
    'batches/draft': { status: 'draft', classId: 'neet', subjectIds: ['s1'], monitoring: 'on' },
    'users/alice/enrollments/other': { classId: 'neet' },
    'users/alice/enrollments/draft': { classId: 'neet' },
    'users/alice/enrollments/made-up': { classId: 'neet' },
  }));
  const r3 = await start(c.call, 'LNEET', {}, 'alice');
  assert.equal(r3.body.monitoring.allowed, false);
});

test('two joined batches that disagree: "off" wins, then "on", and free courses ignore both', async () => {
  const joined = {
    'batches/on': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'on' }),
    'batches/off': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'off' }),
    'users/alice/enrollments/on': { classId: 'neet' },
    'users/alice/enrollments/off': { classId: 'neet' },
  };
  const both = setup(seed({ 'courses/neet': pub({ free: false, monitoring: 'on' }), ...joined }));
  assert.deepEqual((await start(both.call, 'LNEET')).body.monitoring.allowed, false);
  const free = setup(seed({ 'courses/neet': pub({ free: true, monitoring: 'on' }), ...joined, 'batches/off': pub({ classId: 'neet', subjectIds: ['s1'], monitoring: 'on' }) }));
  const r = await start(free.call, 'LNEET');
  assert.deepEqual([r.status, r.body.code], [403, 'tracking_not_available']); // free: ignored the batches, and refused outright
});

test('consent: no course is exempt (NEET included); a tick-box, or any claim from the browser, is never enough', async () => {
  const { call, db } = setup();
  const noAssent = await start(call, 'LNEET', { monitoring: { requested: true } });
  assert.equal(noAssent.body.code, 'monitoring_without_consent');
  const before = db.writes.length;
  const claims = { requested: true, studentAssent: true, guardianConfirmed: true, guardianConsent: true, guardianConsentVerified: true, ageVerified: true, adult: true, age: 30 };
  for (const lectureId of ['LNEET', 'L10']) {
    const r = await start(call, lectureId, { monitoring: claims });
    assert.equal(r.status, 403, lectureId);
    assert.equal(r.body.code, 'consent_workflow_unavailable', lectureId);
  }
  assert.equal(db.writes.length, before); // no session, no biometric record, nothing stored
  // The same lecture still plays and is tracked as watch time only (no camera, no biometrics).
  const plain = await start(call, 'LNEET');
  assert.equal(plain.status, 200);
  const s = db.data.get(`lectureSessions/${plain.body.sessionId}`);
  assert.deepEqual([s.monitoringRequested, s.studentAssent, s.guardianConsentVerified], [false, false, false]);
});

test('a lecture can be watched without monitoring in a monitored course', async () => {
  const { call, db } = setup();
  const r = await start(call, 'L10');
  assert.equal(r.status, 200);
  assert.equal(db.data.get(`lectureSessions/${r.body.sessionId}`).monitoringRequested, false);
});

test('save: watch time grows, never shrinks, and cannot exceed the time that has passed', async () => {
  const { call, clock } = setup();
  const { sessionId } = (await start(call, 'L9')).body;
  clock.t += 30000;
  assert.deepEqual(await call({ action: 'save', sessionId, watchedSeconds: 25, positionSeconds: 40 }), { status: 200, body: { ok: true, status: 'active', watchedSeconds: 25, positionSeconds: 40, progress: { completed: false, percent: null } } });
  clock.t += 5000;
  const older = await call({ action: 'save', sessionId, watchedSeconds: 10, positionSeconds: 12 }); // a late, older save
  assert.equal(older.body.watchedSeconds, 25);
  clock.t += 5000;
  const inflated = await call({ action: 'save', sessionId, watchedSeconds: 3600, positionSeconds: 3600 });
  assert.equal(inflated.status, 400);
  assert.equal(inflated.body.code, 'implausible_watch_time');
  clock.t += 5000;
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: -1, positionSeconds: 0 })).status, 400);
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: 'lots', positionSeconds: 0 })).status, 400);
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: NaN, positionSeconds: 0 })).status, 400);
});

test('save: 2x playback is allowed, but not more', async () => {
  const { call, clock } = setup();
  const { sessionId } = (await start(call, 'L9')).body;
  clock.t += 60000;
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: 125, positionSeconds: 125 })).status, 200);
  clock.t += 5000;
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: 200, positionSeconds: 200 })).status, 400);
});

test('save cannot create a session, and nobody can touch someone else\'s', async () => {
  const { call, db } = setup();
  const ghost = 'a'.repeat(32);
  assert.equal((await call({ action: 'save', sessionId: ghost, watchedSeconds: 1, positionSeconds: 1 })).status, 404);
  assert.equal(db.data.has(`lectureSessions/${ghost}`), false);
  const { sessionId } = (await start(call, 'L9', {}, 'alice')).body;
  const theft = await call({ action: 'end', sessionId, watchedSeconds: 0, positionSeconds: 0 }, 'bob');
  assert.equal(theft.status, 404);
  assert.equal(db.data.get(`lectureSessions/${sessionId}`).status, 'active');
  assert.equal((await call({ action: 'save', sessionId: 'short', watchedSeconds: 1, positionSeconds: 1 })).status, 400);
});

test('save: saving twice within two seconds is rate limited', async () => {
  const { call, clock } = setup();
  const { sessionId } = (await start(call, 'L9')).body;
  clock.t += 10000;
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: 5, positionSeconds: 5 })).status, 200);
  clock.t += 500;
  const fast = await call({ action: 'save', sessionId, watchedSeconds: 6, positionSeconds: 6 });
  assert.equal(fast.status, 429);
  clock.t += 2000;
  assert.equal((await call({ action: 'save', sessionId, watchedSeconds: 8, positionSeconds: 8 })).status, 200);
});

test('end: finalises once, repeating it changes nothing, and saving afterwards is refused', async () => {
  const { call, db, clock } = setup();
  const { sessionId } = (await start(call, 'L9')).body;
  clock.t += 20000;
  const first = await call({ action: 'end', sessionId, reason: 'finished', watchedSeconds: 18, positionSeconds: 20 });
  assert.deepEqual(first.body, { ok: true, status: 'ended', watchedSeconds: 18, positionSeconds: 20, progress: { completed: false, percent: null } });
  const endedAt = db.data.get(`lectureSessions/${sessionId}`).endedAtMs;
  clock.t += 50000;
  const again = await call({ action: 'end', sessionId, reason: 'left', watchedSeconds: 40, positionSeconds: 50 });
  assert.equal(again.status, 200);
  assert.equal(again.body.watchedSeconds, 18); // the second call could not add time
  const s = db.data.get(`lectureSessions/${sessionId}`);
  assert.deepEqual([s.endedAtMs, s.endReason], [endedAt, 'finished']);
  const late = await call({ action: 'save', sessionId, watchedSeconds: 60, positionSeconds: 60 });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'session_ended');
  assert.equal((await call({ action: 'end', sessionId: 'b'.repeat(32), reason: 'bogus', watchedSeconds: 0, positionSeconds: 0 })).status, 400);
});

test('an old session expires instead of collecting time forever', async () => {
  const { call, clock } = setup();
  const { sessionId } = (await start(call, 'L9')).body;
  clock.t += 25 * 3600 * 1000;
  const r = await call({ action: 'save', sessionId, watchedSeconds: 10, positionSeconds: 10 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'session_expired');
});

test('opening lectures too quickly is rate limited per student, not for everyone', async () => {
  const { call, clock } = setup();
  for (let i = 0; i < 10; i += 1) assert.equal((await start(call, 'L9')).status, 200);
  assert.equal((await start(call, 'L9')).status, 429);
  assert.equal((await start(call, 'L9', {}, 'bob')).status, 200);
  clock.t += 61000;
  assert.equal((await start(call, 'L9')).status, 200);
});

test('errors never leak internals', async () => {
  const db = new FakeDb(seed());
  db.collection = () => {
    throw new Error('secret connection string');
  };
  const handler = createLectureSessionHandler({ verifyIdToken, db, now: () => T0 });
  const res = new MockRes();
  const orig = console.error;
  console.error = () => {};
  await handler({ method: 'POST', headers: { authorization: 'Bearer alice' }, body: { action: 'start', lectureId: 'L9' } }, res);
  console.error = orig;
  assert.equal(res.statusCode, 500);
  assert.doesNotMatch(res.text, /secret/);
});

// ---------- Revocation: every save re-reads the CURRENT course and lecture ----------

const paidSeed = () => seedK(pub({ free: false, monitoring: 'on' }));
async function openSession(extra) {
  const ctx = setup(extra || paidSeed());
  const r = await start(ctx.call, 'LK');
  assert.equal(r.status, 200);
  return { ...ctx, sessionId: r.body.sessionId };
}
const saveAt = (ctx, watched, token) => ctx.call({ action: 'save', sessionId: ctx.sessionId, watchedSeconds: watched, positionSeconds: watched }, token);
const watchedOf = (ctx) => ctx.db.data.get(`lectureSessions/${ctx.sessionId}`).watchedSeconds;

test('PAID -> FREE during an active session: the next save is refused, even though batch and lecture still say "on"', async () => {
  const ctx = await openSession();
  ctx.clock.t += 20000;
  assert.equal((await saveAt(ctx, 15)).status, 200);
  assert.equal(watchedOf(ctx), 15);
  ctx.db.data.set('courses/k', pub({ free: true, monitoring: 'off' })); // an Admin classifies the course as free
  assert.equal(ctx.db.data.get('lectures/LK').monitoring, 'on'); // children are untouched, as in real life
  assert.equal(ctx.db.data.get('batches/bk').monitoring, 'on');
  ctx.clock.t += 20000;
  const r = await saveAt(ctx, 30);
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'tracking_revoked');
  assert.equal(watchedOf(ctx), 15); // nothing was added
  ctx.clock.t += 20000;
  assert.equal((await saveAt(ctx, 31)).status, 403); // and it stays refused
});

test('save is refused after the course becomes unclassified, missing, unpublished or invalid', async () => {
  for (const [name, course] of Object.entries(COURSE_STATES)) {
    if (name === 'free: true') continue; // covered above
    const ctx = await openSession();
    ctx.clock.t += 20000;
    if (course) ctx.db.data.set('courses/k', course);
    else ctx.db.data.delete('courses/k');
    const r = await saveAt(ctx, 10);
    assert.equal(r.status, 403, name);
    assert.equal(r.body.code, 'tracking_revoked', name);
    assert.equal(watchedOf(ctx), 0, name);
  }
});

test('save is refused when the lecture or one of its parents is unpublished after the session started', async () => {
  for (const key of ['lectures/LK', 'subjects/s1', 'chapters/c1', 'topics/t1']) {
    const ctx = await openSession();
    ctx.clock.t += 20000;
    ctx.db.data.set(key, { ...ctx.db.data.get(key), status: 'unpublished' });
    const r = await saveAt(ctx, 10);
    assert.equal(r.status, 403, key);
    assert.equal(r.body.code, 'tracking_revoked', key);
    assert.equal(watchedOf(ctx), 0, key);
  }
  const gone = await openSession();
  gone.clock.t += 20000;
  gone.db.data.delete('lectures/LK');
  assert.equal((await saveAt(gone, 10)).status, 403);
});

test('every save re-reads the course: a course made paid again accepts saves again', async () => {
  const ctx = await openSession();
  ctx.db.data.set('courses/k', pub({ free: true }));
  ctx.clock.t += 20000;
  assert.equal((await saveAt(ctx, 10)).status, 403);
  ctx.db.data.set('courses/k', pub({ free: false, monitoring: 'on' }));
  ctx.clock.t += 20000;
  assert.equal((await saveAt(ctx, 10)).status, 200);
  assert.equal(watchedOf(ctx), 10);
});

test('end after revocation only closes the session: it adds no watch time and does not move the position', async () => {
  const ctx = await openSession();
  ctx.clock.t += 20000;
  assert.equal((await saveAt(ctx, 12)).status, 200);
  ctx.db.data.set('courses/k', pub({ free: true }));
  ctx.clock.t += 20000;
  const r = await ctx.call({ action: 'end', sessionId: ctx.sessionId, reason: 'left', watchedSeconds: 9999, positionSeconds: 9999 });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'ended');
  assert.equal(r.body.watchedSeconds, 12);
  const s = ctx.db.data.get(`lectureSessions/${ctx.sessionId}`);
  assert.deepEqual([s.status, s.watchedSeconds, s.positionSeconds, s.endReason], ['ended', 12, 12, 'left']);
  // Closed means closed: later saves and repeated ends change nothing.
  ctx.clock.t += 20000;
  assert.equal((await saveAt(ctx, 50)).status, 409);
  assert.equal((await ctx.call({ action: 'end', sessionId: ctx.sessionId, reason: 'finished', watchedSeconds: 50, positionSeconds: 50 })).body.watchedSeconds, 12);
});

test('end while access is still allowed behaves exactly as before', async () => {
  const ctx = await openSession();
  ctx.clock.t += 20000;
  const r = await ctx.call({ action: 'end', sessionId: ctx.sessionId, reason: 'finished', watchedSeconds: 18, positionSeconds: 18 });
  assert.deepEqual([r.status, r.body.watchedSeconds], [200, 18]);
});

test('a revoked session still looks like a missing one to everyone else', async () => {
  const ctx = await openSession();
  ctx.db.data.set('courses/k', pub({ free: true }));
  ctx.clock.t += 20000;
  const stranger = await saveAt(ctx, 5, 'bob');
  assert.equal(stranger.status, 404); // not 403: nothing about the lecture or its course is revealed
  assert.equal(stranger.body.code, 'session_not_found');
  const end = await ctx.call({ action: 'end', sessionId: ctx.sessionId, reason: 'left', watchedSeconds: 5, positionSeconds: 5 }, 'bob');
  assert.equal(end.status, 404);
  assert.equal(watchedOf(ctx), 0);
});

test('a database fault while re-checking is a 500, never mistaken for a revocation or silently allowed', async () => {
  const ctx = await openSession();
  ctx.clock.t += 20000;
  const real = ctx.db.collection.bind(ctx.db);
  ctx.db.collection = (name, ...rest) => {
    if (name === 'courses') throw new Error('backend down');
    return real(name, ...rest);
  };
  const orig = console.error;
  console.error = () => {};
  const r = await saveAt(ctx, 5);
  console.error = orig;
  assert.equal(r.status, 500);
  assert.equal(watchedOf(ctx), 0);
});
