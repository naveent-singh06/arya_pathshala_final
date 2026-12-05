'use strict';

// Phase 3D: the lecture "window". Server clock only; an admin sets the closing time; it can only be shortened or closed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { T0, DAY, seed, setup, session, closeWindow, keys, events, eng } = require('./engagementHarness');
const { MAX_WINDOW_AHEAD_DAYS } = require('../../api/_lib/engagementData');

const set = (t, closesAtMs, extra = {}, token = 'root') => t.call({ action: 'admin_set_window', lectureId: 'LP', closesAtMs, reason: 'Course schedule', ...extra }, token);

test('no window: starting is refused and nothing is stored', async () => {
  const t = setup({}, seed({}, { windows: [] }));
  const r = await t.call({ action: 'start', lectureId: 'LP' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'window_not_open');
  assert.deepEqual(r.body.reasons, ['window_not_set']);
  assert.equal(keys(t, 'engagementSessions/').length, 0);
});

test('an open window allows a start; a closed one refuses it', async () => {
  const t = setup();
  assert.equal((await t.call({ action: 'start', lectureId: 'LP' })).status, 200);
  assert.equal((await closeWindow(t)).body.state, 'closed');
  const r = await t.call({ action: 'start', lectureId: 'LP' }, 'bob');
  assert.equal(r.status, 403);
  assert.deepEqual(r.body.reasons, ['window_closed']);
});

test('the window also closes by the server clock alone when its time has passed', async () => {
  const t = setup();
  t.wait(31 * DAY);
  const r = await t.call({ action: 'start', lectureId: 'LP' });
  assert.deepEqual(r.body.reasons, ['window_closed']);
});

test('admin_set_window: admin only, reason required, creates, shortens, never extends', async () => {
  const t = setup({}, seed({}, { windows: [] }));
  assert.equal((await set(t, T0 + 10 * DAY, {}, 'alice')).status, 403);
  assert.equal((await set(t, T0 + 10 * DAY, { reason: '' })).status, 400);
  const made = await set(t, T0 + 10 * DAY);
  assert.equal(made.status, 200);
  assert.equal(made.body.state, 'open');
  assert.equal(made.body.closesAtMs, T0 + 10 * DAY);
  const shorter = await set(t, T0 + 5 * DAY);
  assert.equal(shorter.body.closesAtMs, T0 + 5 * DAY);
  const longer = await set(t, T0 + 6 * DAY);
  assert.equal(longer.status, 409);
  assert.equal(longer.body.code, 'window_extension_not_allowed');
  assert.equal(t.db.data.get('engagementWindows/LP').closesAtMs, T0 + 5 * DAY);
  const same = await set(t, T0 + 5 * DAY);
  assert.equal(same.status, 200);
  assert.equal(events(t, 'engagement_window_set').length, 2); // created + shortened; the unchanged call is not an event
  assert.ok(events(t, 'engagement_window_set').every((e) => e.reason === 'Course schedule' && e.by === 'root'));
});

test('closing time must be a future integer and within the typo-guard limit (a limit, never a default)', async () => {
  const t = setup({}, seed({}, { windows: [] }));
  assert.equal(MAX_WINDOW_AHEAD_DAYS, 400);
  assert.equal((await set(t, T0 - 1)).body.code, 'window_in_past');
  assert.equal((await set(t, T0)).body.code, 'window_in_past');
  assert.equal((await set(t, T0 + 401 * DAY)).body.code, 'window_too_far');
  assert.equal((await set(t, 'tomorrow')).status, 400);
  assert.equal((await set(t, undefined)).status, 400);
  assert.equal(keys(t, 'engagementWindows/').length, 0); // nothing was created by the refused calls
  assert.equal((await set(t, T0 + 400 * DAY)).status, 200);
  const none = await t.call({ action: 'admin_window', lectureId: 'LQ' }, 'root');
  assert.equal(none.body.state, 'none'); // no default window is ever invented
  assert.equal(none.body.closesAtMs, null);
});

test('close now: idempotent; a closed window never reopens, and extension or reset is refused (incl. retries)', async () => {
  const t = setup();
  const a = await closeWindow(t);
  const closedAt = a.body.closedAtMs;
  t.wait(5000);
  const b = await closeWindow(t);
  assert.equal(b.body.closedAtMs, closedAt);
  assert.equal(events(t, 'engagement_window_closed').length, 1);
  for (let i = 0; i < 3; i += 1) {
    const r = await set(t, T0 + 20 * DAY);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'window_closed');
  }
  assert.equal((await t.call({ action: 'admin_window', lectureId: 'LP' }, 'root')).body.state, 'closed');
  assert.equal((await t.call({ action: 'admin_close_window', lectureId: 'LQ', reason: 'Class finished' }, 'root')).body.code, 'window_not_set');
});

test('concurrent set and close: the window ends up closed and never reopened', async () => {
  const t = setup();
  await Promise.all([closeWindow(t), set(t, T0 + 20 * DAY), closeWindow(t)]);
  assert.equal((await t.call({ action: 'admin_window', lectureId: 'LP' }, 'root')).body.state, 'closed');
  assert.equal((await set(t, T0 + 20 * DAY)).status, 409);
});

test('closing refuses further saves (403), and an end after close adds no counters', async () => {
  const t = setup();
  const r = await t.call({ action: 'start', lectureId: 'LP' });
  t.wait(10000);
  assert.equal((await t.call({ action: 'save', sessionId: r.body.sessionId, engagement: eng({ facingMs: 8000 }) })).status, 200);
  await closeWindow(t);
  t.wait(10000);
  const s = await t.call({ action: 'save', sessionId: r.body.sessionId, engagement: eng({ facingMs: 16000 }) });
  assert.equal(s.status, 403);
  assert.equal(s.body.code, 'tracking_revoked');
  await t.call({ action: 'end', sessionId: r.body.sessionId, reason: 'lecture_ended', engagement: eng({ facingMs: 19000 }) });
  assert.equal(t.db.data.get(`engagementSessions/${r.body.sessionId}`).counters.facingMs, 8000);
});

test('an admin report asks the window to finalise: sessions still active are ended as window_closed', async () => {
  const t = setup();
  const r = await t.call({ action: 'start', lectureId: 'LP' });
  await closeWindow(t);
  const rep = await t.call({ action: 'admin_reports', lectureId: 'LP', reason: 'Review' }, 'root');
  assert.equal(rep.status, 200);
  const s = t.db.data.get(`engagementSessions/${r.body.sessionId}`);
  assert.equal(s.status, 'ended');
  assert.equal(s.endReason, 'window_closed');
});

test('window admin actions are admin-only and need a valid lecture id', async () => {
  const t = setup();
  for (const a of ['admin_window', 'admin_set_window', 'admin_close_window']) {
    assert.equal((await t.call({ action: a, lectureId: 'LP', closesAtMs: T0 + DAY, reason: 'r' }, null)).status, 401, a);
    assert.equal((await t.call({ action: a, lectureId: 'LP', closesAtMs: T0 + DAY, reason: 'r' }, 'alice')).status, 403, a);
  }
  assert.equal((await t.call({ action: 'admin_window', lectureId: '../x' }, 'root')).status, 400);
});
