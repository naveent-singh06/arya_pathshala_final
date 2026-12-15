'use strict';

// Pure helpers of watch-progress attendance (api/_lib/attendance.js): the deterministic id, the OFF-by-default flag, the
// publication-time rule that fixes the denominator basis, and the evidence parser. No database, no handler.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const att = require('../../api/_lib/attendance');
const ls = require('../../api/_lib/lectureSession');

const NOW = Date.UTC(2026, 10, 20, 9, 0, 0);
const sha = (uid, lecture, occurrence) => `att1_${crypto.createHash('sha256').update(Buffer.from(JSON.stringify(['attendance-v1', uid, lecture, occurrence]), 'utf8')).digest('hex')}`;

// ---------- deterministic id ----------

test('id: att1_ + SHA-256 of JSON.stringify(["attendance-v1", uid, lectureId, occurrenceId]) (published test vectors)', () => {
  assert.equal(att.attendanceId('alice', 'L1', 'default'), 'att1_121d3557f5c6e1b5452950ef0f8a2a11d4f1588d0d3f31bd0f0e5d763fd9a019');
  assert.equal(att.attendanceId('a_b', 'c', 'default'), 'att1_60c397a4423d9bd9658c54dd939001c0fb3e3c819b4bc47a1cff2ea7ba2b3bf2');
  assert.equal(att.attendanceId('a', 'b_c', 'default'), 'att1_1b8f46e98ac64df117bbba7654e002e2452951013fef21b2c434a292b1c0963e');
  assert.equal(att.attendanceId('alice', 'L1', 'default'), sha('alice', 'L1', 'default')); // computed independently with Node crypto
  assert.match(att.attendanceId('alice', 'L1'), /^att1_[0-9a-f]{64}$/);
});

test('id: the same inputs always give the same id; the occurrence defaults to "default"', () => {
  assert.equal(att.attendanceId('alice', 'L1'), att.attendanceId('alice', 'L1', 'default'));
  for (let i = 0; i < 50; i += 1) assert.equal(att.attendanceId('alice', 'L1', 'default'), att.attendanceId('alice', 'L1', 'default'));
  assert.equal(att.DEFAULT_OCCURRENCE, 'default');
});

test('id: a different user, lecture or occurrence gives a different id', () => {
  const base = att.attendanceId('alice', 'L1', 'default');
  assert.notEqual(att.attendanceId('bob', 'L1', 'default'), base);
  assert.notEqual(att.attendanceId('alice', 'L2', 'default'), base);
  assert.notEqual(att.attendanceId('alice', 'L1', 'repeat-2'), base);
  assert.equal(new Set(['alice', 'bob', 'carol'].flatMap((u) => ['L1', 'L2'].flatMap((l) => ['default', 'r2'].map((o) => att.attendanceId(u, l, o))))).size, 12);
});

test('id: separator-like characters cannot make two different inputs collide', () => {
  // A plain "uid_lectureId" join would collide here; the JSON array form does not.
  assert.notEqual(att.attendanceId('a_b', 'c'), att.attendanceId('a', 'b_c'));
  assert.notEqual(att.attendanceId('a-b', 'c'), att.attendanceId('a', 'b-c'));
  // Quotes, commas, brackets and slashes inside a uid stay inside its own JSON string.
  const tricky = ['a","b', 'a"],["x', 'a\\', 'a/b', 'a,b', '["attendance-v1","a"', 'aé', 'a b'];
  const ids = tricky.map((u) => att.attendanceId(u, 'L1'));
  assert.equal(new Set(ids).size, tricky.length);
  ids.forEach((id, i) => assert.equal(id, sha(tricky[i], 'L1', 'default')));
  assert.notEqual(att.attendanceId('a","L1","default"],["attendance-v1","b', 'L1'), att.attendanceId('b', 'L1'));
});

test('id: malformed identifiers are rejected', () => {
  const badUid = ['', ' '.repeat(0), 'x'.repeat(129), 'a\nb', 'a\u0000b', 5, null, undefined, {}, ['alice']];
  for (const u of badUid) assert.throws(() => att.attendanceId(u, 'L1', 'default'), TypeError, `uid ${JSON.stringify(u)}`);
  const badIds = ['', 'a/b', 'a b', 'a.b', '../x', 'a'.repeat(101), 'L1\n', 'é', 5, null, undefined, {}, ['L1']];
  for (const v of badIds) {
    assert.throws(() => att.attendanceId('alice', v, 'default'), TypeError, `lecture ${JSON.stringify(v)}`);
    if (v !== undefined) assert.throws(() => att.attendanceId('alice', 'L1', v), TypeError, `occurrence ${JSON.stringify(v)}`); // undefined means the default occurrence
  }
});

// ---------- the flag ----------

test('flag: OFF unless the value is exactly "true"; missing, empty and invalid values are OFF', () => {
  assert.equal(att.FLAG_NAME, 'ATTENDANCE_WATCH_PROGRESS_ENABLED');
  assert.equal(att.attendanceEnabled({}, {}), false); // missing
  assert.equal(att.attendanceEnabled({}, { ATTENDANCE_WATCH_PROGRESS_ENABLED: '' }), false);
  for (const v of ['false', 'TRUE', 'True', '1', 'yes', 'on', 'enabled', 'tru', 'true1', '"true"', 0, 1, null, {}, []]) {
    assert.equal(att.attendanceEnabled({}, { ATTENDANCE_WATCH_PROGRESS_ENABLED: v }), false, JSON.stringify(v));
    assert.equal(att.attendanceEnabled({ attendanceEnabled: v }, {}), false, `deps ${JSON.stringify(v)}`);
  }
  assert.equal(att.attendanceEnabled({}, { ATTENDANCE_WATCH_PROGRESS_ENABLED: 'true' }), true);
});

test('flag: it is OFF in this process (nothing sets it) and no shipped file turns it on', () => {
  assert.equal(process.env.ATTENDANCE_WATCH_PROGRESS_ENABLED, undefined);
  assert.equal(att.attendanceEnabled(), false);
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '../..');
  for (const f of ['.env.example', 'vercel.json', 'package.json']) {
    const p = path.join(root, f);
    if (fs.existsSync(p)) assert.doesNotMatch(fs.readFileSync(p, 'utf8'), /ATTENDANCE_WATCH_PROGRESS_ENABLED\s*[=:]\s*"?true/, f);
  }
});

// ---------- publication time ----------

const ts = (ms) => ({ _seconds: Math.floor(ms / 1000), _nanoseconds: (ms % 1000) * 1e6 });

test('publication time: only a server Timestamp between 2020 and now is established; nothing is invented', () => {
  const ok = att.publicationBasis({ publishedAt: ts(NOW - 86400000) }, NOW);
  assert.deepEqual(ok, { ok: true, publishedAtMs: NOW - 86400000 });
  assert.deepEqual(att.publicationBasis({ publishedAt: { toMillis: () => NOW - 5 } }, NOW), { ok: true, publishedAtMs: NOW - 5 }, 'an Admin SDK Timestamp');
  assert.equal(att.publicationBasis({ publishedAt: ts(NOW) }, NOW).ok, true);
  assert.equal(att.publicationBasis({ publishedAt: ts(NOW + 60000) }, NOW).ok, true); // small clock skew is tolerated
  assert.equal(att.publicationBasis({ publishedAt: { _seconds: 1760000000, _nanoseconds: 999999999 } }, NOW).publishedAtMs, 1760000000999, 'sub-millisecond part is dropped, not rounded up');

  for (const lecture of [undefined, null, {}, { publishedAt: undefined }, { publishedAt: null }, { publishedAtMs: NOW - 86400000 }]) {
    assert.deepEqual(att.publicationBasis(lecture, NOW), { ok: false, reason: 'publication_time_missing' }, JSON.stringify(lecture));
  }
  for (const v of [NOW - 86400000, '1700000000000', 1.7e12 + 0.5, NaN, true, {}, [], { seconds: 1700000000, nanoseconds: 0 }, { toMillis: () => 1.5 }, { toMillis: () => NaN },
    { _seconds: 1.5, _nanoseconds: 0 }, { _seconds: 1700000000, _nanoseconds: -1 }, { _seconds: 1700000000, _nanoseconds: 1e9 }, { _seconds: '1700000000', _nanoseconds: 0 }]) {
    assert.deepEqual(att.publicationBasis({ publishedAt: v }, NOW), { ok: false, reason: 'publication_time_malformed' }, JSON.stringify(v));
  }
  for (const v of [ts(0), ts(1), ts(1700000000) /* seconds mistaken for ms */, ts(Date.UTC(2019, 11, 31)), ts(NOW + 3600000), ts(NOW * 10)]) {
    assert.deepEqual(att.publicationBasis({ publishedAt: v }, NOW), { ok: false, reason: 'publication_time_out_of_range' }, JSON.stringify(v));
  }
});

test('timestampMs: only Timestamps are read; plain numbers and strings are not Timestamps', () => {
  assert.equal(att.timestampMs({ toMillis: () => 5 }), 5);
  assert.equal(att.timestampMs({ _seconds: 2, _nanoseconds: 500000000 }), 2500);
  for (const v of [5, '5', null, undefined, true, {}, { seconds: 2, nanoseconds: 0 }]) assert.equal(att.timestampMs(v), null, String(v));
});

// ---------- evidence parsing ----------

const covered = att.rangesWithin;
const evidence = (body, extra = {}) => att.readEligibleEvidence(body, { watched: 100, coveredIn: [[0, 100]], ...extra });

test('evidence: nothing sent means nothing new; the three fields come together or not at all', () => {
  assert.equal(evidence({}), null);
  assert.equal(evidence({ completed: true, percent: 100, attended: true }), null); // client claims are never read
  for (const partial of [{ eligibleWatchedSeconds: 10 }, { eligibleRanges: [[0, 10]] }, { hiddenSeconds: 1 }, { eligibleWatchedSeconds: 10, hiddenSeconds: 0 }]) {
    assert.throws(() => evidence(partial), { status: 400, code: 'invalid_request' }, JSON.stringify(partial));
  }
  assert.deepEqual(evidence({ eligibleWatchedSeconds: 10, eligibleRanges: [[0, 10]], hiddenSeconds: 2 }), { eligibleWatched: 10, eligibleRanges: [[0, 10]], hiddenSeconds: 2 });
});

test('evidence: malformed numbers and ranges are refused', () => {
  const good = { eligibleWatchedSeconds: 10, eligibleRanges: [[0, 10]], hiddenSeconds: 0 };
  const cases = [
    { eligibleWatchedSeconds: '10' }, { eligibleWatchedSeconds: -1 }, { eligibleWatchedSeconds: NaN }, { eligibleWatchedSeconds: Infinity }, { eligibleWatchedSeconds: 43201 },
    { hiddenSeconds: '0' }, { hiddenSeconds: -1 }, { hiddenSeconds: null },
    { eligibleRanges: 'x' }, { eligibleRanges: [[5, 5]] }, { eligibleRanges: [[10, 0]] }, { eligibleRanges: [[-1, 5]] }, { eligibleRanges: [[0]] }, { eligibleRanges: [['a', 'b']] }, { eligibleRanges: null },
  ];
  for (const c of cases) assert.throws(() => evidence({ ...good, ...c }), { status: 400 }, JSON.stringify(c));
});

test('evidence: eligible time cannot exceed watch time, and eligible ranges must be part of the played ranges (seeking cannot invent coverage)', () => {
  assert.throws(() => evidence({ eligibleWatchedSeconds: 101, eligibleRanges: [[0, 50]], hiddenSeconds: 0 }), { status: 400 }); // more visible than total
  assert.throws(() => evidence({ eligibleWatchedSeconds: 20, eligibleRanges: [[0, 90]], hiddenSeconds: 0 }), { status: 400 }); // ranges longer than the eligible time
  assert.throws(() => evidence({ eligibleWatchedSeconds: 20, eligibleRanges: [[200, 210]], hiddenSeconds: 0 }), { status: 400 }); // a part that was never played
  assert.throws(() => evidence({ eligibleWatchedSeconds: 20, eligibleRanges: [[90, 130]], hiddenSeconds: 0 }), { status: 400 }); // sticks out of the played part
  assert.ok(evidence({ eligibleWatchedSeconds: 20, eligibleRanges: [[40, 60]], hiddenSeconds: 0 })); // a visible part inside a played part is fine
  assert.equal(covered([[0, 10]], [[0, 10]]), true);
  assert.equal(covered([[0, 10.5]], [[0, 10]]), true); // 1 s tolerance for rounding
  assert.equal(covered([[0, 12]], [[0, 10]]), false);
  assert.equal(covered([[5, 15]], [[0, 10], [12, 20]]), false); // spans a gap that was never played
});

test('limits: the attendance limits equal the lecture-progress limits (they must never drift apart)', () => {
  assert.equal(att.MAX_SECONDS, ls.MAX_SECONDS);
  assert.equal(att.MAX_PLAYBACK_RATE, ls.MAX_PLAYBACK_RATE);
  assert.equal(att.SLACK_SECONDS, ls.SLACK_SECONDS);
  assert.equal(att.BUDGET_SLACK_SECONDS, ls.BUDGET_SLACK_SECONDS);
  assert.equal(att.COVERAGE_MARGIN_SECONDS, ls.COVERAGE_MARGIN_SECONDS);
});

test('client features: only a well-formed list is accepted, and only "visibility_v1" makes a session visibility-aware', () => {
  assert.deepEqual(att.readClientFeatures({}), { visibilityAware: false });
  assert.deepEqual(att.readClientFeatures({ clientFeatures: null }), { visibilityAware: false });
  assert.deepEqual(att.readClientFeatures({ clientFeatures: [] }), { visibilityAware: false });
  assert.deepEqual(att.readClientFeatures({ clientFeatures: ['other'] }), { visibilityAware: false });
  assert.deepEqual(att.readClientFeatures({ clientFeatures: ['visibility_v1'] }), { visibilityAware: true });
  for (const bad of ['visibility_v1', 5, {}, [5], ['x'.repeat(41)], new Array(11).fill('a')]) {
    assert.throws(() => att.readClientFeatures({ clientFeatures: bad }), { status: 400 }, JSON.stringify(bad));
  }
});
