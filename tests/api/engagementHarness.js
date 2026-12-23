'use strict';

// Shared fixtures for the Phase 3D window / snapshot / erasure tests. In-memory database only; nothing here touches Firebase.

const { createEngagementHandler } = require('../../api/_lib/engagement');
const { createConsentHandler, POLICY_VERSION } = require('../../api/_lib/consent');
const { MockRes, withEntitlements } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY = 86400000;
const UIDS = ['s1', 's2', 's3', 's4', 's5', 's6', 'alice', 'bob'];
const tokens = { root: { uid: 'root', admin: true }, other: { uid: 'other', admin: true } };
UIDS.forEach((u) => { tokens[u] = { uid: u }; });
const verifyIdToken = async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; };
const pub = (x = {}) => ({ status: 'published', ...x });
const consent = (uid, x = {}) => ({
  schemaVersion: 2, uid, courseId: 'paid', ageBand: '18plus', declaredAgeBand: '18plus', ageVerified: true,
  ageVerification: { status: 'verified', method: 'admin_review', verifiedAtMs: T0 }, studentAssent: true,
  guardian: { status: 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null }, status: 'active', policyVersion: POLICY_VERSION,
  createdAtMs: T0, updatedAtMs: T0, revokedAtMs: null, expiresAtMs: T0 + 100 * DAY, ...x,
});
const openWindow = (id, closesAtMs = T0 + 30 * DAY) => ({ lectureId: id, courseId: 'paid', closesAtMs, closedAtMs: null, setBy: 'root', setAtMs: T0 });
const seed = (extra = {}, { students = UIDS, windows = ['LP'] } = {}) => ({
  'subjects/s1': pub(), 'chapters/c1': pub(), 'topics/t1': pub(),
  'courses/paid': pub({ free: false, monitoring: 'on' }),
  'lectures/LP': pub({ classId: 'paid', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Motion', duration: '10:00', youtubeVideoId: 'dQw4w9WgXcQ' }),
  'lectures/LQ': pub({ classId: 'paid', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Force', duration: '10:00', youtubeVideoId: 'dQw4w9WgXcQ' }),
  ...Object.fromEntries(students.map((u) => [`consents/${u}_paid`, consent(u)])),
  ...Object.fromEntries(windows.map((w) => [`engagementWindows/${w}`, openWindow(w)])),
  ...extra,
});

function setup(opts = {}, data = seed()) {
  const db = new FakeDb(withEntitlements(data));
  const clock = { t: T0 };
  let n = 0;
  const common = { verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0') };
  const handler = createEngagementHandler({ ...common, engagementEnabled: true, workflowVerified: true, minorsPermitted: true, ...opts });
  const consentHandler = createConsentHandler({ ...common });
  const send = (h) => async (body, token = 'alice') => {
    const res = new MockRes();
    await h({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call: send(handler), consent: send(consentHandler), wait: (ms) => { clock.t += ms; } };
}
const counters = (x = {}) => ({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0, ...x });
const eng = (c) => ({ counters: counters(c) });

/** One finished session of `ms` of facing time for `uid` on `lectureId`. Returns the session id. */
async function session(t, uid, ms = 70000, lectureId = 'LP') {
  const r = await t.call({ action: 'start', lectureId }, uid);
  if (r.status !== 200) throw new Error(`start failed ${JSON.stringify(r.body)}`);
  t.wait(ms + 1000);
  const e = await t.call({ action: 'end', sessionId: r.body.sessionId, reason: 'lecture_ended', engagement: eng({ facingMs: ms }) }, uid);
  if (e.status !== 200) throw new Error(`end failed ${JSON.stringify(e.body)}`);
  return r.body.sessionId;
}
const closeWindow = (t, lectureId = 'LP') => t.call({ action: 'admin_close_window', lectureId, reason: 'Class finished' }, 'root');
const keys = (t, prefix) => [...t.db.data.keys()].filter((k) => k.startsWith(prefix));
const events = (t, type) => [...t.db.data].filter(([k, v]) => k.startsWith('auditEvents/') && v.type === type).map(([, v]) => v);

module.exports = { T0, DAY, seed, setup, session, closeWindow, keys, events, counters, eng, consent, openWindow };
