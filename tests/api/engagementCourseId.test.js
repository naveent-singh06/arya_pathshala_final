'use strict';

// N2: the course-level pending-erasure check must not depend on the window record alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, session, closeWindow } = require('./engagementHarness');
const data = require('../../api/_lib/engagementData');

const five = ['s1', 's2', 's3', 's4', 's5'];
const rep = (t) => t.call({ action: 'admin_reports', lectureId: 'LP', reason: 'Lecture review' }, 'root');
async function ready() {
  const t = setup();
  for (const u of five) await session(t, u);
  await closeWindow(t);
  return t;
}
const snaps = (t) => [...t.db.data.keys()].filter((k) => k.startsWith('engagementSnapshots/'));

test('N2: a window record WITHOUT courseId still refuses while a course-level erasure is pending', async () => {
  const t = await ready();
  const w = { ...t.db.data.get('engagementWindows/LP') };
  delete w.courseId;
  t.db.data.set('engagementWindows/LP', w);
  t.db.data.set('consents/s1_paid', { ...t.db.data.get('consents/s1_paid'), status: 'revoked', erasurePending: true });
  const r = await rep(t);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'report_unavailable');
  assert.equal(snaps(t).length, 0);
});

test('N2: a WRONG courseId in the window record does not hide a pending erasure of the real course', async () => {
  const t = await ready();
  t.db.data.set('engagementWindows/LP', { ...t.db.data.get('engagementWindows/LP'), courseId: 'other-course' });
  t.db.data.set('consents/s2_paid', { ...t.db.data.get('consents/s2_paid'), status: 'revoked', erasurePending: true });
  const r = await rep(t);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'report_unavailable');
});

test('N2: with the course resolved from the lecture the report still works when nothing is pending', async () => {
  const t = await ready();
  const w = { ...t.db.data.get('engagementWindows/LP') };
  delete w.courseId;
  t.db.data.set('engagementWindows/LP', w);
  const r = await rep(t);
  assert.equal(r.status, 200);
});

test('N2: erasureInProgress fails closed when no course id is known, and accepts a list', async () => {
  const t = setup();
  assert.equal(await data.erasureInProgress(t.db, null), true);
  assert.equal(await data.erasureInProgress(t.db, []), true);
  assert.equal(await data.erasureInProgress(t.db, ['paid']), false);
  t.db.data.set('consents/s1_paid', { ...t.db.data.get('consents/s1_paid'), erasurePending: true });
  assert.equal(await data.erasureInProgress(t.db, ['x', 'paid']), true);
});
