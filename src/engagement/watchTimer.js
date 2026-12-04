// Counts how long a lecture was actually played. Pure and clock-injected: callers pass the time
// (ms) and the player position (seconds) with every call, so it is the same in tests and in the browser.
//
// Rules
//  - Only time spent PLAYING counts; paused, buffering and ended time does not.
//  - A repeated "play" while already playing, or a repeated "pause" while not playing, changes nothing.
//  - Each interval is credited the smaller of (wall-clock time x playback rate) and how far the video
//    position really moved, so seeking forward, a stalled video or a rewind cannot add time.
//  - A gap longer than MAX_TICK_GAP_MS (a sleeping laptop, a frozen tab) is credited as at most that gap.

export const MAX_TICK_GAP_MS = 5000;
export const MIN_RATE = 0.25;
export const MAX_RATE = 2;

const clampRate = (r) => (Number.isFinite(r) ? Math.min(MAX_RATE, Math.max(MIN_RATE, r)) : 1);

export function createWatchTimer() {
  let playing = false;
  let lastAt = 0;
  let lastPos = 0;
  let rate = 1;
  let watched = 0; // seconds
  let plays = 0;

  function credit(at, pos) {
    const wallMs = at - lastAt;
    if (wallMs > 0 && Number.isFinite(pos)) {
      const wallSeconds = (Math.min(wallMs, MAX_TICK_GAP_MS) / 1000) * rate;
      const moved = Math.max(0, pos - lastPos);
      watched += Math.min(wallSeconds, moved);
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
    plays: () => plays,
  };
}
