'use strict';

// Watch-progress attendance, Phase 1 (backend only). Specification: docs/ATTENDANCE_WATCH_PROGRESS.md.
//
// WHAT AN ATTENDANCE RECORD MEANS: the server recorded that this signed-in student's browser reported playing at least 90%
// of a published lecture of a paid course while the tab was visible, with timing the server found plausible. It is NOT proof
// of physical presence, attention or identity. Visibility and playback are reported by the browser, so a modified client
// can lie about them; the server can only refuse impossible combinations. No camera, face, biometric, IP or device data is
// used or stored here.
//
// This file is pure helpers: it reads nothing from the database. The caller reads every input inside the lecture-progress
// transaction in lectureSession.js, which is also the only place a record is written: there is no endpoint that marks attendance directly.
//
// OFF BY DEFAULT: nothing here has any effect unless the server environment value ATTENDANCE_WATCH_PROGRESS_ENABLED is
// exactly the text "true". Missing, empty or any other value means OFF.

const crypto = require('node:crypto');
const cov = require('./watchCoverage');
const { HttpError } = require('./errors');
const { candidateBatches } = require('./monitoring');

const ATTENDANCE_COLLECTION = 'attendanceRecords';
const ID_PREFIX = 'att1_';
const ID_VERSION_TAG = 'attendance-v1';
const DEFAULT_OCCURRENCE = 'default'; // Phase 1: one published lecture = one attendance unit
const RULE_VERSION = 1;
const METHOD = 'watch_progress_90';
const EVIDENCE_LEVEL = 'browser_reported';
const VISIBILITY_FEATURE = 'visibility_v1'; // a client that declares this reports time spent hidden and eligible (visible) playback
const FLAG_NAME = 'ATTENDANCE_WATCH_PROGRESS_ENABLED';

// The same limits the lecture-progress code applies (parity is tested in tests/api/attendanceEligibility.test.js).
const MAX_SECONDS = 12 * 60 * 60;
const MAX_PLAYBACK_RATE = 2;
const BUDGET_SLACK_SECONDS = cov.BUDGET_SLACK_SECONDS;
const COVERAGE_MARGIN_SECONDS = cov.COVERAGE_MARGIN_SECONDS;
const SLACK_SECONDS = 10;
const SUBSET_TOLERANCE_SECONDS = 1; // eligible ranges are rounded to 0.1 s on the way in; this absorbs that and merge gaps

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const bad = (message) => new HttpError(400, 'invalid_request', message);

// ---------- feature flag ----------

/** ON only for the exact text "true" (or a deps override of true in tests). Everything else, including a missing value, is OFF. */
function attendanceEnabled(deps = {}, env = process.env) {
  const raw = deps.attendanceEnabled !== undefined ? deps.attendanceEnabled : env[FLAG_NAME];
  return String(raw === undefined || raw === null ? '' : raw).trim() === 'true';
}

// ---------- deterministic id ----------

/**
 * att1_ + SHA-256 (hex) of JSON.stringify(["attendance-v1", uid, lectureId, occurrenceId]).
 * The JSON array quotes and escapes every element, so no separator trick can make two different inputs produce one id
 * (unlike a plain "uid_lectureId" join, where uid "a_b" + lecture "c" equals uid "a" + lecture "b_c").
 * Throws TypeError for a malformed identifier.
 */
function attendanceId(uid, lectureId, occurrenceId = DEFAULT_OCCURRENCE) {
  if (typeof uid !== 'string' || uid.length < 1 || uid.length > 128 || /[\u0000-\u001f\u007f]/.test(uid)) throw new TypeError('uid is not valid');
  if (typeof lectureId !== 'string' || !ID_RE.test(lectureId)) throw new TypeError('lectureId is not valid');
  if (typeof occurrenceId !== 'string' || !ID_RE.test(occurrenceId)) throw new TypeError('occurrenceId is not valid');
  const canonical = JSON.stringify([ID_VERSION_TAG, uid, lectureId, occurrenceId]);
  return ID_PREFIX + crypto.createHash('sha256').update(Buffer.from(canonical, 'utf8')).digest('hex');
}

// ---------- what the browser declares ----------

/** `start` body: does this client report visibility? Only read when the feature is ON; malformed input is a 400. */
function readClientFeatures(body) {
  const f = body && body.clientFeatures;
  if (f === undefined || f === null) return { visibilityAware: false };
  if (!Array.isArray(f) || f.length > 10 || f.some((x) => typeof x !== 'string' || x.length > 40)) throw bad('clientFeatures is not valid.');
  return { visibilityAware: f.includes(VISIBILITY_FEATURE) };
}

/** Every inner range must lie inside one outer range (both already merged), give or take `tol` seconds. */
function rangesWithin(inner, outer, tol = SUBSET_TOLERANCE_SECONDS) {
  return inner.every(([a, b]) => outer.some(([c, d]) => c - tol <= a && b <= d + tol));
}

/**
 * The visibility evidence of one save: eligibleWatchedSeconds (seconds played while the tab was VISIBLE, cumulative for
 * the session), eligibleRanges (the parts of the video played while visible) and hiddenSeconds (cumulative time hidden).
 * All three are sent together or not at all. Returns null when the body carries none of them (nothing new to credit).
 * Nothing here trusts a percentage or a "completed" flag: those fields are never read.
 */
function readEligibleEvidence(body, { watched, coveredIn }) {
  const keys = ['eligibleWatchedSeconds', 'eligibleRanges', 'hiddenSeconds'];
  const present = keys.filter((k) => body[k] !== undefined);
  if (present.length === 0) return null;
  if (present.length !== keys.length) throw bad('eligibleWatchedSeconds, eligibleRanges and hiddenSeconds must be sent together.');
  const num = (key) => {
    const v = body[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_SECONDS) throw bad(`${key} must be a number between 0 and ${MAX_SECONDS}.`);
    return Math.round(v * 10) / 10;
  };
  const eligibleWatched = num('eligibleWatchedSeconds');
  const hiddenSeconds = num('hiddenSeconds');
  const raw = Array.isArray(body.eligibleRanges) ? cov.readRanges(body.eligibleRanges, MAX_SECONDS) : null; // null or a non-list is refused, not read as "empty"
  if (raw === null) throw bad('eligibleRanges is not valid.');
  const eligibleRanges = cov.mergeRanges(raw);
  // Visible playback is a part of all playback: it can never exceed it.
  if (eligibleWatched > watched + 0.2) throw bad('eligibleWatchedSeconds is longer than the watch time.');
  if (cov.totalLength(eligibleRanges) > eligibleWatched + SLACK_SECONDS + eligibleRanges.length * 0.2) throw bad('eligibleRanges is longer than the eligible watch time.');
  // ...and the visible parts of the video must be parts the player really played (the validated coveredRanges).
  if (!rangesWithin(eligibleRanges, coveredIn)) throw bad('eligibleRanges must be part of coveredRanges.');
  return { eligibleWatched, eligibleRanges, hiddenSeconds };
}

// ---------- eligible watch time (Option A: separate from lecture progress) ----------

const ELIGIBLE_PROGRESS_FIELDS = ['eligibleRanges', 'eligibleCoveredSeconds', 'eligibleWatchedSecondsTotal', 'lastEligibleCreditAtMs', 'eligibleRejections', 'eligibleBudgetSeconds', 'eligibleBudgetClockMs'];

/** The eligible fields of an existing progress document, so a full rewrite of that document never loses them. */
function carryEligible(prev) {
  const out = {};
  if (prev) for (const k of ELIGIBLE_PROGRESS_FIELDS) if (prev[k] !== undefined) out[k] = prev[k];
  return out;
}

/**
 * Eligible coverage and eligible watch time, kept apart from the lecture-progress numbers (which are not changed by this).
 * Same principles as nextProgress: one shared time budget (2x real time, counted once across ALL of a student's sessions of the lecture,
 * plus a single fixed slack, never a slack per save); time the browser reports as hidden earns no budget;
 * coverage that outruns the budget is ignored and counted, not stored.
 *
 * `session.eligibleWatchedSeconds` / `session.hiddenSecondsReported` are what this session already reported; both only ever
 * grow, so a late older save cannot lower them.
 */
function nextEligible({ prev, session, evidence, adminDuration, t, creditEligible = true }) {
  const p = prev || {};
  const sessionEligible = Number(session.eligibleWatchedSeconds) || 0;
  const sessionHidden = Number(session.hiddenSecondsReported) || 0;
  const eligibleWatched = Math.max(sessionEligible, evidence.eligibleWatched);
  const hidden = Math.max(sessionHidden, evidence.hiddenSeconds);
  const watchedDelta = eligibleWatched - sessionEligible;
  const hiddenDelta = hidden - sessionHidden;
  if (!creditEligible) {
    // E2: a session that did not start enrolled. Its evidence was validated and its session counters advance (so it cannot be replayed
    // later), but nothing is credited: the eligible fields of the progress document stay exactly as they were.
    return {
      progressFields: carryEligible(prev),
      sessionFields: { eligibleWatchedSeconds: eligibleWatched, hiddenSecondsReported: hidden },
      complete: false,
      percent: null,
      covered: 0,
      total: 0,
      ranges: [],
      duration: adminDuration || 0,
      credited: false,
    };
  }

  const used = Math.max(0, Number(p.eligibleWatchedSecondsTotal) || 0);
  const budget = cov.accrueBudget({
    stored: { seconds: p.eligibleBudgetSeconds, clockMs: p.eligibleBudgetClockMs },
    legacy: { usedSeconds: used, lastCreditAtMs: p.lastEligibleCreditAtMs },
    startedAtMs: session.startedAtMs,
    t,
    rate: MAX_PLAYBACK_RATE,
    hiddenSeconds: hiddenDelta, // time the browser says the page was hidden earns nothing
  });
  const remaining = cov.budgetRemaining(budget.seconds, used);

  const prevRanges = cov.fromStored(p.eligibleRanges); // throws StoredRangesError on a damaged list: nothing is computed or written from it
  const merged = cov.mergeRanges([...prevRanges, ...evidence.eligibleRanges]);
  const growth = cov.totalLength(merged) - cov.totalLength(prevRanges);
  const credit = Math.min(Math.max(0, watchedDelta), remaining);
  const total = Math.min(MAX_SECONDS * 20, Math.round((used + credit) * 10) / 10);
  const coverageOk = merged.length <= cov.MAX_STORED_RANGES
    && cov.coverageAllowed({ growth, remaining, mergedLength: cov.totalLength(merged), mergedCount: merged.length, watchedTotal: total });
  const ranges = coverageOk ? merged : prevRanges;
  const duration = adminDuration || 0;
  const covered = duration > 0 ? cov.totalLength(cov.clipRanges(ranges, duration)) : 0;

  return {
    progressFields: {
      eligibleRanges: cov.toStored(ranges), // stored as [{ s, e }]
      eligibleCoveredSeconds: covered,
      eligibleWatchedSecondsTotal: total,
      lastEligibleCreditAtMs: t,
      eligibleBudgetSeconds: budget.seconds, // server-only shared time budget (see watchCoverage.accrueBudget)
      eligibleBudgetClockMs: budget.clockMs,
      eligibleRejections: (p.eligibleRejections || 0) + (coverageOk ? 0 : 1),
    },
    sessionFields: { eligibleWatchedSeconds: eligibleWatched, hiddenSecondsReported: hidden },
    credited: true,
    // The server's own decision, with the same function and the same 90% as lecture progress. Never a client flag.
    complete: duration > 0 && cov.isComplete(covered, total, duration),
    percent: duration > 0 ? cov.percentOf(covered, duration) : null,
    covered,
    total,
    ranges,
    duration,
  };
}

// ---------- publication time (stable denominator basis) ----------

const MIN_PUBLISHED_AT_MS = Date.UTC(2020, 0, 1); // rejects 0, 1, and a value in SECONDS (about 1.7e9) mistaken for milliseconds
const FUTURE_SKEW_MS = 5 * 60 * 1000;

/**
 * Milliseconds of a Firestore Timestamp: the Admin SDK Timestamp (an object with toMillis()) or its serialised form
 * { _seconds, _nanoseconds } (what a test double or a JSON copy of a Timestamp looks like). Anything else, including a plain
 * number, a string or a map with other key names, is NOT a Timestamp and returns null.
 */
function timestampMs(v) {
  if (!v || typeof v !== 'object') return null;
  if (typeof v.toMillis === 'function') {
    const ms = v.toMillis();
    return Number.isSafeInteger(ms) ? ms : null;
  }
  const s = v._seconds;
  const n = v._nanoseconds;
  if (Number.isSafeInteger(s) && Number.isSafeInteger(n) && n >= 0 && n < 1e9) return s * 1000 + Math.floor(n / 1e6);
  return null;
}

/**
 * `lecture.publishedAt` must be a Firestore Timestamp written by the server clock (firestore.rules enforces request.time),
 * not before 2020 and not in the future. Missing, null, a number, a string or anything else is NOT established: nothing is
 * guessed, no date is invented for old lectures (legacy lectures stay unstamped), and such a lecture cannot produce
 * attendance or count in a denominator. A numeric `publishedAtMs` is never read: there is one source of truth.
 */
function publicationBasis(lecture, nowMs) {
  const v = lecture ? lecture.publishedAt : undefined;
  if (v === undefined || v === null) return { ok: false, reason: 'publication_time_missing' };
  const ms = timestampMs(v);
  if (ms === null) return { ok: false, reason: 'publication_time_malformed' };
  if (ms < MIN_PUBLISHED_AT_MS || ms > nowMs + FUTURE_SKEW_MS) return { ok: false, reason: 'publication_time_out_of_range' };
  return { ok: true, publishedAtMs: ms };
}

// ---------- the gate: a PURE decision on data the caller read inside the transaction ----------

const isPublished = (d) => !!(d && d.status === 'published');

/**
 * Decides whether a completed eligible viewing may become an attendance record. Pure: it reads nothing. The caller reads
 * every input INSIDE the same transaction as the write, so a retried transaction decides again from fresh data.
 *
 *   lecture               the current lecture document (data) or null
 *   parents               the current subject, chapter and topic documents (data or null)
 *   course                the current course document (data) or null; a missing or unpublished course counts as free
 *   enrolledIds           ids in users/{uid}/enrollments now
 *   batchDocs             the batch documents of those ids ({ id, ...data } or null when the document does not exist)
 *   enrolledBatchIdsAtStart  the matching batches the student was enrolled in when this session started (E2)
 *
 * Enrolment is self-service, so "enrolled" means "the student says they joined"; this is documented, not hidden.
 */
function evaluateAttendanceGate({ lecture, parents, course, enrolledIds, batchDocs, enrolledBatchIdsAtStart, nowMs }) {
  if (!isPublished(lecture) || !Array.isArray(parents) || parents.length !== 3 || !parents.every(isPublished)) return { ok: false, reason: 'lecture_unavailable' };
  if (!isPublished(course) || course.free !== false) return { ok: false, reason: 'course_not_paid' };
  const pub = publicationBasis(lecture, nowMs);
  if (!pub.ok) return { ok: false, reason: pub.reason };
  const all = (batchDocs || []).filter(Boolean);
  const now = candidateBatches({ batches: all, classId: lecture.classId, subjectId: lecture.subjectId, enrolledIds }).map((b) => b.id);
  if (now.length === 0) return { ok: false, reason: 'not_enrolled' };
  const atStart = new Set(Array.isArray(enrolledBatchIdsAtStart) ? enrolledBatchIdsAtStart : []);
  const both = now.filter((id) => atStart.has(id)).sort();
  if (both.length === 0) return { ok: false, reason: 'batch_changed' };
  return { ok: true, publishedAtMs: pub.publishedAtMs, batchIds: both };
}

// ---------- attendance state shown to the student (the server decides; the client only displays it) ----------

const STATES = ['unavailable', 'pending', 'eligible', 'marked'];

/**
 * unavailable (with a short fixed reason): nothing can be marked for this viewing.
 * pending: an attendance-eligible session is running and the eligible watch time is below the line.
 * eligible: the server's eligible time and coverage reached the line but no record exists (the gate refused; the reason says why).
 * marked: the record exists.
 * A network failure is never turned into pending, eligible or marked: the browser keeps the last state it was told, or none.
 */
function attendanceState({ marked, clientAware, lectureAvailable = true, eligibleSession, durationOk, publicationOk = true, complete, gateReason }) {
  if (marked) return { state: 'marked' };
  if (!clientAware) return { state: 'unavailable', reason: 'client_not_supported' };
  if (!lectureAvailable) return { state: 'unavailable', reason: 'lecture_unavailable' };
  if (!eligibleSession) return { state: 'unavailable', reason: 'not_enrolled_at_start' };
  if (!durationOk) return { state: 'unavailable', reason: 'duration_not_configured' };
  if (!publicationOk) return { state: 'unavailable', reason: 'publication_time_missing' };
  if (complete) return gateReason ? { state: 'eligible', reason: gateReason } : { state: 'eligible' };
  return { state: 'pending' };
}

// ---------- reports: window, denominator and the lecture-list hash (pure; no endpoint yet) ----------

const JOIN_TIME_NOTICE = 'Join time is not verified; lectures published before the student joined are counted.';
const STATUS_NOTICE = 'Publication status is the status at the time this report was generated.';

const DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * ISO 8601 date-time WITH an explicit UTC offset (Z or +hh:mm), for example 2026-04-01T00:00:00+05:30. A value without an
 * offset is refused: no time zone is ever assumed. Returns milliseconds since the epoch or null.
 */
function parseIsoWithOffset(v) {
  if (typeof v !== 'string' || v.length > 40) return null;
  const m = DATE_TIME_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  const s = m[6] === undefined ? 0 : Number(m[6]);
  const msPart = m[7] === undefined ? 0 : Number(m[7].padEnd(3, '0'));
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || s > 59) return null;
  let offsetMin = 0;
  if (m[8] !== 'Z') {
    const sign = m[8][0] === '-' ? -1 : 1;
    const oh = Number(m[8].slice(1, 3));
    const om = Number(m[8].slice(4, 6));
    if (oh > 23 || om > 59) return null;
    offsetMin = sign * (oh * 60 + om);
  }
  return Date.UTC(y, mo - 1, d, h, mi, s, msPart) - offsetMin * 60000;
}

/**
 * The reporting window of one report. startDate, endDate and asOf are ALL required, with no default: a missing or invalid
 * value is refused. The start is inclusive and the end exclusive. W1: lectures count from startDate up to min(endDate, asOf),
 * so a term still in progress can be reported (asOf before endDate) and so can late completions (asOf after endDate).
 */
function parseReportWindow(input, nowMs) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const read = (field) => {
    if (src[field] === undefined || src[field] === null || src[field] === '') { errors.push({ field, code: 'missing' }); return null; }
    const ms = parseIsoWithOffset(src[field]);
    if (ms === null) { errors.push({ field, code: 'invalid' }); return null; }
    return ms;
  };
  const startMs = read('startDate');
  const endMs = read('endDate');
  const asOfMs = read('asOf');
  if (startMs !== null && endMs !== null && !(startMs < endMs)) errors.push({ field: 'endDate', code: 'end_not_after_start' });
  if (asOfMs !== null && asOfMs > nowMs) errors.push({ field: 'asOf', code: 'as_of_in_future' });
  if (startMs !== null && asOfMs !== null && !(asOfMs > startMs)) errors.push({ field: 'asOf', code: 'as_of_before_start' });
  if (errors.length) return { ok: false, errors };
  return { ok: true, startDate: src.startDate, endDate: src.endDate, asOf: src.asOf, startMs, endMs, asOfMs, upperExclusiveMs: Math.min(endMs, asOfMs + 1) };
}

/**
 * SHA-256 (lowercase hex) of the lecture ids used by a report: unique, sorted ascending by UTF-16 code-unit order,
 * serialised as a canonical JSON array (no spaces), UTF-8. An empty list hashes the text "[]".
 * Test vectors: [] -> 4f53cda1...b945; ["b","a","a"] -> 0473ef2d...0e13; ["b","B","a"] -> 756ec021...058f.
 */
function lectureIdListSha256(ids) {
  const list = [...new Set((ids || []).map(String))].sort();
  return crypto.createHash('sha256').update(Buffer.from(JSON.stringify(list), 'utf8')).digest('hex');
}

/**
 * One student's denominator and percentage for one report (5a-A: one hash per student row).
 *   lectures  the lectures in scope for this student, already narrowed by the caller to the course (and batch) the student is
 *             enrolled in through a published batch that covers the lecture's subject: { id, status, publishedAt, duration }
 *   records   the student's attendance records: { lectureId, markedAtMs }
 * Rules: a lecture counts when its status is published NOW (S1), its publishedAt is a real server timestamp inside
 * [startDate, min(endDate, asOf)] (W1), and it has a valid Duration; lectures without a Duration or publication time are
 * listed as "cannot count yet", never filled in. A lecture the student has a record for (markedAtMs <= asOf, R1) is always
 * included, so the numerator can never exceed the denominator. An empty denominator has NO percentage (null), never 0 or 100.
 * Q7: lectures published before the student joined still count; the report says join time is not verified.
 */
function lecturesForDenominator(lectures, { window, records, nowMs }) {
  const marked = new Map();
  for (const r of records || []) {
    if (r && typeof r.lectureId === 'string' && Number.isFinite(r.markedAtMs) && r.markedAtMs <= window.asOfMs) marked.set(r.lectureId, r.markedAtMs);
  }
  const included = new Map();
  const cannotCountYet = [];
  for (const l of lectures || []) {
    if (!l || typeof l.id !== 'string') continue;
    // First: does the lecture qualify on its own (published now, real publication time inside the window, valid Duration)?
    let qualifies = false;
    let cannot = null;
    if (isPublished(l)) {
      const pub = publicationBasis(l, nowMs);
      if (!pub.ok) cannot = pub.reason;
      else if (pub.publishedAtMs >= window.startMs && pub.publishedAtMs < window.upperExclusiveMs) {
        if (cov.parseDurationText(l.duration)) qualifies = true;
        else cannot = 'duration_not_configured';
      }
    }
    // Then: a lecture the student has a record for is included whatever else is true of it.
    if (qualifies) included.set(l.id, 'window');
    else if (marked.has(l.id)) included.set(l.id, 'record');
    else if (cannot) cannotCountYet.push({ id: l.id, reason: cannot });
  }
  const ids = [...included.keys()].sort();
  const numerator = ids.filter((id) => marked.has(id)).length;
  const denominator = ids.length;
  return {
    ids,
    lectureCount: denominator,
    lectureIdListSha256: lectureIdListSha256(ids),
    recordIncludedIds: ids.filter((id) => included.get(id) === 'record'),
    numerator,
    denominator,
    percent: denominator === 0 ? null : Math.min(100, Math.floor((numerator * 100) / denominator)),
    cannotCountYet: cannotCountYet.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
}

/** The parameters every report prints. Nothing here is defaulted: the window must already be valid. */
function buildReportHeader({ scope, window, nowMs }) {
  return {
    scope: scope || null,
    startDate: window.startDate,
    endDate: window.endDate,
    asOf: window.asOf,
    ruleVersion: RULE_VERSION,
    generatedAtMs: nowMs,
    statusBasis: 'generation_time',
    joinTimeVerified: false,
    notices: [JOIN_TIME_NOTICE, STATUS_NOTICE],
  };
}

// ---------- the record ----------

/** Only what is needed to audit the decision. No names, emails, IP addresses, device data, images or camera data. */
function buildAttendanceRecord({ uid, session, sessionId, gate, eligible, t }) {
  return {
    uid, // from the verified token
    lectureId: session.lectureId,
    occurrenceId: DEFAULT_OCCURRENCE,
    courseId: session.courseId,
    batchIds: gate.batchIds,
    status: 'present',
    method: METHOD,
    ruleVersion: RULE_VERSION,
    evidenceLevel: EVIDENCE_LEVEL,
    percentAtMark: eligible.percent,
    eligibleRanges: cov.toStored(eligible.ranges), // stored as [{ s, e }]
    eligibleCoveredSeconds: eligible.covered,
    eligibleWatchedSecondsTotal: eligible.total,
    durationSeconds: eligible.duration,
    publishedAtMs: gate.publishedAtMs,
    completingSessionId: sessionId,
    completedAtMs: t,
    markedAtMs: t,
  };
}

module.exports = {
  ATTENDANCE_COLLECTION,
  ID_PREFIX,
  DEFAULT_OCCURRENCE,
  RULE_VERSION,
  METHOD,
  EVIDENCE_LEVEL,
  VISIBILITY_FEATURE,
  FLAG_NAME,
  MAX_SECONDS,
  MAX_PLAYBACK_RATE,
  BUDGET_SLACK_SECONDS,
  COVERAGE_MARGIN_SECONDS,
  SLACK_SECONDS,
  attendanceEnabled,
  attendanceId,
  readClientFeatures,
  readEligibleEvidence,
  rangesWithin,
  carryEligible,
  nextEligible,
  timestampMs,
  publicationBasis,
  evaluateAttendanceGate,
  attendanceState,
  STATES,
  parseIsoWithOffset,
  parseReportWindow,
  lectureIdListSha256,
  lecturesForDenominator,
  buildReportHeader,
  JOIN_TIME_NOTICE,
  STATUS_NOTICE,
  buildAttendanceRecord,
};
