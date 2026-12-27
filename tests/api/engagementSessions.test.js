'use strict';

// Phase 3D server side: /api/engagement. Eligibility is re-asked on every call; the browser sends only time counters.
// "unlocked" setups turn the three switches ON inside a test to prove the logic; production has them all off/false.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createEngagementHandler, buildReport, parseDuration, readEngagement } = require('../../api/_lib/engagement');
const { POLICY_VERSION, MINORS_TRACKING_PERMITTED } = require('../../api/_lib/consent');
const { CONSENT_WORKFLOW_VERIFIED } = require('../../api/_lib/lectureSession');
const { createAppCheckGuard, getAppCheckMode } = require('../../api/_lib/appCheck');
const { MockRes, withEntitlements } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY = 86400000;
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' }, kid: { uid: 'kid' }, root: { uid: 'root', admin: true } };
const verifyIdToken = async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; };
const pub = (x = {}) => ({ status: 'published', ...x });
const lec = (classId, x = {}) => pub({ classId, subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Motion', duration: '10:00', youtubeVideoId: 'dQw4w9WgXcQ', ...x });
const verifiedConsent = (uid, x = {}) => ({
  schemaVersion: 2, uid, courseId: 'paid', ageBand: '18plus', declaredAgeBand: '18plus', ageVerified: true,
  ageVerification: { status: 'verified', method: 'admin_review', verifiedAtMs: T0 }, studentAssent: true,
  guardian: { status: 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null }, status: 'active', policyVersion: POLICY_VERSION,
  createdAtMs: T0, updatedAtMs: T0, revokedAtMs: null, expiresAtMs: T0 + 100 * DAY, ...x,
});
// An admin-set closing time per lecture is required before anything is tracked; the tests give every lecture an open one.
const windows = (ids, closesAtMs = T0 + 30 * DAY) => Object.fromEntries(ids.map((id) => [`engagementWindows/${id}`, { lectureId: id, courseId: 'x', closesAtMs, closedAtMs: null, setBy: 'root', setAtMs: T0 }]));
const seed = (extra = {}) => ({
  'subjects/s1': pub(), 'chapters/c1': pub(), 'topics/t1': pub(),
  'courses/paid': pub({ free: false, monitoring: 'on' }), 'courses/free': pub({ free: true, monitoring: 'on' }), 'courses/unset': pub({ monitoring: 'on' }),
  'courses/off': pub({ free: false, monitoring: 'off' }), 'courses/draft': { status: 'draft', free: false, monitoring: 'on' },
  'lectures/LP': lec('paid'), 'lectures/LF': lec('free', { monitoring: 'on' }), 'lectures/LU': lec('unset', { monitoring: 'on' }),
  'lectures/LOFF': lec('off'), 'lectures/LD': lec('draft'), 'lectures/LLOFF': lec('paid', { monitoring: 'off' }),
  'consents/alice_paid': verifiedConsent('alice'),
  ...windows(['LP', 'LF', 'LU', 'LOFF', 'LD', 'LLOFF']),
  ...extra,
});

function setup(opts = {}, data = seed()) {
  const db = new FakeDb(withEntitlements(data));
  const clock = { t: T0 };
  let n = 0;
  const handler = createEngagementHandler({
    verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'),
    engagementEnabled: true, workflowVerified: true, minorsPermitted: true, ...opts,
  });
  const call = async (body, token = 'alice') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  const wait = (ms) => { clock.t += ms; };
  return { db, clock, call, wait };
}
const counters = (x = {}) => ({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0, ...x });
const eng = (c, intervals) => ({ counters: counters(c), ...(intervals ? { intervals } : {}) });
async function begin(t, lectureId = 'LP', token = 'alice') {
  const r = await t.call({ action: 'start', lectureId }, token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.sessionId;
}

test('production defaults: the switches are off, minors are not permitted, App Check is off', () => {
  assert.equal(CONSENT_WORKFLOW_VERIFIED, false);
  assert.equal(MINORS_TRACKING_PERMITTED, false);
  assert.equal(getAppCheckMode({}), 'off');
});

test('every lock refuses on its own, even for a fully verified adult on a paid, monitored lecture', async () => {
  const off = setup({ engagementEnabled: false });
  const a = await off.call({ action: 'start', lectureId: 'LP' });
  assert.equal(a.status, 403);
  assert.equal(a.body.code, 'engagement_disabled');
  const envOnly = setup({ engagementEnabled: undefined, env: {} }); // env flag not set at all
  assert.equal((await envOnly.call({ action: 'start', lectureId: 'LP' })).body.code, 'engagement_disabled');
  const noWorkflow = setup({ workflowVerified: false });
  const b = await noWorkflow.call({ action: 'start', lectureId: 'LP' });
  assert.equal(b.body.code, 'not_eligible');
  assert.deepEqual(b.body.reasons, ['workflow_unavailable']);
  assert.equal([off, envOnly, noWorkflow].some((t) => [...t.db.data.keys()].some((k) => k.startsWith('engagementSessions/'))), false);
});

test('eligible adult: a session is created for the token uid, and the start is audited', async () => {
  const t = setup();
  const r = await t.call({ action: 'start', lectureId: 'LP', uid: 'bob', courseId: 'other' });
  assert.equal(r.status, 200);
  const s = t.db.data.get(`engagementSessions/${r.body.sessionId}`);
  assert.equal(s.uid, 'alice'); // never the body
  assert.equal(s.courseId, 'paid');
  assert.equal(s.status, 'active');
  assert.equal(s.lectureDurationSec, 600);
  assert.equal(s.estimatorVersion, 'attention-v1');
  const ev = [...t.db.data].find(([k, v]) => k.startsWith('auditEvents/') && v.type === 'tracking_started');
  assert.equal(ev[1].uid, 'alice');
});

test('under 18 is blocked while MINORS_TRACKING_PERMITTED is false, even with age and guardian verified and every other switch on', async () => {
  const kid = verifiedConsent('kid', { ageBand: '13to17', declaredAgeBand: '13to17', guardian: { status: 'verified', method: 'admin_review', verifiedAtMs: T0, expiresAtMs: T0 + 100 * DAY } });
  const t = setup({ minorsPermitted: MINORS_TRACKING_PERMITTED }, seed({ 'consents/kid_paid': kid }));
  const r = await t.call({ action: 'start', lectureId: 'LP' }, 'kid');
  assert.equal(r.status, 403);
  assert.deepEqual(r.body.reasons, ['minor_tracking_not_permitted']);
  assert.equal([...t.db.data.keys()].some((k) => k.startsWith('engagementSessions/')), false);
  // and with the legal switch on (test only) a verified guardian is what unlocks it
  const unlocked = setup({}, seed({ 'consents/kid_paid': kid }));
  assert.equal((await unlocked.call({ action: 'start', lectureId: 'LP' }, 'kid')).status, 200);
  const noGuardian = setup({}, seed({ 'consents/kid_paid': { ...kid, guardian: { status: 'pending' } } }));
  assert.deepEqual((await noGuardian.call({ action: 'start', lectureId: 'LP' }, 'kid')).body.reasons, ['guardian_not_verified']);
});

test('consent missing, unverified, revoked, expired or outdated: refused with the reason', async () => {
  const cases = {
    missing: [null, ['no_consent']],
    ageNotVerified: [verifiedConsent('alice', { ageVerified: false }), ['age_not_verified']],
    revoked: [verifiedConsent('alice', { status: 'revoked', studentAssent: false, revokedAtMs: T0 }), ['consent_revoked', 'consent_expired'].filter((r) => r === 'consent_revoked')],
    expired: [verifiedConsent('alice', { expiresAtMs: T0 - 1 }), ['consent_expired']],
    outdated: [verifiedConsent('alice', { policyVersion: 'draft-old' }), ['consent_outdated']],
    noAssent: [verifiedConsent('alice', { studentAssent: false }), ['no_consent']],
  };
  for (const [name, [consent, reasons]] of Object.entries(cases)) {
    const data = seed();
    if (consent) data['consents/alice_paid'] = consent; else delete data['consents/alice_paid'];
    const t = setup({}, data);
    const r = await t.call({ action: 'start', lectureId: 'LP' });
    assert.equal(r.status, 403, name);
    assert.deepEqual(r.body.reasons, reasons, name);
  }
});

test('free, unclassified, unpublished, monitoring-off and missing lectures are refused; a consent record for them changes nothing', async () => {
  const data = seed({ 'consents/alice_free': verifiedConsent('alice', { courseId: 'free' }), 'consents/alice_unset': verifiedConsent('alice', { courseId: 'unset' }) });
  const t = setup({}, data);
  for (const id of ['LF', 'LU', 'LD', 'NOPE']) {
    const r = await t.call({ action: 'start', lectureId: id });
    assert.equal(r.status, 403, id);
    assert.equal(r.body.code, 'tracking_not_available', id);
  }
  for (const id of ['LOFF', 'LLOFF']) {
    const r = await t.call({ action: 'start', lectureId: id });
    assert.equal(r.status, 403, id);
    assert.ok(r.body.reasons.includes('monitoring_off'), id);
  }
  assert.equal([...t.db.data.keys()].some((k) => k.startsWith('engagementSessions/')), false);
});

test('a course that turns free, or a consent that is withdrawn, mid-session stops saving at once (403) and keeps what was stored', async () => {
  for (const change of [
    (t) => t.db.data.set('courses/paid', pub({ free: true, monitoring: 'on' })),
    (t) => t.db.data.set('consents/alice_paid', verifiedConsent('alice', { status: 'revoked', studentAssent: false, revokedAtMs: T0 })),
    (t) => t.db.data.set('consents/alice_paid', verifiedConsent('alice', { expiresAtMs: T0 + 1000 })),
    (t) => t.db.data.set('lectures/LP', lec('paid', { monitoring: 'off' })),
  ]) {
    const t = setup();
    const id = await begin(t);
    t.wait(10000);
    assert.equal((await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 8000 }) })).status, 200);
    change(t);
    t.wait(10000);
    const r = await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 18000 }) });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'tracking_revoked');
    assert.equal(t.db.data.get(`engagementSessions/${id}`).counters.facingMs, 8000); // the refused save added nothing
    const end = await t.call({ action: 'end', sessionId: id, reason: 'eligibility_failed', engagement: eng({ facingMs: 18000 }) });
    assert.equal(end.status, 200);
    assert.equal(end.body.report.screenFacing.seconds, 8); // ending after revocation records no new time
  }
});

test('unauthorised: no token, bad token, another student, bad ids; students cannot reach admin_reports', async () => {
  const t = setup();
  const id = await begin(t);
  const bodies = [{ action: 'start', lectureId: 'LP' }, { action: 'save', sessionId: id, engagement: eng() }, { action: 'end', sessionId: id }, { action: 'report', sessionId: id }, { action: 'my_reports' }, { action: 'admin_reports', lectureId: 'LP' }];
  for (const b of bodies) {
    assert.equal((await t.call(b, null)).status, 401, b.action);
    assert.equal((await t.call(b, 'nope')).status, 401, b.action);
  }
  for (const action of ['save', 'end', 'report']) assert.equal((await t.call({ action, sessionId: id, engagement: eng() }, 'bob')).status, 404, action);
  assert.equal((await t.call({ action: 'admin_reports', lectureId: 'LP' }, 'alice')).status, 403);
  assert.equal((await t.call({ action: 'admin_reports', lectureId: 'LP' }, 'bob')).status, 403);
  for (const b of [{ action: 'start' }, { action: 'start', lectureId: '../x' }, { action: 'save', sessionId: 'short', engagement: eng() }, { action: 'report', sessionId: 5 }, { action: 'nope' }, 'not json']) {
    assert.equal((await t.call(b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await t.call({ action: 'report', sessionId: 'f'.repeat(32) })).status, 404);
  const res = new MockRes();
  await createEngagementHandler({ verifyIdToken, db: new FakeDb(seed()) })({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
});

test('App Check enforce applies to every action and is no substitute for signing in', async () => {
  const guard = createAppCheckGuard({ verifyToken: async () => ({}), env: { APP_CHECK_MODE: 'enforce' }, log: () => {} });
  const t = setup({ appCheck: guard });
  assert.equal((await t.call({ action: 'start', lectureId: 'LP' })).body.code, 'app_check_failed');
  const res = new MockRes();
  await createEngagementHandler({ verifyIdToken, db: t.db, appCheck: guard })({ method: 'POST', headers: { 'x-firebase-appcheck': 'ok' }, body: { action: 'my_reports' } }, res);
  assert.equal(res.json.code, 'unauthenticated');
});

test('the browser sends only time counters: percentages, totals and extra fields are ignored and never stored or reported', async () => {
  const t = setup();
  const id = await begin(t);
  t.wait(20000);
  const r = await t.call({ action: 'save', sessionId: id, engagement: { ...eng({ facingMs: 10000 }), percentFacing: 100, attentionScore: 99, totalMs: 1e9, userId: 'bob', image: 'data:image/png;base64,AAAA', embedding: [0.1] } });
  assert.equal(r.status, 200);
  const stored = JSON.stringify(t.db.data.get(`engagementSessions/${id}`));
  assert.doesNotMatch(stored, /percentFacing|attentionScore|totalMs|bob|data:image|embedding/);
  const rep = (await t.call({ action: 'report', sessionId: id })).body.report;
  assert.equal(rep.screenFacing.seconds, 10);
  assert.equal(rep.screenFacing.percent, 100); // computed by the server from the counters, not from the 100 the browser sent
});

test('validation: impossible counters and intervals are refused and nothing is stored', async () => {
  const t = setup();
  const id = await begin(t);
  t.wait(30000);
  const stored = () => JSON.stringify(t.db.data.get(`engagementSessions/${id}`));
  const before = stored();
  const bad = [
    { counters: counters({ facingMs: -1 }) }, { counters: counters({ facingMs: '5' }) }, { counters: counters({ facingMs: NaN }) }, { counters: counters({ awayMs: 13 * 3600 * 1000 }) },
    { counters: { ...counters(), interruptions: 1.5 } }, { counters: { facingMs: 1 } }, { counters: [] }, [], null,
    eng({ facingMs: 600000 }), // ten minutes of tracking in a session that is well under two minutes old
    eng({ facingMs: 5000 }, [{ s: 5, e: 2, k: 'p' }]), eng({ facingMs: 5000 }, [{ s: 0, e: 3, k: 'x' }]), eng({ facingMs: 5000 }, [{ s: 0, e: 3.5, k: 'p' }]),
    eng({ facingMs: 5000 }, [{ s: 0, e: 4000, k: 'p' }]), eng({ facingMs: 5000 }, [{ s: 0, e: 5, k: 'p' }, { s: 3, e: 6, k: 'a' }]),
    eng({ facingMs: 5000 }, Array.from({ length: 201 }, (_, i) => ({ s: i, e: i + 1, k: 'p' }))),
  ];
  for (const engagement of bad) {
    t.wait(5000);
    const r = await t.call({ action: 'save', sessionId: id, engagement });
    assert.equal(r.status, 400, JSON.stringify(engagement).slice(0, 80));
  }
  assert.equal(stored(), before);
});

test('counters never decrease, and cannot grow faster than the server clock', async () => {
  const t = setup();
  const id = await begin(t);
  t.wait(20000);
  assert.equal((await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 15000, awayMs: 3000 }) })).status, 200);
  t.wait(6000);
  assert.equal((await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 1000, awayMs: 3000 }) })).status, 200); // a lower number
  assert.equal(t.db.data.get(`engagementSessions/${id}`).counters.facingMs, 15000); // is ignored
  t.wait(6000);
  const fast = await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 15000 + 60000, awayMs: 3000 }) });
  assert.equal(fast.status, 400); // 60 s of new time in 6 s
  assert.equal(fast.body.code === 'implausible_engagement' || fast.body.code === 'invalid_request', true);
});

test('rate limits: saves need 5 s between them per session; starts are limited per minute; calls are limited per minute', async () => {
  const t = setup();
  const id = await begin(t);
  t.wait(6000);
  assert.equal((await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 1000 }) })).status, 200);
  t.wait(2000);
  const fast = await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 2000 }) });
  assert.equal(fast.status, 429);
  const t2 = setup();
  let last;
  for (let i = 0; i < 7; i += 1) last = await t2.call({ action: 'start', lectureId: 'LP' });
  assert.equal(last.status, 429);
  const t3 = setup();
  let r;
  for (let i = 0; i < 61; i += 1) r = await t3.call({ action: 'my_reports' });
  assert.equal(r.status, 429);
});

test('end is idempotent and closes the session; saving after it is a 409; an expired session is closed to saves', async () => {
  const t = setup();
  const id = await begin(t);
  t.wait(30000);
  const e1 = await t.call({ action: 'end', sessionId: id, reason: 'lecture_ended', engagement: eng({ facingMs: 25000 }) });
  assert.equal(e1.body.status, 'ended');
  const e2 = await t.call({ action: 'end', sessionId: id, reason: 'page_left', engagement: eng({ facingMs: 29000 }) });
  assert.equal(e2.status, 200);
  assert.equal(e2.body.report.screenFacing.seconds, 25); // the second end changed nothing
  assert.equal(e2.body.report.endReason, 'lecture_ended');
  t.wait(6000);
  assert.equal((await t.call({ action: 'save', sessionId: id, engagement: eng({ facingMs: 26000 }) })).status, 409);
  assert.equal((await t.call({ action: 'end', sessionId: id, reason: 'banana' })).status, 400);
  const old = await begin(t);
  t.wait(25 * 3600 * 1000);
  assert.equal((await t.call({ action: 'save', sessionId: old, engagement: eng() })).status, 409);
});

test('the report is exact and honest: percentages come from counters, with the basis, uptime and limits stated', async () => {
  const c = counters({ facingMs: 60000, awayMs: 20000, noFaceMs: 10000, lowConfidenceMs: 5000, multiFaceMs: 5000, pausedMs: 20000, interruptedMs: 20000, interruptions: 2 });
  const r = buildReport({ counters: c, lectureId: 'LP', courseId: 'paid', status: 'ended', startedAtMs: T0, endedAtMs: T0 + 1, lectureDurationSec: 600 });
  assert.equal(r.trackedSeconds, 100);
  assert.deepEqual(r.screenFacing, { seconds: 60, percent: 60 });
  assert.deepEqual(r.lookingAway, { seconds: 20, percent: 20 });
  assert.deepEqual(r.faceAbsent, { seconds: 10, percent: 10 });
  assert.deepEqual(r.facePresent, { seconds: 90, percent: 90 }); // facing + away + low confidence + more than one face
  assert.deepEqual(r.unknown, { seconds: 10, percent: 10 });
  assert.deepEqual(r.multipleFaces, { seconds: 5, percent: 5 });
  assert.equal(r.estimableSharePercent, 80);
  assert.equal(r.trackingUptimePercent, 71.4); // 100 s tracked of 140 s playing
  assert.equal(r.interruptions, 2);
  assert.equal(r.interruptedSeconds, 20);
  assert.equal(r.trackedPercentOfLecture, 16.7);
  assert.equal(r.lectureDurationSec, 600);
  assert.match(r.percentBasis, /video was playing and tracking was on/);
  assert.match(r.disclaimer, /do not show whether the student studied, understood or learned/);
  assert.match(r.disclaimer, /not used for marks, attendance or discipline/);
  assert.ok(r.limitations.some((x) => /never as looking away/.test(x)));
  const empty = buildReport({ counters: counters(), lectureId: 'LP', courseId: 'paid', status: 'active', startedAtMs: T0 });
  assert.equal(empty.screenFacing.percent, null); // no tracked time means no percentage, not 0% and not 100%
  assert.equal(empty.trackedPercentOfLecture, null);
  assert.equal(parseDuration('24:30'), 1470);
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('soon'), null);
  assert.equal(parseDuration('0:00'), null);
});

test('readEngagement: plausibility is checked against the elapsed time', () => {
  assert.doesNotThrow(() => readEngagement(eng({ facingMs: 10000 }), 10000));
  assert.throws(() => readEngagement(eng({ facingMs: 30000 }), 10000), (e) => e.status === 400);
});

test('student reports: only their own, newest first, no uid, and others cannot read them', async () => {
  const t = setup({}, seed({ 'consents/bob_paid': verifiedConsent('bob') }));
  const a1 = await begin(t);
  t.wait(7000);
  const b1 = await begin(t, 'LP', 'bob');
  t.wait(7000);
  const a2 = await begin(t);
  const mine = (await t.call({ action: 'my_reports' })).body;
  assert.deepEqual(mine.reports.map((x) => x.id), [a2, a1]);
  assert.equal(JSON.stringify(mine).includes('"uid"'), false);
  assert.equal(JSON.stringify(mine).includes(b1), false);
  assert.equal((await t.call({ action: 'report', sessionId: b1 })).status, 404);
  assert.equal((await t.call({ action: 'report', sessionId: a1 })).status, 200);
});

test('a database failure is an error, never a recorded or "eligible" answer', async () => {
  const t = setup();
  t.db.collection = () => { throw new Error('boom'); };
  const r = await t.call({ action: 'start', lectureId: 'LP' });
  assert.equal(r.status, 500);
  assert.notEqual(r.body.sessionId !== undefined, true);
});

test('no image, video, landmark or biometric field exists anywhere in the engagement server code, route or rules', () => {
  const src = ['api/_lib/engagement.js', 'api/engagement.js'].map((f) => fs.readFileSync(require.resolve(`../../${f}`), 'utf8').replace(/\/\/.*$/gm, '')).join('\n');
  assert.doesNotMatch(src, /getUserMedia|faceLandmark|embedding|faceapi|mediapipe|\bphoto\b|selfie|upload|base64/i);
});
