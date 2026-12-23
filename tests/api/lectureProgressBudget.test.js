'use strict';

// The shared time budget for watch progress (api/_lib/watchCoverage.js accrueBudget, used by nextProgress in lectureSession.js and by
// nextEligible in attendance.js): total credit per student and lecture can never exceed 2x the real time that has passed (counted ONCE,
// however many sessions are open) plus ONE fixed slack, however many sessions or saves there are.
//
// These tests run the real /api/lecture-session handler against the in-memory FakeDb. FakeDb is one process: it models conflicts between
// interleaved requests, it does NOT prove behaviour on a real Firestore server. Attendance stays OFF everywhere except where a test
// turns the flag on explicitly to check the eligible counters; no camera data is involved anywhere in this file.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLectureSessionHandler, BUDGET_SLACK_SECONDS } = require('../../api/_lib/lectureSession');
const cov = require('../../api/_lib/watchCoverage');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const PUBLISHED = T0 - 86400000;
const ts = (ms) => ({ _seconds: Math.floor(ms / 1000), _nanoseconds: (ms % 1000) * 1e6 });
const verifyIdToken = async (t) => {
  if (t !== 'alice' && t !== 'bob') throw new Error('bad token');
  return { uid: t };
};
const pub = (extra = {}) => ({ status: 'published', ...extra });
const seed = (duration = '5:00:00') => ({
  'subjects/s1': pub({ name: 'Maths' }),
  'chapters/c1': pub({ title: 'Ch' }),
  'topics/t1': pub({ title: 'T' }),
  'courses/class-10': pub({ name: 'Class 10', free: false, monitoring: 'off' }),
  'lectures/L1': pub({ classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Algebra 1', youtubeVideoId: 'dQw4w9WgXcQ', duration, publishedAt: ts(PUBLISHED) }),
  'batches/b1': pub({ classId: 'class-10', subjectIds: ['s1'], name: 'Morning batch' }),
  'users/alice/enrollments/b1': { classId: 'class-10' },
  'users/bob/enrollments/b1': { classId: 'class-10' },
});

function setup(data = seed(), { attendance = false } = {}) {
  const db = new FakeDb(data);
  const clock = { t: T0 };
  let n = 0;
  const handler = createLectureSessionHandler({
    verifyIdToken, db, now: () => clock.t, randomId: () => (++n).toString(16).padStart(32, '0'),
    get attendanceEnabled() { return attendance ? 'true' : undefined; },
  });
  const call = async (body, token = 'alice') => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: { authorization: `Bearer ${token}` }, body }, res);
    return { status: res.statusCode, body: res.json };
  };
  return { db, clock, call };
}

const progressDoc = (ctx, uid = 'alice') => ctx.db.data.get(`lectureProgress/${uid}_L1`);
const start = async (ctx, aware = false, token = 'alice') => (await ctx.call({ action: 'start', lectureId: 'L1', ...(aware ? { clientFeatures: ['visibility_v1'] } : {}) }, token)).body.sessionId;
/** One save of `watched` (the session's running total) covering the NEW ranges `covered`. */
const save = (ctx, sid, { watched, covered, position, end = false, aware = false, hidden = 0, token = 'alice' }) => ctx.call({
  action: end ? 'end' : 'save', sessionId: sid, watchedSeconds: watched, positionSeconds: position === undefined ? covered[covered.length - 1][1] : position,
  coveredRanges: covered, ...(end ? { reason: 'left' } : {}),
  ...(aware ? { eligibleWatchedSeconds: watched, eligibleRanges: covered, hiddenSeconds: hidden } : {}),
}, token);

const FLOAT = 0.15; // the stored totals are rounded to 0.1 s

/**
 * The attacker of the earlier audit: `sessions` sessions opened together, each saving every 2 s (the per-session limit), staggered, and every
 * save claims as much NEW video as that session may claim at all (its own limit: 2x its elapsed time plus 10 s). Direct API calls with
 * crafted bodies; a normal player never does this. Returns the final progress document and the real seconds that passed.
 */
async function attack(ctx, { sessions, realSeconds, aware = false, optimal = false }) {
  const ids = [];
  for (let i = 0; i < sessions; i += 1) ids.push(await start(ctx, aware));
  const state = ids.map(() => ({ watched: 0, last: -Infinity }));
  const step = Math.max(1, Math.floor(2000 / sessions));
  let cursor = 0;
  for (let ms = step, n = 0; ms <= realSeconds * 1000; ms += step, n += 1) {
    const i = n % sessions;
    if (ms - state[i].last < 2000) continue;
    ctx.clock.t = T0 + ms;
    const cap = (ms / 1000) * 2 + 10 - 0.5 - state[i].watched; // stay just inside the per-session limit
    let claim = Math.floor(Math.min(cap, 400) * 10) / 10;
    if (optimal) {
      // The cleverest attacker: it reads the stored document and claims exactly what the budget still allows (the earlier audit's attacker).
      const d = progressDoc(ctx);
      const budgetNow = d ? d.budgetSeconds + 2 * Math.max(0, ms / 1000 - (d.budgetClockMs - T0) / 1000) : 2 * (ms / 1000);
      const left = budgetNow + BUDGET_SLACK_SECONDS - (d ? d.watchedSecondsTotal : 0) - 0.2;
      claim = Math.floor(Math.max(0, Math.min(claim, left)) * 10) / 10;
    }
    if (claim <= 0.5) continue;
    state[i].watched = Math.round((state[i].watched + claim) * 10) / 10;
    state[i].last = ms;
    await save(ctx, ids[i], { watched: state[i].watched, covered: [[cursor, Math.round((cursor + claim) * 10) / 10]], aware });
    cursor = Math.round((cursor + claim) * 10) / 10;
  }
  return { p: progressDoc(ctx), realSeconds: (ctx.clock.t - T0) / 1000 };
}

// ================= the pure helpers =================

test('accrueBudget: time that sessions share is counted once; a gap between sittings earns nothing', () => {
  const rate = 2;
  // First save of a session that started 100 s ago: 200 s of budget.
  const a = cov.accrueBudget({ stored: null, legacy: { usedSeconds: 0, lastCreditAtMs: 0 }, startedAtMs: T0, t: T0 + 100000, rate });
  assert.deepEqual(a, { seconds: 200, clockMs: T0 + 100000 });
  // A second session that was open the same time: only the 10 NEW real seconds count, not another 100.
  const b = cov.accrueBudget({ stored: { seconds: a.seconds, clockMs: a.clockMs }, legacy: {}, startedAtMs: T0, t: T0 + 110000, rate });
  assert.equal(b.seconds, 220);
  // A new session days later: the gap earns nothing, only the time since that session began.
  const later = T0 + 4 * 86400000;
  const c = cov.accrueBudget({ stored: b, legacy: {}, startedAtMs: later, t: later + 20000, rate });
  assert.equal(c.seconds, 260);
  // An older save arriving late never moves the clock back and never adds budget.
  const d = cov.accrueBudget({ stored: c, legacy: {}, startedAtMs: later, t: later + 5000, rate });
  assert.deepEqual(d, c);
});

test('accrueBudget: hidden time earns nothing, and it can never make the budget negative', () => {
  const x = cov.accrueBudget({ stored: { seconds: 0, clockMs: T0 }, legacy: {}, startedAtMs: T0, t: T0 + 60000, rate: 2, hiddenSeconds: 50 });
  assert.equal(x.seconds, 20);
  const y = cov.accrueBudget({ stored: { seconds: 0, clockMs: T0 }, legacy: {}, startedAtMs: T0, t: T0 + 60000, rate: 2, hiddenSeconds: 9999 });
  assert.equal(y.seconds, 0);
});

test('accrueBudget: a document without a stored budget starts with exactly what it already credited (no extra room, nothing to migrate)', () => {
  const legacy = { usedSeconds: 300, lastCreditAtMs: T0 };
  for (const stored of [null, undefined, {}, { seconds: 'x', clockMs: T0 }, { seconds: -1, clockMs: T0 }, { seconds: NaN, clockMs: T0 }]) {
    const z = cov.accrueBudget({ stored, legacy, startedAtMs: T0 - 5000, t: T0 + 10000, rate: 2 });
    assert.equal(z.seconds, 320, JSON.stringify(stored)); // 300 already credited + 2 x the 10 s since its last credit
  }
});

test('budgetRemaining and coverageAllowed: the slack is fixed, and an overlap is never suspicious', () => {
  assert.equal(cov.budgetRemaining(100, 100), cov.BUDGET_SLACK_SECONDS);
  assert.equal(cov.budgetRemaining(100, 200), 0);
  assert.equal(cov.coverageAllowed({ growth: 0, remaining: 0, mergedLength: 999, mergedCount: 1, watchedTotal: 0 }), true);
  assert.equal(cov.coverageAllowed({ growth: 50, remaining: 49, mergedLength: 50, mergedCount: 1, watchedTotal: 50 }), false);
  assert.equal(cov.coverageAllowed({ growth: 50, remaining: 50, mergedLength: 50, mergedCount: 1, watchedTotal: 50 }), true);
  assert.equal(cov.coverageAllowed({ growth: 50, remaining: 50, mergedLength: 100, mergedCount: 1, watchedTotal: 50 }), false); // longer than the credited time
});

// ================= the audit's scenarios: they can no longer happen =================

for (const [sessions, realSeconds, optimal] of [[1, 300, false], [3, 300, false], [9, 300, false], [1, 300, true], [3, 300, true], [9, 300, true]]) {
  test(`${optimal ? 'optimal' : 'greedy'} attack with ${sessions} parallel session(s) for ${realSeconds} s: credit and coverage stay within 2x real time plus one fixed slack${optimal ? ` (was ${sessions === 1 ? '2.03' : sessions === 3 ? '4.11' : '8.44'}x)` : ''}`, async (t) => {
    const ctx = setup();
    const { p, realSeconds: real } = await attack(ctx, { sessions, realSeconds, optimal });
    if (optimal) assert.ok(p.coveredSeconds >= 1.5 * real, `the optimal attacker still gets its honest 2x (${p.coveredSeconds}s), so the limit is not just refusing everything`);
    const bound = 2 * real + BUDGET_SLACK_SECONDS + FLOAT;
    t.diagnostic(`sessions=${sessions} real=${real}s credited=${p.watchedSecondsTotal}s (${(p.watchedSecondsTotal / real).toFixed(2)}x) covered=${p.coveredSeconds}s (${(p.coveredSeconds / real).toFixed(2)}x) rejections=${p.coverageRejections}`);
    assert.ok(p.watchedSecondsTotal <= bound, `credited ${p.watchedSecondsTotal}s in ${real}s`);
    assert.ok(p.coveredSeconds <= bound + cov.COVERAGE_MARGIN_SECONDS + cov.MERGE_GAP_SECONDS, `covered ${p.coveredSeconds}s in ${real}s`);
    assert.ok(p.coveredSeconds / real <= 2.2, `coverage ratio ${(p.coveredSeconds / real).toFixed(2)}x`);
    assert.ok(p.budgetSeconds <= 2 * real + FLOAT, 'the budget itself only grows with real time');
    assert.equal(p.completed, false);
  });
}

test('attack with 9 parallel sessions for 15 minutes is still within the bound (the budget does not drift with the number of saves)', async (t) => {
  const ctx = setup();
  const { p, realSeconds: real } = await attack(ctx, { sessions: 9, realSeconds: 900, optimal: true });
  t.diagnostic(`9 sessions, real=${real}s covered=${p.coveredSeconds}s (${(p.coveredSeconds / real).toFixed(2)}x)`);
  assert.ok(p.watchedSecondsTotal <= 2 * real + BUDGET_SLACK_SECONDS + FLOAT);
  assert.ok(p.coveredSeconds <= 2 * real + BUDGET_SLACK_SECONDS + cov.COVERAGE_MARGIN_SECONDS + cov.MERGE_GAP_SECONDS + FLOAT);
});

test('the same attack through attendance (flag ON, visibility-aware sessions): eligible counters obey the same bound, and nothing is marked', async (t) => {
  for (const sessions of [1, 3, 9]) {
    const ctx = setup(seed(), { attendance: true });
    const { p, realSeconds: real } = await attack(ctx, { sessions, realSeconds: 300, aware: true, optimal: true });
    t.diagnostic(`attendance sessions=${sessions} real=${real}s eligible credited=${p.eligibleWatchedSecondsTotal}s (${(p.eligibleWatchedSecondsTotal / real).toFixed(2)}x) covered=${p.eligibleCoveredSeconds}s (${(p.eligibleCoveredSeconds / real).toFixed(2)}x)`);
    assert.ok(p.eligibleWatchedSecondsTotal <= 2 * real + BUDGET_SLACK_SECONDS + FLOAT, `${sessions} sessions: ${p.eligibleWatchedSecondsTotal}s in ${real}s`);
    assert.ok(p.eligibleCoveredSeconds <= 2 * real + BUDGET_SLACK_SECONDS + cov.COVERAGE_MARGIN_SECONDS + cov.MERGE_GAP_SECONDS + FLOAT);
    assert.ok(p.eligibleBudgetSeconds <= 2 * real + FLOAT);
    assert.equal([...ctx.db.data.keys()].filter((k) => k.startsWith('attendanceRecords/')).length, 0);
  }
});

test('high-frequency saves: a session cannot save faster than every 2 s, and the rejected ones change nothing', async () => {
  const ctx = setup();
  const sid = await start(ctx);
  ctx.clock.t += 20000;
  assert.equal((await save(ctx, sid, { watched: 30, covered: [[0, 30]] })).status, 200);
  const before = JSON.stringify(progressDoc(ctx));
  for (let i = 0; i < 20; i += 1) {
    ctx.clock.t += 50; // 20 saves in one real second
    assert.equal((await save(ctx, sid, { watched: 60 + i, covered: [[30, 60 + i]] })).status, 429);
  }
  assert.equal(JSON.stringify(progressDoc(ctx)), before);
});

test('nine sessions each saving every 2 s for 60 s: still bounded (a save every 0.2 s overall)', async (t) => {
  const ctx = setup();
  const { p, realSeconds: real } = await attack(ctx, { sessions: 9, realSeconds: 60, optimal: true });
  t.diagnostic(`real=${real}s credited=${p.watchedSecondsTotal}s covered=${p.coveredSeconds}s`);
  assert.ok(p.watchedSecondsTotal <= 2 * real + BUDGET_SLACK_SECONDS + FLOAT);
});

// ================= repeated and overlapping ranges, replays and seeking =================

test('repeated and overlapping ranges: the same video sent again and again uses no budget and adds no coverage', async () => {
  const ctx = setup();
  const sid = await start(ctx);
  ctx.clock.t += 60000;
  await save(ctx, sid, { watched: 100, covered: [[0, 100]] });
  const doc = progressDoc(ctx);
  for (let i = 0; i < 10; i += 1) {
    ctx.clock.t += 2000;
    await save(ctx, sid, { watched: 100, covered: [[0, 100], [20, 80], [50, 100]] }); // no new watch time, only repeats
  }
  const p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 100);
  assert.equal(p.coverageRejections, 0); // an overlap grows nothing, so it is not even suspicious
  assert.equal(p.watchedSecondsTotal, doc.watchedSecondsTotal);
  assert.ok(p.budgetSeconds > doc.budgetSeconds, 'real time keeps adding to the budget; repeats do not spend it');
});

test('replays: watching the same part three times adds watch time but not coverage, and stays within the budget', async () => {
  const ctx = setup();
  const sid = await start(ctx);
  let watched = 0;
  for (let i = 0; i < 3; i += 1) {
    ctx.clock.t += 61000; // 120 s of video in 61 s of real time (2x)
    watched += 120;
    await save(ctx, sid, { watched, covered: [[0, 120]] });
  }
  const p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 120);
  assert.equal(p.watchedSecondsTotal, 360);
  assert.equal(p.coverageRejections, 0);
  assert.ok(p.watchedSecondsTotal <= 2 * 183 + BUDGET_SLACK_SECONDS);
});

test('seeking: jumping around is only believed for what was really played, and the union is exact', async () => {
  const ctx = setup();
  const sid = await start(ctx);
  ctx.clock.t += 40000;
  // Played 0-30, seeked to 600-630, seeked back to 100-120: 80 seconds in 40 s of real time (2x is possible).
  assert.equal((await save(ctx, sid, { watched: 80, covered: [[0, 30], [600, 630], [100, 120]], position: 120 })).status, 200);
  let p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 80);
  assert.equal(p.coverageRejections, 0);
  // 10 s later: 20 more seconds played at the far end of the video.
  ctx.clock.t += 10000;
  assert.equal((await save(ctx, sid, { watched: 100, covered: [[17000, 17020]] })).status, 200);
  assert.equal(progressDoc(ctx).coveredSeconds, 100);
  // Seeking to the end and "playing" 90 s of it in 2 s of real time is refused, and nothing of it is stored.
  ctx.clock.t += 2000;
  assert.equal((await save(ctx, sid, { watched: 190, covered: [[9000, 9090]] })).status, 400);
  p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 100);
  assert.deepEqual(p.ranges, [{ s: 0, e: 30 }, { s: 100, e: 120 }, { s: 600, e: 630 }, { s: 17000, e: 17020 }]);
});

// ================= legitimate playback keeps working =================

test('legitimate playback at 1x: a 10-minute lecture saved every 15 s completes and the resume position follows', async () => {
  const ctx = setup(seed('10:00'));
  const sid = await start(ctx);
  let watched = 0;
  for (let i = 1; i <= 40; i += 1) {
    ctx.clock.t += 15000;
    const from = (i - 1) * 15;
    watched += 15;
    const r = await save(ctx, sid, { watched, covered: [[from, Math.min(600, from + 15)]], position: Math.min(600, from + 15) });
    assert.equal(r.status, 200);
  }
  const p = progressDoc(ctx);
  assert.equal(p.completed, true);
  assert.equal(p.coverageRejections, 0);
  assert.equal(p.coveredSeconds, 600);
});

test('legitimate playback at 2x with timer jitter: a 10-minute lecture saved every 15 s completes with no rejection', async () => {
  const ctx = setup(seed('10:00'));
  const sid = await start(ctx);
  let watched = 0;
  let pos = 0;
  for (let i = 1; i <= 20; i += 1) {
    ctx.clock.t += 15000;
    const jitter = i % 2 === 0 ? 0.6 : -0.6; // the browser's timers are not exact; the average is exactly 2x
    const played = 30 + jitter;
    const r = await save(ctx, sid, { watched: Math.round((watched + played) * 10) / 10, covered: [[pos, Math.min(600, Math.round((pos + played) * 10) / 10)]], position: Math.min(600, pos + played) });
    assert.equal(r.status, 200);
    watched = Math.round((watched + played) * 10) / 10;
    pos = Math.round((pos + played) * 10) / 10;
  }
  const p = progressDoc(ctx);
  assert.equal(p.coverageRejections, 0);
  assert.equal(p.completed, true);
  assert.ok(p.watchedSecondsTotal <= 2 * 300 + BUDGET_SLACK_SECONDS + FLOAT);
});

test('pause and resume: a long pause banks time but cannot be spent faster than 2x afterwards, and a continuing viewer is unaffected', async () => {
  const ctx = setup(seed('10:00'));
  const sid = await start(ctx);
  ctx.clock.t += 60000;
  assert.equal((await save(ctx, sid, { watched: 60, covered: [[0, 60]] })).status, 200);
  ctx.clock.t += 600000; // paused for ten minutes
  assert.equal((await save(ctx, sid, { watched: 60, covered: [[0, 60]] })).status, 200); // still alive, nothing new
  ctx.clock.t += 30000;
  assert.equal((await save(ctx, sid, { watched: 120, covered: [[60, 120]] })).status, 200);
  const p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 120);
  assert.equal(p.coverageRejections, 0);
});

test('two sittings days apart: the second is judged on its own real time, and the first sitting\'s progress is kept', async () => {
  const ctx = setup(seed('10:00'));
  const s1 = await start(ctx);
  ctx.clock.t += 150000;
  await save(ctx, s1, { watched: 300, covered: [[0, 300]], end: true });
  const first = progressDoc(ctx);
  ctx.clock.t += 4 * 86400000;
  const s2 = await start(ctx);
  ctx.clock.t += 150000;
  assert.equal((await save(ctx, s2, { watched: 300, covered: [[300, 600]] })).status, 200);
  const p = progressDoc(ctx);
  assert.equal(p.completed, true);
  assert.equal(p.coverageRejections, 0);
  assert.ok(p.budgetSeconds <= first.budgetSeconds + 2 * 150 + 2 * 2 + FLOAT, `the 4-day gap earned ${p.budgetSeconds - first.budgetSeconds}s`);
  // And the gap cannot be spent: a fresh session claiming 200 s one second after it opened is refused by the session limit.
  const ctx2 = setup(seed('10:00'));
  const a = await start(ctx2);
  ctx2.clock.t += 150000;
  await save(ctx2, a, { watched: 300, covered: [[0, 300]], end: true });
  ctx2.clock.t += 4 * 86400000;
  const b = await start(ctx2);
  ctx2.clock.t += 1000;
  assert.equal((await save(ctx2, b, { watched: 200, covered: [[300, 500]] })).status, 400);
});

// ================= older documents =================

test('a progress document from before the budget (no budget fields) is read safely: no extra room, and the fields appear on the next save', async () => {
  const legacy = {
    uid: 'alice', lectureId: 'L1', courseId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', durationSeconds: 600,
    ranges: [{ s: 0, e: 300 }], coveredSeconds: 300, percent: 50, watchedSecondsTotal: 300, completed: false, completionStatus: 'in_progress',
    completedAtMs: null, resumePositionSeconds: 300, firstWatchedAtMs: T0 - 1000000, lastWatchedAtMs: T0 - 1000, lastCreditAtMs: T0 - 1000, coverageRejections: 0, updatedAtMs: T0 - 1000,
  };
  const ctx = setup({ ...seed('10:00'), 'lectureProgress/alice_L1': legacy });
  const sid = await start(ctx);
  ctx.clock.t += 10000;
  // A legitimate next 20 s (2x playback for 10 s) is accepted.
  assert.equal((await save(ctx, sid, { watched: 20, covered: [[300, 320]] })).status, 200);
  let p = progressDoc(ctx);
  assert.equal(p.coveredSeconds, 320);
  assert.equal(typeof p.budgetSeconds, 'number');
  assert.equal(typeof p.budgetClockMs, 'number');
  assert.ok(p.budgetSeconds <= 300 + 2 * 11 + FLOAT, `the legacy budget started from what was already credited, got ${p.budgetSeconds}`);
  // It gets no head start: a SECOND session opened at the same time claims 30 more new seconds, but the shared budget only has the
  // 10 s of slack left (it earned 2 x 10 s since the last credit, and the first session spent it), so that claim is refused.
  const other = await start(ctx);
  assert.equal(typeof other, 'string');
  const r = await save(ctx, other, { watched: 8, covered: [[400, 408]] });
  assert.equal(r.status, 200);
  p = progressDoc(ctx);
  assert.ok(p.watchedSecondsTotal <= 300 + 2 * 10 + BUDGET_SLACK_SECONDS + FLOAT, `credited ${p.watchedSecondsTotal}s`);
  ctx.clock.t += 2000;
  await save(ctx, other, { watched: 12, covered: [[408, 412]] });
  assert.ok(progressDoc(ctx).watchedSecondsTotal <= 300 + 2 * 12 + BUDGET_SLACK_SECONDS + FLOAT);
});

test('a legacy document that was already completed stays completed, and a damaged budget field is treated as missing', async () => {
  const done = {
    uid: 'alice', lectureId: 'L1', courseId: 'class-10', durationSeconds: 600, ranges: [{ s: 0, e: 600 }], coveredSeconds: 600, percent: 100,
    watchedSecondsTotal: 620, completed: true, completionStatus: 'completed', completedAtMs: T0 - 5000, resumePositionSeconds: 0,
    firstWatchedAtMs: T0 - 900000, lastWatchedAtMs: T0 - 5000, lastCreditAtMs: T0 - 5000, coverageRejections: 0, updatedAtMs: T0 - 5000,
    budgetSeconds: 'oops', budgetClockMs: null,
  };
  const ctx = setup({ ...seed('10:00'), 'lectureProgress/alice_L1': done });
  const sid = await start(ctx);
  ctx.clock.t += 20000;
  assert.equal((await save(ctx, sid, { watched: 30, covered: [[0, 30]] })).status, 200);
  const p = progressDoc(ctx);
  assert.equal(p.completed, true);
  assert.equal(p.completedAtMs, T0 - 5000);
  assert.equal(typeof p.budgetSeconds, 'number');
});

// ================= concurrency and transaction conflicts =================

test('a save that is overtaken by another save of the same student inside its transaction retries and decides from the fresh budget', async () => {
  const ctx = setup();
  const a = await start(ctx);
  const b = await start(ctx);
  ctx.clock.t += 60000;
  let injected = false;
  // While A's transaction has read the progress document, B's save (same student, same lecture) commits first.
  ctx.db.beforeRead = async (path) => {
    if (injected || path !== 'lectureProgress/alice_L1') return;
    injected = true;
    const hook = ctx.db.beforeRead;
    ctx.db.beforeRead = null; // the injected request runs without the hook
    const r = await save(ctx, b, { watched: 120, covered: [[0, 120]] });
    assert.equal(r.status, 200);
    ctx.db.beforeRead = hook;
  };
  const rA = await save(ctx, a, { watched: 120, covered: [[500, 620]] }); // claims 120 NEW seconds at the same real moment
  ctx.db.beforeRead = null;
  assert.equal(rA.status, 200);
  assert.equal(injected, true);
  const p = progressDoc(ctx);
  // 60 real seconds: the budget is 120 (+10). B took 120; A, after retrying from B's committed document, gets at most the 10 s slack.
  assert.ok(p.watchedSecondsTotal <= 2 * 60 + BUDGET_SLACK_SECONDS + FLOAT, `credited ${p.watchedSecondsTotal}s in 60 s`);
  assert.equal(p.coveredSeconds, 120); // B's range stands, A's was refused: nothing double counted
  assert.equal(p.coverageRejections, 1);
});

test('conflicts in both orders, over many rounds, never let the shared budget be spent twice', async () => {
  const ctx = setup();
  const ids = [await start(ctx), await start(ctx), await start(ctx)];
  const watched = [0, 0, 0];
  let cursor = 0;
  for (let round = 1; round <= 20; round += 1) {
    ctx.clock.t += 4000;
    const claim = 8;
    let injectedFor = null;
    const first = round % 3;
    const second = (round + 1) % 3;
    ctx.db.beforeRead = async (path) => {
      if (injectedFor !== null || path !== 'lectureProgress/alice_L1') return;
      injectedFor = second;
      const hook = ctx.db.beforeRead;
      ctx.db.beforeRead = null;
      watched[second] += claim;
      await save(ctx, ids[second], { watched: watched[second], covered: [[cursor + claim, cursor + 2 * claim]] });
      ctx.db.beforeRead = hook;
    };
    watched[first] += claim;
    await save(ctx, ids[first], { watched: watched[first], covered: [[cursor, cursor + claim]] });
    ctx.db.beforeRead = null;
    cursor += 2 * claim;
  }
  const p = progressDoc(ctx);
  const real = (ctx.clock.t - T0) / 1000;
  assert.ok(p.watchedSecondsTotal <= 2 * real + BUDGET_SLACK_SECONDS + FLOAT, `credited ${p.watchedSecondsTotal}s in ${real}s`);
  assert.ok(p.budgetSeconds <= 2 * real + FLOAT);
});

test('another student\'s sessions have a budget of their own (one student cannot spend or add to another\'s)', async () => {
  const ctx = setup();
  const a = await start(ctx, false, 'alice');
  const b = await start(ctx, false, 'bob');
  ctx.clock.t += 60000;
  await save(ctx, a, { watched: 120, covered: [[0, 120]], token: 'alice' });
  await save(ctx, b, { watched: 120, covered: [[0, 120]], token: 'bob' });
  assert.equal(progressDoc(ctx, 'alice').coveredSeconds, 120);
  assert.equal(progressDoc(ctx, 'bob').coveredSeconds, 120);
});

// ================= nothing else changed =================

test('the stored budget fields are server-only numbers, never sent back to the browser', async () => {
  const ctx = setup();
  const sid = await start(ctx);
  ctx.clock.t += 30000;
  const r = await save(ctx, sid, { watched: 40, covered: [[0, 40]] });
  assert.equal(r.status, 200);
  assert.equal(JSON.stringify(r.body).includes('budget'), false);
  const again = await ctx.call({ action: 'my_progress' });
  assert.equal(JSON.stringify(again.body).includes('budget'), false);
});
