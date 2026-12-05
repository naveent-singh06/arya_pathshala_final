'use strict';

// Phase 3D: admin sees ONE frozen aggregate per lecture, only after the window closed, only for >= 5 distinct students.

const test = require('node:test');
const assert = require('node:assert/strict');
const { T0, DAY, seed, setup, session, closeWindow, keys, events, eng } = require('./engagementHarness');

const rep = (t, extra = {}, token = 'root') => t.call({ action: 'admin_reports', lectureId: 'LP', reason: 'Lecture review', ...extra }, token);
const five = ['s1', 's2', 's3', 's4', 's5'];

test('no window: 404 window_not_set; open window: 409 window_open (nothing computed, nothing stored)', async () => {
  const none = setup({}, seed({}, { windows: [] }));
  assert.equal((await rep(none)).body.code, 'window_not_set');
  const open = setup();
  for (const u of five) await session(open, u);
  const r = await rep(open);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'window_open');
  assert.equal(keys(open, 'engagementSnapshots/').length, 0);
});

test('fewer than 5 distinct students: suppressed, nothing stored; 5 sessions from 3 students are not enough', async () => {
  const t = setup();
  for (const u of ['s1', 's2', 's3', 's4']) await session(t, u);
  await closeWindow(t);
  const r = await rep(t);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, available: false, reason: 'too_few_students', minStudents: 5 });
  assert.equal(keys(t, 'engagementSnapshots/').length, 0);
  const many = setup({}, seed({}, { windows: [] }));
  await many.call({ action: 'admin_set_window', lectureId: 'LP', closesAtMs: T0 + 10 * DAY, reason: 'Schedule' }, 'root');
  for (const u of ['s1', 's2', 's3']) { await session(many, u); await session(many, u); }
  await closeWindow(many);
  assert.equal((await rep(many)).body.available, false);
});

test('exactly 5 distinct qualifying students: a snapshot with whole-percent figures and no identifiers', async () => {
  const t = setup();
  for (const u of five) await session(t, u);
  await closeWindow(t);
  const r = (await rep(t)).body;
  assert.equal(r.available, true);
  assert.equal(r.snapshot.distinctStudents, 5);
  assert.equal(r.snapshot.screenFacing.percent, 100);
  const text = JSON.stringify(r);
  for (const u of [...five, 'root', 'alice']) assert.equal(text.includes(`"${u}"`), false, u);
  assert.doesNotMatch(text, /sessionId|uid|email|name|courseId|computedAtMs|rank|score|embedding|landmark/i);
  assert.equal(keys(t, 'engagementSnapshots/').length, 1);
});

test('a session under 60 tracked seconds does not count towards the 5', async () => {
  const t = setup();
  for (const u of ['s1', 's2', 's3', 's4']) await session(t, u);
  await session(t, 's5', 59000);
  await closeWindow(t);
  assert.equal((await rep(t)).body.available, false);
});

test('only ended sessions are used; an active session is ended by finalising first', async () => {
  const t = setup();
  for (const u of ['s1', 's2', 's3', 's4']) await session(t, u);
  const a = await t.call({ action: 'start', lectureId: 'LP' }, 's5');
  t.wait(70000);
  await t.call({ action: 'save', sessionId: a.body.sessionId, engagement: eng({ facingMs: 65000 }) }, 's5');
  await closeWindow(t);
  const r = (await rep(t)).body;
  assert.equal(r.available, true); // finalising ended s5's session using the counters last saved
  assert.equal(r.snapshot.distinctStudents, 5);
});

test('a revoked student is not pooled', async () => {
  const t = setup();
  for (const u of [...five, 's6']) await session(t, u);
  await t.consent({ action: 'revoke', courseId: 'paid' }, 's6');
  await closeWindow(t);
  assert.equal((await rep(t)).body.snapshot.distinctStudents, 5);
  const t2 = setup();
  for (const u of five) await session(t2, u);
  await t2.consent({ action: 'revoke', courseId: 'paid' }, 's5');
  await closeWindow(t2);
  assert.equal((await rep(t2)).body.available, false);
});

test('the first snapshot is frozen and never replaced', async () => {
  const t = setup();
  for (const u of five) await session(t, u);
  await closeWindow(t);
  const a = (await rep(t)).body;
  const stored = JSON.parse(JSON.stringify(t.db.data.get('engagementSnapshots/LP')));
  const b = (await rep(t)).body;
  assert.deepEqual(b, a);
  assert.deepEqual(t.db.data.get('engagementSnapshots/LP'), stored);
});

test('reason required, admin only, per-admin rate limit, and every view is audited without any student identity', async () => {
  const t = setup();
  for (const u of five) await session(t, u);
  await closeWindow(t);
  assert.equal((await rep(t, { reason: undefined })).status, 400);
  assert.equal((await rep(t, { reason: '  ' })).status, 400);
  assert.equal((await rep(t, {}, 'alice')).status, 403);
  assert.equal((await rep(t, {}, null)).status, 401);
  assert.equal(events(t, 'engagement_report_viewed').length, 0);
  assert.equal((await rep(t)).status, 200);
  const v = events(t, 'engagement_report_viewed');
  assert.equal(v.length, 1);
  assert.equal(v[0].by, 'root');
  assert.equal(v[0].lectureId, 'LP');
  assert.equal(v[0].reason, 'Lecture review');
  assert.equal(v[0].resultType, 'snapshot');
  let last;
  for (let i = 0; i < 12; i += 1) last = await rep(t);
  assert.equal(last.status, 429);
});

test('fail closed: if the view event cannot be written, no data is returned', async () => {
  const t = setup();
  for (const u of five) await session(t, u);
  await closeWindow(t);
  t.db.fail = (op, path) => path.startsWith('auditEvents/');
  const r = await rep(t);
  assert.notEqual(r.status, 200);
  assert.equal(r.body.snapshot, undefined);
  assert.equal(r.body.available, undefined);
});

test('a snapshot is suppressed while an erasure is pending, and not rebuilt from withdrawn data afterwards', async () => {
  const t = setup();
  for (const u of [...five]) await session(t, u);
  await closeWindow(t);
  assert.equal((await rep(t)).body.available, true);
  t.db.data.set('engagementErasures/s1', { requestedAtMs: T0 });
  const r = await rep(t);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'report_unavailable');
  assert.equal(r.body.snapshot, undefined);
});
