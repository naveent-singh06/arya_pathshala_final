'use strict';

// Pure helpers for "how much of a lecture was really played".
// A range is [startSecond, endSecond] of VIDEO time that the player actually played through (never a seek).
// Completion needs the UNION of these ranges to cover COMPLETE_FRACTION of the duration, so jumping to the
// end of a video, or replaying the same minute ten times, cannot complete a lecture.

const COMPLETE_FRACTION = 0.9;
const MAX_RANGES = 300; // accepted per request
const MAX_STORED_RANGES = 400; // after merging, stored per student and lecture

const round1 = (n) => Math.round(n * 10) / 10;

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

module.exports = { MAX_DURATION_SECONDS, COMPLETE_FRACTION, MAX_RANGES, MAX_STORED_RANGES, mergeRanges, totalLength, readRanges, clipRanges, parseDurationText, percentOf, isComplete };
