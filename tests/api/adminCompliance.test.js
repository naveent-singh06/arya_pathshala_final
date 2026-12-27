'use strict';

// Phase 3C: the admin compliance dashboard's server side. Admin-only, server-enforced, audited.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsentHandler, POLICY_VERSION, MINORS_TRACKING_PERMITTED, categoryOf } = require('../../api/_lib/consent');
const { CONSENT_WORKFLOW_VERIFIED } = require('../../api/_lib/lectureSession');
const { getAppCheckMode } = require('../../api/_lib/appCheck');
const { MockRes, withEntitlements } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY = 86400000;
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' }, root: { uid: 'root', admin: true }, other: { uid: 'other', admin: true } };
const verifyIdToken = async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; };
const pub = (x = {}) => ({ status: 'published', ...x });
const lec = (classId) => pub({ classId, subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'L', youtubeVideoId: 'dQw4w9WgXcQ' });
const seed = (extra = {}) => ({ 'subjects/s1': pub(), 'chapters/c1': pub(), 'topics/t1': pub(), 'courses/paid': pub({ free: false, monitoring: 'on' }), 'lectures/LP': lec('paid'), ...extra });
const base = (uid, x = {}) => ({ schemaVersion: 2, uid, courseId: 'paid', ageBand: '18plus', declaredAgeBand: '18plus', ageVerified: false, ageVerification: null, studentAssent: true, guardian: { status: 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null }, status: 'student_assent_recorded', policyVersion: POLICY_VERSION, createdAtMs: T0 - DAY, updatedAtMs: T0 - DAY, revokedAtMs: null, expiresAtMs: T0 + 100 * DAY, ...x });

function setup(opts = {}, data = seed()) {
  const db = new FakeDb(withEntitlements(data));
  const clock = { t: T0 };
  let n = 0;
  const handler = createConsentHandler({ verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'), ...opts });
  const call = async (body, token = 'root') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call };
}
const age = (x = {}) => ({ action: 'admin_verify_age', targetUid: 'alice', courseId: 'paid', verifiedAgeBand: '18plus', evidenceRef: 'ticket-1', reason: 'Checked school record', ...x });
const guardian = (x = {}) => ({ action: 'admin_verify_guardian', targetUid: 'alice', courseId: 'paid', evidenceRef: 'ticket-2', reason: 'Spoke to guardian', ...x });

test('legal switches stay off and App Check keeps its default mode', () => {
  assert.equal(MINORS_TRACKING_PERMITTED, false);
  assert.equal(CONSENT_WORKFLOW_VERIFIED, false);
  assert.equal(getAppCheckMode({}), 'off');
});

test('every admin decision needs a reason AND an evidence reference; nothing is written without them', async () => {
  const t = setup({}, seed({ 'consents/alice_paid': base('alice', { ageBand: '13to17', guardian: { status: 'pending' } }) }));
  const before = t.db.writes.length;
  const bads = [undefined, '', '  ', 'ab', 'x'.repeat(201), 42, 'line\nbreak', 'bell\u0007'];
  for (const reason of bads) {
    t.clock.t += 61000; // stay under the per-minute rate limit
    for (const mk of [age, guardian, (x) => ({ action: 'admin_withdraw_guardian', targetUid: 'alice', courseId: 'paid', evidenceRef: 'e1', ...x })]) {
      const body = mk({ reason });
      if (reason === undefined) delete body.reason;
      assert.equal((await t.call(body)).status, 400, `${body.action} ${JSON.stringify(reason)}`);
    }
    assert.equal((await t.call({ action: 'admin_retention_run', confirm: true, reason })).status, reason === undefined ? 400 : 400);
  }
  assert.equal((await t.call(age({ evidenceRef: undefined }))).status, 400);
  assert.equal((await t.call(guardian({ evidenceRef: 'has space' }))).status, 400);
  assert.equal(t.db.writes.length, before);
});

test('approve and reject age: effects, rejected bucket, audit with reason and evidence, re-verification after rejection', async () => {
  const t = setup({}, seed({ 'consents/alice_paid': base('alice') }));
  const rej = await t.call(age({ outcome: 'rejected', reason: 'Record does not match' }));
  assert.equal(rej.status, 200);
  assert.equal(rej.body.consent.status, 'rejected');
  assert.equal(rej.body.consent.ageVerified, false);
  assert.equal(t.db.data.get('consents/alice_paid').ageVerification.status, 'rejected');
  assert.equal((await t.call({ action: 'admin_list_consents', reason: 'Routine review', filter: 'rejected' })).body.rows.length, 1);
  t.clock.t += 1000;
  const ok = await t.call(age({ reason: 'Corrected record' }));
  assert.equal(ok.body.consent.status, 'active');
  const events = (await t.call({ action: 'admin_list_audit', reason: 'Routine review', targetUid: 'alice', courseId: 'paid' })).body.events;
  assert.deepEqual(events.map((e) => e.type), ['age_verified', 'age_rejected']);
  assert.equal(events[0].by, 'root');
  assert.equal(events[0].reason, 'Corrected record');
  assert.equal(events[0].evidenceRef, 'ticket-1');
  assert.equal(events[0].method, 'admin_review');
});

test('guardian approve and reject (minor): recorded, audited, and never carries a reason or admin into the student record', async () => {
  const t = setup({}, seed({ 'consents/alice_paid': base('alice', { ageBand: '13to17', declaredAgeBand: '13to17', ageVerified: true, ageVerification: { status: 'verified', method: 'admin_review', verifiedAtMs: T0 }, guardian: { status: 'pending', method: null, verifiedAtMs: null, expiresAtMs: null }, status: 'pending_guardian' }) }));
  assert.equal((await t.call(guardian({ outcome: 'rejected', reason: 'Could not reach guardian' }))).body.consent.guardianStatus, 'rejected');
  t.clock.t += 1000;
  assert.equal((await t.call(guardian())).body.consent.status, 'active');
  assert.doesNotMatch(JSON.stringify(t.db.data.get('consents/alice_paid')), /Spoke to guardian|ticket-2|root/);
  const types = (await t.call({ action: 'admin_list_audit', reason: 'Routine review', targetUid: 'alice', courseId: 'paid' })).body.events.map((e) => e.type);
  assert.deepEqual(types, ['guardian_verified', 'guardian_rejected']);
});

test('an administrator cannot verify their own consent, and students cannot verify anyone', async () => {
  const t = setup({}, seed({ 'consents/root_paid': base('root'), 'consents/alice_paid': base('alice') }));
  for (const mk of [age, guardian]) assert.equal((await t.call(mk({ targetUid: 'root' }))).body.code, 'self_verification');
  assert.equal((await t.call({ action: 'admin_withdraw_guardian', targetUid: 'root', courseId: 'paid', evidenceRef: 'e', reason: 'because' })).body.code, 'self_verification');
  assert.equal((await t.call(age({ targetUid: 'root' }), 'other')).status, 200); // another administrator can
  assert.equal((await t.call(age(), 'alice')).status, 403); // a student verifying themselves
  assert.equal((await t.call(age({ targetUid: 'alice' }), 'alice')).status, 403);
});

test('admin rights are rechecked on every call: a revoked or removed admin session is refused', async () => {
  const revokedAfter = { on: false };
  const t = setup({ verifyAdminToken: async (tok) => { if (revokedAfter.on) throw new Error('auth/id-token-revoked'); return verifyIdToken(tok); } }, seed({ 'consents/alice_paid': base('alice') }));
  assert.equal((await t.call({ action: 'admin_list_consents', reason: 'Routine review' })).status, 200);
  revokedAfter.on = true;
  const writes = t.db.writes.length;
  for (const a of [{ action: 'admin_list_consents', reason: 'Routine review' }, { action: 'admin_list_audit', reason: 'Routine review', type: 'retention_run' }, age(), { action: 'admin_retention_plan' }]) {
    assert.equal((await t.call(a)).status, 401, a.action);
  }
  assert.equal(t.db.writes.length, writes);
  // students use the ordinary check and are unaffected
  assert.equal((await t.call({ action: 'eligibility', lectureId: 'LP' }, 'alice')).status, 200);
});

test('listing: server-enforced admin only; students and signed-out users get nothing', async () => {
  const t = setup({}, seed({ 'consents/alice_paid': base('alice') }));
  for (const a of [{ action: 'admin_list_consents', reason: 'Routine review' }, { action: 'admin_list_audit', reason: 'Routine review', type: 'retention_run' }, { action: 'admin_list_audit', reason: 'Routine review', targetUid: 'alice', courseId: 'paid' }, { action: 'admin_retention_plan' }]) {
    assert.equal((await t.call(a, null)).status, 401, a.action);
    assert.equal((await t.call(a, 'alice')).status, 403, a.action);
    assert.equal((await t.call(a, 'bob')).status, 403, a.action);
  }
});

test('listing: filters bucket pending, verified, rejected, expired and withdrawn; counts and sorting are right', async () => {
  const verified = { ageVerified: true, ageVerification: { status: 'verified', method: 'admin_review', verifiedAtMs: T0 } };
  const data = seed({
    'consents/a_paid': base('a', { updatedAtMs: T0 - 5 * DAY }),
    'consents/b_paid': base('b', { ...verified, updatedAtMs: T0 - 4 * DAY, status: 'active' }),
    'consents/c_paid': base('c', { ageVerification: { status: 'rejected', method: 'admin_review', verifiedAtMs: T0 }, updatedAtMs: T0 - 3 * DAY }),
    'consents/d_paid': base('d', { status: 'revoked', revokedAtMs: T0 - DAY, updatedAtMs: T0 - 2 * DAY }),
    'consents/e_paid': base('e', { expiresAtMs: T0 - DAY, updatedAtMs: T0 - 6 * DAY }),
    'consents/f_paid': base('f', { ageBand: '13to17', declaredAgeBand: '18plus', ...verified, guardian: { status: 'withdrawn' }, updatedAtMs: T0 - 1 * DAY }),
    'consents/g_paid': base('g', { ageBand: '13to17', declaredAgeBand: '13to17', guardian: { status: 'pending' }, status: 'pending_guardian', updatedAtMs: T0 - 7 * DAY }),
  });
  const t = setup({}, data);
  const all = (await t.call({ action: 'admin_list_consents', reason: 'Routine review' })).body;
  assert.deepEqual(all.counts, { all: 7, pending: 2, verified: 1, rejected: 1, expired: 1, withdrawn: 2 });
  const bucket = async (f) => (await t.call({ action: 'admin_list_consents', reason: 'Routine review', filter: f })).body.rows.map((r) => r.uid);
  assert.deepEqual(await bucket('pending'), ['a', 'g']);
  assert.deepEqual(await bucket('verified'), ['b']);
  assert.deepEqual(await bucket('rejected'), ['c']);
  assert.deepEqual(await bucket('expired'), ['e']);
  assert.deepEqual(await bucket('withdrawn'), ['f', 'd']);
  const f = all.rows.find((r) => r.uid === 'f');
  assert.equal(f.declaredAgeBand, '18plus');
  assert.equal(f.verifiedAgeBand, '13to17'); // declared and verified shown separately
  assert.equal(f.guardianStatus, 'withdrawn');
  assert.equal(all.rows.find((r) => r.uid === 'a').verifiedAgeBand, null);
  assert.deepEqual(all.rows.map((r) => r.uid), ['f', 'd', 'c', 'b', 'a', 'e', 'g']); // newest update first
  assert.equal((await t.call({ action: 'admin_list_consents', reason: 'Routine review', filter: 'banana' })).status, 400);
  assert.equal(categoryOf({ status: 'revoked' }, T0), 'withdrawn');
});

test('listing: rows contain only whitelisted fields (no email, name, evidence or reason), and large lists are capped', async () => {
  const data = seed({ 'consents/a_paid': { ...base('a'), email: 'a@b.c', name: 'A', evidenceRef: 'secret-ticket', reason: 'private' } });
  for (let i = 0; i < 250; i += 1) data[`consents/u${i}_paid`] = base(`u${i}`, { updatedAtMs: T0 - i });
  const t = setup({}, data);
  const r = (await t.call({ action: 'admin_list_consents', reason: 'Routine review' })).body;
  assert.equal(r.rows.length, 200);
  assert.equal(r.truncated, true);
  assert.equal(r.counts.all, 251);
  assert.doesNotMatch(JSON.stringify(r), /a@b\.c|secret-ticket|private|"name"/);
});

test('audit listing: per student or per type, newest first, whitelisted fields, validated input', async () => {
  const data = seed({
    'auditEvents/1': { type: 'consent_recorded', uid: 'alice', courseId: 'paid', atMs: T0 - 3 * DAY, secretField: 'nope' },
    'auditEvents/2': { type: 'age_verified', uid: 'alice', courseId: 'paid', atMs: T0 - 2 * DAY, by: 'root', evidenceRef: 'e', reason: 'r', method: 'admin_review' },
    'auditEvents/3': { type: 'age_verified', uid: 'bob', courseId: 'paid', atMs: T0 - 1 * DAY, by: 'root' },
    'auditEvents/4': { type: 'retention_run', uid: 'root', courseId: 'n_a', atMs: T0, ran: false, reasonCode: 'no_policy', consentsDeleted: 0, auditEventsDeleted: 0 },
  });
  const t = setup({}, data);
  const mine = (await t.call({ action: 'admin_list_audit', reason: 'Routine review', targetUid: 'alice', courseId: 'paid' })).body.events;
  assert.deepEqual(mine.map((e) => e.type), ['age_verified', 'consent_recorded']);
  assert.equal(mine.some((e) => e.uid === 'bob'), false);
  assert.equal(JSON.stringify(mine).includes('secretField'), false);
  const runs = (await t.call({ action: 'admin_list_audit', reason: 'Routine review', type: 'retention_run' })).body.events;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].reasonCode, 'no_policy');
  for (const bad of [{}, { targetUid: 'alice' }, { type: 'Bad Type!' }, { type: 5 }, { targetUid: '../x', courseId: 'paid' }]) {
    assert.equal((await t.call({ action: 'admin_list_audit', reason: 'Routine review', ...bad })).status, 400, JSON.stringify(bad));
  }
});

test('retention dry run: shows the configuration and counts, writes and deletes nothing, and is audit-free', async () => {
  const data = seed({ 'consents/old_paid': base('old', { status: 'revoked', revokedAtMs: T0 - 90 * DAY, updatedAtMs: T0 - 90 * DAY }), 'auditEvents/x': { type: 'consent_recorded', uid: 'old', courseId: 'paid', atMs: T0 - 500 * DAY } });
  const policy = { consentRevokedDays: 30, consentExpiredDays: null, consentUnverifiedDays: null, auditDays: 365, defined: true, deletionEnabled: false };
  const t = setup({ retentionPolicy: () => policy }, data);
  const r = (await t.call({ action: 'admin_retention_plan' })).body;
  assert.deepEqual(r.policy, { consentRevokedDays: 30, consentExpiredDays: null, consentUnverifiedDays: null, auditDays: 365 });
  assert.deepEqual(r.plan, { policyDefined: true, deletionEnabled: false, consents: 1, auditEvents: 1 });
  assert.equal(t.db.writes.length, 0);
  // a real run is refused while deletion is disabled, and the refusal itself is audited
  const run = (await t.call({ action: 'admin_retention_run', confirm: true, reason: 'Trying a run' })).body;
  assert.equal(run.ran, false);
  assert.equal(run.reason, 'deletion_disabled');
  assert.equal(t.db.data.has('consents/old_paid'), true);
  const hist = (await t.call({ action: 'admin_list_audit', reason: 'Routine review', type: 'retention_run' })).body.events;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].reason, 'Trying a run');
  assert.equal(hist[0].by, undefined);
  assert.equal(hist[0].uid, 'root');
});

test('with default (empty) environment nothing is configured and nothing can be deleted', async () => {
  const t = setup({ env: {} }, seed({ 'consents/old_paid': base('old', { status: 'revoked', revokedAtMs: T0 - 900 * DAY }) }));
  const r = (await t.call({ action: 'admin_retention_plan' })).body;
  assert.equal(r.plan.policyDefined, false);
  assert.equal(r.plan.deletionEnabled, false);
  assert.equal((await t.call({ action: 'admin_retention_run', confirm: true, reason: 'Trying a run' })).body.reason, 'no_policy');
  assert.equal(t.db.writes.filter((w) => w[0] === 'delete').length, 0);
});
