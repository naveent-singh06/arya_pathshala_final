// Pure rules that turn one camera reading into a coarse state. No camera, no network, no storage.
//
// THESE ARE ESTIMATES. Where a face points is not where attention is, and attention is not learning. The thresholds
// below are PLACEHOLDERS chosen to be cautious; they have NOT been validated on real devices, lighting, glasses or
// teenagers (see docs/PHASE3D_CAMERA_TRACKING.md). Whenever a reading is doubtful the answer is "low_confidence",
// never "looking_away".

export const STATE = {
  FACING: 'facing_screen',
  AWAY: 'looking_away',
  NO_FACE: 'no_face',
  LOW: 'low_confidence',
  MULTI: 'multiple_faces', // reported only as a count of time; bystanders are never described, tracked or identified
};

export const THRESHOLDS = {
  yawFacingMax: 30, // degrees; inside this the head is turned toward the screen
  yawAwayStrong: 45, // beyond this the head alone says "away"
  pitchMax: 35, // degrees either way (glancing down to take notes is common); sign is not relied on
  eyeAway: 0.45, // 0..1 blendshape-style score that the eyes point sideways/up
  minFaceSize: 0.12, // face height as a fraction of the frame; smaller means too far or too small to trust
  minBrightness: 35, // 0..255 mean luminance; darker than this is unreliable
  edgeMargin: 0.02, // the face must be inside the frame by at least this fraction
};

// How long a new state must hold before it is believed (milliseconds). Looking away needs the longest.
export const HOLD_MS = { [STATE.FACING]: 1000, [STATE.NO_FACE]: 2000, [STATE.LOW]: 2000, [STATE.MULTI]: 2000, [STATE.AWAY]: 3000 };

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Yaw and pitch (degrees) from a 4x4 face transformation matrix in column-major order (16 numbers), or null. */
export function headPoseFromMatrix(d) {
  if (!d || d.length < 16 || !Array.prototype.every.call(d.slice(0, 16), finite)) return null;
  const r = (row, col) => d[col * 4 + row];
  const pitchSin = Math.max(-1, Math.min(1, -r(1, 2)));
  const pitch = (Math.asin(pitchSin) * 180) / Math.PI;
  const yaw = (Math.atan2(r(0, 2), r(2, 2)) * 180) / Math.PI;
  return { yaw, pitch };
}

/** 0..1 "eyes look sideways or up" score from blendshape-like values (eyeLookIn/Out/Up Left/Right), or null if missing. */
export function eyeAwayScore(b) {
  if (!b) return null;
  const g = (k) => (finite(b[k]) ? b[k] : null);
  const inL = g('eyeLookInLeft'); const outL = g('eyeLookOutLeft'); const inR = g('eyeLookInRight'); const outR = g('eyeLookOutRight');
  const upL = g('eyeLookUpLeft'); const upR = g('eyeLookUpRight');
  if ([inL, outL, inR, outR, upL, upR].some((v) => v === null)) return null;
  // Both eyes turning the same way (left eye out + right eye in, or the mirror) means a sideways gaze.
  const sideways = Math.max((outL + inR) / 2, (inL + outR) / 2);
  const up = (upL + upR) / 2;
  return Math.max(sideways, up);
}

/**
 * sample = { faceCount, yaw, pitch, eyeAway, faceSize, brightness, inFrame }  (anything may be missing)
 * Returns one of STATE. Never throws.
 */
export function classifySample(sample, t = THRESHOLDS) {
  if (!sample || !finite(sample.faceCount) || sample.faceCount < 0) return STATE.LOW;
  if (sample.faceCount === 0) {
    // No face is only "no face" when the picture itself is usable; a dark or blocked camera is just unreliable.
    if (finite(sample.brightness) && sample.brightness < t.minBrightness) return STATE.LOW;
    return STATE.NO_FACE;
  }
  if (sample.faceCount > 1) return STATE.MULTI;
  if (!finite(sample.yaw) || !finite(sample.pitch)) return STATE.LOW;
  if (!finite(sample.faceSize) || sample.faceSize < t.minFaceSize) return STATE.LOW;
  if (!finite(sample.brightness) || sample.brightness < t.minBrightness) return STATE.LOW;
  if (sample.inFrame !== true) return STATE.LOW;

  const yaw = Math.abs(sample.yaw);
  const pitch = Math.abs(sample.pitch);
  const eyes = finite(sample.eyeAway) ? sample.eyeAway : null;

  if (pitch > t.pitchMax) return STATE.LOW; // very steep up/down is unreliable, and looking down is often note-taking
  if (yaw <= t.yawFacingMax) {
    if (eyes !== null && eyes >= t.eyeAway) return STATE.LOW; // eyes elsewhere but head forward: ambiguous, so unknown
    return STATE.FACING;
  }
  if (yaw >= t.yawAwayStrong) return STATE.AWAY;
  // Moderate head turn: only "away" if the eyes also say so; otherwise we cannot tell.
  return eyes !== null && eyes >= t.eyeAway ? STATE.AWAY : STATE.LOW;
}

/** Holds each reading for a while before believing it, so a glance away is not recorded. Starts as low_confidence. */
export function createSmoother(hold = HOLD_MS) {
  let current = STATE.LOW;
  let candidate = null;
  let since = 0;
  return {
    current: () => current,
    push(state, t) {
      if (state === current) {
        candidate = null;
      } else if (candidate !== state) {
        candidate = state;
        since = t;
      } else if (t - since >= (hold[state] ?? 2000)) {
        current = state;
        candidate = null;
      }
      return current;
    },
    reset() {
      current = STATE.LOW;
      candidate = null;
    },
  };
}
