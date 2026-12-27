'use strict';

// Remediation of the independent audit (H2, M1, M3, M6 server side). These tests INTERLEAVE requests: FakeDb can run another
// request in the middle of one (beforeRead) and its transactions detect conflicting writes and retry, like Firestore's.
// They show the logic is correct under those interleavings. They do NOT prove behaviour on a real Firestore server.

const test = require('node:test');
const assert = require('node:assert/strict');
const { T0, seed, setup, session, closeWindow, keys, events, openWindow } = require('./engagementHarness');
const data = require('../../api/_lib/engagementData');

const five = ['s1', 's2', 's3', 's4', 's5'];
const rep = (t) => t.call({ action: 'admin_reports', lectureId: 'LP', reason: 'Lecture review' }, 'root');

async function ready() {
  const t = setup();
  for (const u of five) await session(t, u);
  await closeWindow(t);
  return t;
}
/** Runs `fn` once, the first time the report code reads `path`: i.e. in the MIDDLE of the report. */
function onceAt(t, match, fn) {
  let armed = true;
  t.db.beforeRead = async (path) => {
    if (!armed || !match(path)) return;
    armed = false;
    const hook = t.db.beforeRead;
    t.db.beforeRead = null; // the injected request runs without the hook
    await fn();
    t.db.beforeRead = hook;
  };
}

test('H2: an erasure that starts AND finishes while the snapshot is being built discards that snapshot', async () => {
  const t = await ready();
  onceAt(t, (p) => p === 'consents/s1_paid', async () => {
    const r = await t.call({ action: 'delete_my_reports' }, 's1'); // a complete erasure, in the middle of the report
    assert.equal(r.body.engagementData, 'deleted');
  });
  const r = await rep(t);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'report_unavailable');
  assert.equal(r.body.snapshot, undefined);
  assert.equal(keys(t, 'engagementSnapshots/').length, 0); // nothing containing s1's contribution was stored
  assert.equal(keys(t, 'engagementErasures/').length, 0); // and the erasure itself had completed
  // afterwards only 4 students remain: no snapshot may ever exist for this lecture
  const after = await rep(t);
  assert.deepEqual(after.body, { ok: true, available: false, reason: 'too_few_students', minStudents: 5 });
  assert.equal(keys(t, 'engagementSnapshots/').length, 0);
});

test('H2: the same holds for a consent withdrawal (course erasure) finishing during the build', async () => {
  const t = await ready();
  onceAt(t, (p) => p === 'consents/s2_paid', async () => {
    const r = await t.consent({ action: 'revoke', courseId: 'paid' }, 's2');
    assert.equal(r.body.engagementData, 'deleted');
  });
  const r = await rep(t);
  assert.equal(r.body.code, 'report_unavailable');
  assert.equal(keys(t, 'engagementSnapshots/').length, 0);
  assert.equal((await rep(t)).body.available, false);
});

test('H2: an erasure starting after the snapshot was stored deletes it, and a request in flight serves nothing', async () => {
  const t = await ready();
  assert.equal((await rep(t)).body.available, true);
  // a second view reads the stored snapshot; an erasure runs in the middle of that read
  onceAt(t, (p) => p === 'engagementSnapshots/LP', async () => {
    await t.call({ action: 'delete_my_reports' }, 's3');
  });
  const r = await rep(t);
  assert.equal(r.status, 409);
  assert.equal(r.body.snapshot, undefined);
  assert.equal(keys(t, 'engagementSnapshots/').length, 0);
});

test('H2: the erasure epoch only ever goes up, and a FAILED erasure attempt raises it too', async () => {
  const t = await ready();
  const e0 = await data.readEpoch(t.db);
  await t.call({ action: 'delete_my_reports' }, 's1');
  const e1 = await data.readEpoch(t.db);
  assert.ok(e1 > e0);
  t.db.fail = (op, path) => op === 'delete' && path.startsWith('engagementSessions/');
  await t.call({ action: 'delete_my_reports' }, 's2');
  t.db.fail = null;
  const e2 = await data.readEpoch(t.db);
  assert.ok(e2 > e1);
  await t.call({ action: 'admin_retry_erasures' }, 'root');
  assert.ok((await data.readEpoch(t.db)) > e2);
});

test('H2: an unaffected quiet snapshot is still served when no erasure is happening', async () => {
  const t = await ready();
  const a = (await rep(t)).body;
  const b = (await rep(t)).body;
  assert.deepEqual(b, a);
});

test('M6 (server): two starts at the same moment leave exactly ONE active session per student and lecture', async () => {
  const t = setup();
  const [a, b] = await Promise.all([t.call({ action: 'start', lectureId: 'LP' }, 's1'), t.call({ action: 'start', lectureId: 'LP' }, 's1')]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const mine = keys(t, 'engagementSessions/').map((k) => t.db.data.get(k)).filter((s) => s.uid === 's1');
  assert.equal(mine.length, 2);
  assert.equal(mine.filter((s) => s.status === 'active').length, 1);
  assert.equal(mine.filter((s) => s.endReason === 'superseded').length, 1);
});

test('M6 (server): the superseded session can no longer save, so its tab is told to stop', async () => {
  const t = setup();
  const a = await t.call({ action: 'start', lectureId: 'LP' }, 's1');
  await t.call({ action: 'start', lectureId: 'LP' }, 's1');
  t.wait(10000);
  const r = await t.call({ action: 'save', sessionId: a.body.sessionId, engagement: { counters: { facingMs: 3000, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0 } } }, 's1');
  assert.equal(r.status, 409);
});

async function withData() {
  const t = setup({}, seed({}));
  for (const u of five) await session(t, u);
  return t;
}

test('M3: if clearing the pending flag fails, the erasure is reported pending, no "deleted" record exists, and the retry finishes it once', async () => {
  const t = await withData();
  t.db.fail = (op, path) => op === 'update' && path === 'consents/s1_paid';
  const r = await t.consent({ action: 'revoke', courseId: 'paid' }, 's1');
  assert.equal(r.body.engagementData, 'pending');
  assert.equal(t.db.data.get('consents/s1_paid').erasurePending, true); // the data is already gone, the state is still pending
  assert.equal(keys(t, 'engagementSessions/').filter((k) => t.db.data.get(k).uid === 's1').length, 0);
  assert.equal(events(t, 'engagement_erased').length, 0);
  t.db.fail = null;
  const retry = await t.call({ action: 'admin_retry_erasures' }, 'root');
  assert.deepEqual(retry.body, { ok: true, found: 1, completed: 1, stillPending: 0 });
  assert.equal(t.db.data.get('consents/s1_paid').erasurePending, false);
  assert.equal(events(t, 'engagement_erased').length, 1);
  await t.call({ action: 'admin_retry_erasures' }, 'root');
  assert.equal(events(t, 'engagement_erased').length, 1); // not written twice
});

test('M3: if the completion audit record cannot be written, the pending flag is NOT cleared (all or nothing)', async () => {
  const t = await withData();
  t.db.fail = (op, path) => op === 'create' && path.startsWith('auditEvents/');
  const r = await t.call({ action: 'delete_my_reports' }, 's2');
  assert.equal(r.body.engagementData, 'pending');
  assert.equal(keys(t, 'engagementErasures/').length, 1);
  assert.equal(events(t, 'engagement_erased').length, 0);
  t.db.fail = null;
  assert.equal((await t.call({ action: 'my_reports' }, 's2')).status, 200); // the student's own next call retries it
  assert.equal(keys(t, 'engagementErasures/').length, 0);
  assert.equal(events(t, 'engagement_erased').length, 1);
});

test('M3: a consent or guardian change that lands while an erasure finishes is NOT overwritten', async () => {
  const t = await withData();
  let armed = true;
  t.db.afterRead = async (path) => {
    const cur = t.db.data.get('consents/s1_paid');
    if (!armed || path !== 'consents/s1_paid' || !cur || cur.erasurePending !== true) return;
    armed = false; // the finishing code has just READ the record: change it underneath, after that read
    t.db.data.set('consents/s1_paid', { ...cur, guardian: { status: 'withdrawn', method: 'admin_review', verifiedAtMs: null, expiresAtMs: null } });
    t.db._bump('consents/s1_paid');
  };
  const r = await t.consent({ action: 'revoke', courseId: 'paid' }, 's1');
  assert.equal(r.body.engagementData, 'deleted');
  const c = t.db.data.get('consents/s1_paid');
  assert.equal(c.erasurePending, false);
  assert.equal(c.guardian.status, 'withdrawn'); // the concurrent change survived
  assert.equal(c.status, 'revoked');
});

test('M3: the erasure completion audit holds counts only, never a student identifier', async () => {
  const t = await withData();
  await t.call({ action: 'delete_my_reports' }, 's1');
  const e = events(t, 'engagement_erased')[0];
  assert.equal(e.uid, null);
  assert.equal(e.complete, true);
  assert.equal(JSON.stringify(e).includes('s1'), false);
});
