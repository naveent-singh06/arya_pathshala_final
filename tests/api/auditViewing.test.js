'use strict';

// Phase 3D: looking at consent lists and audit logs is itself recorded, needs a reason, and fails closed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { T0, seed, setup, events } = require('./engagementHarness');

const base = () => seed({
  'auditEvents/1': { type: 'consent_recorded', uid: 'alice', courseId: 'paid', atMs: T0 - 1000 },
  'auditEvents/2': { type: 'tracking_started', uid: 'alice', courseId: 'paid', sessionId: 'x', atMs: T0 - 500 },
});
const list = (t, x = {}, token = 'root') => t.consent({ action: 'admin_list_audit', targetUid: 'alice', courseId: 'paid', reason: 'Subject access request', ...x }, token);

test('a reason is required for the audit log and the consent list; nothing is written without one', async () => {
  const t = setup({}, base());
  for (const reason of [undefined, '', '  ', 'x']) {
    const a = await list(t, { reason });
    const b = await t.consent({ action: 'admin_list_consents', reason }, 'root');
    assert.equal(a.status, 400);
    assert.equal(b.status, 400);
  }
  assert.equal(events(t, 'audit_log_viewed').length + events(t, 'consent_list_viewed').length, 0);
});

test('viewing writes an event with admin, time, reason and scope, and the event is not in the result it describes', async () => {
  const t = setup({}, base());
  const r = await list(t);
  assert.equal(r.status, 200);
  assert.equal(r.body.events.some((e) => e.type === 'audit_log_viewed'), false);
  const v = events(t, 'audit_log_viewed');
  assert.equal(v.length, 1);
  assert.equal(v[0].by, 'root');
  assert.equal(v[0].reason, 'Subject access request');
  assert.equal(v[0].scopeKind, 'student');
  assert.equal(v[0].targetUid, 'alice');
  assert.equal(typeof v[0].atMs, 'number');
  // by type: the previous view is visible in a second, separate lookup, never in its own
  const byType = await t.consent({ action: 'admin_list_audit', type: 'audit_log_viewed', reason: 'Review access' }, 'root');
  assert.equal(byType.body.events.length, 1);
  assert.equal(events(t, 'audit_log_viewed').length, 2);
  const c = await t.consent({ action: 'admin_list_consents', reason: 'Routine review' }, 'root');
  assert.equal(c.status, 200);
  assert.equal(events(t, 'consent_list_viewed')[0].scopeKind, 'consent_list');
});

test('fail closed: if the viewing event cannot be written, no audit data or consent list is returned', async () => {
  const t = setup({}, base());
  t.db.fail = (op, path) => path.startsWith('auditEvents/') && op !== 'delete';
  const a = await list(t);
  const b = await t.consent({ action: 'admin_list_consents', reason: 'Routine review' }, 'root');
  for (const r of [a, b]) {
    assert.notEqual(r.status, 200);
    assert.equal(r.body.events, undefined);
    assert.equal(r.body.rows, undefined);
  }
});

test('viewing is admin only', async () => {
  const t = setup({}, base());
  assert.equal((await list(t, {}, 'alice')).status, 403);
  assert.equal((await list(t, {}, null)).status, 401);
  assert.equal(events(t, 'audit_log_viewed').length, 0);
});

test('viewing events about a student are redacted when that student\'s camera data is erased', async () => {
  const t = setup({}, base());
  await list(t);
  await t.call({ action: 'delete_my_reports' }, 'alice');
  const v = events(t, 'audit_log_viewed')[0];
  assert.equal(v.targetUid, null);
  assert.equal(v.erased, true);
  assert.equal(v.atMs % 86400000, 0);
  assert.equal(v.reason, 'Subject access request');
  // the consent audit event is kept (pending legal review)
  assert.equal(events(t, 'consent_recorded')[0].uid, 'alice');
});

test('M1: individual tracking events are never listed, by student or by type; consent events still are', async () => {
  const t = setup({}, base());
  const student = await list(t);
  assert.equal(student.status, 200);
  assert.equal(student.body.events.some((e) => e.type === 'tracking_started' || e.type === 'tracking_ended'), false);
  assert.equal(student.body.events.some((e) => e.type === 'consent_recorded'), true);
  for (const type of ['tracking_started', 'tracking_ended']) {
    const r = await t.consent({ action: 'admin_list_audit', type, reason: 'Routine review' }, 'root');
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'type_not_available');
    assert.equal(r.body.events, undefined);
  }
  const text = JSON.stringify(student.body);
  assert.equal(text.includes('sessionId'), false);
});
