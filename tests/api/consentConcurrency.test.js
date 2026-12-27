'use strict';

// N3: consent changes are decided on the CURRENT record inside one transaction. Each test makes a second request land in the
// middle of the first (afterRead hook: after the first request READ the record, before it writes), so a copy-then-overwrite
// implementation would lose an update. FakeDb detects the conflict and retries, like Firestore; these tests do NOT prove
// behaviour on a real Firestore server.

const test = require('node:test');
const assert = require('node:assert/strict');
const { T0, seed, setup, keys, events, consent } = require('./engagementHarness');
const { POLICY_VERSION } = require('../../api/_lib/consent');

const minor = () => seed({
  'consents/alice_paid': consent('alice', {
    ageBand: '13to17', declaredAgeBand: '13to17', ageVerified: false, ageVerification: null,
    guardian: { status: 'pending', method: null, verifiedAtMs: null, expiresAtMs: null },
  }),
});
const adminCall = (t, action, extra = {}) => t.consent({ action, targetUid: 'alice', courseId: 'paid', evidenceRef: 'ticket-1', reason: 'Checked paperwork', ...extra }, 'root');

/** Runs `fn` once, right after the FIRST read of the alice consent record (that is, in the middle of the request being tested). */
function afterFirstRead(t, fn) {
  let armed = true;
  t.db.afterRead = async (path) => {
    if (!armed || path !== 'consents/alice_paid') return;
    armed = false;
    const hook = t.db.afterRead;
    t.db.afterRead = null;
    await fn();
    t.db.afterRead = hook;
  };
}
const stored = (t) => t.db.data.get('consents/alice_paid');

test('a guardian verification that races a student withdrawal does NOT bring the consent back', async () => {
  const t = setup({}, minor());
  afterFirstRead(t, async () => { assert.equal((await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice')).status, 200); });
  const r = await adminCall(t, 'admin_verify_guardian');
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'consent_revoked');
  assert.equal(stored(t).status, 'revoked');
  assert.notEqual(stored(t).guardian.status, 'verified');
  assert.equal(events(t, 'guardian_verified').length, 0); // no audit event for a change that did not happen
});

test('an age verification that races a withdrawal is refused the same way', async () => {
  const t = setup({}, minor());
  afterFirstRead(t, async () => { await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice'); });
  const r = await adminCall(t, 'admin_verify_age', { verifiedAgeBand: '18plus' });
  assert.equal(r.body.code, 'consent_revoked');
  assert.equal(stored(t).status, 'revoked');
  assert.equal(stored(t).ageVerified, false);
});

test('a guardian withdrawal that races the student own withdrawal keeps BOTH: still revoked, guardian withdrawn, erasure resolved', async () => {
  const t = setup({}, minor());
  afterFirstRead(t, async () => { await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice'); });
  const r = await adminCall(t, 'admin_withdraw_guardian');
  assert.equal(r.status, 200);
  const c = stored(t);
  assert.equal(c.status, 'revoked');
  assert.equal(typeof c.revokedAtMs, 'number'); // the student's withdrawal time was not erased
  assert.equal(c.guardian.status, 'withdrawn');
  assert.equal(c.erasurePending, false); // and the erasure finished once, after both
  assert.equal(events(t, 'consent_revoked').length, 1);
  assert.equal(events(t, 'guardian_withdrawn').length, 1);
});

test('a withdrawal that races an admin decision is never overwritten: revoked and erasurePending survive', async () => {
  const t = setup({}, minor());
  t.db.data.set('engagementSessions/s-alice', { uid: 'alice', courseId: 'paid', lectureId: 'LP', status: 'ended', counters: {} });
  t.db.fail = (op, path) => op === 'delete' && path.startsWith('engagementSessions/'); // the erasure cannot finish: it stays pending
  let done = false;
  t.db.afterRead = async (path) => { // the ADMIN decision reads the record; the student withdraws before it writes
    if (done || path !== 'consents/alice_paid') return;
    done = true;
    const hook = t.db.afterRead;
    t.db.afterRead = null;
    await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice');
    t.db.afterRead = hook;
  };
  const r = await adminCall(t, 'admin_verify_guardian');
  assert.equal(r.status, 409);
  const c = stored(t);
  assert.equal(c.status, 'revoked');
  assert.equal(c.erasurePending, true); // the pending marker was not wiped by a stale copy
  assert.equal(t.db.data.has('engagementSessions/s-alice'), true);
});

test('a new consent cannot be recorded over a withdrawal whose erasure is still pending (decided on the fresh record)', async () => {
  const t = setup({}, seed({}));
  t.db.data.set('engagementSessions/s-alice', { uid: 'alice', courseId: 'paid', lectureId: 'LP', status: 'ended', counters: {} });
  t.db.fail = (op, path) => op === 'delete' && path.startsWith('engagementSessions/');
  afterFirstRead(t, async () => { await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice'); }); // withdrawal lands in the middle of record()
  const r = await t.consent({ action: 'record', lectureId: 'LP', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 'alice');
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'erasure_pending');
  assert.equal(stored(t).status, 'revoked');
  assert.equal(stored(t).erasurePending, true);
  t.db.fail = null;
  const ok = await t.consent({ action: 'record', lectureId: 'LP', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 'alice'); // after the data is gone it works
  assert.equal(ok.status, 200);
  assert.notEqual(stored(t).erasurePending, true); // the new record carries no pending marker
  assert.equal(stored(t).status === 'revoked', false);
});

test('the consent change and its audit event are written together: if the audit write fails, the record is unchanged', async () => {
  const t = setup({}, minor());
  const before = JSON.parse(JSON.stringify(stored(t)));
  t.db.fail = (op, path) => op === 'create' && path.startsWith('auditEvents/');
  const r = await adminCall(t, 'admin_verify_guardian');
  assert.notEqual(r.status, 200);
  assert.deepEqual(stored(t), before);
  const w = await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice');
  assert.notEqual(w.status, 200);
  assert.deepEqual(stored(t), before); // not half-withdrawn without a record of it
  t.db.fail = null;
  assert.equal((await adminCall(t, 'admin_verify_guardian')).status, 200);
  assert.equal(events(t, 'guardian_verified').length, 1);
});

test('plain (non-racing) behaviour is unchanged: revoke is idempotent, verify works, self-verification is refused', async () => {
  const t = setup({}, minor());
  assert.equal((await adminCall(t, 'admin_verify_guardian')).body.consent.guardianStatus, 'verified');
  assert.equal((await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice')).body.engagementData, 'deleted');
  const again = await t.consent({ action: 'revoke', courseId: 'paid' }, 'alice');
  assert.equal(again.status, 200);
  assert.equal(events(t, 'consent_revoked').length, 1);
  assert.equal((await t.consent({ action: 'admin_verify_age', targetUid: 'root', courseId: 'paid', evidenceRef: 'x1', reason: 'self', verifiedAgeBand: '18plus' }, 'root')).status, 403);
});
