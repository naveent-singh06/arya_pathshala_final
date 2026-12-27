'use strict';

// Phase 3D: "Delete camera-tracking data". Scope is camera-tracking data ONLY. Failure keeps it pending, never "deleted".

const test = require('node:test');
const assert = require('node:assert/strict');
const { T0, seed, setup, session, closeWindow, keys, events, openWindow } = require('./engagementHarness');
const { POLICY_VERSION } = require('../../api/_lib/consent');

const five = ['s1', 's2', 's3', 's4', 's5'];
const rep = (t) => t.call({ action: 'admin_reports', lectureId: 'LP', reason: 'Lecture review' }, 'root');
const mineOf = (t, uid) => keys(t, 'engagementSessions/').filter((k) => t.db.data.get(k).uid === uid);

async function withData(extra = {}) {
  const t = setup({}, seed({
    'lectureSessions/keep': { uid: 's1', lectureId: 'LP', watchedSeconds: 500 },
    'engagementWindows/LQ': openWindow('LQ'),
    ...extra,
  }));
  for (const u of five) await session(t, u);
  await session(t, 's1', 70000, 'LQ');
  return t;
}

test('course consent withdrawal deletes that course\'s engagement data, redacts audit, and clears the pending flag', async () => {
  const t = await withData();
  const r = await t.consent({ action: 'revoke', courseId: 'paid' }, 's1');
  assert.equal(r.status, 200);
  assert.equal(r.body.engagementData, 'deleted');
  assert.equal(mineOf(t, 's1').length, 0);
  assert.equal(mineOf(t, 's2').length, 1); // other students untouched
  const c = t.db.data.get('consents/s1_paid');
  assert.equal(c.status, 'revoked'); // the consent record itself is kept
  assert.equal(c.erasurePending, false);
  const tracked = [...t.db.data].filter(([k, v]) => k.startsWith('auditEvents/') && ['tracking_started', 'tracking_ended'].includes(v.type));
  const redacted = tracked.filter(([, v]) => v.erased === true);
  assert.equal(redacted.length, 4); // s1: 2 sessions x (started + ended)
  redacted.forEach(([, v]) => { assert.equal(v.uid, null); assert.equal(v.sessionId, null); assert.equal(v.courseId, null); assert.equal(v.atMs % 86400000, 0); });
  assert.equal(events(t, 'consent_revoked').length, 1); // consent audit kept
  assert.equal(t.db.data.has('lectureSessions/keep'), true); // watch time untouched
});

test('full erasure request deletes all courses; scope is stated and does not claim more', async () => {
  const t = await withData();
  const r = await t.call({ action: 'delete_my_reports' }, 's1');
  assert.equal(r.body.scope, 'camera_tracking_data_only');
  assert.equal(r.body.engagementData, 'deleted');
  assert.match(r.body.message, /Consent records, guardian evidence, lecture watch time and your account are not part of this and were not deleted/);
  assert.equal(mineOf(t, 's1').length, 0);
  assert.equal(keys(t, 'activeEngagement/').filter((k) => t.db.data.get(k).uid === 's1').length, 0);
  assert.equal(t.db.data.has('consents/s1_paid'), true);
  assert.equal(t.db.data.get('consents/s1_paid').status, 'active');
  assert.equal(t.db.data.has('lectureSessions/keep'), true);
  assert.equal(keys(t, 'engagementErasures/').length, 0); // pending record removed only after verification
});

test('guardian withdrawal deletes that course\'s data and keeps guardian/consent audit', async () => {
  const kid = { ageBand: '13to17', declaredAgeBand: '13to17', guardian: { status: 'verified', method: 'admin_review', verifiedAtMs: T0, expiresAtMs: T0 + 1e9 } };
  const t = setup({}, seed({ 'consents/kid_paid': { ...seed()['consents/s1_paid'], uid: 'kid', ...kid } }));
  t.db.data.set('engagementSessions/x1', { uid: 'kid', courseId: 'paid', lectureId: 'LP', status: 'ended', counters: {} });
  const r = await t.consent({ action: 'admin_withdraw_guardian', targetUid: 'kid', courseId: 'paid', evidenceRef: 'ticket-9', reason: 'Guardian called' }, 'root');
  assert.equal(r.status, 200);
  assert.equal(r.body.engagementData, 'deleted');
  assert.equal(t.db.data.has('engagementSessions/x1'), false);
  assert.equal(events(t, 'guardian_withdrawn').length, 1);
  assert.equal(t.db.data.get('consents/kid_paid').erasurePending, false);
});

test('a failing deletion is reported as pending, never as deleted, and the retry completes it', async () => {
  const t = await withData();
  t.db.fail = (op, path) => op === 'delete' && path.startsWith('engagementSessions/');
  const r = await t.call({ action: 'delete_my_reports' }, 's1');
  assert.equal(r.status, 200);
  assert.equal(r.body.engagementData, 'pending');
  assert.doesNotMatch(r.body.message, /was deleted\./);
  assert.equal(keys(t, 'engagementErasures/').length, 1);
  assert.equal(events(t, 'engagement_erased').length, 0);
  t.db.fail = null;
  const retry = await t.call({ action: 'admin_retry_erasures' }, 'root');
  assert.deepEqual(retry.body, { ok: true, found: 1, completed: 1, stillPending: 0 });
  assert.equal(mineOf(t, 's1').length, 0);
  assert.equal(keys(t, 'engagementErasures/').length, 0);
});

test('course withdrawal failure keeps erasurePending, and the student own reports are hidden meanwhile', async () => {
  const t = await withData();
  t.db.fail = (op, path) => op === 'delete' && path.startsWith('engagementSessions/');
  const r = await t.consent({ action: 'revoke', courseId: 'paid' }, 's1');
  assert.equal(r.body.engagementData, 'pending');
  assert.equal(t.db.data.get('consents/s1_paid').erasurePending, true);
  const mine = await t.call({ action: 'my_reports' }, 's1');
  assert.deepEqual(mine.body.reports, []);
  // consent can not be recorded on top of data still being deleted
  const rec = await t.consent({ action: 'record', lectureId: 'LP', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 's1');
  assert.equal(rec.status, 409);
  assert.equal(rec.body.code, 'erasure_pending');
  t.db.fail = null;
  assert.equal((await t.call({ action: 'my_reports' }, 's1')).status, 200); // my_reports retries the erasure itself
  assert.equal(t.db.data.get('consents/s1_paid').erasurePending, false);
});

test('tracking cannot start while an erasure is pending', async () => {
  const t = setup({}, seed({ 'engagementErasures/s1': { requestedAtMs: T0 } }));
  const r = await t.call({ action: 'start', lectureId: 'LP' }, 's1');
  assert.equal(r.status, 403);
  assert.equal(keys(t, 'engagementSessions/').length, 0);
});

test('a snapshot is deleted FIRST, never served while pending, and not rebuilt when fewer than 5 students remain', async () => {
  const t = await withData();
  await closeWindow(t);
  assert.equal((await rep(t)).body.available, true);
  assert.equal(keys(t, 'engagementSnapshots/').length, 1);
  // fail only the session deletes: the snapshot must already be gone
  t.db.fail = (op, path) => op === 'delete' && path.startsWith('engagementSessions/');
  await t.consent({ action: 'revoke', courseId: 'paid' }, 's1');
  assert.equal(keys(t, 'engagementSnapshots/').length, 0);
  const blocked = await rep(t);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.snapshot, undefined);
  assert.equal(keys(t, 'engagementSnapshots/').length, 0); // nothing rebuilt while pending
  t.db.fail = null;
  await t.call({ action: 'admin_retry_erasures' }, 'root');
  const after = await rep(t);
  assert.deepEqual(after.body, { ok: true, available: false, reason: 'too_few_students', minStudents: 5 }); // 4 students left
  assert.equal(keys(t, 'engagementSnapshots/').length, 0);
});

test('an in-flight save after erasure finds no session (404) and stores nothing', async () => {
  const t = setup();
  const s = await t.call({ action: 'start', lectureId: 'LP' }, 's1');
  await t.call({ action: 'delete_my_reports' }, 's1');
  t.wait(10000);
  const r = await t.call({ action: 'save', sessionId: s.body.sessionId, engagement: { counters: { facingMs: 5000, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0 } } }, 's1');
  assert.equal(r.status, 404);
  assert.equal(mineOf(t, 's1').length, 0);
});

test('admin_retry_erasures: admin only, independent per item, continues after a failure, counts only', async () => {
  const t = await withData();
  t.db.data.set('engagementErasures/s2', { requestedAtMs: T0 }); // erasure requests recorded after the data exists
  t.db.data.set('engagementErasures/s3', { requestedAtMs: T0 });
  assert.equal((await t.call({ action: 'admin_retry_erasures' }, 's1')).status, 403);
  assert.equal((await t.call({ action: 'admin_retry_erasures' }, null)).status, 401);
  // the first item fails, the second must still be processed
  t.db.fail = (op, path) => op === 'delete' && path === `engagementSessions/${mineOf(t, 's2')[0].split('/')[1]}`;
  const r = await t.call({ action: 'admin_retry_erasures' }, 'root');
  assert.deepEqual(r.body, { ok: true, found: 2, completed: 1, stillPending: 1 });
  assert.equal(mineOf(t, 's3').length, 0);
  assert.equal(mineOf(t, 's2').length, 1);
  assert.doesNotMatch(JSON.stringify(r.body), /s2|s3|uid|session/);
  const ev = events(t, 'engagement_erasure_retry');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].by, 'root');
  assert.equal(ev[0].found, 2);
});

test('admin erase of a student needs a reason and evidence reference and names the admin, not the student, in the audit', async () => {
  const t = await withData();
  assert.equal((await t.call({ action: 'admin_erase_student_engagement', targetUid: 's1', reason: 'Request received' }, 'root')).status, 400);
  const r = await t.call({ action: 'admin_erase_student_engagement', targetUid: 's1', evidenceRef: 'ticket-5', reason: 'Request received' }, 'root');
  assert.equal(r.body.engagementData, 'deleted');
  const ev = events(t, 'engagement_erased');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].by, 'root');
  assert.equal(JSON.stringify(ev[0]).includes('s1'), false);
});
