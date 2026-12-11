'use strict';

// Pure parts of watch-progress attendance (api/_lib/attendance.js): the reporting window, the denominator, the lecture-list hash,
// the transaction gate decision, the state shown to the student, and the E2 "no credit" switch. No database, no handler.
// There is no report endpoint yet; these functions fix the rules in advance. Nothing here is proof of presence.

const test = require('node:test');
const assert = require('node:assert/strict');
const att = require('../../api/_lib/attendance');

const NOW = Date.UTC(2026, 10, 20, 9, 0, 0);
const DAY = 86400000;
const ts = (ms) => ({ _seconds: Math.floor(ms / 1000), _nanoseconds: (ms % 1000) * 1e6 });
const iso = (ms) => new Date(ms).toISOString();

// ================= reporting window (Q6, 6a-A, 8c W1) =================

const goodWindow = { startDate: '2026-04-01T00:00:00+05:30', endDate: '2026-06-01T00:00:00+05:30', asOf: '2026-05-01T00:00:00Z' };

test('window: startDate, endDate and asOf are all required, with no defaults', () => {
  const ok = att.parseReportWindow(goodWindow, NOW);
  assert.equal(ok.ok, true);
  assert.equal(ok.startMs, Date.UTC(2026, 2, 31, 18, 30), '+05:30 offset is honoured');
  assert.equal(ok.endMs, Date.UTC(2026, 4, 31, 18, 30));
  assert.equal(ok.asOfMs, Date.UTC(2026, 4, 1));
  for (const field of ['startDate', 'endDate', 'asOf']) {
    for (const bad of [undefined, null, '']) {
      const r = att.parseReportWindow({ ...goodWindow, [field]: bad }, NOW);
      assert.equal(r.ok, false, `${field}=${bad}`);
      assert.deepEqual(r.errors.find((e) => e.field === field), { field, code: 'missing' });
    }
  }
  for (const input of [undefined, null, {}, 'x', 5, []]) assert.equal(att.parseReportWindow(input, NOW).ok, false);
});

test('window: invalid values are refused; a value without an explicit UTC offset is refused (no time zone is assumed)', () => {
  const invalid = ['2026-04-01', '2026-04-01T00:00:00', '2026-04-01 00:00:00Z', '2026-13-01T00:00:00Z', '2026-02-30T00:00:00Z', '2026-04-01T24:00:00Z',
    '2026-04-01T00:60:00Z', '2026-04-01T00:00:60Z', '2026-04-01T00:00:00+24:00', '2026-04-01T00:00:00+05:60', 'tomorrow', 12345, {}, [], '2026-04-01T00:00:00Z'.repeat(3)];
  for (const v of invalid) {
    const r = att.parseReportWindow({ ...goodWindow, startDate: v }, NOW);
    assert.equal(r.ok, false, String(v));
    assert.ok(r.errors.some((e) => e.field === 'startDate' && e.code === 'invalid'), String(v));
  }
  for (const v of ['2026-04-01T00:00Z', '2026-04-01T00:00:00Z', '2026-04-01T00:00:00.5Z', '2026-04-01T00:00:00.123+05:30', '2026-04-01T00:00:00-08:00']) {
    assert.equal(att.parseReportWindow({ ...goodWindow, startDate: v }, NOW).ok, true, v);
  }
  assert.equal(att.parseIsoWithOffset('2024-02-29T00:00:00Z'), Date.UTC(2024, 1, 29), 'a leap day is valid');
  assert.equal(att.parseIsoWithOffset('2026-02-29T00:00:00Z'), null);
});

test('window: end must be after start; asOf may not be in the future and must be after start', () => {
  let r = att.parseReportWindow({ ...goodWindow, endDate: goodWindow.startDate }, NOW);
  assert.deepEqual(r.errors, [{ field: 'endDate', code: 'end_not_after_start' }]);
  r = att.parseReportWindow({ ...goodWindow, endDate: '2026-03-01T00:00:00Z' }, NOW);
  assert.ok(r.errors.some((e) => e.code === 'end_not_after_start'));
  r = att.parseReportWindow({ ...goodWindow, asOf: iso(NOW + 1000) }, NOW);
  assert.deepEqual(r.errors, [{ field: 'asOf', code: 'as_of_in_future' }]);
  assert.equal(att.parseReportWindow({ ...goodWindow, asOf: iso(NOW) }, NOW).ok, true, 'asOf equal to now is allowed');
  r = att.parseReportWindow({ ...goodWindow, asOf: '2026-03-01T00:00:00Z' }, NOW);
  assert.deepEqual(r.errors, [{ field: 'asOf', code: 'as_of_before_start' }]);
});

test('window W1: the upper bound is min(endDate, asOf) in both directions', () => {
  const before = att.parseReportWindow({ ...goodWindow }, NOW); // asOf before endDate
  assert.equal(before.upperExclusiveMs, before.asOfMs + 1);
  const after = att.parseReportWindow({ ...goodWindow, asOf: '2026-07-01T00:00:00Z' }, NOW); // asOf after endDate
  assert.equal(after.upperExclusiveMs, after.endMs);
});

// ================= lecture-list hash (Q5, 5a-A) =================

test('hash: unique sorted ids as a canonical JSON array, SHA-256 hex (published vectors)', () => {
  assert.equal(att.lectureIdListSha256([]), '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945');
  assert.equal(att.lectureIdListSha256(['b', 'a', 'a']), '0473ef2dc0d324ab659d3580c1134e9d812035905c4781fdd6d529b0c6860e13');
  assert.equal(att.lectureIdListSha256(['b', 'B', 'a']), '756ec021cad39e23f770a62070784c36f95d72f3a6a73be7e37f6ea44e7b058f');
});

test('hash: order and duplicates do not change it; a different list does; null and undefined are the empty list', () => {
  assert.equal(att.lectureIdListSha256(['x', 'y', 'z']), att.lectureIdListSha256(['z', 'x', 'y', 'x']));
  assert.notEqual(att.lectureIdListSha256(['x', 'y']), att.lectureIdListSha256(['x', 'y', 'z']));
  assert.notEqual(att.lectureIdListSha256(['ab']), att.lectureIdListSha256(['a', 'b']), 'no separator trick');
  assert.equal(att.lectureIdListSha256(null), att.lectureIdListSha256([]));
  assert.equal(att.lectureIdListSha256(undefined), att.lectureIdListSha256([]));
});

// ================= denominator (Q7 YES, 8a R1, 8b S1, 8c W1) =================

const W = att.parseReportWindow({ startDate: iso(NOW - 30 * DAY), endDate: iso(NOW - 10 * DAY), asOf: iso(NOW - 5 * DAY) }, NOW);
const lec = (id, daysAgo, extra = {}) => ({ id, status: 'published', publishedAt: ts(NOW - daysAgo * DAY), duration: '10:00', ...extra });
const den = (lectures, records = []) => att.lecturesForDenominator(lectures, { window: W, records, nowMs: NOW });

test('denominator: lectures published inside the window, with a Duration, count; the start is inclusive and the end exclusive', () => {
  const r = den([lec('in1', 20), lec('in2', 11), lec('atStart', 30), lec('atEnd', 10), lec('tooOld', 31), lec('tooNew', 9)]);
  assert.deepEqual(r.ids, ['atStart', 'in1', 'in2']);
  assert.equal(r.denominator, 3);
  assert.equal(r.numerator, 0);
  assert.equal(r.percent, 0);
});

test('denominator W1: with asOf before endDate a lecture published after asOf is excluded even inside the window', () => {
  const r = den([lec('beforeAsOf', 6), lec('afterAsOfInsideWindow', 4.5)]);
  // endDate is 10 days ago, so both are after it; use a window whose end is later than asOf instead
  assert.deepEqual(r.ids, []);
  const W2 = att.parseReportWindow({ startDate: iso(NOW - 30 * DAY), endDate: iso(NOW - 1 * DAY), asOf: iso(NOW - 5 * DAY) }, NOW);
  const r2 = att.lecturesForDenominator([lec('beforeAsOf', 6), lec('afterAsOfInsideWindow', 3)], { window: W2, records: [], nowMs: NOW });
  assert.deepEqual(r2.ids, ['beforeAsOf']);
});

test('denominator: lectures without a publication time or without a valid Duration are listed as "cannot count yet", never filled in', () => {
  const r = den([
    lec('ok', 20),
    { id: 'legacy', status: 'published', duration: '10:00' },
    { id: 'numberMs', status: 'published', publishedAtMs: NOW - 20 * DAY, duration: '10:00' },
    lec('noDuration', 20, { duration: '' }),
    lec('badDuration', 20, { duration: 'abc' }),
  ]);
  assert.deepEqual(r.ids, ['ok']);
  assert.deepEqual(r.cannotCountYet, [
    { id: 'badDuration', reason: 'duration_not_configured' },
    { id: 'legacy', reason: 'publication_time_missing' },
    { id: 'noDuration', reason: 'duration_not_configured' },
    { id: 'numberMs', reason: 'publication_time_missing' },
  ]);
});

test('denominator S1: only lectures published NOW count; a draft or unpublished lecture is left out', () => {
  const r = den([lec('live', 20), lec('draft', 20, { status: 'draft' }), lec('gone', 20, { status: 'unpublished' })]);
  assert.deepEqual(r.ids, ['live']);
});

test('denominator: a lecture the student has a record for is always included, so the numerator never exceeds the denominator', () => {
  const lectures = [lec('inWindow', 20), lec('outside', 40), lec('withdrawn', 20, { status: 'unpublished' }), lec('legacy', 20, { publishedAt: undefined }), lec('noDuration', 20, { duration: '' })];
  const records = ['inWindow', 'outside', 'withdrawn', 'legacy', 'noDuration'].map((lectureId) => ({ lectureId, markedAtMs: NOW - 7 * DAY }));
  const r = den(lectures, records);
  assert.deepEqual(r.ids, ['inWindow', 'legacy', 'noDuration', 'outside', 'withdrawn']);
  assert.deepEqual(r.recordIncludedIds, ['legacy', 'noDuration', 'outside', 'withdrawn']);
  assert.equal(r.numerator, 5);
  assert.equal(r.denominator, 5);
  assert.equal(r.percent, 100);
  assert.ok(r.numerator <= r.denominator);
});

test('denominator R1: a record marked after asOf is not counted, and does not pull its lecture in', () => {
  const lectures = [lec('a', 20), lec('b', 40)];
  const r = den(lectures, [{ lectureId: 'a', markedAtMs: NOW - 5 * DAY + 1 }, { lectureId: 'b', markedAtMs: NOW - 5 * DAY + 1 }]);
  assert.deepEqual(r.ids, ['a'], 'a is in the window; b is outside it and its record is too late to include it');
  assert.equal(r.numerator, 0);
  const exact = den(lectures, [{ lectureId: 'a', markedAtMs: NOW - 5 * DAY }]);
  assert.equal(exact.numerator, 1, 'a record marked exactly at asOf counts');
});

test('denominator: an empty denominator has no percentage (never 0 or 100); the percentage is capped at 100 and never rounds up to it', () => {
  assert.equal(den([]).percent, null);
  assert.equal(den(null).percent, null);
  assert.equal(den([lec('outside', 40)]).percent, null);
  const many = Array.from({ length: 3 }, (_, i) => lec(`l${i}`, 20));
  assert.equal(den(many, [{ lectureId: 'l0', markedAtMs: NOW - 6 * DAY }, { lectureId: 'l1', markedAtMs: NOW - 6 * DAY }]).percent, 66, '2 of 3 is 66, not 67');
  assert.equal(den(many, many.map((l) => ({ lectureId: l.id, markedAtMs: NOW - 6 * DAY }))).percent, 100);
  const dup = den([lec('x', 20), lec('x', 20)], [{ lectureId: 'x', markedAtMs: NOW - 6 * DAY }, { lectureId: 'x', markedAtMs: NOW - 6 * DAY }]);
  assert.deepEqual([dup.denominator, dup.numerator, dup.percent], [1, 1, 100], 'duplicates cannot inflate either side');
});

test('denominator: each row carries the hash of exactly the ids it used, and malformed input is ignored', () => {
  const r = den([lec('b', 20), lec('a', 20), null, { id: 5 }, undefined]);
  assert.deepEqual(r.ids, ['a', 'b']);
  assert.equal(r.lectureIdListSha256, att.lectureIdListSha256(['a', 'b']));
  const bad = den([lec('a', 20)], [null, { lectureId: 5, markedAtMs: 1 }, { lectureId: 'a', markedAtMs: 'x' }, { lectureId: 'a' }]);
  assert.equal(bad.numerator, 0);
});

test('report header: prints every parameter and the notices; nothing is defaulted', () => {
  const h = att.buildReportHeader({ scope: { courseId: 'class-10' }, window: W, nowMs: NOW });
  assert.deepEqual([h.startDate, h.endDate, h.asOf], [iso(NOW - 30 * DAY), iso(NOW - 10 * DAY), iso(NOW - 5 * DAY)]);
  assert.deepEqual([h.ruleVersion, h.generatedAtMs, h.statusBasis, h.joinTimeVerified], [att.RULE_VERSION, NOW, 'generation_time', false]);
  assert.deepEqual(h.notices, [att.JOIN_TIME_NOTICE, att.STATUS_NOTICE]);
  assert.match(att.JOIN_TIME_NOTICE, /not verified/);
});

// ================= the gate (pure; D8) =================

const okLecture = { status: 'published', classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', duration: '10:00', publishedAt: ts(NOW - DAY) };
const okInputs = () => ({
  lecture: okLecture,
  parents: [{ status: 'published' }, { status: 'published' }, { status: 'published' }],
  course: { status: 'published', free: false },
  enrolledIds: ['b1'],
  batchDocs: [{ id: 'b1', status: 'published', classId: 'class-10', subjectIds: ['s1'] }],
  enrolledBatchIdsAtStart: ['b1'],
  nowMs: NOW,
});

test('gate: every condition must hold; the decision and its batch ids come only from the inputs', () => {
  assert.deepEqual(att.evaluateAttendanceGate(okInputs()), { ok: true, publishedAtMs: NOW - DAY, batchIds: ['b1'] });
  const reasons = (mutate) => { const i = okInputs(); mutate(i); return att.evaluateAttendanceGate(i); };
  assert.deepEqual(reasons((i) => { i.lecture = { ...okLecture, status: 'draft' }; }), { ok: false, reason: 'lecture_unavailable' });
  assert.deepEqual(reasons((i) => { i.lecture = null; }), { ok: false, reason: 'lecture_unavailable' });
  assert.deepEqual(reasons((i) => { i.parents[1] = { status: 'unpublished' }; }), { ok: false, reason: 'lecture_unavailable' });
  assert.deepEqual(reasons((i) => { i.parents[2] = null; }), { ok: false, reason: 'lecture_unavailable' });
  assert.deepEqual(reasons((i) => { i.parents = []; }), { ok: false, reason: 'lecture_unavailable' });
  assert.deepEqual(reasons((i) => { i.course = { status: 'published', free: true }; }), { ok: false, reason: 'course_not_paid' });
  assert.deepEqual(reasons((i) => { i.course = null; }), { ok: false, reason: 'course_not_paid' });
  assert.deepEqual(reasons((i) => { i.course = { status: 'draft', free: false }; }), { ok: false, reason: 'course_not_paid' });
  assert.deepEqual(reasons((i) => { i.course = { status: 'published' }; }), { ok: false, reason: 'course_not_paid' });
  assert.deepEqual(reasons((i) => { i.lecture = { ...okLecture, publishedAt: undefined }; }), { ok: false, reason: 'publication_time_missing' });
  assert.deepEqual(reasons((i) => { i.lecture = { ...okLecture, publishedAt: ts(NOW + 7 * DAY) }; }), { ok: false, reason: 'publication_time_out_of_range' });
  assert.deepEqual(reasons((i) => { i.enrolledIds = []; }), { ok: false, reason: 'not_enrolled' });
  assert.deepEqual(reasons((i) => { i.batchDocs = [null]; }), { ok: false, reason: 'not_enrolled' }, 'a batch that does not exist');
  assert.deepEqual(reasons((i) => { i.batchDocs[0].status = 'draft'; }), { ok: false, reason: 'not_enrolled' });
  assert.deepEqual(reasons((i) => { i.batchDocs[0].classId = 'class-9'; }), { ok: false, reason: 'not_enrolled' });
  assert.deepEqual(reasons((i) => { i.batchDocs[0].subjectIds = ['s9']; }), { ok: false, reason: 'not_enrolled' });
  assert.deepEqual(reasons((i) => { i.enrolledBatchIdsAtStart = []; }), { ok: false, reason: 'batch_changed' });
  assert.deepEqual(reasons((i) => { i.enrolledBatchIdsAtStart = undefined; }), { ok: false, reason: 'batch_changed' });
  assert.deepEqual(reasons((i) => { i.enrolledBatchIdsAtStart = ['other']; }), { ok: false, reason: 'batch_changed' });
});

test('gate: batch ids are the batches enrolled at start AND enrolled and published now, sorted; a batch joined later is not added', () => {
  const i = okInputs();
  i.enrolledIds = ['b9', 'b1', 'b5'];
  i.batchDocs = ['b9', 'b1', 'b5'].map((id) => ({ id, status: 'published', classId: 'class-10', subjectIds: ['s1'] }));
  i.enrolledBatchIdsAtStart = ['b1', 'b5', 'gone'];
  assert.deepEqual(att.evaluateAttendanceGate(i).batchIds, ['b1', 'b5']);
});

test('gate: it reads nothing and changes nothing (pure)', () => {
  const i = okInputs();
  const copy = JSON.stringify(i);
  att.evaluateAttendanceGate(i);
  assert.equal(JSON.stringify(i), copy);
});

// ================= state shown to the student =================

test('state: marked wins; otherwise the first applicable reason; pending until the line is reached; eligible carries the gate reason', () => {
  const base = { clientAware: true, eligibleSession: true, durationOk: true, publicationOk: true, complete: false };
  assert.deepEqual(att.attendanceState({ ...base, marked: true, clientAware: false }), { state: 'marked' });
  assert.deepEqual(att.attendanceState({ ...base, clientAware: false }), { state: 'unavailable', reason: 'client_not_supported' });
  assert.deepEqual(att.attendanceState({ ...base, lectureAvailable: false }), { state: 'unavailable', reason: 'lecture_unavailable' });
  assert.deepEqual(att.attendanceState({ ...base, eligibleSession: false }), { state: 'unavailable', reason: 'not_enrolled_at_start' });
  assert.deepEqual(att.attendanceState({ ...base, durationOk: false }), { state: 'unavailable', reason: 'duration_not_configured' });
  assert.deepEqual(att.attendanceState({ ...base, publicationOk: false }), { state: 'unavailable', reason: 'publication_time_missing' });
  assert.deepEqual(att.attendanceState(base), { state: 'pending' });
  assert.deepEqual(att.attendanceState({ ...base, complete: true, gateReason: 'not_enrolled' }), { state: 'eligible', reason: 'not_enrolled' });
  assert.deepEqual(att.attendanceState({ ...base, complete: true }), { state: 'eligible' });
  for (const s of ['unavailable', 'pending', 'eligible', 'marked']) assert.ok(att.STATES.includes(s));
});

// ================= E2: a session that did not start enrolled earns no credit =================

test('nextEligible with creditEligible=false validates and advances the SESSION counters but changes no eligible progress field', () => {
  const evidence = { eligibleWatched: 300, eligibleRanges: [[0, 300]], hiddenSeconds: 4 };
  const session = { startedAtMs: NOW - 400000, eligibleWatchedSeconds: 100, hiddenSecondsReported: 1 };
  const prev = { eligibleRanges: [[0, 50]], eligibleCoveredSeconds: 50, eligibleWatchedSecondsTotal: 50, lastEligibleCreditAtMs: NOW - 1000, eligibleRejections: 2 };
  const r = att.nextEligible({ prev, session, evidence, adminDuration: 600, t: NOW, creditEligible: false });
  assert.deepEqual(r.sessionFields, { eligibleWatchedSeconds: 300, hiddenSecondsReported: 4 });
  assert.deepEqual(r.progressFields, prev);
  assert.equal(r.complete, false);
  assert.equal(r.credited, false);
  const fresh = att.nextEligible({ prev: null, session, evidence, adminDuration: 600, t: NOW, creditEligible: false });
  assert.deepEqual(fresh.progressFields, {}, 'no eligible fields are created');
  assert.equal(att.nextEligible({ prev: null, session, evidence, adminDuration: 600, t: NOW }).credited, true, 'credit is the default');
});
