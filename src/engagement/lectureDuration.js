// Browser copy of api/_lib/watchCoverage.js parseDurationText (tests/api/durationParity.test.js keeps them identical).
// A lecture's "Duration" must be mm:ss or h:mm:ss. The SERVER uses only this admin-entered value to decide when a
// lecture is completed; the length the YouTube player reports in the browser is never trusted for that.

export const MAX_DURATION_SECONDS = 12 * 60 * 60;

export function parseDurationText(text) {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(':');
  if (parts.length < 2 || parts.length > 3 || !parts.every((x) => /^\d+$/.test(x))) return null;
  const nums = parts.map(Number);
  const [first, ...rest] = nums;
  if (parts.slice(1).some((x) => x.length !== 2) || rest.some((n) => n > 59)) return null;
  if (parts.length === 3 && parts[0].length > 2) return null;
  if (parts.length === 2 && parts[0].length > 3) return null;
  const secs = parts.length === 3 ? first * 3600 + rest[0] * 60 + rest[1] : first * 60 + rest[0];
  return secs >= 10 && secs <= MAX_DURATION_SECONDS ? secs : null;
}
