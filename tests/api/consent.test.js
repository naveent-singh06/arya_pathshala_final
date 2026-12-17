'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsentHandler, evaluateTracking, POLICY_VERSION } = require('../../api/_lib/consent');
const { createAppCheckGuard } = require('../../api/_lib/appCheck');
const { MockRes, withEntitlements } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' } };
const verifyIdToken = async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; };
const pub = (x = {}) => ({ status: 'published', ...x });
const lec = (classId, x = {}) => pub({ classId, subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'L', youtubeVideoId: 'dQw4w9WgXcQ', ...x });
const seed = () => ({
  'subjects/s1': pub(), 'chapters/c1': pub(), 'topics/t1': pub(),
  'courses/paid-on': pub({ free: false, monitoring: 'on' }),
  'courses/paid-off': pub({ free: false, monitoring: 'off' }),
  'courses/free': pub({ free: true, monitoring: 'on' }),
  'courses/unset': pub({ monitoring: 'on' }), // no `free` field => FREE
  'lectures/LON': lec('paid-on'), 'lectures/LOFF': lec('paid-off'), 'lectures/LFREE': lec('free', { monitoring: 'on' }),
  'lectures/LUNSET': lec('unset', { monitoring: 'on' }), 'lectures/LLECOFF': lec('paid-on', { monitoring: 'off' }),
  'lectures/LDRAFT': lec('paid-on', { status: 'draft' }),
});
function setup(opts = {}) {
  const db = new FakeDb(withEntitlements(seed()));
  const clock = { t: T0 };
  let n = 0;
  const handler = createConsentHandler({ verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'), ...opts });
  const call = async (body, token = 'alice', headers = {}) => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}`, ...headers } : headers, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call, handler };
}
const rec = (lectureId = 'LON', ageBand = '18plus', x = {}) => ({ action: 'record', lectureId, ageBand, studentAssent: true, policyVersion: POLICY_VERSION, ...x });

test('evaluateTracking: everything missing or unknown means OFF', () => {
  assert.equal(evaluateTracking().eligible, false);
  assert.equal(evaluateTracking({}).eligible, false);
  const ok = { entitled: true, monitoring: { free: false, allowed: true }, consent: { status: 'student_assent_recorded', policyVersion: POLICY_VERSION, studentAssent: true, ageBand: '18plus', ageVerified: true, guardian: { status: 'not_required' }, expiresAtMs: Date.now() + 1e9 } };
  assert.equal(evaluateTracking({ ...ok, workflowVerified: true }).eligible, true); // only with every safeguard true
  assert.deepEqual(evaluateTracking({ ...ok, workflowVerified: false }).reasons, ['workflow_unavailable']);
  assert.ok(evaluateTracking({ ...ok, monitoring: { free: true, allowed: true }, workflowVerified: true }).reasons.includes('not_available'));
  assert.ok(evaluateTracking({ ...ok, monitoring: { free: undefined, allowed: true }, workflowVerified: true }).reasons.includes('not_available'));
  assert.ok(evaluateTracking({ ...ok, consent: { ...ok.consent, status: 'revoked' }, workflowVerified: true }).reasons.includes('consent_revoked'));
  assert.ok(evaluateTracking({ ...ok, consent: { ...ok.consent, ageVerified: false }, workflowVerified: true }).reasons.includes('age_not_verified'));
  assert.ok(evaluateTracking({ ...ok, consent: { ...ok.consent, ageBand: '13to17' }, workflowVerified: true }).reasons.includes('guardian_not_verified'));
  assert.ok(evaluateTracking({ ...ok, consent: { ...ok.consent, ageBand: undefined }, workflowVerified: true }).reasons.includes('guardian_not_verified'));
  assert.ok(evaluateTracking({ ...ok, consent: { ...ok.consent, policyVersion: 'old' }, workflowVerified: true }).reasons.includes('consent_outdated'));
  // Paid access: absent, false or any non-true value means not entitled, whatever else is satisfied.
  [undefined, false, 'true', 1, null].forEach((entitled) => {
    const v = evaluateTracking({ ...ok, entitled, workflowVerified: true });
    assert.equal(v.eligible, false);
    assert.deepEqual(v.reasons, ['not_entitled']);
  });
});

test('unauthorised: no token, bad token, wrong method, bad body', async () => {
  const { call, handler } = setup();
  assert.equal((await call({ action: 'eligibility', lectureId: 'LON' }, null)).status, 401);
  assert.equal((await call({ action: 'eligibility', lectureId: 'LON' }, 'nope')).status, 401);
  const res = new MockRes();
  await handler({ method: 'GET', headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal((await call({ action: 'x' })).status, 400);
  assert.equal((await call('not json')).status, 400);
});

test('eligibility is never true today (consent workflow switch is off), even with consent on file', async () => {
  const { call } = setup();
  assert.equal((await call(rec())).status, 200);
  const r = await call({ action: 'eligibility', lectureId: 'LON' });
  assert.equal(r.status, 200);
  assert.equal(r.body.eligible, false);
  assert.ok(r.body.reasons.includes('workflow_unavailable'));
  assert.ok(r.body.reasons.includes('age_not_verified')); // self-declared age is not verified
});

test('free, unclassified (no `free` field), unpublished, off and lecture-off: not available, and nothing recorded', async () => {
  const { call, db } = setup();
  for (const id of ['LFREE', 'LUNSET', 'LDRAFT', 'MISSING']) {
    const e = await call({ action: 'eligibility', lectureId: id });
    assert.equal(e.body.eligible, false, id);
    assert.deepEqual(e.body.reasons, ['not_available'], id);
    const r = await call(rec(id));
    assert.ok([403, 404].includes(r.status), `${id} ${r.status}`);
  }
  for (const id of ['LOFF', 'LLECOFF']) {
    assert.equal((await call(rec(id))).status, 403, id);
    assert.ok((await call({ action: 'eligibility', lectureId: id })).body.reasons.includes('monitoring_off'));
  }
  assert.equal(db.writes.length, 0);
});

test('record: validates input; minors become pending_guardian; the tick-box is never guardian consent', async () => {
  const { call, db } = setup();
  assert.equal((await call(rec('LON', 'adult'))).status, 400);
  assert.equal((await call(rec('LON', '18plus', { studentAssent: false }))).status, 400);
  assert.equal((await call(rec('LON', '18plus', { policyVersion: 'x' }))).status, 400);
  assert.equal((await call(rec('LON', '18plus', { lectureId: '../x' }))).status, 400);
  const minor = await call(rec('LON', '13to17', { guardian: { status: 'verified' }, guardianConsentVerified: true, ageVerified: true, uid: 'bob' }));
  assert.equal(minor.status, 200);
  assert.equal(minor.body.consent.status, 'pending_guardian');
  const stored = db.data.get('consents/alice_paid-on');
  assert.equal(stored.guardian.status, 'pending');
  assert.equal(stored.ageVerified, false);
  assert.equal(stored.uid, 'alice');
  assert.equal(db.data.get('consents/bob_paid-on'), undefined);
  const e = await call({ action: 'eligibility', lectureId: 'LON' });
  assert.ok(e.body.reasons.includes('guardian_not_verified'));
});

test('record stores no personal data and writes an audit event', async () => {
  const { call, db } = setup();
  await call(rec('LON', '18plus', { email: 'a@b.c', name: 'A', photo: 'x' }));
  const c = db.data.get('consents/alice_paid-on');
  assert.deepEqual(Object.keys(c).sort(), ['ageBand', 'ageVerification', 'ageVerified', 'courseId', 'createdAtMs', 'declaredAgeBand', 'expiresAtMs', 'guardian', 'policyVersion', 'revokedAtMs', 'schemaVersion', 'status', 'studentAssent', 'uid', 'updatedAtMs']);
  const events = [...db.data].filter(([k]) => k.startsWith('auditEvents/'));
  assert.equal(events.length, 1);
  assert.equal(events[0][1].type, 'consent_recorded');
  assert.equal(events[0][1].uid, 'alice');
  assert.doesNotMatch(JSON.stringify(events[0][1]), /a@b\.c/);
});

test('revocation: works for the owner only, is idempotent, audited, and tracking stays off', async () => {
  const { call, db } = setup();
  await call(rec());
  assert.equal((await call({ action: 'revoke', courseId: 'paid-on' }, 'bob')).body.consent.status, 'none'); // bob has nothing to revoke
  assert.equal(db.data.get('consents/alice_paid-on').status, 'student_assent_recorded'); // bob changed nothing of alice's
  const r = await call({ action: 'revoke', courseId: 'paid-on' });
  assert.equal(r.body.consent.status, 'revoked');
  const again = await call({ action: 'revoke', courseId: 'paid-on' });
  assert.equal(again.body.consent.status, 'revoked');
  assert.equal(db.data.get('consents/alice_paid-on').revokedAtMs !== null, true);
  assert.equal([...db.data].filter(([k, v]) => k.startsWith('auditEvents/') && v.type === 'consent_revoked').length, 1);
  const e = await call({ action: 'eligibility', lectureId: 'LON' });
  assert.ok(e.body.reasons.includes('consent_revoked'));
  assert.equal(e.body.eligible, false);
  assert.equal((await call({ action: 'revoke', courseId: '../x' })).status, 400);
});

test('revocation is allowed even after the course turned free (a student can always withdraw)', async () => {
  const { call, db } = setup();
  await call(rec());
  db.data.set('courses/paid-on', pub({ free: true, monitoring: 'on' }));
  assert.equal((await call({ action: 'revoke', courseId: 'paid-on' })).body.consent.status, 'revoked');
});

test('a failing database means an error response, never "eligible"', async () => {
  const { call, db } = setup();
  db.collection = () => { throw new Error('boom'); };
  const r = await call({ action: 'eligibility', lectureId: 'LON' });
  assert.equal(r.status, 500);
  assert.notEqual(r.body.eligible, true);
});

test('rate limit: the 31st call within a minute is refused', async () => {
  const { call } = setup();
  let last;
  for (let i = 0; i < 31; i += 1) last = await call({ action: 'eligibility', lectureId: 'LFREE' });
  assert.equal(last.status, 429);
  assert.equal((await call({ action: 'eligibility', lectureId: 'LFREE' }, 'bob')).status, 200); // per user
});

test('App Check enforce: refused without a token, and still requires sign-in with one', async () => {
  const guard = createAppCheckGuard({ verifyToken: async () => ({}), env: { APP_CHECK_MODE: 'enforce' }, log: () => {} });
  const { call } = setup({ appCheck: guard });
  assert.equal((await call({ action: 'eligibility', lectureId: 'LON' })).body.code, 'app_check_failed');
  assert.equal((await call({ action: 'eligibility', lectureId: 'LON' }, null, { 'x-firebase-appcheck': 'ok' })).body.code, 'unauthenticated');
  assert.equal((await call({ action: 'eligibility', lectureId: 'LON' }, 'alice', { 'x-firebase-appcheck': 'ok' })).status, 200);
});

test('no camera, face or biometric code in the server', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require.resolve('../../api/_lib/consent.js'), 'utf8') + fs.readFileSync(require.resolve('../../api/consent.js'), 'utf8');
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /getUserMedia|mediapipe|embedding|faceapi|face-api/i);
});
