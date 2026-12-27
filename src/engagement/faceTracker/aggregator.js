import { STATE } from './attention';

// Adds up TIME, never percentages. The browser reports milliseconds per state; the server validates them against its
// own clock and works out every percentage itself. Only counters and coarse presence intervals exist here: no images,
// no landmarks, no embeddings.

export const MAX_GAP_MS = 2000; // a sampling gap longer than this is counted as an interruption, not as a state
export const MAX_INTERVALS = 200;

const EMPTY = () => ({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0 });
const KEY = { [STATE.FACING]: 'facingMs', [STATE.AWAY]: 'awayMs', [STATE.NO_FACE]: 'noFaceMs', [STATE.LOW]: 'lowConfidenceMs', [STATE.MULTI]: 'multiFaceMs' };

export function createAggregator({ startMs }) {
  const c = EMPTY();
  const intervals = [];
  let last = startMs;
  let playing = false;
  let studentPaused = false;
  let hidden = false;
  let cameraOk = true;
  let state = STATE.LOW; // the believed state between samples
  let open = null; // { s, k } the presence interval being built

  const present = (st) => st !== STATE.NO_FACE;
  const sec = (ms) => Math.max(0, Math.round((ms - startMs) / 1000));

  function closeInterval(t) {
    if (!open) return;
    const e = sec(t);
    if (e > open.s && intervals.length < MAX_INTERVALS) {
      const prev = intervals[intervals.length - 1];
      if (prev && prev.k === open.k && prev.e === open.s) prev.e = e;
      else intervals.push({ s: open.s, e, k: open.k });
    }
    open = null;
  }

  // Attributes the time since the last event to the bucket that was in force during it.
  function advance(t) {
    const dt = Math.max(0, t - last);
    last = t;
    if (dt === 0 || !playing) return; // time while the video is not playing is not tracked at all
    if (studentPaused || hidden) c.pausedMs += dt;
    else if (!cameraOk) c.interruptedMs += dt;
    else {
      const counted = Math.min(dt, MAX_GAP_MS);
      c[KEY[state]] += counted;
      if (dt > counted) c.interruptedMs += dt - counted; // sampling stalled (busy or throttled tab)
    }
  }

  const sampling = () => playing && !studentPaused && !hidden && cameraOk;

  return {
    /** A believed state at time t (call after the smoother). */
    sample(next, t) {
      advance(t);
      if (!sampling()) {
        state = next;
        return;
      }
      const k = present(next) ? 'p' : 'a';
      if (!open) open = { s: sec(t), k };
      else if (open.k !== k) {
        closeInterval(t);
        open = { s: sec(t), k };
      }
      state = next;
    },
    setPlaying(v, t) {
      advance(t);
      if (playing && !v) closeInterval(t);
      playing = !!v;
    },
    setStudentPaused(v, t) {
      advance(t);
      if (v && open) closeInterval(t);
      studentPaused = !!v;
    },
    setHidden(v, t) {
      advance(t);
      if (v && open) closeInterval(t);
      hidden = !!v;
    },
    setCameraOk(v, t) {
      advance(t);
      if (!v && cameraOk) {
        c.interruptions += 1;
        closeInterval(t);
      }
      cameraOk = !!v;
    },
    /** Cumulative counters and presence intervals up to time t. Safe to call repeatedly. */
    snapshot(t) {
      advance(t);
      const copyOpen = open && open.s < sec(t) ? { s: open.s, e: sec(t), k: open.k } : null;
      let list = intervals.map((x) => ({ ...x }));
      if (copyOpen && list.length < MAX_INTERVALS) {
        const prev = list[list.length - 1];
        if (prev && prev.k === copyOpen.k && prev.e === copyOpen.s) prev.e = copyOpen.e;
        else list.push(copyOpen);
      }
      return { counters: { ...c }, intervals: list };
    },
    isSampling: sampling,
    state: () => state,
  };
}
