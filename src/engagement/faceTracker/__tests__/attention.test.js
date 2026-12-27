import { STATE, classifySample, createSmoother, headPoseFromMatrix, eyeAwayScore, THRESHOLDS } from '../attention';
import { createAggregator, MAX_GAP_MS, MAX_INTERVALS } from '../aggregator';

const good = (o = {}) => ({ faceCount: 1, yaw: 0, pitch: 0, eyeAway: 0.05, faceSize: 0.3, brightness: 120, inFrame: true, ...o });

test('facing, away, no face and low confidence are told apart conservatively', () => {
  expect(classifySample(good())).toBe(STATE.FACING);
  expect(classifySample(good({ yaw: 60 }))).toBe(STATE.AWAY); // strong head turn
  expect(classifySample(good({ yaw: 38, eyeAway: 0.8 }))).toBe(STATE.AWAY); // moderate turn + eyes agree
  expect(classifySample(good({ yaw: 38, eyeAway: 0.1 }))).toBe(STATE.LOW); // head alone, moderate: cannot tell
  expect(classifySample(good({ eyeAway: 0.9 }))).toBe(STATE.LOW); // eyes elsewhere, head forward: unknown
  expect(classifySample({ faceCount: 0, brightness: 120 })).toBe(STATE.NO_FACE);
  expect(classifySample({ faceCount: 0, brightness: 5 })).toBe(STATE.LOW); // a dark picture is not "no face"
});

test('never "looking away" when confidence is insufficient', () => {
  for (const bad of [{ faceSize: 0.05 }, { brightness: 10 }, { inFrame: false }, { yaw: undefined }, { pitch: NaN }, { faceSize: undefined }, { brightness: undefined }]) {
    expect(classifySample(good({ yaw: 70, ...bad }))).toBe(STATE.LOW);
  }
  expect(classifySample(good({ pitch: 50 }))).toBe(STATE.LOW); // steep: unreliable, and note-taking looks like this
  expect(classifySample(good({ pitch: -50, yaw: 70 }))).toBe(STATE.LOW);
  expect(classifySample(null)).toBe(STATE.LOW);
  expect(classifySample({})).toBe(STATE.LOW);
  expect(classifySample({ faceCount: -1 })).toBe(STATE.LOW);
});

test('looking down (taking notes) is never "away"', () => {
  expect(classifySample(good({ pitch: 25 }))).toBe(STATE.FACING);
  expect(classifySample(good({ pitch: -25 }))).toBe(STATE.FACING);
});

test('multiple faces are one coarse state: nothing is identified or profiled', () => {
  expect(classifySample(good({ faceCount: 2 }))).toBe(STATE.MULTI);
  expect(classifySample(good({ faceCount: 5, yaw: 80 }))).toBe(STATE.MULTI);
});

test('smoother: a glance is ignored, a sustained change is believed, and it starts unsure', () => {
  const s = createSmoother();
  expect(s.current()).toBe(STATE.LOW);
  let t = 0;
  const run = (state, ms, step = 250) => { for (let i = 0; i < ms / step; i += 1) { t += step; s.push(state, t); } return s.current(); };
  expect(run(STATE.FACING, 2000)).toBe(STATE.FACING);
  expect(run(STATE.AWAY, 1500)).toBe(STATE.FACING); // a glance away
  expect(run(STATE.FACING, 500)).toBe(STATE.FACING);
  expect(run(STATE.AWAY, 3500)).toBe(STATE.AWAY); // sustained
  expect(run(STATE.NO_FACE, 1000)).toBe(STATE.AWAY);
  expect(run(STATE.NO_FACE, 1500)).toBe(STATE.NO_FACE);
});

test('head pose from a matrix: round trip, and bad input is null', () => {
  const rot = (yawDeg, pitchDeg) => {
    const y = (yawDeg * Math.PI) / 180; const p = (pitchDeg * Math.PI) / 180;
    // R = Rx(pitch) * Ry(yaw) in the convention used by headPoseFromMatrix, stored column-major
    const cy = Math.cos(y); const sy = Math.sin(y); const cp = Math.cos(p); const sp = Math.sin(p);
    const R = [[cy, 0, sy], [sp * sy, cp, -sp * cy], [-cp * sy, sp, cp * cy]];
    const d = new Array(16).fill(0);
    for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) d[c * 4 + r] = R[r][c];
    d[15] = 1;
    return d;
  };
  const a = headPoseFromMatrix(rot(30, 0));
  expect(a.yaw).toBeCloseTo(30, 1);
  expect(Math.abs(a.pitch)).toBeLessThan(1e-6);
  expect(headPoseFromMatrix(rot(0, 0))).toEqual({ yaw: 0, pitch: 0 });
  expect(headPoseFromMatrix(null)).toBeNull();
  expect(headPoseFromMatrix([1, 2, 3])).toBeNull();
  expect(headPoseFromMatrix(new Array(16).fill(NaN))).toBeNull();
});

test('eye score: sideways gaze is high, centred is low, missing values give null', () => {
  const c = { eyeLookInLeft: 0, eyeLookOutLeft: 0, eyeLookInRight: 0, eyeLookOutRight: 0, eyeLookUpLeft: 0, eyeLookUpRight: 0 };
  expect(eyeAwayScore(c)).toBe(0);
  expect(eyeAwayScore({ ...c, eyeLookOutLeft: 0.9, eyeLookInRight: 0.9 })).toBeCloseTo(0.9);
  expect(eyeAwayScore({ ...c, eyeLookInLeft: 0.2 })).toBeCloseTo(0.1);
  expect(eyeAwayScore({ eyeLookInLeft: 1 })).toBeNull();
  expect(eyeAwayScore(null)).toBeNull();
  expect(THRESHOLDS.eyeAway).toBeGreaterThan(0.3);
});

// ---------- aggregator ----------

const run = (steps, startMs = 0) => {
  const a = createAggregator({ startMs });
  steps(a);
  return a;
};

test('durations add up exactly and only while the video plays', () => {
  const a = createAggregator({ startMs: 0 });
  a.setPlaying(true, 0);
  a.sample(STATE.FACING, 0);
  a.sample(STATE.FACING, 1000);
  a.sample(STATE.AWAY, 2000);
  a.sample(STATE.AWAY, 3000);
  a.setPlaying(false, 3000);
  a.sample(STATE.AWAY, 60000); // video paused: nothing is counted
  const s = a.snapshot(60000).counters;
  expect(s.facingMs).toBe(2000);
  expect(s.awayMs).toBe(1000);
  expect(s.noFaceMs + s.lowConfidenceMs + s.multiFaceMs + s.pausedMs + s.interruptedMs).toBe(0);
});

test('face present / absent transitions produce intervals and counters', () => {
  const a = createAggregator({ startMs: 10000 });
  a.setPlaying(true, 10000);
  let t = 10000;
  const hold = (st, ms) => { for (let i = 0; i < ms / 500; i += 1) { a.sample(st, t); t += 500; } };
  hold(STATE.FACING, 5000);
  hold(STATE.NO_FACE, 4000);
  hold(STATE.AWAY, 3000);
  const snap = a.snapshot(t);
  expect(snap.counters.facingMs).toBe(5000);
  expect(snap.counters.noFaceMs).toBe(4000);
  expect(snap.counters.awayMs).toBe(3000);
  expect(snap.intervals).toEqual([{ s: 0, e: 5, k: 'p' }, { s: 5, e: 9, k: 'a' }, { s: 9, e: 12, k: 'p' }]);
});

test('low confidence and multiple faces are their own counters (face still counts as present)', () => {
  const a = createAggregator({ startMs: 0 });
  a.setPlaying(true, 0);
  a.sample(STATE.LOW, 0); a.sample(STATE.LOW, 1000); a.sample(STATE.MULTI, 1000); a.sample(STATE.MULTI, 2000); a.sample(STATE.FACING, 2000);
  const s = a.snapshot(2000);
  expect(s.counters.lowConfidenceMs).toBe(1000);
  expect(s.counters.multiFaceMs).toBe(1000);
  expect(s.intervals).toEqual([{ s: 0, e: 2, k: 'p' }]);
});

test('student pause, hidden tab and camera interruption are counted separately and recover', () => {
  const a = createAggregator({ startMs: 0 });
  a.setPlaying(true, 0);
  a.sample(STATE.FACING, 0);
  a.sample(STATE.FACING, 1000);
  a.setStudentPaused(true, 1000);
  a.setStudentPaused(false, 4000);
  a.sample(STATE.FACING, 4000);
  a.setHidden(true, 5000);
  a.setHidden(false, 6000);
  a.sample(STATE.FACING, 6000);
  a.setCameraOk(false, 7000);
  a.setCameraOk(false, 7500); // already interrupted: still one interruption
  a.setCameraOk(true, 9000);
  a.sample(STATE.FACING, 9000);
  a.sample(STATE.FACING, 10000);
  const c = a.snapshot(10000).counters;
  expect(c.pausedMs).toBe(3000 + 1000);
  expect(c.interruptedMs).toBe(2000);
  expect(c.interruptions).toBe(1);
  expect(c.facingMs).toBe(4000); // 0-1s, 4-5s, 6-7s and 9-10s
});

test('a stalled sampling loop is an interruption, not credited to a state', () => {
  const a = createAggregator({ startMs: 0 });
  a.setPlaying(true, 0);
  a.sample(STATE.FACING, 0);
  a.sample(STATE.FACING, 1000);
  a.sample(STATE.FACING, 31000); // 30 s with no samples
  const c = a.snapshot(31000).counters;
  expect(c.facingMs).toBe(1000 + MAX_GAP_MS);
  expect(c.interruptedMs).toBe(30000 - MAX_GAP_MS);
});

test('counters never decrease, calls are idempotent, and intervals are capped', () => {
  const a = createAggregator({ startMs: 0 });
  a.setPlaying(true, 0);
  let t = 0;
  let prev = 0;
  for (let i = 0; i < 2000; i += 1) {
    a.sample(i % 2 ? STATE.FACING : STATE.NO_FACE, t);
    t += 1000;
    const sum = Object.values(a.snapshot(t).counters).reduce((x, y) => x + y, 0);
    expect(sum).toBeGreaterThanOrEqual(prev);
    prev = sum;
  }
  expect(a.snapshot(t).intervals.length).toBeLessThanOrEqual(MAX_INTERVALS);
  expect(a.snapshot(t).counters).toEqual(a.snapshot(t).counters);
  void run;
});
