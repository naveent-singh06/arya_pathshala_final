'use strict';

// Watch-progress attendance through the real /api/lecture-session handler with the in-memory FakeDb (api/_lib/attendance.js,
// docs/ATTENDANCE_WATCH_PROGRESS.md). These prove the server logic only: FakeDb is one process, so they do NOT prove behaviour on a
// real Firestore server, a real browser or a real YouTube player. Attendance means "eligible lecture watching reported by the
// browser", never physical presence. No camera data is involved anywhere.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLectureSessionHandler } = require('../../api/_lib/lectureSession');
const att = require('../../api/_lib/attendance');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const PUBLISHED = T0 - 86400000;
/** A Firestore Timestamp as the Admin SDK hands it over (here its serialised form { _seconds, _nanoseconds }). */
const ts = (ms) => ({ _seconds: Math.floor(ms / 1000), _nanoseconds: (ms % 1000) * 1e6 });
const tokens = { alice: { uid: 'alice' }, bob: { uid: 'bob' }, boss: { uid: 'boss', admin: true } };
const verifyIdToken = async (t) => {
  if (!tokens[t]) throw new Error('bad token');
  return tokens[t];
};
const pub = (extra = {}) => ({ status: 'published', ...extra });
const seed = ({ lecture = {}, extra = {} } = {}) => ({
  'subjects/s1': pub({ name: 'Maths' }),
  'chapters/c1': pub({ title: 'Ch' }),
  'topics/t1': pub({ title: 'T' }),
  'courses/class-10': pub({ name: 'Class 10', free: false, monitoring: 'off' }),
  'lectures/L1': pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 1', youtubeVideoId: 'dQw4w9WgXcQ', duration: '10:00', publishedAt: ts(PUBLISHED), ...lecture }),
  'batches/b1': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Morning batch' }),
  'users/alice/enrollments/b1': { classId: 'class-10' },
  ...extra,
});

/** flag.value is read on EVERY request (like the environment value), so a test can turn the feature on and off. */
function setup(data = seed(), { on = true } = {}) {
  const db = new FakeDb(data);
  const clock = { t: T0 };
  const flag = { value: on ? 'true' : undefined };
  let n = 0;
  const handler = createLectureSessionHandler({
    verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'),
    get attendanceEnabled() { return flag.value; },
  });
  const call = async (body, token = 'alice') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, flag, call };
}

const startAware = async (ctx, token = 'alice', extra = {}) => (await ctx.call({ action: 'start', lectureId: 'L1', clientFeatures: ['visibility_v1'], ...extra }, token)).body.sessionId;

/** One save. `wall` real seconds pass first. `eligible*` / `hidden` are the visibility evidence a visibility-aware client sends. */
async function save(ctx, sid, o) {
  const { wall = 0, watched, covered, eligible, eligibleRanges, hidden = 0, position, end = false, token = 'alice', extra = {}, omitEligible = false } = o;
  ctx.clock.t += Math.round(wall * 1000);
  const body = { action: end ? 'end' : 'save', sessionId: sid, watchedSeconds: watched, positionSeconds: position === undefined ? covered[covered.length - 1][1] : position, coveredRanges: covered, ...(end ? { reason: 'left' } : {}), ...extra };
  if (!omitEligible) Object.assign(body, { eligibleWatchedSeconds: eligible, eligibleRanges, hiddenSeconds: hidden });
  return ctx.call(body, token);
}
/** An honest, fully visible viewing of 560 of the 600 seconds, in 280 real seconds (2x speed): above the 90% line. */
const watchFully = (ctx, sid, o = {}) => save(ctx, sid, { wall: 280, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]], ...o });

/** Stored ranges are a list of maps (Firestore cannot hold an array inside an array): [[0, 100]] is stored as [{ s: 0, e: 100 }]. */
const stored = (pairs) => pairs.map(([s, e]) => ({ s, e }));

const records = (ctx) => [...ctx.db.data.entries()].filter(([k]) => k.startsWith('attendanceRecords/'));
const recordFor = (ctx, uid = 'alice', lecture = 'L1') => ctx.db.data.get(`attendanceRecords/${att.attendanceId(uid, lecture)}`);
const progressDoc = (ctx, uid = 'alice') => ctx.db.data.get(`lectureProgress/${uid}_L1`);
const ELIGIBLE_FIELDS = ['eligibleRanges', 'eligibleCoveredSeconds', 'eligibleWatchedSecondsTotal', 'lastEligibleCreditAtMs', 'eligibleRejections', 'eligibleBudgetSeconds', 'eligibleBudgetClockMs'];
const withoutEligible = (doc) => Object.fromEntries(Object.entries(doc).filter(([k]) => !ELIGIBLE_FIELDS.includes(k)));

// ================= eligible watch time =================

test('visible playback earns eligible credit and, at 90%, one attendance record', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const r = await watchFully(ctx, sid);
  assert.equal(r.status, 200);
  const rec = recordFor(ctx);
  assert.ok(rec, 'a record was created');
  assert.equal(records(ctx).length, 1);
  assert.deepEqual(
    [rec.uid, rec.lectureId, rec.occurrenceId, rec.courseId, rec.batchIds, rec.status, rec.method, rec.ruleVersion, rec.evidenceLevel, rec.durationSeconds, rec.percentAtMark, rec.eligibleWatchedSecondsTotal, rec.publishedAtMs, rec.completingSessionId],
    ['alice', 'L1', 'default', 'class-10', ['b1'], 'present', 'watch_progress_90', 1, 'browser_reported', 600, 93.3, 560, PUBLISHED, sid],
  );
  assert.deepEqual(rec.eligibleRanges, stored([[0, 560]]));
  assert.equal(rec.markedAtMs, ctx.clock.t);
  assert.equal(rec.completedAtMs, ctx.clock.t);
  assert.equal(`attendanceRecords/${att.attendanceId('alice', 'L1', 'default')}` in Object.fromEntries(ctx.db.data), true);
  const p = progressDoc(ctx);
  assert.deepEqual([p.eligibleCoveredSeconds, p.eligibleWatchedSecondsTotal, p.eligibleRanges, p.eligibleRejections], [560, 560, stored([[0, 560]]), 0]);
});

test('the record holds only what is needed to audit the decision: no names, emails, IP addresses, device or camera data', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await watchFully(ctx, sid, { extra: { uid: 'bob', email: 'x@y.z', ip: '1.2.3.4', userAgent: 'UA', image: 'data:...', embedding: [1] } });
  const rec = recordFor(ctx);
  assert.deepEqual(Object.keys(rec).sort(), [
    'batchIds', 'completedAtMs', 'completingSessionId', 'courseId', 'durationSeconds', 'eligibleCoveredSeconds', 'eligibleRanges', 'eligibleWatchedSecondsTotal',
    'evidenceLevel', 'lectureId', 'markedAtMs', 'method', 'occurrenceId', 'percentAtMark', 'publishedAtMs', 'ruleVersion', 'status', 'uid',
  ]);
  const text = JSON.stringify(rec).toLowerCase();
  for (const w of ['email', '@', 'ip"', 'useragent', 'device', 'fingerprint', 'camera', 'face', 'embedding', 'image', 'data:']) assert.equal(text.includes(w), false, w);
  assert.equal(rec.uid, 'alice'); // from the verified token, never from the body
});

test('hidden-tab playback earns ZERO attendance credit: the lecture progress completes, attendance does not', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  // The whole 560 s was played with the tab hidden for all 280 real seconds: the player reports no eligible time.
  const r = await save(ctx, sid, { wall: 280, watched: 560, covered: [[0, 560]], eligible: 0, eligibleRanges: [], hidden: 280 });
  assert.equal(r.status, 200);
  assert.equal(progressDoc(ctx).completed, true, 'lecture progress is unchanged: it still counts hidden playback');
  assert.equal(progressDoc(ctx).eligibleWatchedSecondsTotal, 0);
  assert.equal(progressDoc(ctx).eligibleCoveredSeconds, 0);
  assert.equal(records(ctx).length, 0);
});

test('claiming visible time that the reported hidden time rules out is refused', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const r = await save(ctx, sid, { wall: 280, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]], hidden: 280 });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'implausible_watch_time');
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx), undefined); // the whole save was refused
});

test('partly hidden viewing: only the visible part counts, so a lecture that is complete as progress can still be below the attendance line', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const r = await save(ctx, sid, { wall: 280, watched: 560, covered: [[0, 560]], eligible: 300, eligibleRanges: [[0, 300]], hidden: 130 });
  assert.equal(r.status, 200);
  assert.equal(progressDoc(ctx).completed, true);
  assert.deepEqual([progressDoc(ctx).eligibleCoveredSeconds, progressDoc(ctx).eligibleWatchedSecondsTotal], [300, 300]);
  assert.equal(records(ctx).length, 0);
});

test('KNOWN LIMITATION: a modified client that reports "never hidden" is believed; the evidence is browser-reported, not proof', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  // Same playing as the hidden-tab test, but the client lies and says it was always visible. The server cannot tell.
  await watchFully(ctx, sid, { hidden: 0 });
  assert.equal(records(ctx).length, 1);
  assert.equal(recordFor(ctx).evidenceLevel, 'browser_reported');
});

test('seeking does not fabricate eligible coverage: eligible ranges must be part of the ranges really played', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  // Played 0-30 only, but claims the visible part was 0-30 plus the last minute (a seek to the end).
  let r = await save(ctx, sid, { wall: 20, watched: 30, covered: [[0, 30]], eligible: 90, eligibleRanges: [[0, 30], [540, 600]], extra: {} });
  assert.equal(r.status, 400);
  // Claims a huge visible range with little visible time.
  r = await save(ctx, sid, { wall: 3, watched: 30, covered: [[0, 30]], eligible: 10, eligibleRanges: [[0, 600]] });
  assert.equal(r.status, 400);
  assert.equal(records(ctx).length, 0);
  // A seek to the end sent as ordinary coverage with little time is not believed either.
  const ok = await save(ctx, sid, { wall: 3, watched: 30, covered: [[0, 30]], eligible: 30, eligibleRanges: [[0, 30]] });
  assert.equal(ok.status, 200);
  assert.equal(progressDoc(ctx).eligibleCoveredSeconds, 30);
});

test('visible ranges that were never played are refused even when their length and timing look plausible', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  // Played 0-30; claims the VISIBLE part was 200-230 (a different place in the video). Same length, same time: only the subset rule stops it.
  const r = await save(ctx, sid, { wall: 20, watched: 30, covered: [[0, 30]], eligible: 30, eligibleRanges: [[200, 230]] });
  assert.equal(r.status, 400);
  assert.equal(progressDoc(ctx), undefined);
});

test('time reported hidden is also taken off the time budget that all of a student\'s sessions share', async () => {
  const ctx = setup();
  const a = await startAware(ctx);
  const b = await startAware(ctx);
  // Session A uses ALL of the budget its 100 real seconds earned (2x speed = 200 seconds), so nothing is banked.
  assert.equal((await save(ctx, a, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] })).status, 200);
  // 60 real seconds later session B (open since the start) says 50 of its seconds were hidden, then claims 60 NEW visible seconds.
  // Per session that is plausible; against the shared budget only 10 visible seconds (x2 = 20, plus the one-off slack of 10) were available.
  assert.equal((await save(ctx, b, { wall: 60, watched: 60, covered: [[300, 360]], eligible: 60, eligibleRanges: [[300, 360]], hidden: 50 })).status, 200);
  const p = progressDoc(ctx);
  assert.deepEqual(p.eligibleRanges, stored([[0, 200]]));
  assert.equal(p.eligibleRejections, 1);
  assert.ok(p.eligibleWatchedSecondsTotal <= 200 + 2 * 10 + att.BUDGET_SLACK_SECONDS, `eligible time ${p.eligibleWatchedSecondsTotal}`);
});

test('duplicate ticks do not inflate eligible time or coverage', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 150, watched: 300, covered: [[0, 300]], eligible: 300, eligibleRanges: [[0, 300]] });
  for (let i = 0; i < 8; i += 1) {
    const r = await save(ctx, sid, { wall: 3, watched: 300, covered: [[0, 300]], eligible: 300, eligibleRanges: [[0, 300]] });
    assert.equal(r.status, 200);
  }
  const p = progressDoc(ctx);
  assert.deepEqual([p.eligibleWatchedSecondsTotal, p.eligibleCoveredSeconds, p.eligibleRanges, p.eligibleRejections], [300, 300, stored([[0, 300]]), 0]);
  // Overlapping and repeated ranges inside ONE request count once.
  const r = await save(ctx, sid, { wall: 20, watched: 340, covered: [[0, 340]], eligible: 340, eligibleRanges: [[0, 320], [0, 320], [300, 340], [310, 340]] });
  assert.equal(r.status, 200);
  assert.deepEqual([progressDoc(ctx).eligibleCoveredSeconds, progressDoc(ctx).eligibleRanges], [340, stored([[0, 340]])]);
});

test('excessive time gaps are refused: visible time cannot exceed the visible window', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  // 100 real seconds, 90 of them hidden: at most (10 x 2) + 10 visible seconds can be claimed, not 190.
  const r = await save(ctx, sid, { wall: 100, watched: 190, covered: [[0, 190]], eligible: 190, eligibleRanges: [[0, 190]], hidden: 90 });
  assert.equal(r.status, 400);
  // Hidden time longer than the session is refused too.
  const r2 = await save(ctx, sid, { wall: 3, watched: 10, covered: [[0, 10]], eligible: 0, eligibleRanges: [], hidden: 500 });
  assert.equal(r2.status, 400);
  assert.equal(records(ctx).length, 0);
});

test('the playback-rate cap holds: more than 2x real time is refused, and credit never outruns the clock', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  let r = await save(ctx, sid, { wall: 100, watched: 215, covered: [[0, 215]], eligible: 215, eligibleRanges: [[0, 215]] }); // 2.15x
  assert.equal(r.status, 400);
  r = await save(ctx, sid, { wall: 3, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] }); // 103 s have passed: 200 s is under 2x
  assert.equal(r.status, 200);
  assert.ok(progressDoc(ctx).eligibleWatchedSecondsTotal <= 103 * 2 + 3);
});

test('several sessions at once cannot add up to more eligible time than the clock allows', async () => {
  const ctx = setup();
  const ids = [await startAware(ctx), await startAware(ctx), await startAware(ctx)];
  ctx.clock.t += 60000;
  assert.equal((await save(ctx, ids[0], { watched: 100, covered: [[0, 100]], eligible: 100, eligibleRanges: [[0, 100]] })).status, 200);
  assert.equal((await save(ctx, ids[1], { wall: 1, watched: 100, covered: [[200, 300]], eligible: 100, eligibleRanges: [[200, 300]] })).status, 200);
  assert.equal((await save(ctx, ids[2], { wall: 1, watched: 100, covered: [[400, 500]], eligible: 100, eligibleRanges: [[400, 500]] })).status, 200);
  const p = progressDoc(ctx);
  assert.equal(p.eligibleCoveredSeconds, 100); // only the first claim was believed
  assert.deepEqual(p.eligibleRanges, stored([[0, 100]]));
  assert.equal(p.eligibleRejections, 2);
  // 62 real seconds have passed in all: at most 2 x 62 plus ONE fixed slack, however many sessions saved (this was 110 only because the
  // earlier rule ignored time the first session left unclaimed; the new budget banks it, so the honest bound is 2 x elapsed + slack).
  assert.ok(p.eligibleWatchedSecondsTotal <= 2 * 62 + att.BUDGET_SLACK_SECONDS, `eligible time ${p.eligibleWatchedSecondsTotal} outran the clock`);
  assert.equal(records(ctx).length, 0);
});

test('the 90% line: 539 of 600 seconds is not enough, 540 is', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  assert.equal((await save(ctx, sid, { wall: 275, watched: 539, covered: [[0, 539]], eligible: 539, eligibleRanges: [[0, 539]] })).status, 200);
  assert.equal(records(ctx).length, 0, 'below 90%: no attendance');
  assert.equal(progressDoc(ctx).completed, false);
  assert.equal((await save(ctx, sid, { wall: 3, watched: 540, covered: [[0, 540]], eligible: 540, eligibleRanges: [[0, 540]] })).status, 200);
  assert.equal(records(ctx).length, 1, 'at 90%: attendance');
  assert.equal(recordFor(ctx).percentAtMark, 90);
});

test('eligible coverage AND eligible watch time must both reach 90% (replaying one part is not coverage)', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  // 560 eligible seconds in total, but they cover only the first 300 s of the video (the same part replayed).
  const r = await save(ctx, sid, { wall: 280, watched: 560, covered: [[0, 300]], eligible: 560, eligibleRanges: [[0, 300]] });
  assert.equal(r.status, 200);
  assert.deepEqual([progressDoc(ctx).eligibleWatchedSecondsTotal, progressDoc(ctx).eligibleCoveredSeconds], [560, 300]); // lots of time, little coverage
  assert.equal(progressDoc(ctx).completed, false); // the existing rule agrees
  assert.equal(records(ctx).length, 0);
});

test('lecture progress is exactly what it was without attendance: same fields, same values, same completion', async () => {
  const run = async (on) => {
    const ctx = setup(seed(), { on });
    const sid = await startAware(ctx);
    await save(ctx, sid, { wall: 150, watched: 300, covered: [[0, 300]], eligible: 300, eligibleRanges: [[0, 300]], hidden: 0 });
    await watchFully(ctx, sid, { wall: 130, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
    await save(ctx, sid, { wall: 5, watched: 565, covered: [[0, 565]], eligible: 565, eligibleRanges: [[0, 565]], end: true });
    return ctx;
  };
  const off = await run(false);
  const on = await run(true);
  assert.deepEqual(withoutEligible(progressDoc(on)), progressDoc(off));
  assert.equal(progressDoc(off).completed, true);
  assert.equal(records(off).length, 0);
  assert.equal(records(on).length, 1);
  assert.equal(progressDoc(on).completedAtMs, progressDoc(off).completedAtMs);
});

// ================= the feature flag =================

test('flag OFF: no attendance, no extra fields, no extra reads or writes, whatever the browser sends', async () => {
  const ctx = setup(seed(), { on: false });
  const sid = await startAware(ctx);
  const session = ctx.db.data.get(`lectureSessions/${sid}`);
  assert.equal('visibilityAware' in session, false);
  assert.equal('eligibleWatchedSeconds' in session, false);
  const r = await watchFully(ctx, sid, { extra: { completed: true, percent: 100 } });
  assert.equal(r.status, 200);
  assert.equal(progressDoc(ctx).completed, true); // lecture progress works as ever
  assert.equal(records(ctx).length, 0);
  assert.deepEqual(Object.keys(progressDoc(ctx)).filter((k) => ELIGIBLE_FIELDS.includes(k)), []);
  assert.equal(ctx.db.writes.some(([, p]) => p.startsWith('attendanceRecords/')), false);
  // Malformed attendance fields are simply ignored while the feature is off (the old behaviour).
  const sid2 = await startAware(ctx, 'alice', { clientFeatures: 'garbage' });
  assert.ok(sid2);
  assert.equal((await save(ctx, sid2, { wall: 5, watched: 5, covered: [[0, 5]], eligible: 'x', eligibleRanges: 'y', hidden: -4 })).status, 200);
});

test('flag with an invalid value is OFF too (no implicit enablement)', async () => {
  for (const v of ['yes', '1', 'TRUE', 'false', '', 1, true && 'tru']) {
    const ctx = setup(seed(), { on: false });
    ctx.flag.value = v;
    const sid = await startAware(ctx);
    await watchFully(ctx, sid);
    assert.equal(records(ctx).length, 0, JSON.stringify(v));
  }
});

test('turning the flag off mid-way keeps what was already stored and creates nothing; the lecture progress is unaffected', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 150, watched: 300, covered: [[0, 300]], eligible: 300, eligibleRanges: [[0, 300]] });
  const before = progressDoc(ctx);
  ctx.flag.value = undefined;
  const r = await save(ctx, sid, { wall: 150, watched: 600 - 40, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.equal(r.status, 200);
  const after = progressDoc(ctx);
  for (const k of ELIGIBLE_FIELDS) assert.deepEqual(after[k], before[k], k); // carried over, not lost
  assert.equal(after.completed, true);
  assert.equal(records(ctx).length, 0);
});

test('a client that did not declare visibility reporting never earns attendance, even if it sends eligible fields', async () => {
  const ctx = setup();
  const sid = (await ctx.call({ action: 'start', lectureId: 'L1' })).body.sessionId; // an old client
  assert.equal('visibilityAware' in ctx.db.data.get(`lectureSessions/${sid}`), false);
  assert.equal((await watchFully(ctx, sid)).status, 200);
  assert.equal(progressDoc(ctx).completed, true);
  assert.equal(records(ctx).length, 0);
  const sid2 = (await ctx.call({ action: 'start', lectureId: 'L1', clientFeatures: ['something_else'] })).body.sessionId;
  assert.equal(ctx.db.data.get(`lectureSessions/${sid2}`).visibilityAware, undefined);
});

// ================= atomic creation, retries, concurrency =================

test('retries and later saves never create a second record and never change markedAtMs', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await watchFully(ctx, sid);
  const first = { ...recordFor(ctx) };
  const markedAt = first.markedAtMs;
  for (let i = 0; i < 6; i += 1) {
    ctx.clock.t += 5000;
    const r = await save(ctx, sid, { watched: 560 + i, covered: [[0, 560 + i]], eligible: 560 + i, eligibleRanges: [[0, 560 + i]] });
    assert.equal(r.status, 200);
  }
  ctx.clock.t += 5000;
  await save(ctx, sid, { watched: 570, covered: [[0, 570]], eligible: 570, eligibleRanges: [[0, 570]], end: true });
  await save(ctx, sid, { watched: 570, covered: [[0, 570]], eligible: 570, eligibleRanges: [[0, 570]], end: true }); // a repeated end
  assert.equal(records(ctx).length, 1);
  assert.deepEqual(recordFor(ctx), first); // byte for byte the same record
  assert.equal(recordFor(ctx).markedAtMs, markedAt);
  assert.equal(ctx.db.writes.filter(([, p]) => p.startsWith('attendanceRecords/')).length, 1);
});

test('a new session after completion (a student watching again) does not create another record', async () => {
  const ctx = setup();
  await watchFully(ctx, await startAware(ctx));
  const first = { ...recordFor(ctx) };
  ctx.clock.t += 600000;
  const sid2 = await startAware(ctx);
  await save(ctx, sid2, { wall: 280, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.equal(records(ctx).length, 1);
  assert.deepEqual(recordFor(ctx), first);
});

test('two sessions completing at the same time create exactly one record', async () => {
  const ctx = setup();
  const a = await startAware(ctx);
  const b = await startAware(ctx);
  ctx.clock.t += 280000;
  const both = await Promise.all([
    save(ctx, a, { watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] }),
    save(ctx, b, { watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] }),
  ]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.equal(records(ctx).length, 1);
  assert.equal(ctx.db.writes.filter(([op, p]) => op === 'create' && p.startsWith('attendanceRecords/')).length, 1);
});

test('a second session that completes in the MIDDLE of the first one (after it read "no record yet") does not duplicate or overwrite', async () => {
  const ctx = setup();
  const a = await startAware(ctx);
  const b = await startAware(ctx);
  ctx.clock.t += 280000;
  const path = `attendanceRecords/${att.attendanceId('alice', 'L1')}`;
  let armed = true;
  let inner = null;
  ctx.db.afterRead = async (p) => {
    if (!armed || p !== path) return;
    armed = false;
    ctx.db.afterRead = null;
    inner = await save(ctx, b, { watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  };
  const outer = await save(ctx, a, { watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.equal(inner.status, 200);
  assert.equal(outer.status, 200);
  assert.equal(records(ctx).length, 1);
  assert.equal(recordFor(ctx).completingSessionId, b); // the first to commit wins; the other saw it and wrote nothing
  assert.equal(ctx.db.writes.filter(([op, p]) => op === 'create' && p.startsWith('attendanceRecords/')).length, 1);
});

test('if the attendance write fails the whole save fails: progress and session are untouched (all or nothing)', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const sessionBefore = JSON.stringify(ctx.db.data.get(`lectureSessions/${sid}`));
  ctx.db.fail = (op, p) => p.startsWith('attendanceRecords/');
  const errors = console.error;
  console.error = () => {};
  let r;
  try { r = await watchFully(ctx, sid); } finally { console.error = errors; }
  assert.equal(r.status, 500);
  assert.equal(r.body.code, 'internal_error');
  assert.equal(progressDoc(ctx), undefined);
  assert.equal(JSON.stringify(ctx.db.data.get(`lectureSessions/${sid}`)), sessionBefore);
  assert.equal(records(ctx).length, 0);
  // Once the database works again the next save succeeds and marks attendance once.
  ctx.db.fail = null;
  assert.equal((await save(ctx, sid, { wall: 5, watched: 565, covered: [[0, 565]], eligible: 565, eligibleRanges: [[0, 565]] })).status, 200);
  assert.equal(records(ctx).length, 1);
});

// ================= who and what is eligible =================

test('E2: a student who was not enrolled when the session started earns no eligible credit; a later enrolment does not convert it', async () => {
  const ctx = setup(seed({ extra: {
    'batches/b2': pub({ classId: 'class-9', subjectIds: ['s1'] }), // another course
    'batches/b3': { status: 'draft', classId: 'class-10', subjectIds: ['s1'] }, // not published
    'batches/b4': pub({ classId: 'class-10', subjectIds: ['s9'] }), // does not cover this subject
    'users/bob/enrollments/b2': { classId: 'class-9' },
    'users/bob/enrollments/b3': { classId: 'class-10' },
    'users/bob/enrollments/b4': { classId: 'class-10' },
    'users/bob/enrollments/nope': { classId: 'class-10' }, // a batch that does not exist
  } }));
  const sid = await startAware(ctx, 'bob');
  const s1 = ctx.db.data.get(`lectureSessions/${sid}`);
  assert.deepEqual([s1.attendanceEligibleSession, s1.enrolledBatchIdsAtStart], [false, []]);
  const r1 = await watchFully(ctx, sid, { token: 'bob' });
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.body.attendance, { state: 'unavailable', reason: 'not_enrolled_at_start' });
  assert.equal(progressDoc(ctx, 'bob').completed, true, 'ordinary lecture progress is unchanged');
  assert.equal(progressDoc(ctx, 'bob').eligibleWatchedSecondsTotal, undefined, 'nothing was credited as eligible');
  assert.equal(records(ctx).length, 0);
  // Joining a matching batch (self-enrolment) now changes nothing for the session that is already running...
  ctx.db.data.set('users/bob/enrollments/b1', { classId: 'class-10' });
  const r2 = await save(ctx, sid, { wall: 10, watched: 570, covered: [[0, 570]], eligible: 570, eligibleRanges: [[0, 570]], token: 'bob' });
  assert.equal(r2.status, 200);
  assert.equal(records(ctx).length, 0);
  // ...and a NEW session after joining starts with a clean slate: the earlier, un-enrolled watching is not counted, so a few
  // more seconds do not make a record.
  const sid2 = await startAware(ctx, 'bob');
  assert.equal(ctx.db.data.get(`lectureSessions/${sid2}`).attendanceEligibleSession, true);
  assert.equal((await save(ctx, sid2, { wall: 20, watched: 30, covered: [[100, 130]], eligible: 30, eligibleRanges: [[100, 130]], token: 'bob' })).status, 200);
  assert.equal(records(ctx).length, 0);
  // Only viewing that happens in a session that STARTED enrolled counts: watching the lecture again, in full, earns the record.
  const sid3 = await startAware(ctx, 'bob');
  const r3 = await watchFully(ctx, sid3, { token: 'bob' });
  assert.equal(r3.body.attendance.state, 'marked');
  assert.deepEqual([recordFor(ctx, 'bob').uid, recordFor(ctx, 'bob').batchIds], ['bob', ['b1']]);
});
test('a student who joined a matching published batch gets a record listing only the batches that matched', async () => {
  const ctx = setup(seed({ extra: { 'batches/b5': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Evening' }), 'users/alice/enrollments/b5': { classId: 'class-10' }, 'batches/b6': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Not joined' }) } }));
  await watchFully(ctx, await startAware(ctx));
  assert.deepEqual(recordFor(ctx).batchIds, ['b1', 'b5']);
});

test('a free course creates no session, no progress and no attendance', async () => {
  for (const course of [{ free: true }, { free: 'true' }, {}, { status: 'draft' }]) {
    const base = seed();
    base['courses/class-10'] = { status: 'published', name: 'Class 10', ...course };
    const ctx = setup(base);
    const r = await ctx.call({ action: 'start', lectureId: 'L1', clientFeatures: ['visibility_v1'] });
    assert.equal(r.status, 403, JSON.stringify(course));
    assert.equal([...ctx.db.data.keys()].some((k) => k.startsWith('lectureSessions/') || k.startsWith('lectureProgress/') || k.startsWith('attendanceRecords/')), false);
  }
});

test('a course that turns free during a session stops everything: no credit, no attendance', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  ctx.db.data.set('courses/class-10', pub({ name: 'Class 10', free: true }));
  const r = await watchFully(ctx, sid);
  assert.equal(r.status, 403);
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx), undefined);
});

test('an unpublished lecture (or parent) gives no attendance, including for a session that was already open', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  ctx.db.data.set('lectures/L1', { ...ctx.db.data.get('lectures/L1'), status: 'unpublished' });
  assert.equal((await watchFully(ctx, sid)).status, 403);
  // ending only closes the session; it adds nothing
  assert.equal((await save(ctx, sid, { watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]], end: true })).status, 200);
  assert.equal(records(ctx).length, 0);
  const ctx2 = setup();
  ctx2.db.data.set('topics/t1', { status: 'draft' });
  assert.equal((await ctx2.call({ action: 'start', lectureId: 'L1', clientFeatures: ['visibility_v1'] })).status, 404);
  assert.equal(records(ctx2).length, 0);
});

test('publication time: only a server Timestamp between 2020 and now is established; a number, a forged publishedAtMs or anything else fails closed', async () => {
  const cases = [
    ['missing', undefined], ['null', null], ['string', String(PUBLISHED)], ['number of ms', PUBLISHED], ['float', PUBLISHED + 0.5], ['boolean', true],
    ['plain map with other names', { seconds: Math.floor(PUBLISHED / 1000), nanoseconds: 0 }], ['array', [PUBLISHED]],
    ['seconds mistaken for ms', ts(Math.floor(PUBLISHED / 1000))], ['zero', ts(0)], ['before 2020', ts(Date.UTC(2019, 0, 1))], ['future', ts(T0 + 7 * 86400000)],
    ['negative nanoseconds', { _seconds: Math.floor(PUBLISHED / 1000), _nanoseconds: -1 }], ['huge nanoseconds', { _seconds: Math.floor(PUBLISHED / 1000), _nanoseconds: 2e9 }],
  ];
  for (const [name, value] of cases) {
    const ctx = setup(seed({ lecture: { publishedAt: value } }));
    if (value === undefined) delete ctx.db.data.get('lectures/L1').publishedAt;
    const sid = await startAware(ctx);
    const r = await watchFully(ctx, sid);
    assert.equal(r.status, 200, name);
    assert.equal(progressDoc(ctx).completed, true, name);
    assert.equal(records(ctx).length, 0, name);
    assert.equal(r.body.attendance.state, 'unavailable', name);
  }
  // A numeric publishedAtMs is never read, even a perfectly valid one: there is one source of truth.
  const forged = setup(seed({ lecture: { publishedAt: undefined, publishedAtMs: PUBLISHED } }));
  delete forged.db.data.get('lectures/L1').publishedAt;
  await watchFully(forged, await startAware(forged));
  assert.equal(records(forged).length, 0);
  // A real Timestamp (an object with toMillis, as the Admin SDK returns) is accepted, and the record keeps the derived milliseconds.
  const live = setup();
  const rec = await (async () => { await watchFully(live, await startAware(live)); return recordFor(live); })();
  assert.equal(rec.publishedAtMs, PUBLISHED);
  const asDate = att.publicationBasis({ publishedAt: { toMillis: () => PUBLISHED } }, T0);
  assert.deepEqual(asDate, { ok: true, publishedAtMs: PUBLISHED });
});
test('a lecture without a valid Duration can never produce attendance', async () => {
  for (const duration of [undefined, '', 'abc', '10', 600]) {
    const ctx = setup(seed({ lecture: { duration } }));
    await watchFully(ctx, await startAware(ctx));
    assert.equal(records(ctx).length, 0, String(duration));
  }
});

test('historical progress is not backfilled: an old completion gives no attendance, and a little new watching does not either', async () => {
  const ctx = setup(seed({ extra: {
    'lectureProgress/alice_L1': {
      uid: 'alice', lectureId: 'L1', courseId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', durationSeconds: 600, ranges: [[0, 600]], coveredSeconds: 600, percent: 100,
      watchedSecondsTotal: 640, completed: true, completionStatus: 'completed', completedAtMs: T0 - 5 * 86400000, resumePositionSeconds: 0, firstWatchedAtMs: T0 - 6 * 86400000,
      lastWatchedAtMs: T0 - 5 * 86400000, lastCreditAtMs: T0 - 5 * 86400000, coverageRejections: 0, updatedAtMs: T0 - 5 * 86400000,
    },
  } }));
  const sid = await startAware(ctx); // only starting a session: nothing is created
  assert.equal(records(ctx).length, 0);
  assert.equal((await save(ctx, sid, { wall: 20, watched: 30, covered: [[100, 130]], eligible: 30, eligibleRanges: [[100, 130]] })).status, 200);
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx).completed, true); // still completed, as before
  assert.equal(progressDoc(ctx).completedAtMs, T0 - 5 * 86400000);
  assert.equal(progressDoc(ctx).eligibleCoveredSeconds, 30); // only NEW visible watching counts toward attendance
});

test('the client cannot mark attendance: a "completed" flag, a percentage or an attendance field is never read', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const r = await save(ctx, sid, { wall: 20, watched: 30, covered: [[0, 30]], eligible: 30, eligibleRanges: [[0, 30]], extra: { completed: true, percent: 100, percentAtMark: 100, attended: true, status: 'present', attendance: { marked: true }, eligibleCoveredSeconds: 600 } });
  assert.equal(r.status, 200);
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx).completed, false);
  assert.equal(progressDoc(ctx).eligibleCoveredSeconds, 30);
  // There is no action that marks attendance.
  for (const action of ['mark_attendance', 'attendance', 'my_attendance', 'admin_attendance', 'admin_void_attendance']) {
    assert.equal((await ctx.call({ action, lectureId: 'L1' })).status, 400, action);
  }
  assert.equal(records(ctx).length, 0);
});

test('someone else\'s session cannot be used: it looks like a missing one and writes nothing', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const r = await watchFully(ctx, sid, { token: 'bob' });
  assert.equal(r.status, 404);
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx, 'bob'), undefined);
});

test('signed-out callers are refused', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  assert.equal((await watchFully(ctx, sid, { token: null })).status, 401);
  assert.equal((await watchFully(ctx, sid, { token: 'nope' })).status, 401);
  assert.equal(records(ctx).length, 0);
});

// ================= input validation =================

test('malformed visibility evidence on a visibility-aware session is refused and stores nothing', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const base = { wall: 20, watched: 30, covered: [[0, 30]], eligible: 30, eligibleRanges: [[0, 30]] };
  const cases = [
    { eligible: '30' }, { eligible: -1 }, { eligible: 31 }, { hidden: -1 }, { hidden: 'a' }, { eligibleRanges: 'x' }, { eligibleRanges: null }, { eligibleRanges: [[3, 3]] }, { eligibleRanges: [[0, 30], [100, 120]], eligible: 50 },
  ];
  for (const c of cases) {
    const r = await save(ctx, sid, { ...base, ...c });
    assert.equal(r.status, 400, JSON.stringify(c));
  }
  // one of the three missing
  ctx.clock.t += 5000;
  const r = await ctx.call({ action: 'save', sessionId: sid, watchedSeconds: 30, positionSeconds: 30, coveredRanges: [[0, 30]], eligibleWatchedSeconds: 30, eligibleRanges: [[0, 30]] });
  assert.equal(r.status, 400);
  assert.equal(progressDoc(ctx), undefined);
  assert.equal(records(ctx).length, 0);
});

test('a malformed clientFeatures at start is refused (with the feature on) and creates no session', async () => {
  const ctx = setup();
  for (const clientFeatures of ['visibility_v1', 5, [5], new Array(11).fill('a')]) {
    const r = await ctx.call({ action: 'start', lectureId: 'L1', clientFeatures });
    assert.equal(r.status, 400, JSON.stringify(clientFeatures));
  }
  assert.equal([...ctx.db.data.keys()].some((k) => k.startsWith('lectureSessions/')), false);
});

test('reported hidden time only ever grows: a late older save cannot lower it', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 100, covered: [[0, 100]], eligible: 80, eligibleRanges: [[0, 80]], hidden: 60 });
  assert.equal(ctx.db.data.get(`lectureSessions/${sid}`).hiddenSecondsReported, 60);
  await save(ctx, sid, { wall: 3, watched: 100, covered: [[0, 100]], eligible: 80, eligibleRanges: [[0, 80]], hidden: 5 }); // an older, smaller claim
  assert.equal(ctx.db.data.get(`lectureSessions/${sid}`).hiddenSecondsReported, 60);
  assert.equal(ctx.db.data.get(`lectureSessions/${sid}`).eligibleWatchedSeconds, 80);
});

// ================= Phase 1.2: E2 (session-bound enrolment), reads inside the transaction, and the state shown to the student =================

const startBody = (extra = {}) => ({ action: 'start', lectureId: 'L1', ...extra });

test('E2: the session records the batches the student was enrolled in at start; the browser cannot change that; flag OFF stores nothing', async () => {
  const ctx = setup(seed({ extra: { 'batches/b5': pub({ classId: 'class-10', subjectIds: ['s1'] }), 'users/alice/enrollments/b5': { classId: 'class-10' } } }));
  const sid = await startAware(ctx);
  const s = ctx.db.data.get(`lectureSessions/${sid}`);
  assert.deepEqual([s.visibilityAware, s.attendanceEligibleSession, s.enrolledBatchIdsAtStart], [true, true, ['b1', 'b5']]);
  // A body that tries to supply these values is ignored: they come from the server's own reads.
  const sid2 = await startAware(ctx, 'alice', { attendanceEligibleSession: true, enrolledBatchIdsAtStart: ['evil'] });
  assert.deepEqual(ctx.db.data.get(`lectureSessions/${sid2}`).enrolledBatchIdsAtStart, ['b1', 'b5']);
  const unaware = (await ctx.call(startBody())).body.sessionId;
  assert.equal(ctx.db.data.get(`lectureSessions/${unaware}`).attendanceEligibleSession, undefined);
  const off = setup(seed(), { on: false });
  const offSid = await startAware(off);
  const offSession = off.db.data.get(`lectureSessions/${offSid}`);
  assert.deepEqual(['visibilityAware', 'attendanceEligibleSession', 'enrolledBatchIdsAtStart', 'eligibleWatchedSeconds'].map((k) => offSession[k]), [undefined, undefined, undefined, undefined]);
});

test('E2: enrolled at start but not enrolled at the completing save gives no record (state: eligible, reason not_enrolled); rejoining then creates it (documented: leave and rejoin is not detected)', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  const half = await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  assert.deepEqual(half.body.attendance, { state: 'pending' });
  ctx.db.data.delete('users/alice/enrollments/b1');
  const done = await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.equal(done.status, 200);
  assert.deepEqual(done.body.attendance, { state: 'eligible', reason: 'not_enrolled' });
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx).completed, true, 'ordinary progress is unaffected');
  ctx.db.data.set('users/alice/enrollments/b1', { classId: 'class-10' });
  const again = await save(ctx, sid, { wall: 5, watched: 570, covered: [[0, 570]], eligible: 570, eligibleRanges: [[0, 570]] });
  assert.deepEqual(again.body.attendance, { state: 'marked' });
  assert.deepEqual(recordFor(ctx).batchIds, ['b1']);
});

test('E2: the batch the student started in was unpublished or replaced before completion: no record', async () => {
  const unpublished = setup();
  const sid = await startAware(unpublished);
  await save(unpublished, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  unpublished.db.data.set('batches/b1', { status: 'draft', classId: 'class-10', subjectIds: ['s1'] });
  const r1 = await save(unpublished, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.deepEqual(r1.body.attendance, { state: 'eligible', reason: 'not_enrolled' });
  assert.equal(records(unpublished).length, 0);

  const swapped = setup();
  const sid2 = await startAware(swapped);
  await save(swapped, sid2, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  swapped.db.data.set('batches/b1', { status: 'draft', classId: 'class-10', subjectIds: ['s1'] });
  swapped.db.data.set('batches/b5', pub({ classId: 'class-10', subjectIds: ['s1'] }));
  swapped.db.data.set('users/alice/enrollments/b5', { classId: 'class-10' }); // a batch joined AFTER the session started
  const r2 = await save(swapped, sid2, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.deepEqual(r2.body.attendance, { state: 'eligible', reason: 'batch_changed' });
  assert.equal(records(swapped).length, 0);
});

test('E2: evidence of a session that did not start enrolled is still validated (implausible or malformed evidence is refused)', async () => {
  const ctx = setup();
  const sid = await startAware(ctx, 'bob'); // bob is not enrolled
  const tooMuch = await save(ctx, sid, { wall: 10, watched: 20, covered: [[0, 20]], eligible: 400, eligibleRanges: [[0, 20]], token: 'bob' });
  assert.equal(tooMuch.status, 400);
  const partial = await save(ctx, sid, { wall: 4, watched: 10, covered: [[0, 10]], eligible: 10, eligibleRanges: [[0, 10]], hidden: 'x', token: 'bob' });
  assert.equal(partial.status, 400);
  assert.equal(progressDoc(ctx, 'bob'), undefined);
});

test('D8: attendance is judged on the lecture as it is INSIDE the transaction: a Duration edited between the early read and the commit is used', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  let flipped = false;
  ctx.db.afterRead = async (path) => {
    if (path === 'lectures/L1' && !flipped) { flipped = true; ctx.db.data.set('lectures/L1', { ...ctx.db.data.get('lectures/L1'), duration: '20:00' }); } // an admin edit right after the early read
  };
  const r = await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  ctx.db.afterRead = null;
  assert.equal(flipped, true);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.attendance, { state: 'pending' }, '560 s is not 90% of the NEW 20:00 Duration');
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx).completed, true, 'ordinary lecture progress keeps its existing behaviour (it uses the early read)');
});

test('D8: a lecture unpublished between the early read and the commit earns no attendance (progress behaviour is unchanged)', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  let flipped = false;
  ctx.db.afterRead = async (path) => {
    if (path === 'lectures/L1' && !flipped) { flipped = true; ctx.db.data.set('lectures/L1', { ...ctx.db.data.get('lectures/L1'), status: 'unpublished' }); }
  };
  const r = await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  ctx.db.afterRead = null;
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.attendance, { state: 'unavailable', reason: 'lecture_unavailable' });
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx).eligibleWatchedSecondsTotal, 200, 'no eligible credit was added by the refused save');
});

test('D8: a change to the student\'s enrolment between the in-transaction reads and the commit forces a retry that decides again from fresh data', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  let lectureReads = 0;
  let fired = false;
  ctx.db.beforeRead = async (path) => {
    if (path === 'lectures/L1') lectureReads += 1;
    if (path === 'batches/b1' && !fired) {
      fired = true; // the student leaves the batch AFTER the enrolments were read and BEFORE the commit
      await ctx.db.collection('users').doc('alice').collection('enrollments').doc('b1').delete();
    }
  };
  const r = await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  ctx.db.beforeRead = null;
  assert.equal(fired, true);
  assert.equal(r.status, 200);
  assert.equal(lectureReads, 3, 'one early read plus one read per transaction attempt: the transaction ran twice');
  assert.deepEqual(r.body.attendance, { state: 'eligible', reason: 'not_enrolled' });
  assert.equal(records(ctx).length, 0, 'the stale enrolment was not used');
});

test('D8 control: the same flow without the race creates exactly one record in one transaction attempt', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  let lectureReads = 0;
  ctx.db.beforeRead = async (path) => { if (path === 'lectures/L1') lectureReads += 1; };
  await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  ctx.db.beforeRead = null;
  assert.equal(lectureReads, 2);
  assert.equal(records(ctx).length, 1);
});

test('D8: if a write inside the transaction fails, nothing is stored, and no state is carried to the next attempt', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  ctx.db.fail = (op, path) => path.startsWith('attendanceRecords/');
  const bad = await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.equal(bad.status, 500);
  assert.equal(records(ctx).length, 0);
  ctx.db.fail = null;
  const ok = await save(ctx, sid, { wall: 3, watched: 565, covered: [[0, 565]], eligible: 565, eligibleRanges: [[0, 565]] });
  assert.deepEqual(ok.body.attendance, { state: 'marked' });
  assert.equal(records(ctx).length, 1);
});

test('state: start reports the right unavailable reason, pending, and marked (only when the feature is ON)', async () => {
  const states = async (data, { token = 'alice', aware = true } = {}) => {
    const ctx = setup(data);
    const r = await ctx.call(startBody(aware ? { clientFeatures: ['visibility_v1'] } : {}), token);
    assert.equal(r.status, 200);
    return { ctx, attendance: r.body.attendance };
  };
  assert.deepEqual((await states(seed())).attendance, { state: 'pending' });
  assert.deepEqual((await states(seed(), { aware: false })).attendance, { state: 'unavailable', reason: 'client_not_supported' });
  assert.deepEqual((await states(seed(), { token: 'bob' })).attendance, { state: 'unavailable', reason: 'not_enrolled_at_start' });
  assert.deepEqual((await states(seed({ lecture: { duration: '' } }))).attendance, { state: 'unavailable', reason: 'duration_not_configured' });
  const legacy = seed();
  delete legacy['lectures/L1'].publishedAt;
  assert.deepEqual((await states(legacy)).attendance, { state: 'unavailable', reason: 'publication_time_missing' });
  const ctx = setup();
  await watchFully(ctx, await startAware(ctx));
  const again = await ctx.call(startBody({ clientFeatures: ['visibility_v1'] }));
  assert.deepEqual(again.body.attendance, { state: 'marked' });
});

test('state: my_progress shows marked, eligible, pending or unavailable per lecture, never "marked" without a record', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  await save(ctx, sid, { wall: 100, watched: 200, covered: [[0, 200]], eligible: 200, eligibleRanges: [[0, 200]] });
  let item = (await ctx.call({ action: 'my_progress' })).body.items[0];
  assert.deepEqual(item.attendance, { state: 'pending' });
  await save(ctx, sid, { wall: 180, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  item = (await ctx.call({ action: 'my_progress' })).body.items[0];
  assert.deepEqual(item.attendance, { state: 'marked' });
  // A lecture whose eligible viewing is complete but has no record (the batch was left) is "eligible", not "marked".
  const left = setup();
  const sid2 = await startAware(left);
  left.db.data.delete('users/alice/enrollments/b1');
  await watchFully(left, sid2);
  assert.deepEqual((await left.call({ action: 'my_progress' })).body.items[0].attendance, { state: 'eligible' });
  // Viewing without any eligible credit (an old client) is unavailable.
  const old = setup();
  const sid3 = (await old.call(startBody())).body.sessionId;
  old.clock.t += 20000;
  await old.call({ action: 'save', sessionId: sid3, watchedSeconds: 30, positionSeconds: 30, coveredRanges: [[0, 30]] });
  assert.deepEqual((await old.call({ action: 'my_progress' })).body.items[0].attendance, { state: 'unavailable', reason: 'no_eligible_watching' });
});

test('flag OFF: no response carries an attendance key and my_progress is exactly what it was', async () => {
  const ctx = setup(seed(), { on: false });
  const start = await ctx.call(startBody({ clientFeatures: ['visibility_v1'] }));
  assert.equal(start.status, 200);
  assert.equal('attendance' in start.body, false);
  const r = await save(ctx, start.body.sessionId, { wall: 280, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]] });
  assert.equal(r.status, 200);
  assert.equal('attendance' in r.body, false);
  const mine = await ctx.call({ action: 'my_progress' });
  assert.equal(mine.body.items.some((i) => 'attendance' in i), false);
  assert.equal(records(ctx).length, 0);
  assert.equal(progressDoc(ctx).eligibleWatchedSecondsTotal, undefined);
});

// ================= how eligible ranges are stored (Firestore cannot hold an array inside an array) =================

const covLib = require('../../api/_lib/watchCoverage');
const snapshotAll = (ctx) => JSON.stringify([...ctx.db.data.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

async function halfWatched() {
  const ctx = setup();
  const sid = await startAware(ctx);
  assert.equal((await save(ctx, sid, { wall: 150, watched: 300, covered: [[0, 300]], eligible: 300, eligibleRanges: [[0, 300]] })).status, 200);
  return { ctx, sid };
}
const finishRest = (ctx, sid) => save(ctx, sid, { wall: 130, watched: 560, covered: [[0, 560]], eligible: 560, eligibleRanges: [[0, 560]], end: true });

test('storage: eligible ranges are stored as maps on the progress document AND on the record, and the record is complete and valid for Firestore', async () => {
  const ctx = setup();
  const sid = await startAware(ctx);
  assert.equal((await watchFully(ctx, sid)).status, 200);
  assert.deepEqual(progressDoc(ctx).ranges, [{ s: 0, e: 560 }]);
  assert.deepEqual(progressDoc(ctx).eligibleRanges, [{ s: 0, e: 560 }]);
  assert.deepEqual(recordFor(ctx).eligibleRanges, [{ s: 0, e: 560 }]);
});

test('storage: an older pair-shaped eligible list is read with the same result, and the record is written in the stored form', async () => {
  const { ctx, sid } = await halfWatched();
  ctx.db.data.get('lectureProgress/alice_L1').eligibleRanges = [[0, 300]]; // the older shape
  assert.equal((await finishRest(ctx, sid)).status, 200);
  assert.deepEqual(recordFor(ctx).eligibleRanges, [{ s: 0, e: 560 }]);
  assert.equal(recordFor(ctx).eligibleCoveredSeconds, 560);
});

test('storage: damaged eligible ranges stop the completing save: no record, nothing computed, nothing written', async () => {
  for (const stored of ['x', [{ s: 1 }], [{ s: 9, e: 3 }], [[0, 300], { s: 300, e: 400 }], [null]]) {
    const { ctx, sid } = await halfWatched();
    ctx.db.data.get('lectureProgress/alice_L1').eligibleRanges = stored;
    const before = snapshotAll(ctx);
    const writes = ctx.db.writes.length;
    const lines = [];
    const orig = console.error;
    console.error = (...a) => lines.push(a.map(String).join(' '));
    let r;
    try { r = await finishRest(ctx, sid); } finally { console.error = orig; }
    assert.equal(r.status, 500, JSON.stringify(stored));
    assert.equal(recordFor(ctx), undefined);
    assert.equal(snapshotAll(ctx), before);
    assert.equal(ctx.db.writes.length, writes);
    assert.ok(lines.some((l) => l.includes('stored_ranges_invalid')));
  }
});

test('storage: more than MAX_STORED_RANGES eligible ranges are refused, never truncated', async () => {
  const { ctx, sid } = await halfWatched();
  const many = Array.from({ length: covLib.MAX_STORED_RANGES + 1 }, (_, i) => ({ s: i * 2, e: i * 2 + 1 }));
  ctx.db.data.get('lectureProgress/alice_L1').eligibleRanges = many;
  const before = snapshotAll(ctx);
  const orig = console.error;
  console.error = () => {};
  let r;
  try { r = await finishRest(ctx, sid); } finally { console.error = orig; }
  assert.equal(r.status, 500);
  assert.equal(snapshotAll(ctx), before);
  assert.equal(progressDoc(ctx).eligibleRanges.length, covLib.MAX_STORED_RANGES + 1);
});

test('storage: with the flag OFF, damaged eligible ranges are never read (attendance code is not involved)', async () => {
  const ctx = setup(seed(), { on: false });
  const sid = await startAware(ctx);
  assert.equal((await save(ctx, sid, { wall: 150, watched: 300, covered: [[0, 300]], eligible: 300, eligibleRanges: [[0, 300]] })).status, 200);
  assert.equal(progressDoc(ctx).eligibleRanges, undefined);
});
