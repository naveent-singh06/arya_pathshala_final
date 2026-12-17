'use strict';

// Paid face-tracker access (admin-granted entitlements, NEET only at launch) and the single free demo lecture.
// In-memory database only. The legal switches are forced ON in these tests so that the ONLY thing under test is the paid-access
// and demo logic; in production both switches are off and nobody is eligible regardless (see engagementSessions.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createConsentHandler, evaluateTracking, POLICY_VERSION } = require('../../api/_lib/consent');
const { createEngagementHandler } = require('../../api/_lib/engagement');
const { isActiveEntitlement, entitlementId, FACE_TRACKER_COURSES } = require('../../api/_lib/entitlement');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY = 86400000;
const tokens = { fakeadmin: { uid: 'fakeadmin', admin: 'true' }, alice: { uid: 'alice' }, carol: { uid: 'carol' }, root: { uid: 'root', admin: true }, other: { uid: 'other', admin: true } };
const verifyIdToken = async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; };
const pub = (x = {}) => ({ status: 'published', ...x });
const lec = (classId, x = {}) => pub({ classId, subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'L', duration: '10:00', youtubeVideoId: 'dQw4w9WgXcQ', ...x });
const consentDoc = (uid, courseId) => ({
  schemaVersion: 2, uid, courseId, ageBand: '18plus', declaredAgeBand: '18plus', ageVerified: true,
  ageVerification: { status: 'verified', method: 'admin_review', verifiedAtMs: T0 }, studentAssent: true,
  guardian: { status: 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null }, status: 'active', policyVersion: POLICY_VERSION,
  createdAtMs: T0, updatedAtMs: T0, revokedAtMs: null, expiresAtMs: T0 + 100 * DAY,
});
const ent = (uid, courseId, x = {}) => ({ uid, courseId, status: 'active', grantedBy: 'root', grantedAtMs: T0, expiresAtMs: T0 + 30 * DAY, revokedAtMs: null, revokedBy: null, ...x });

const seed = (extra = {}) => ({
  'subjects/s1': pub(), 'chapters/c1': pub(), 'topics/t1': pub(),
  'courses/neet': pub({ free: false, monitoring: 'on' }),
  'courses/class-9': pub({ free: false, monitoring: 'on' }),
  'courses/free-course': pub({ free: true, monitoring: 'on' }),
  'lectures/LN': lec('neet'), 'lectures/L9': lec('class-9'),
  'lectures/LFREE1': lec('free-course', { monitoring: 'on' }), 'lectures/LFREE2': lec('free-course', { monitoring: 'on' }),
  'lectures/LDRAFT': lec('free-course', { status: 'draft' }),
  'consents/alice_neet': consentDoc('alice', 'neet'), 'consents/carol_neet': consentDoc('carol', 'neet'),
  'engagementWindows/LN': { lectureId: 'LN', courseId: 'neet', closesAtMs: T0 + 30 * DAY, closedAtMs: null, setBy: 'root', setAtMs: T0 },
  ...extra,
});

// A stand-in for Firebase Auth's getUser: known accounts resolve, anything else is auth/user-not-found.
const ACCOUNTS = { alice: {}, carol: {}, root: {}, other: {}, gone: { disabled: true } };
const lookupUser = async (uid) => {
  if (!Object.prototype.hasOwnProperty.call(ACCOUNTS, uid)) throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
  return { uid, disabled: false, ...ACCOUNTS[uid] };
};

// A stand-in for a TRUSTED deletion-request source. Production wires none, so there the erasure is blocked (tested below).
const verifyDeletionEvidence = async ({ evidenceRef }) => /^delreq_/.test(evidenceRef);

function setup(data = seed(), opts = {}) {
  const db = new FakeDb(data);
  const clock = { t: T0 };
  let n = 0;
  const common = { verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0') };
  const consent = createConsentHandler({ ...common, workflowVerified: true, minorsPermitted: true, lookupUser, verifyDeletionEvidence, ...opts });
  const engagement = createEngagementHandler({ ...common, engagementEnabled: true, workflowVerified: true, minorsPermitted: true });
  const send = (h) => async (body, token = 'alice') => {
    const res = new MockRes();
    await h({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call: send(consent), eng: send(engagement), keys: (p) => [...db.data.keys()].filter((k) => k.startsWith(p)) };
}
const audits = (t, type) => [...t.db.data].filter(([k, v]) => k.startsWith('auditEvents/') && v.type === type).map(([, v]) => v);

test('isActiveEntitlement: only an active, unexpired record for exactly this student and course counts', () => {
  const good = ent('alice', 'neet');
  assert.equal(isActiveEntitlement(good, 'alice', 'neet', T0), true);
  assert.equal(isActiveEntitlement(good, 'bob', 'neet', T0), false);
  assert.equal(isActiveEntitlement(good, 'alice', 'class-9', T0), false);
  assert.equal(isActiveEntitlement({ ...good, status: 'revoked' }, 'alice', 'neet', T0), false);
  assert.equal(isActiveEntitlement({ ...good, expiresAtMs: T0 }, 'alice', 'neet', T0), false); // expires AT the moment: already over
  assert.equal(isActiveEntitlement({ ...good, expiresAtMs: undefined }, 'alice', 'neet', T0), false);
  assert.equal(isActiveEntitlement({ ...good, expiresAtMs: '9999999999999' }, 'alice', 'neet', T0), false);
  [null, undefined, 0, 'x', [], {}].forEach((bad) => assert.equal(isActiveEntitlement(bad, 'alice', 'neet', T0), false));
  assert.deepEqual(FACE_TRACKER_COURSES, ['neet']); // launch scope; Class 9 and Class 10 are a later phase
});

test('the eligibility decision refuses without paid access even when every other condition holds', () => {
  const ok = { monitoring: { free: false, allowed: true }, consent: consentDoc('alice', 'neet'), workflowVerified: true, now: T0 };
  assert.deepEqual(evaluateTracking(ok).reasons, ['not_entitled']);
  assert.equal(evaluateTracking({ ...ok, entitled: true }).eligible, true);
});

test('student: eligibility needs a server-written entitlement; the student own enrollment record is not paid access', async () => {
  const noEnt = setup(seed({ 'users/alice/enrollments/b1': { classId: 'neet', enrolledAt: 1 } }));
  const a = await noEnt.call({ action: 'eligibility', lectureId: 'LN' });
  assert.equal(a.status, 200);
  assert.equal(a.body.eligible, false);
  assert.deepEqual(a.body.reasons, ['not_entitled']);

  const withEnt = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
  assert.equal((await withEnt.call({ action: 'eligibility', lectureId: 'LN' })).body.eligible, true);
  assert.deepEqual((await withEnt.call({ action: 'eligibility', lectureId: 'LN' }, 'carol')).body.reasons, ['not_entitled']); // someone else's record is not mine

  const wrongCourse = setup(seed({ 'entitlements/alice_class-9': ent('alice', 'class-9') }));
  assert.deepEqual((await wrongCourse.call({ action: 'eligibility', lectureId: 'LN' })).body.reasons, ['not_entitled']);
});

test('expiry and revocation take effect on the very next request, with no cache', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
  assert.equal((await t.call({ action: 'eligibility', lectureId: 'LN' })).body.eligible, true);
  t.clock.t = T0 + 30 * DAY; // the expiry instant
  assert.deepEqual((await t.call({ action: 'eligibility', lectureId: 'LN' })).body.reasons, ['not_entitled']);
  t.clock.t = T0;
  t.db.data.set('entitlements/alice_neet', ent('alice', 'neet', { status: 'revoked', revokedAtMs: T0, revokedBy: 'root' }));
  assert.deepEqual((await t.call({ action: 'eligibility', lectureId: 'LN' })).body.reasons, ['not_entitled']);
});

test('recording consent is refused with 403 not_entitled and writes nothing', async () => {
  const t = setup(seed());
  const r = await t.call({ action: 'record', lectureId: 'LN', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 'tokenless-bob-does-not-exist');
  assert.equal(r.status, 401);
  const before = t.db.data.size;
  const r2 = await t.call({ action: 'record', lectureId: 'LN', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 'carol');
  // carol already has a consent doc in the seed; the point is the refusal and that nothing changed
  assert.equal(r2.status, 403);
  assert.equal(r2.body.code, 'not_entitled');
  assert.equal(t.db.data.size, before);
});

test('camera-tracking sessions: no entitlement, no session; expiry mid-way refuses the next start; nothing is stored', async () => {
  const t = setup(seed());
  const denied = await t.eng({ action: 'start', lectureId: 'LN' }, 'alice');
  assert.equal(denied.status, 403);
  assert.deepEqual(denied.body.reasons, ['not_entitled']);
  assert.equal(t.keys('engagementSessions/').length, 0);

  t.db.data.set('entitlements/alice_neet', ent('alice', 'neet'));
  assert.equal((await t.eng({ action: 'start', lectureId: 'LN' }, 'alice')).status, 200);
  t.clock.t = T0 + 31 * DAY;
  t.db.data.set('engagementWindows/LN', { ...t.db.data.get('engagementWindows/LN'), closesAtMs: T0 + 60 * DAY });
  const after = await t.eng({ action: 'start', lectureId: 'LN' }, 'alice');
  assert.equal(after.status, 403);
  assert.ok(after.body.reasons.includes('not_entitled'));
});

test('a free student gets nothing even by calling the API directly on a paid lecture', async () => {
  const t = setup(seed());
  const e = await t.call({ action: 'eligibility', lectureId: 'LFREE1' }, 'carol');
  assert.deepEqual(e.body.reasons, ['not_available']);
  const s = await t.eng({ action: 'start', lectureId: 'LFREE1' }, 'carol');
  assert.equal(s.status, 403);
  assert.equal(t.keys('engagementSessions/').length, 0);
});

// ---------- admin grant / revoke / list ----------

const grant = (x = {}) => ({ action: 'admin_grant_entitlement', targetUid: 'alice', courseId: 'neet', days: 30, reason: 'Paid fee verified offline', ...x });

test('only a signed admin can manage entitlements; a student cannot give themselves access', async () => {
  const t = setup(seed());
  assert.equal((await t.call(grant(), null)).status, 401);
  assert.equal((await t.call(grant({ targetUid: 'carol' }), 'carol')).status, 403);
  assert.equal((await t.call({ action: 'admin_revoke_entitlement', targetUid: 'alice', courseId: 'neet', reason: 'x y z' }, 'alice')).status, 403);
  assert.equal((await t.call({ action: 'admin_list_entitlements', reason: 'x y z' }, 'alice')).status, 403);
  assert.equal(t.keys('entitlements/').length, 0);
});

test('grant: validated, launch course only, paid course only, audited, and an admin cannot grant themselves', async () => {
  const t = setup(seed());
  const ok = await t.call(grant(), 'root');
  assert.equal(ok.status, 200);
  const doc = t.db.data.get(`entitlements/${entitlementId('alice', 'neet')}`);
  assert.deepEqual({ uid: doc.uid, courseId: doc.courseId, status: doc.status, grantedBy: doc.grantedBy }, { uid: 'alice', courseId: 'neet', status: 'active', grantedBy: 'root' });
  assert.equal(doc.expiresAtMs, T0 + 30 * DAY);
  const [ev] = audits(t, 'entitlement_granted');
  assert.equal(ev.by, 'root');
  assert.equal(ev.uid, 'alice');
  assert.equal(ev.days, 30);

  assert.equal((await t.call(grant({ courseId: 'class-9' }), 'root')).body.code, 'course_not_in_launch'); // Class 9 / 10: future phase
  assert.equal((await t.call(grant({ targetUid: 'root' }), 'root')).body.code, 'self_grant');
  for (const days of [0, -1, 1.5, 401, '30', null, undefined]) assert.equal((await t.call(grant({ days }), 'root')).status, 400, String(days));
  assert.equal((await t.call(grant({ reason: 'x' }), 'root')).status, 400);
  assert.equal((await t.call(grant({ targetUid: '../x' }), 'root')).status, 400);

  const free = setup(seed({ 'courses/neet': pub({ free: true }) }));
  assert.equal((await free.call(grant(), 'root')).body.code, 'course_not_paid');
  const unset = setup(seed({ 'courses/neet': pub({}) }));
  assert.equal((await unset.call(grant(), 'root')).body.code, 'course_not_paid');
  const draft = setup(seed({ 'courses/neet': { status: 'draft', free: false } }));
  assert.equal((await draft.call(grant(), 'root')).body.code, 'course_not_paid');
  assert.equal(free.keys('entitlements/').length + unset.keys('entitlements/').length + draft.keys('entitlements/').length, 0);
});

test('revoke ends access at once, is audited, and a missing record is a 404', async () => {
  const t = setup(seed());
  await t.call(grant(), 'root');
  assert.equal((await t.call({ action: 'eligibility', lectureId: 'LN' })).body.eligible, true);
  const r = await t.call({ action: 'admin_revoke_entitlement', targetUid: 'alice', courseId: 'neet', reason: 'Refund issued' }, 'other');
  assert.equal(r.status, 200);
  assert.equal(t.db.data.get('entitlements/alice_neet').status, 'revoked');
  assert.deepEqual((await t.call({ action: 'eligibility', lectureId: 'LN' })).body.reasons, ['not_entitled']);
  assert.equal(audits(t, 'entitlement_revoked')[0].by, 'other');
  assert.equal((await t.call({ action: 'admin_revoke_entitlement', targetUid: 'nobody', courseId: 'neet', reason: 'Refund issued' }, 'root')).status, 404);
});

test('listing entitlements needs a reason, is audited before data is returned, and shows no more than needed', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet'), 'entitlements/carol_neet': ent('carol', 'neet', { expiresAtMs: T0 - 1 }) }));
  assert.equal((await t.call({ action: 'admin_list_entitlements' }, 'root')).status, 400);
  const r = await t.call({ action: 'admin_list_entitlements', reason: 'Weekly access review' }, 'root');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rows.map((x) => [x.uid, x.status]).sort(), [['alice', 'active'], ['carol', 'expired']]);
  assert.deepEqual(Object.keys(r.body.rows[0]).sort(), ['courseId', 'expiresAtMs', 'grantedAtMs', 'status', 'uid']);
  assert.equal(audits(t, 'entitlement_list_viewed').length, 1);
});

// ---------- the single free demo lecture ----------

const setDemo = (lectureId, token = 'root') => ({ action: 'admin_set_demo_lecture', lectureId, reason: 'College demo' });

test('demo: admin designates exactly one published lecture; students see it only there, and only while designated', async () => {
  const t = setup(seed());
  assert.deepEqual((await t.call({ action: 'demo_status', lectureId: 'LFREE1' }, 'carol')).body, { ok: true, demo: false }); // nothing designated
  assert.equal((await t.call(setDemo('LFREE1'), 'carol')).status, 403); // a student cannot designate
  assert.equal((await t.call(setDemo('LDRAFT'), 'root')).body.code, 'lecture_not_published');
  assert.equal((await t.call(setDemo('NOPE'), 'root')).status, 409);
  assert.equal((await t.call(setDemo('LFREE1'), 'root')).status, 200);

  const yes = await t.call({ action: 'demo_status', lectureId: 'LFREE1' }, 'carol');
  assert.equal(yes.body.demo, true);
  assert.match(yes.body.label, /Demonstration only/);
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE2' }, 'carol')).body.demo, false); // every other lecture: no
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LN' }, 'carol')).body.demo, false);
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE1' }, null)).status, 401);

  // choosing another lecture REPLACES the first: there is never more than one
  await t.call(setDemo('LFREE2'), 'root');
  assert.equal(t.keys('faceTrackerSettings/').length, 1);
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE1' }, 'carol')).body.demo, false);
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE2' }, 'carol')).body.demo, true);

  // unpublishing the lecture stops it, and removing the designation stops it automatically
  t.db.data.set('lectures/LFREE2', lec('free-course', { status: 'unpublished' }));
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE2' }, 'carol')).body.demo, false);
  t.db.data.set('lectures/LFREE2', lec('free-course'));
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE2' }, 'carol')).body.demo, true);
  assert.equal((await t.call({ action: 'admin_clear_demo_lecture', reason: 'Demo over' }, 'root')).status, 200);
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE2' }, 'carol')).body.demo, false);
  assert.deepEqual(audits(t, 'demo_lecture_set').map((e) => [e.by, e.lectureId]), [['root', 'LFREE1'], ['root', 'LFREE2']]);
  assert.equal(audits(t, 'demo_lecture_cleared').length, 1);
});

test('demo is never tracking: no camera session, no consent, no biometric or attendance record, even on the demo lecture', async () => {
  const t = setup(seed());
  await t.call(setDemo('LFREE1'), 'root');
  const before = new Set(t.db.data.keys());
  assert.equal((await t.call({ action: 'demo_status', lectureId: 'LFREE1' }, 'carol')).body.demo, true);
  const e = await t.call({ action: 'eligibility', lectureId: 'LFREE1' }, 'carol');
  assert.equal(e.body.eligible, false);
  assert.deepEqual(e.body.reasons, ['not_available']);
  assert.equal((await t.call({ action: 'record', lectureId: 'LFREE1', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 'carol')).status, 403);
  const s = await t.eng({ action: 'start', lectureId: 'LFREE1' }, 'carol');
  assert.equal(s.status, 403);
  assert.deepEqual([...t.db.data.keys()].filter((k) => !before.has(k)), []); // viewing the demo wrote nothing about the student
  // and the demo does not grant paid access to a paid lecture either
  assert.equal((await t.call({ action: 'eligibility', lectureId: 'LN' }, 'carol')).body.eligible, false);
});

test('the browser has no rule that reaches the new collections (they fall to the default deny)', () => {
  const rules = fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8');
  assert.equal(/match \/(entitlements|faceTrackerSettings)\b/.test(rules), false);
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

// ---------- extra negative tests from the security review ----------

const counters = (x = {}) => ({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0, ...x });

test('only the boolean admin claim counts: a string "true" claim is refused on every new admin action', async () => {
  const t = setup(seed());
  const actions = [
    grant({ targetUid: 'alice' }),
    { action: 'admin_revoke_entitlement', targetUid: 'alice', courseId: 'neet', reason: 'abc def' },
    { action: 'admin_list_entitlements', reason: 'abc def' },
    setDemo('LFREE1'),
    { action: 'admin_clear_demo_lecture', reason: 'abc def' },
  ];
  for (const a of actions) assert.equal((await t.call(a, 'fakeadmin')).status, 403, a.action);
  assert.equal(t.keys('entitlements/').length + t.keys('faceTrackerSettings/').length, 0);
});

test('a student cannot talk their way into paid access: extra body fields are ignored on every student action', async () => {
  const t = setup(seed());
  const spoof = { entitled: true, free: false, status: 'active', expiresAtMs: T0 + DAY, targetUid: 'carol', courseId: 'neet', uid: 'carol' };
  assert.deepEqual((await t.call({ action: 'eligibility', lectureId: 'LN', ...spoof }, 'carol')).body.reasons, ['not_entitled']);
  const rec = await t.call({ action: 'record', lectureId: 'LN', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION, ...spoof }, 'carol');
  assert.equal(rec.body.code, 'not_entitled');
  const st = await t.eng({ action: 'start', lectureId: 'LN', ...spoof }, 'carol');
  assert.equal(st.status, 403);
  assert.deepEqual(st.body.reasons, ['not_entitled']);
  assert.equal(t.keys('entitlements/').length + t.keys('engagementSessions/').length, 0);
});

test('a student can always withdraw consent, with or without paid access', async () => {
  const t = setup(seed());
  const r = await t.call({ action: 'revoke', courseId: 'neet' }, 'carol');
  assert.equal(r.status, 200);
  assert.equal(t.db.data.get('consents/carol_neet').status, 'revoked');
});

test('revoking paid access stops a running session: the next save is refused and ending stores no new numbers', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
  const started = await t.eng({ action: 'start', lectureId: 'LN' }, 'alice');
  assert.equal(started.status, 200);
  const sid = started.body.sessionId;
  t.clock.t += 20000;
  assert.equal((await t.eng({ action: 'save', sessionId: sid, engagement: { counters: counters({ facingMs: 10000 }) } }, 'alice')).status, 200);
  assert.equal((await t.call({ action: 'admin_revoke_entitlement', targetUid: 'alice', courseId: 'neet', reason: 'Refund issued' }, 'root')).status, 200);
  t.clock.t += 20000;
  const refused = await t.eng({ action: 'save', sessionId: sid, engagement: { counters: counters({ facingMs: 20000 }) } }, 'alice');
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'tracking_revoked');
  assert.deepEqual(refused.body.reasons, ['not_entitled']); // the true cause, not 'consent_revoked'
  const ended = await t.eng({ action: 'end', sessionId: sid, reason: 'eligibility_failed', engagement: { counters: counters({ facingMs: 30000 }) } }, 'alice');
  assert.equal(ended.status, 200);
  const stored = t.db.data.get(`engagementSessions/${sid}`);
  assert.equal(stored.status, 'ended');
  assert.equal(stored.counters.facingMs, 10000); // nothing after the revocation was kept
  assert.equal((await t.eng({ action: 'start', lectureId: 'LN' }, 'alice')).status, 403);
});

test('audit events name the admin, target, time and reason, and carry no email, name or token', async () => {
  const t = setup(seed());
  await t.call(grant(), 'root');
  await t.call(setDemo('LFREE1'), 'root');
  const all = [...t.db.data].filter(([k]) => k.startsWith('auditEvents/')).map(([, v]) => v);
  const g = all.find((e) => e.type === 'entitlement_granted');
  assert.deepEqual(Object.keys(g).sort(), ['atMs', 'by', 'courseId', 'days', 'expiresAtMs', 'policyVersion', 'reason', 'type', 'uid']);
  assert.equal(g.atMs, T0);
  const d = all.find((e) => e.type === 'demo_lecture_set');
  assert.deepEqual(Object.keys(d).sort(), ['atMs', 'by', 'courseId', 'lectureId', 'policyVersion', 'reason', 'type', 'uid']);
  assert.equal(JSON.stringify(all).match(/@|token|password/i), null);
});

// ---------- follow-ups: real account check, accurate reason, retention and erasure ----------

test('grant needs a real, enabled Firebase account: unknown, disabled, mismatched, unreachable or unconfigured all refuse and write nothing', async () => {
  const t = setup(seed());
  const unknown = await t.call(grant({ targetUid: 'typo-uid' }), 'root');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, 'user_not_found');
  const disabled = await t.call(grant({ targetUid: 'gone' }), 'root');
  assert.equal(disabled.status, 409);
  assert.equal(disabled.body.code, 'user_disabled');

  const wrongUid = setup(seed(), { lookupUser: async () => ({ uid: 'someone-else', disabled: false }) });
  assert.equal((await wrongUid.call(grant(), 'root')).body.code, 'user_not_found');
  const empty = setup(seed(), { lookupUser: async () => null });
  assert.equal((await empty.call(grant(), 'root')).body.code, 'user_not_found');
  const outage = setup(seed(), { lookupUser: async () => { throw Object.assign(new Error('network down'), { code: 'auth/internal-error' }); } });
  const o = await outage.call(grant(), 'root');
  assert.equal(o.status, 503);
  assert.equal(o.body.code, 'auth_unavailable');
  assert.equal(JSON.stringify(o.body).includes('network down'), false); // the underlying message is not echoed
  const configless = setup(seed(), { lookupUser: undefined });
  assert.equal((await configless.call(grant(), 'root')).body.code, 'not_configured');

  [t, wrongUid, empty, outage, configless].forEach((x) => {
    assert.equal(x.keys('entitlements/').length, 0);
    assert.equal(audits(x, 'entitlement_granted').length, 0);
  });
  assert.equal((await t.call(grant(), 'root')).status, 200); // a real account still works
});

test('revoking a record for an account that no longer exists is still possible (stale records can be cleaned up)', async () => {
  const t = setup(seed({ 'entitlements/deleted-user_neet': ent('deleted-user', 'neet') }), { lookupUser: async () => { throw Object.assign(new Error('x'), { code: 'auth/user-not-found' }); } });
  assert.equal((await t.call({ action: 'admin_revoke_entitlement', targetUid: 'deleted-user', courseId: 'neet', reason: 'Account removed' }, 'root')).status, 200);
});

test('save refusal reason is accurate: paid access ended -> not_entitled; consent withdrawn -> consent_revoked; both -> not_entitled', async () => {
  const run = async (mutate) => {
    const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
    const sid = (await t.eng({ action: 'start', lectureId: 'LN' }, 'alice')).body.sessionId;
    mutate(t);
    t.clock.t += 20000;
    return t.eng({ action: 'save', sessionId: sid, engagement: { counters: counters({ facingMs: 5000 }) } }, 'alice');
  };
  const expired = await run((t) => { t.db.data.set('entitlements/alice_neet', ent('alice', 'neet', { expiresAtMs: T0 + 1000 })); });
  assert.equal(expired.status, 403);
  assert.deepEqual(expired.body.reasons, ['not_entitled']);
  const withdrawn = await run((t) => { t.db.data.set('consents/alice_neet', { ...consentDoc('alice', 'neet'), status: 'revoked', revokedAtMs: T0 }); });
  assert.deepEqual(withdrawn.body.reasons, ['consent_revoked']);
  const both = await run((t) => {
    t.db.data.set('entitlements/alice_neet', ent('alice', 'neet', { status: 'revoked' }));
    t.db.data.set('consents/alice_neet', { ...consentDoc('alice', 'neet'), status: 'revoked', revokedAtMs: T0 });
  });
  assert.deepEqual(both.body.reasons, ['not_entitled']);
});

const policy = (x = {}) => ({ consentRevokedDays: null, consentExpiredDays: null, consentUnverifiedDays: null, auditDays: null, engagementDays: null, entitlementDays: null, defined: true, deletionEnabled: false, ...x });
const retentionSeed = () => seed({
  'entitlements/old-revoked_neet': ent('old-revoked', 'neet', { status: 'revoked', revokedAtMs: T0 - 100 * DAY, expiresAtMs: T0 + 50 * DAY }),
  'entitlements/new-revoked_neet': ent('new-revoked', 'neet', { status: 'revoked', revokedAtMs: T0 - 5 * DAY }),
  'entitlements/old-expired_neet': ent('old-expired', 'neet', { expiresAtMs: T0 - 100 * DAY }),
  'entitlements/new-expired_neet': ent('new-expired', 'neet', { expiresAtMs: T0 - 5 * DAY }),
  'entitlements/ancient-active_neet': ent('ancient-active', 'neet', { grantedAtMs: T0 - 900 * DAY, expiresAtMs: T0 + 1 * DAY }), // granted long ago but STILL ACTIVE
  'entitlements/junk_neet': { uid: 'junk', courseId: 'neet', status: 'active' }, // no expiry: never a candidate
});

test('retention: entitlements are untouched while no entitlement period is configured (no default period)', async () => {
  const none = setup(retentionSeed(), { retentionPolicy: () => policy({ auditDays: 1, deletionEnabled: true }) });
  const plan = await none.call({ action: 'admin_retention_plan' }, 'root');
  assert.equal('entitlements' in plan.body.plan, false);
  await none.call({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' }, 'root');
  assert.equal(none.keys('entitlements/').length, 6);
});

test('retention: with a period, only records that are already over for longer than it are removed, and only with switch AND confirmation', async () => {
  const p = { entitlementDays: 30 };
  const dry = setup(retentionSeed(), { retentionPolicy: () => policy(p) });
  assert.equal((await dry.call({ action: 'admin_retention_plan' }, 'root')).body.plan.entitlements, 2);
  assert.equal((await dry.call({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' }, 'root')).body.reason, 'deletion_disabled');
  const noConfirm = setup(retentionSeed(), { retentionPolicy: () => policy({ ...p, deletionEnabled: true }) });
  assert.equal((await noConfirm.call({ action: 'admin_retention_run', reason: 'Scheduled clean-up' }, 'root')).body.reason, 'not_confirmed');
  assert.equal(dry.keys('entitlements/').length + noConfirm.keys('entitlements/').length, 12);

  const t = setup(retentionSeed(), { retentionPolicy: () => policy({ ...p, deletionEnabled: true }) });
  const r = await t.call({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' }, 'root');
  assert.equal(r.body.counts.entitlements, 2);
  assert.deepEqual(t.keys('entitlements/').sort(), ['entitlements/ancient-active_neet', 'entitlements/junk_neet', 'entitlements/new-expired_neet', 'entitlements/new-revoked_neet']);
  assert.equal(audits(t, 'retention_run')[0].entitlementsDeleted, 2);
  // a student's active paid access is never a candidate, whatever the period
  const tiny = setup(retentionSeed(), { retentionPolicy: () => policy({ entitlementDays: 1, deletionEnabled: true }) });
  await tiny.call({ action: 'admin_retention_run', confirm: true, reason: 'Scheduled clean-up' }, 'root');
  assert.equal(tiny.db.data.has('entitlements/ancient-active_neet'), true);
});

test('consent withdrawal: never deletes or revokes paid access, and re-consenting later needs no new grant', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
  const before = { ...t.db.data.get('entitlements/alice_neet') };
  assert.equal((await t.call({ action: 'revoke', courseId: 'neet' }, 'alice')).status, 200);
  assert.deepEqual(t.db.data.get('entitlements/alice_neet'), before); // byte-for-byte untouched
  const e = await t.call({ action: 'eligibility', lectureId: 'LN' }, 'alice');
  assert.equal(e.body.reasons.includes('not_entitled'), false); // the only thing stopping tracking is the withdrawn consent
  assert.ok(e.body.reasons.includes('consent_revoked'));
  const again = await t.call({ action: 'record', lectureId: 'LN', ageBand: '18plus', studentAssent: true, policyVersion: POLICY_VERSION }, 'alice');
  assert.equal(again.status, 200); // paid access was still there, so consent can be given again
});

test('camera-data erasure (student or admin) also leaves paid access alone', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
  assert.equal((await t.eng({ action: 'delete_my_reports' }, 'alice')).status, 200);
  assert.equal((await t.eng({ action: 'admin_erase_student_engagement', targetUid: 'alice', evidenceRef: 'ticket1', reason: 'Student request' }, 'root')).status, 200);
  assert.equal(t.db.data.get('entitlements/alice_neet').status, 'active');
});

// ---------- verified full account deletion ----------

const erase = (x = {}) => ({ action: 'admin_erase_student_entitlements', targetUid: 'alice', evidenceRef: 'delreq_001', reason: 'Verified deletion request', ...x });
const DAYF = (ms) => Math.floor(ms / DAY) * DAY;

test('full account deletion: removes every paid-access record of that student only, and ends access at once', async () => {
  const t = setup(seed({
    'entitlements/alice_neet': ent('alice', 'neet'),
    'entitlements/alice_class-9': ent('alice', 'class-9'), // a record of any course belongs to the same student
    'entitlements/carol_neet': ent('carol', 'neet'),
  }));
  assert.equal((await t.call({ action: 'eligibility', lectureId: 'LN' }, 'alice')).body.eligible, true);
  const r = await t.call(erase(), 'root');
  assert.equal(r.status, 200);
  assert.equal(r.body.entitlementsDeleted, 2);
  assert.equal(r.body.scope, 'paid_access_records_only');
  assert.deepEqual(t.keys('entitlements/'), ['entitlements/carol_neet']); // another student is untouched
  assert.deepEqual((await t.call({ action: 'eligibility', lectureId: 'LN' }, 'alice')).body.reasons, ['not_entitled']);
  assert.equal((await t.eng({ action: 'start', lectureId: 'LN' }, 'alice')).status, 403);
  assert.equal((await t.call({ action: 'eligibility', lectureId: 'LN' }, 'carol')).body.reasons.includes('not_entitled'), false);
});

test('full account deletion: keeps only minimal audit information and the completion event names the admin, not the student', async () => {
  const t = setup(seed());
  await t.call(grant(), 'root');
  await t.call({ action: 'admin_revoke_entitlement', targetUid: 'alice', courseId: 'neet', reason: 'Refund for Ms Sharma, phone 98xxxxxx' }, 'other');
  await t.call(grant({ targetUid: 'carol', reason: 'Other student fee' }), 'root');
  const r = await t.call(erase(), 'root');
  assert.equal(r.body.auditRedacted, 2);

  const kept = [...t.db.data].filter(([k, v]) => k.startsWith('auditEvents/') && ['entitlement_granted', 'entitlement_revoked'].includes(v.type) && v.erased === true).map(([, v]) => v);
  assert.equal(kept.length, 2);
  kept.forEach((e) => {
    assert.equal(e.uid, null);
    assert.equal('reason' in e, false);
    assert.equal('expiresAtMs' in e, false);
    assert.equal('days' in e, false);
    assert.equal(e.atMs, DAYF(T0)); // the day only
    assert.equal(e.courseId, 'neet');
    assert.ok(['root', 'other'].includes(e.by)); // WHO acted is kept
    assert.equal(e.policyVersion, POLICY_VERSION);
  });
  assert.equal(JSON.stringify(kept).includes('Sharma'), false);

  const done = audits(t, 'entitlement_erased');
  assert.equal(done.length, 1);
  assert.deepEqual({ by: done[0].by, uid: done[0].uid, courseId: done[0].courseId, evidenceRef: done[0].evidenceRef, entitlementsDeleted: done[0].entitlementsDeleted }, { by: 'root', uid: null, courseId: null, evidenceRef: 'delreq_001', entitlementsDeleted: 1 });
  assert.equal(JSON.stringify(done).includes('alice'), false);

  // another student's audit events are untouched
  const carolEv = audits(t, 'entitlement_granted').find((e) => e.uid === 'carol');
  assert.equal(carolEv.reason, 'Other student fee');
  assert.equal(carolEv.erased, undefined);
});

test('full account deletion: other event kinds (consent, tracking) keep their own rules', async () => {
  const t = setup(seed({ 'auditEvents/c1': { type: 'consent_recorded', uid: 'alice', courseId: 'neet', atMs: T0, policyVersion: POLICY_VERSION } }));
  await t.call(grant(), 'root');
  await t.call(erase(), 'root');
  assert.equal(t.db.data.get('auditEvents/c1').uid, 'alice'); // not an entitlement event: not this action's business
});

test('full account deletion: admin-only, needs verified-request evidence and a reason, validates ids, and a student cannot delete their own record', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }));
  assert.equal((await t.call(erase(), null)).status, 401);
  assert.equal((await t.call(erase(), 'alice')).status, 403); // not even for their own account
  assert.equal((await t.call(erase(), 'fakeadmin')).status, 403); // a string "true" claim is not admin
  for (const bad of [{ evidenceRef: undefined }, { evidenceRef: 'has space' }, { reason: undefined }, { reason: 'x' }, { targetUid: '../x' }, { targetUid: undefined }]) {
    assert.equal((await t.call(erase(bad), 'root')).status, 400, JSON.stringify(bad));
  }
  assert.equal(t.db.data.has('entitlements/alice_neet'), true); // every refusal left the record in place
  assert.equal(audits(t, 'entitlement_erased').length, 0);
});

test('retention: no entitlement period is set by default (until one is formally approved)', () => {
  const { readRetentionPolicy } = require('../../api/_lib/retention');
  assert.equal(readRetentionPolicy({}).entitlementDays, null);
  assert.equal(readRetentionPolicy({ RETENTION_ENTITLEMENT_DAYS: '' }).entitlementDays, null);
  const example = fs.readFileSync(path.join(__dirname, '..', '..', '.env.example'), 'utf8');
  assert.match(example, /^RETENTION_ENTITLEMENT_DAYS=$/m); // listed, and empty
});

// ---------- erasure: evidence, atomicity and idempotency (final verification) ----------

const snapshot = (t) => JSON.stringify([...t.db.data].sort(([a], [b]) => (a < b ? -1 : 1)));

test('evidence: an admin-typed evidenceRef is NOT verified evidence. With no trusted verifier the erasure is blocked and deletes nothing', async () => {
  const none = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }), { verifyDeletionEvidence: undefined });
  const before = snapshot(none);
  const r = await none.call(erase(), 'root');
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'evidence_not_verifiable');
  assert.equal(snapshot(none), before);

  const cases = [
    [async () => false, 403, 'evidence_not_verified'],
    [async () => 'true', 403, 'evidence_not_verified'], // only exactly true counts
    [async () => ({ ok: true }), 403, 'evidence_not_verified'],
    [async () => undefined, 403, 'evidence_not_verified'],
    [async () => { throw new Error('store down'); }, 503, 'evidence_check_unavailable'],
  ];
  for (const [verifier, status, code] of cases) {
    const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet') }), { verifyDeletionEvidence: verifier });
    const b = snapshot(t);
    const x = await t.call(erase(), 'root');
    assert.deepEqual([x.status, x.body.code], [status, code]);
    assert.equal(snapshot(t), b); // fails closed: nothing changed, no marker, no audit
  }
  // the verifier is asked about exactly this student and request, and is never trusted for another one
  const seen = [];
  const t = setup(seed(), { verifyDeletionEvidence: async (x) => { seen.push(x); return true; } });
  await t.call(erase(), 'root');
  assert.deepEqual(seen, [{ evidenceRef: 'delreq_001', targetUid: 'alice', adminUid: 'root' }]);
  // production wiring provides no verifier, so the action is blocked there until a trusted source exists
  const wiring = fs.readFileSync(path.join(__dirname, '..', '..', 'api', 'consent.js'), 'utf8');
  assert.equal(/verifyDeletionEvidence/.test(wiring), false);
});

test('atomic: if ANY write of the erasure fails, nothing changes (no half-erased state), and the same request then succeeds', async () => {
  const build = async () => {
    const t = setup(seed());
    await t.call(grant(), 'root');
    await t.call({ action: 'admin_revoke_entitlement', targetUid: 'alice', courseId: 'neet', reason: 'Refund issued' }, 'other');
    await t.call(grant(), 'root');
    return t;
  };
  const failing = [
    ['the entitlement delete', (op, p) => op === 'delete' && p.startsWith('entitlements/')],
    ['an audit redaction', (op, p) => op === 'set' && p.startsWith('auditEvents/')],
    ['the per-request record', (op, p) => op === 'set' && p.startsWith('entitlementErasures/')],
    ['the completion event', (op, p) => op === 'create' && p.startsWith('auditEvents/')],
  ];
  for (const [name, fail] of failing) {
    const t = await build();
    const before = snapshot(t);
    t.db.fail = fail;
    const r = await t.call(erase(), 'root');
    assert.equal(r.status, 500, name);
    assert.equal(snapshot(t), before, `${name}: state must be untouched`);
    const stillThere = [...t.db.data].filter(([k, v]) => k.startsWith('auditEvents/') && v.uid === 'alice' && ['entitlement_granted', 'entitlement_revoked'].includes(v.type));
    assert.ok(stillThere.length >= 2, `${name}: audit events not half-redacted`);
    assert.equal(t.keys('entitlementErasures/').length, 0);
    assert.equal(JSON.stringify(r.body).includes('simulated'), false); // no internal detail leaks

    t.db.fail = null; // recovery: simply repeat the same request
    const again = await t.call(erase(), 'root');
    assert.equal(again.status, 200, name);
    assert.equal(again.body.alreadyCompleted, false);
    assert.equal(t.keys('entitlements/').length, 0);
    assert.equal([...t.db.data].some(([k, v]) => k.startsWith('auditEvents/') && v.uid === 'alice'), false, `${name}: no uid left in audit`);
    assert.equal(audits(t, 'entitlement_erased').length, 1);
  }
});

test('atomic: a student with more records than one safe step can hold is refused and nothing changes', async () => {
  const many = {};
  for (let i = 0; i < 401; i += 1) many[`auditEvents/e${i}`] = { type: 'entitlement_granted', uid: 'alice', courseId: 'neet', atMs: T0, by: 'root', reason: 'x y z', policyVersion: POLICY_VERSION };
  const t = setup(seed(many));
  const before = snapshot(t);
  const r = await t.call(erase(), 'root');
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'too_large_for_one_step');
  assert.equal(snapshot(t), before);
});

test('idempotent: the same evidence for the same student is a no-op and can never erase a newer grant', async () => {
  const t = setup(seed());
  await t.call(grant(), 'root');
  const first = await t.call(erase(), 'root');
  assert.deepEqual([first.body.alreadyCompleted, first.body.entitlementsDeleted, first.body.auditRedacted], [false, 1, 1]);

  await t.call(grant({ days: 60 }), 'root'); // a NEW legitimate grant after the erasure
  const afterGrant = snapshot(t);
  for (const by of ['root', 'other']) { // a repeat, even by another admin
    const again = await t.call(erase(), by);
    assert.equal(again.status, 200);
    assert.deepEqual([again.body.alreadyCompleted, again.body.entitlementsDeleted, again.body.auditRedacted], [true, 1, 1]); // the original result, flagged
  }
  assert.equal(snapshot(t), afterGrant); // not one byte changed
  assert.equal(t.db.data.get('entitlements/alice_neet').status, 'active');
  assert.equal(audits(t, 'entitlement_erased').length, 1); // no second, misleading completion event

  // a genuinely NEW verified request (new evidence) may erase the newer grant
  const fresh = await t.call(erase({ evidenceRef: 'delreq_002' }), 'root');
  assert.deepEqual([fresh.body.alreadyCompleted, fresh.body.entitlementsDeleted], [false, 1]);
  assert.equal(t.keys('entitlements/').length, 0);
  assert.equal(audits(t, 'entitlement_erased').length, 2);
});

test('idempotent: an evidence reference cannot be reused for a different student, and nobody else\'s record is touched', async () => {
  const t = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet'), 'entitlements/carol_neet': ent('carol', 'neet') }));
  assert.equal((await t.call(erase(), 'root')).status, 200);
  const before = snapshot(t);
  const reuse = await t.call(erase({ targetUid: 'carol' }), 'root');
  assert.equal(reuse.status, 409);
  assert.equal(reuse.body.code, 'evidence_reused');
  assert.equal(snapshot(t), before);
  assert.equal(t.db.data.get('entitlements/carol_neet').status, 'active');
  // reversed order: the first student claimed it, so the second cannot
  const t2 = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet'), 'entitlements/carol_neet': ent('carol', 'neet') }));
  await t2.call(erase({ targetUid: 'carol' }), 'root');
  assert.equal((await t2.call(erase({ targetUid: 'alice' }), 'root')).body.code, 'evidence_reused');
  assert.equal(t2.db.data.get('entitlements/alice_neet').status, 'active');
});

test('the per-request record keeps no uid, only a one-way hash, and nothing in the erasure trail names the student', async () => {
  const t = setup(seed());
  await t.call(grant(), 'root');
  await t.call(erase(), 'root');
  const marker = t.db.data.get('entitlementErasures/delreq_001');
  assert.deepEqual(Object.keys(marker).sort(), ['auditRedacted', 'by', 'completedAtMs', 'entitlementsDeleted', 'targetHash']);
  assert.match(marker.targetHash, /^[a-f0-9]{64}$/);
  const trail = JSON.stringify([...t.db.data].filter(([k]) => k.startsWith('entitlementErasures/') || k.startsWith('auditEvents/')).map(([, v]) => v));
  assert.equal(/"uid":"alice"|"targetUid"|alice/.test(trail), false);
});

// ---------- transaction size: the real maximum and the boundary ----------

test('transaction size: the most writes one erasure can make is 402, safely under the 500-write limit of a Firestore transaction', () => {
  const { MAX_ATOMIC_DOCS } = require('../../api/_lib/entitlement');
  const FIRESTORE_MAX_WRITES = 500;
  // writes = entitlement deletes + audit redactions + 1 per-request record + 1 completion event, and the guard caps the first two together
  assert.equal(MAX_ATOMIC_DOCS + 2, 402);
  assert.ok(MAX_ATOMIC_DOCS + 2 <= FIRESTORE_MAX_WRITES - 50, 'keeps at least 50 writes of headroom');
});

test('transaction size boundary: exactly 400 records succeed in one transaction with 402 writes; 401 changes nothing at all', async () => {
  const events = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`auditEvents/e${i}`, { type: i % 2 ? 'entitlement_granted' : 'entitlement_revoked', uid: 'alice', courseId: 'neet', atMs: T0, by: 'root', reason: 'x y z', days: 30, expiresAtMs: T0 + DAY, policyVersion: POLICY_VERSION }]));

  // exactly at the limit, split across both kinds: 3 entitlement records + 397 audit events
  const edge = setup(seed({ 'entitlements/alice_neet': ent('alice', 'neet'), 'entitlements/alice_class-9': ent('alice', 'class-9'), 'entitlements/alice_x': ent('alice', 'x'), ...events(397) }));
  const w0 = edge.db.writes.length;
  const ok = await edge.call(erase(), 'root');
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.entitlementsDeleted, ok.body.auditRedacted], [3, 397]);
  assert.equal(edge.db.writes.length - w0, 402); // 3 + 397 + marker + completion event
  assert.ok(edge.db.writes.length - w0 <= 500);
  assert.equal([...edge.db.data].some(([k, v]) => k.startsWith('auditEvents/e') && v.uid === 'alice'), false);

  // one over, by either kind: refused, and not a single write, no marker, no event
  for (const extra of [{ 'entitlements/alice_neet': ent('alice', 'neet'), 'entitlements/alice_class-9': ent('alice', 'class-9'), 'entitlements/alice_x': ent('alice', 'x'), 'entitlements/alice_y': ent('alice', 'y'), ...events(397) }, events(401)]) {
    const over = setup(seed(extra));
    const before = snapshot(over);
    const writes = over.db.writes.length;
    const r = await over.call(erase(), 'root');
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'too_large_for_one_step');
    assert.equal(snapshot(over), before);
    assert.equal(over.db.writes.length, writes); // zero writes attempted
    assert.equal(over.keys('entitlementErasures/').length, 0);
    assert.equal(audits(over, 'entitlement_erased').length, 0);
  }
});
