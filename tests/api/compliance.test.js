'use strict';

// Phase 3B: age and guardian verification, consent lifecycle, expiry, admin-only actions, retention.
// "unlocked" setups turn the two legal switches ON only inside the test, to prove the rest of the logic is
// correct; in production both are false, so tracking can never actually be eligible.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsentHandler, evaluateTracking, POLICY_VERSION } = require('../../api/_lib/consent');
const { readRetentionPolicy } = require('../../api/_lib/retention');
const { MockRes, withEntitlements } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY = 86400000;
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' }, root: { uid: 'root', admin: true } };
const verifyIdToken = async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; };
const pub = (x = {}) => ({ status: 'published', ...x });
const lec = (classId, x = {}) => pub({ classId, subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'L', youtubeVideoId: 'dQw4w9WgXcQ', ...x });
const seed = () => ({
  'subjects/s1': pub(), 'chapters/c1': pub(), 'topics/t1': pub(),
  'courses/paid': pub({ free: false, monitoring: 'on' }),
  'courses/free': pub({ free: true, monitoring: 'on' }),
  'courses/unset': pub({ monitoring: 'on' }),
  'lectures/LP': lec('paid'), 'lectures/LF': lec('free', { monitoring: 'on' }), 'lectures/LU': lec('unset', { monitoring: 'on' }),
});

function setup(opts = {}, data = seed()) {
  const db = new FakeDb(withEntitlements(data));
  const clock = { t: T0 };
  let n = 0;
  const handler = createConsentHandler({ verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'), ...opts });
  const call = async (body, token = 'alice') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  const as = (token) => (body) => call(body, token);
  return { db, clock, call, student: as('alice'), admin: as('root') };
}
const unlocked = (extra = {}) => setup({ workflowVerified: true, minorsPermitted: true, ...extra });

const record = (band, x = {}) => ({ action: 'record', lectureId: 'LP', ageBand: band, studentAssent: true, policyVersion: POLICY_VERSION, ...x });
const verifyAge = (band, x = {}) => ({ action: 'admin_verify_age', targetUid: 'alice', courseId: 'paid', verifiedAgeBand: band, evidenceRef: 'ticket-101', reason: 'Checked school record', ...x });
const verifyGuardian = (x = {}) => ({ action: 'admin_verify_guardian', targetUid: 'alice', courseId: 'paid', evidenceRef: 'ticket-102', reason: 'Spoke to guardian', ...x });
const elig = (s) => s({ action: 'eligibility', lectureId: 'LP' });

test('adult: self-declared is not enough; admin-verified adult is eligible only when the legal switch is on', async () => {
  const t = unlocked();
  await t.student(record('18plus'));
  let e = await elig(t.student);
  assert.equal(e.body.eligible, false);
  assert.deepEqual(e.body.reasons, ['age_not_verified']);
  const v = await t.admin(verifyAge('18plus'));
  assert.equal(v.status, 200);
  assert.equal(v.body.consent.status, 'active');
  assert.equal((await elig(t.student)).body.eligible, true); // only because this test unlocked the switches
  // production defaults: never eligible
  const prod = setup();
  await prod.student(record('18plus'));
  await prod.admin(verifyAge('18plus'));
  const pe = await elig(prod.student);
  assert.equal(pe.body.eligible, false);
  assert.deepEqual(pe.body.reasons, ['workflow_unavailable']);
});

for (const band of ['13to17', 'under13']) {
  test(`${band}: needs verified age AND an independently verified guardian; a student cannot supply either`, async () => {
    const t = unlocked();
    await t.student(record(band, { guardian: { status: 'verified' }, ageVerified: true, guardianConsentVerified: true, verification: { age: 'verified' } }));
    assert.deepEqual((await elig(t.student)).body.reasons.sort(), ['age_not_verified', 'guardian_not_verified']);
    await t.admin(verifyAge(band));
    assert.deepEqual((await elig(t.student)).body.reasons, ['guardian_not_verified']); // age alone is not enough
    assert.equal((await t.admin(verifyGuardian({ outcome: 'rejected' }))).body.consent.guardianStatus, 'rejected');
    assert.ok((await elig(t.student)).body.reasons.includes('guardian_not_verified'));
    assert.equal((await t.admin(verifyGuardian())).body.consent.status, 'active');
    assert.equal((await elig(t.student)).body.eligible, true); // unlocked test only
  });
  test(`${band}: even fully verified, tracking stays off while minors are not legally permitted (production default)`, async () => {
    const t = setup({ workflowVerified: true }); // minorsPermitted left at its default (false)
    await t.student(record(band));
    await t.admin(verifyAge(band));
    await t.admin(verifyGuardian());
    const e = await elig(t.student);
    assert.equal(e.body.eligible, false);
    assert.deepEqual(e.body.reasons, ['minor_tracking_not_permitted']);
  });
}

test('the verified age band replaces the declared one (declared adult, verified minor)', async () => {
  const t = unlocked();
  await t.student(record('18plus'));
  const v = await t.admin(verifyAge('13to17'));
  assert.equal(v.body.consent.ageBand, '13to17');
  assert.equal(v.body.consent.status, 'pending_guardian');
  assert.ok((await elig(t.student)).body.reasons.includes('guardian_not_verified'));
  // and a guardian cannot be verified for someone recorded as an adult
  const t2 = unlocked();
  await t2.student(record('18plus'));
  assert.equal((await t2.admin(verifyGuardian())).status, 409);
});

test('withdrawal: student withdrawal and guardian withdrawal each disable eligibility at once', async () => {
  const t = unlocked();
  await t.student(record('13to17'));
  await t.admin(verifyAge('13to17'));
  await t.admin(verifyGuardian());
  assert.equal((await elig(t.student)).body.eligible, true);
  const g = await t.admin({ action: 'admin_withdraw_guardian', targetUid: 'alice', courseId: 'paid', evidenceRef: 'ticket-103', reason: 'Guardian asked to withdraw' });
  assert.equal(g.body.consent.guardianStatus, 'withdrawn');
  assert.ok((await elig(t.student)).body.reasons.includes('guardian_not_verified'));
  await t.admin(verifyGuardian()); // re-verified
  assert.equal((await elig(t.student)).body.eligible, true);
  assert.equal((await t.student({ action: 'revoke', courseId: 'paid' })).body.consent.status, 'revoked');
  const e = await elig(t.student);
  assert.equal(e.body.eligible, false);
  assert.ok(e.body.reasons.includes('consent_revoked'));
  // nothing can be verified on a withdrawn consent; the student must consent again, and starts from scratch
  assert.equal((await t.admin(verifyAge('13to17'))).status, 409);
  await t.student(record('13to17'));
  assert.deepEqual((await elig(t.student)).body.reasons.sort(), ['age_not_verified', 'guardian_not_verified']);
});

test('expiry: consent and guardian verification expire and eligibility drops immediately', async () => {
  const t = unlocked({ consentValidityDays: 100, guardianValidityDays: 30 });
  await t.student(record('13to17'));
  await t.admin(verifyAge('13to17'));
  await t.admin(verifyGuardian());
  assert.equal((await elig(t.student)).body.eligible, true);
  t.clock.t = T0 + 31 * DAY;
  let e = await elig(t.student);
  assert.equal(e.body.eligible, false);
  assert.ok(e.body.reasons.includes('guardian_expired'));
  assert.equal(e.body.consent.status, 'pending_guardian');
  t.clock.t = T0 + 101 * DAY;
  e = await elig(t.student);
  assert.ok(e.body.reasons.includes('consent_expired'));
  assert.equal(e.body.consent.status, 'expired');
});

test('fail closed: a record with no expiry, an old policy version or no assent is never eligible', () => {
  const base = { status: 'active', policyVersion: POLICY_VERSION, studentAssent: true, ageBand: '18plus', ageVerified: true, guardian: { status: 'not_required' }, expiresAtMs: T0 + DAY };
  const mon = { free: false, allowed: true };
  const run = (c) => evaluateTracking({ monitoring: mon, entitled: true, consent: c, workflowVerified: true, minorsPermitted: true, now: T0 });
  assert.equal(run(base).eligible, true);
  assert.ok(run({ ...base, expiresAtMs: undefined }).reasons.includes('consent_expired'));
  assert.ok(run({ ...base, expiresAtMs: 'tomorrow' }).reasons.includes('consent_expired'));
  assert.ok(run({ ...base, expiresAtMs: T0 }).reasons.includes('consent_expired'));
  assert.ok(run({ ...base, policyVersion: 'draft-old' }).reasons.includes('consent_outdated'));
  assert.ok(run({ ...base, studentAssent: false }).reasons.includes('no_consent'));
  assert.ok(run({ ...base, ageVerified: 'true' }).reasons.includes('age_not_verified'));
  assert.ok(run({ ...base, ageBand: '13to17', guardian: { status: 'verified' } }).reasons.includes('guardian_expired'));
});

test('re-recording keeps verification only when nothing it vouched for changed', async () => {
  const t = unlocked();
  await t.student(record('18plus'));
  await t.admin(verifyAge('18plus'));
  await t.student(record('18plus')); // same band, same policy
  assert.equal((await elig(t.student)).body.eligible, true);
  await t.student(record('13to17')); // the band changed: verification starts again
  assert.ok((await elig(t.student)).body.reasons.includes('age_not_verified'));
});

test('unauthorised: admin actions refuse no token, bad token and ordinary students; nothing is written', async () => {
  const t = unlocked();
  await t.student(record('18plus'));
  const before = t.db.writes.length;
  const actions = [verifyAge('18plus'), verifyGuardian(), { action: 'admin_withdraw_guardian', targetUid: 'alice', courseId: 'paid', evidenceRef: 'x', reason: 'because' }, { action: 'admin_retention_plan' }, { action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' }];
  for (const a of actions) {
    assert.equal((await t.call(a, null)).status, 401, a.action);
    assert.equal((await t.call(a, 'nope')).status, 401, a.action);
    assert.equal((await t.call(a, 'alice')).status, 403, a.action); // a student cannot verify themselves
    assert.equal((await t.call(a, 'bob')).status, 403, a.action);
  }
  assert.equal(t.db.writes.length, before);
  assert.equal((await elig(t.student)).body.reasons.includes('age_not_verified'), true);
});

test('admin input is validated, evidence is an opaque reference, and the audit log names the admin', async () => {
  const t = unlocked();
  await t.student(record('13to17'));
  assert.equal((await t.admin(verifyAge('13to17', { evidenceRef: undefined }))).status, 400);
  assert.equal((await t.admin(verifyAge('13to17', { evidenceRef: 'a b/../c' }))).status, 400);
  assert.equal((await t.admin(verifyAge('adult'))).status, 400);
  assert.equal((await t.admin(verifyAge('13to17', { method: 'selfie_upload' }))).status, 400); // no unapproved method
  assert.equal((await t.admin(verifyAge('13to17', { targetUid: 'nobody' }))).status, 404);
  assert.equal((await t.admin(verifyAge('13to17', { targetUid: '../x' }))).status, 400);
  assert.equal((await t.admin(verifyAge('13to17'))).status, 200);
  const events = [...t.db.data].filter(([k]) => k.startsWith('auditEvents/')).map(([, v]) => v);
  const ev = events.find((e) => e.type === 'age_verified');
  assert.equal(ev.by, 'root');
  assert.equal(ev.evidenceRef, 'ticket-101');
  const c = t.db.data.get('consents/alice_paid');
  assert.doesNotMatch(JSON.stringify(c), /ticket-101|root/); // the student-readable record holds neither
});

test('free and unclassified courses: not available, even if a consent record exists for them', async () => {
  const t = unlocked();
  t.db.data.set('consents/alice_free', { uid: 'alice', courseId: 'free', status: 'active', studentAssent: true, ageBand: '18plus', ageVerified: true, guardian: { status: 'not_required' }, policyVersion: POLICY_VERSION, expiresAtMs: T0 + 100 * DAY });
  t.db.data.set('consents/alice_unset', { ...t.db.data.get('consents/alice_free'), courseId: 'unset' });
  for (const id of ['LF', 'LU']) {
    const e = await t.student({ action: 'eligibility', lectureId: id });
    assert.equal(e.body.eligible, false, id);
    assert.deepEqual(e.body.reasons, ['not_available'], id);
    assert.equal((await t.student(record('18plus', { lectureId: id }))).status, 403, id);
  }
});

test('the student-readable record never contains verifier identity, evidence or personal data', async () => {
  const t = unlocked();
  await t.student(record('13to17', { email: 'a@b.c', name: 'A' }));
  await t.admin(verifyAge('13to17'));
  await t.admin(verifyGuardian());
  const c = t.db.data.get('consents/alice_paid');
  assert.deepEqual(Object.keys(c).sort(), ['ageBand', 'ageVerification', 'ageVerified', 'courseId', 'createdAtMs', 'declaredAgeBand', 'expiresAtMs', 'guardian', 'policyVersion', 'revokedAtMs', 'schemaVersion', 'status', 'studentAssent', 'uid', 'updatedAtMs']);
  assert.deepEqual(Object.keys(c.guardian).sort(), ['expiresAtMs', 'method', 'status', 'verifiedAtMs']);
  assert.doesNotMatch(JSON.stringify(c), /a@b\.c|ticket|root/);
});

// ---------- retention ----------

const RETENTION_SEED = () => ({
  ...seed(),
  'consents/old-revoked': { status: 'revoked', revokedAtMs: T0 - 40 * DAY, updatedAtMs: T0 - 40 * DAY, ageVerified: true },
  'consents/new-revoked': { status: 'revoked', revokedAtMs: T0 - 5 * DAY, updatedAtMs: T0 - 5 * DAY, ageVerified: true },
  'consents/old-expired': { status: 'active', expiresAtMs: T0 - 50 * DAY, updatedAtMs: T0 - 300 * DAY, ageVerified: true },
  'consents/live': { status: 'active', expiresAtMs: T0 + 50 * DAY, updatedAtMs: T0 - 1 * DAY, ageVerified: true },
  'auditEvents/old': { type: 'consent_recorded', atMs: T0 - 400 * DAY },
  'auditEvents/new': { type: 'consent_recorded', atMs: T0 - 1 * DAY },
});
const policy = (x = {}) => ({ consentRevokedDays: null, consentExpiredDays: null, consentUnverifiedDays: null, auditDays: null, defined: true, deletionEnabled: false, ...x });

test('retention policy parsing: no defaults, bad values ignored, deletion is opt-in', () => {
  const none = readRetentionPolicy({});
  assert.equal(none.defined, false);
  assert.equal(none.deletionEnabled, false);
  const p = readRetentionPolicy({ RETENTION_CONSENT_REVOKED_DAYS: '30', RETENTION_AUDIT_DAYS: '0', RETENTION_CONSENT_EXPIRED_DAYS: 'abc', RETENTION_CONSENT_UNVERIFIED_DAYS: '99999', RETENTION_DELETION_ENABLED: 'yes' });
  assert.equal(p.consentRevokedDays, 30);
  assert.equal(p.auditDays, null);
  assert.equal(p.consentExpiredDays, null);
  assert.equal(p.consentUnverifiedDays, null);
  assert.equal(p.deletionEnabled, false); // only the exact word "true"
});

test('retention: no policy means no candidates and no deletion, even with confirm', async () => {
  const t = setup({ retentionPolicy: () => policy({ defined: false, deletionEnabled: true }) }, RETENTION_SEED());
  assert.deepEqual((await t.admin({ action: 'admin_retention_plan' })).body.plan, { policyDefined: false, deletionEnabled: true, consents: 0, auditEvents: 0 });
  const r = await t.admin({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' });
  assert.equal(r.body.ran, false);
  assert.equal(r.body.reason, 'no_policy');
  assert.equal(t.db.writes.filter((w) => w[0] === 'delete').length, 0);
});

test('retention: a defined policy alone only reports; deletion needs the switch AND the admin confirmation', async () => {
  const p = { consentRevokedDays: 30, consentExpiredDays: 30, auditDays: 365 };
  const plan = await setup({ retentionPolicy: () => policy(p) }, RETENTION_SEED()).admin({ action: 'admin_retention_plan' });
  assert.deepEqual(plan.body.plan, { policyDefined: true, deletionEnabled: false, consents: 2, auditEvents: 1 });
  const off = setup({ retentionPolicy: () => policy(p) }, RETENTION_SEED());
  assert.equal((await off.admin({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' })).body.reason, 'deletion_disabled');
  const noConfirm = setup({ retentionPolicy: () => policy({ ...p, deletionEnabled: true }) }, RETENTION_SEED());
  assert.equal((await noConfirm.admin({ action: 'admin_retention_run', reason: 'Scheduled clean-up' })).body.reason, 'not_confirmed');
  assert.equal((await noConfirm.admin({ action: 'admin_retention_run', confirm: 'true', reason: 'Scheduled clean-up' })).body.reason, 'not_confirmed');
  assert.equal(noConfirm.db.writes.filter((w) => w[0] === 'delete').length, 0);
});

test('retention: with policy, switch and confirmation it deletes only what the policy names, and audits the run', async () => {
  const t = setup({ retentionPolicy: () => policy({ consentRevokedDays: 30, consentExpiredDays: 30, auditDays: 365, deletionEnabled: true }) }, RETENTION_SEED());
  const r = await t.admin({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' });
  assert.equal(r.body.ran, true);
  assert.deepEqual(r.body.counts, { consents: 2, auditEvents: 1 });
  assert.equal(t.db.data.has('consents/old-revoked'), false);
  assert.equal(t.db.data.has('consents/old-expired'), false);
  assert.equal(t.db.data.has('consents/new-revoked'), true); // inside its retention period
  assert.equal(t.db.data.has('consents/live'), true);
  assert.equal(t.db.data.has('auditEvents/old'), false);
  assert.equal(t.db.data.has('auditEvents/new'), true);
  assert.equal(t.db.data.has('courses/paid'), true); // nothing outside consents/auditEvents is touched
  assert.equal(t.db.data.has('lectures/LP'), true);
  const run = [...t.db.data].find(([k, v]) => k.startsWith('auditEvents/') && v.type === 'retention_run');
  assert.equal(run[1].by === undefined, true);
  assert.equal(run[1].consentsDeleted, 2);
  assert.equal(run[1].uid, 'root');
});

test('retention: unverified-consent rule only touches records that were never age-verified and are stale', async () => {
  const data = { ...seed(),
    'consents/stale': { status: 'pending_guardian', ageVerified: false, updatedAtMs: T0 - 200 * DAY, expiresAtMs: T0 + DAY },
    'consents/fresh': { status: 'pending_guardian', ageVerified: false, updatedAtMs: T0 - 2 * DAY, expiresAtMs: T0 + DAY },
    'consents/verified': { status: 'active', ageVerified: true, updatedAtMs: T0 - 200 * DAY, expiresAtMs: T0 + DAY } };
  const t = setup({ retentionPolicy: () => policy({ consentUnverifiedDays: 90, deletionEnabled: true }) }, data);
  await t.admin({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' });
  assert.equal(t.db.data.has('consents/stale'), false);
  assert.equal(t.db.data.has('consents/fresh'), true);
  assert.equal(t.db.data.has('consents/verified'), true);
});

test('no biometric, camera or identity-document fields exist anywhere in the consent code', () => {
  const fs = require('node:fs');
  const src = ['consent.js', 'retention.js'].map((f) => fs.readFileSync(require.resolve(`../../api/_lib/${f}`), 'utf8').replace(/\/\/.*$/gm, '')).join('\n');
  assert.doesNotMatch(src, /getUserMedia|embedding|faceapi|mediapipe|photo|selfie|passport|aadhaar|idDocument|upload/i);
});
