'use strict';

// Pure helpers for "how much of a lecture was really played".
// A range is [startSecond, endSecond] of VIDEO time that the player actually played through (never a seek).
// Completion needs the UNION of these ranges to cover COMPLETE_FRACTION of the duration, so jumping to the
// end of a video, or replaying the same minute ten times, cannot complete a lecture.

const COMPLETE_FRACTION = 0.9;
const MAX_RANGES = 300; // accepted per request
const MAX_STORED_RANGES = 400; // after merging, stored per student and lecture

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Stored ranges that cannot be trusted (not a list, a bad entry, a mix of shapes, or more than MAX_STORED_RANGES). Raised instead of
 * guessing: a coverage worked out from a damaged or cut-down list would be wrong, so the caller stops before anything is written.
 * `code` is what the handler logs (never the message, which could carry ids).
 */
class StoredRangesError extends Error {
  constructor(reason) {
    super('Stored watch ranges are not valid.');
    this.name = 'StoredRangesError';
    this.code = 'stored_ranges_invalid';
    this.reason = reason;
  }
}

/** Sorts and merges overlapping or touching ranges. Input must already be validated. */
function mergeRanges(ranges) {
  const sorted = ranges.map((r) => [r[0], r[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + 0.5) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

const totalLength = (ranges) => round1(ranges.reduce((sum, r) => sum + (r[1] - r[0]), 0));

/** Returns a clean list of [start, end] pairs, or null if the input is not valid. */
function readRanges(value, maxSeconds) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_RANGES) return null;
  const out = [];
  for (const r of value) {
    if (!Array.isArray(r) || r.length !== 2) return null;
    const [s, e] = r;
    if (typeof s !== 'number' || typeof e !== 'number' || !Number.isFinite(s) || !Number.isFinite(e)) return null;
    if (s < 0 || e <= s || e > maxSeconds) return null;
    out.push([round1(s), round1(e)]);
  }
  return out;
}

const validPair = (s, e) => typeof s === 'number' && typeof e === 'number' && Number.isFinite(s) && Number.isFinite(e) && s >= 0 && e > s;

/**
 * Firestore cannot hold an array directly inside an array, so ranges are STORED as a list of maps [{ s, e }] (start and end second of
 * video). Everything else in the server works on [start, end] pairs; this converts on the way out. Never truncates: more than
 * MAX_STORED_RANGES, or any pair that is not a valid range, raises StoredRangesError.
 */
function toStored(ranges) {
  if (!Array.isArray(ranges)) throw new StoredRangesError('not_a_list');
  if (ranges.length > MAX_STORED_RANGES) throw new StoredRangesError('too_many');
  return ranges.map((r) => {
    if (!Array.isArray(r) || r.length !== 2 || !validPair(r[0], r[1])) throw new StoredRangesError('bad_entry');
    return { s: r[0], e: r[1] };
  });
}

/**
 * Reads stored ranges back as [start, end] pairs. Accepts the stored form [{ s, e }] and the older pair form [[s, e]] (which real
 * Firestore never held, but a copy or a test double might). Absent (undefined or null) means "no ranges yet" and is []. Anything
 * else that is not entirely valid, and a list longer than MAX_STORED_RANGES, raises StoredRangesError: nothing is dropped,
 * repaired or cut, so a wrong coverage can never be calculated from a partly read list. A list that mixes the two shapes is refused too.
 */
function fromStored(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new StoredRangesError('not_a_list');
  if (value.length > MAX_STORED_RANGES) throw new StoredRangesError('too_many');
  let maps = 0;
  let pairs = 0;
  const out = value.map((r) => {
    if (Array.isArray(r)) {
      if (r.length !== 2 || !validPair(r[0], r[1])) throw new StoredRangesError('bad_entry');
      pairs += 1;
      return [r[0], r[1]];
    }
    if (r !== null && typeof r === 'object') {
      const keys = Object.keys(r);
      if (keys.length !== 2 || !keys.includes('s') || !keys.includes('e') || !validPair(r.s, r.e)) throw new StoredRangesError('bad_entry');
      maps += 1;
      return [r.s, r.e];
    }
    throw new StoredRangesError('bad_entry');
  });
  if (maps > 0 && pairs > 0) throw new StoredRangesError('mixed_shapes');
  return out;
}

/** Cuts every range to [0, limit]. */
const clipRanges = (ranges, limit) => ranges.filter((r) => r[0] < limit).map((r) => [r[0], Math.min(r[1], limit)]);

const MAX_DURATION_SECONDS = 12 * 60 * 60;

/**
 * The ONLY accepted lecture length: the admin's "Duration" text, "mm:ss" (24:30, 105:00) or "h:mm:ss" (1:45:00).
 * Seconds and, with hours, minutes must be below 60; the result must be between 10 seconds and 12 hours.
 * Anything else (empty, words, "99:99", "0:05", a number) is NOT a valid duration and completion stays unavailable.
 * (src/engagement/lectureDuration.js is the browser copy used by the Admin form; a test keeps them identical.)
 */
function parseDurationText(text) {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(':');
  if (parts.length < 2 || parts.length > 3 || !parts.every((x) => /^\d+$/.test(x))) return null;
  const nums = parts.map(Number);
  const [first, ...rest] = nums;
  if (parts.slice(1).some((x) => x.length !== 2) || rest.some((n) => n > 59)) return null;
  if (parts.length === 3 && (parts[0].length > 2)) return null;
  if (parts.length === 2 && parts[0].length > 3) return null;
  const secs = parts.length === 3 ? first * 3600 + rest[0] * 60 + rest[1] : first * 60 + rest[0];
  return secs >= 10 && secs <= MAX_DURATION_SECONDS ? secs : null;
}

function percentOf(coveredSeconds, durationSeconds) {
  if (!(durationSeconds > 0)) return 0;
  return Math.min(100, Math.round((coveredSeconds / durationSeconds) * 1000) / 10);
}

const isComplete = (coveredSeconds, watchedTotal, durationSeconds) =>
  durationSeconds > 0 && coveredSeconds >= COMPLETE_FRACTION * durationSeconds && watchedTotal >= COMPLETE_FRACTION * durationSeconds;

module.exports = { MAX_DURATION_SECONDS, COMPLETE_FRACTION, MAX_RANGES, MAX_STORED_RANGES, StoredRangesError, mergeRanges, totalLength, readRanges, toStored, fromStored, clipRanges, parseDurationText, percentOf, isComplete };
