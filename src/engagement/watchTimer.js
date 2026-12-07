// Counts how long a lecture was actually played. Pure and clock-injected: callers pass the time
// (ms) and the player position (seconds) with every call, so it is the same in tests and in the browser.
//
// Rules
//  - Only time spent PLAYING counts; paused, buffering and ended time does not.
//  - A repeated "play" while already playing, or a repeated "pause" while not playing, changes nothing.
//  - Each interval is credited the smaller of (wall-clock time x playback rate) and how far the video
//    position really moved, so seeking forward, a stalled video or a rewind cannot add time.
//  - If the position jumped further than playing could explain (a seek), that interval counts for NOTHING: no time,
//    and no part of the video is recorded as watched.
//  - coverage() lists the parts of the video that were really played ([start, end] seconds, merged). The server
//    completes a lecture only when these cover 90% of it, so jumping to the end never completes anything.
//  - A gap longer than MAX_TICK_GAP_MS (a sleeping laptop, a frozen tab) is credited as at most that gap.

export const MAX_TICK_GAP_MS = 5000;
export const MIN_RATE = 0.25;
export const MAX_RATE = 2;

const SEEK_TOLERANCE_SECONDS = 2;
const MAX_RANGES_KEPT = 250;

const clampRate = (r) => (Number.isFinite(r) ? Math.min(MAX_RATE, Math.max(MIN_RATE, r)) : 1);

export function createWatchTimer() {
  let playing = false;
  let lastAt = 0;
  let lastPos = 0;
  let rate = 1;
  let watched = 0; // seconds
  let plays = 0;
  let ranges = []; // merged [start, end] seconds of video really played

  function cover(start, end) {
    if (!(end - start > 0.05)) return;
    const next = [];
    let s = start;
    let e = end;
    for (const r of ranges) {
      if (r[1] < s - 0.5 || r[0] > e + 0.5) next.push(r);
      else { s = Math.min(s, r[0]); e = Math.max(e, r[1]); }
    }
    next.push([s, e]);
    next.sort((a, b) => a[0] - b[0]);
    // Far too fragmented (a scrubbing pattern): stop recording new pieces rather than grow without limit.
    if (next.length <= MAX_RANGES_KEPT) ranges = next;
  }

  function credit(at, pos) {
    const wallMs = at - lastAt;
    if (wallMs > 0 && Number.isFinite(pos)) {
      const wallSeconds = (Math.min(wallMs, MAX_TICK_GAP_MS) / 1000) * rate;
      const moved = Math.max(0, pos - lastPos);
      if (moved <= wallSeconds + SEEK_TOLERANCE_SECONDS) {
        const credited = Math.min(wallSeconds, moved);
        watched += credited;
        cover(lastPos, lastPos + credited);
      } // else: a seek. Nothing is credited and nothing is marked as watched.
    }
    // A clock that went backwards credits nothing; the baseline still moves on.
    lastAt = at;
    if (Number.isFinite(pos)) lastPos = pos;
  }

  function pause(at, pos) {
    if (!playing) return;
    credit(at, pos);
    playing = false;
  }

  return {
    play(at, pos) {
      if (playing) return credit(at, pos);
      playing = true;
      plays += 1;
      lastAt = at;
      lastPos = Number.isFinite(pos) ? pos : 0;
      return undefined;
    },
    tick(at, pos) {
      if (playing) credit(at, pos);
    },
    pause,
    end: pause,
    setRate(at, pos, next) {
      if (playing) credit(at, pos);
      rate = clampRate(next);
    },
    isPlaying: () => playing,
    seconds: () => Math.round(watched * 10) / 10,
    position: () => lastPos,
    coverage: () => ranges.map((r) => [Math.round(r[0] * 10) / 10, Math.round(r[1] * 10) / 10]),
    plays: () => plays,
  };
}
