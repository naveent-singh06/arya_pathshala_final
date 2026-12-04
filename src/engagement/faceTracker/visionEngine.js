import { eyeAwayScore, headPoseFromMatrix } from './attention';

// Face Landmarker (MediaPipe) wrapper. It reports landmarks, head pose and eye-direction scores. It CANNOT identify a
// person, and this code never tries to. Everything is processed in the browser; no frame leaves it.
//
// LICENCE BOUNDARY (read docs/PHASE3D_CAMERA_TRACKING.md): this loader refuses to run unless `sha256` below is set to the
// hash of a model file the owner has approved. It is deliberately null: the model's licence was not confirmed from an
// official Google source, its published intended use lists "surveillance" as out of scope, and its training data is not
// disclosed. No model file and no MediaPipe package is installed or bundled by this project.

export const MODEL = {
  bundle: '/mediapipe/vision_bundle.mjs',
  wasmDir: '/mediapipe/wasm',
  url: '/mediapipe/face_landmarker.task',
  sha256: null, // set ONLY after the licence and use-case questions are answered
};

const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');

/** Pure: turns a Face Landmarker result into the plain sample the attention rules read. */
export function sampleFromResult(result, { brightness } = {}) {
  const faces = (result && result.faceLandmarks) || [];
  const sample = { faceCount: faces.length, brightness };
  if (faces.length !== 1) return sample;
  const pts = faces[0];
  let minX = 1; let maxX = 0; let minY = 1; let maxY = 0;
  pts.forEach((p) => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
  sample.faceSize = maxY - minY;
  sample.inFrame = minX >= 0.02 && minY >= 0.02 && maxX <= 0.98 && maxY <= 0.98;
  const m = result.facialTransformationMatrixes && result.facialTransformationMatrixes[0];
  const pose = headPoseFromMatrix(m && m.data);
  if (pose) { sample.yaw = pose.yaw; sample.pitch = pose.pitch; }
  const cats = result.faceBlendshapes && result.faceBlendshapes[0] && result.faceBlendshapes[0].categories;
  if (cats) {
    const b = {};
    cats.forEach((c) => { b[c.categoryName] = c.score; });
    const e = eyeAwayScore(b);
    if (e !== null) sample.eyeAway = e;
  }
  return sample;
}

/** The real loader. Every failure is an Error whose message is a reason code. */
export async function defaultLoader(model = MODEL) {
  if (!model.sha256) throw new Error('model_not_approved');
  let buf;
  try {
    const res = await fetch(model.url, { credentials: 'omit' });
    if (!res.ok) throw new Error('missing');
    buf = await res.arrayBuffer();
  } catch (e) {
    throw new Error('model_unavailable');
  }
  const digest = hex(await crypto.subtle.digest('SHA-256', buf));
  if (digest !== model.sha256) throw new Error('model_hash_mismatch');
  let lib;
  try {
    lib = await import(/* webpackIgnore: true */ model.bundle);
  } catch (e) {
    throw new Error('model_unavailable');
  }
  const fileset = await lib.FilesetResolver.forVisionTasks(model.wasmDir);
  const landmarker = await lib.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: new Uint8Array(buf) },
    runningMode: 'VIDEO',
    numFaces: 2, // 2, so a second face is noticed; it is only ever counted, never analysed
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
  return landmarker;
}

/** `loader` returns an object with detectForVideo(video, timestampMs) and close(). Injected in tests. */
export function createVisionEngine({ loader = defaultLoader, doc } = {}) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  let landmarker = null;
  let canvas = null;
  let calls = 0;
  let brightness;

  function readBrightness(video) {
    if (!d || !video) return undefined;
    try {
      if (!canvas) { canvas = d.createElement('canvas'); canvas.width = 32; canvas.height = 24; }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, 32, 24);
      const px = ctx.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      return sum / (px.length / 4);
    } catch (e) {
      return undefined;
    }
  }

  return {
    async init() {
      landmarker = await loader();
    },
    /** One reading. Never throws: a failure is "no usable reading", which the rules treat as low confidence. */
    detect(video, nowMs) {
      if (!landmarker) return { faceCount: -1 };
      try {
        if (calls % 5 === 0) brightness = readBrightness(video); // cheap, and not needed every time
        calls += 1;
        return sampleFromResult(landmarker.detectForVideo(video, nowMs), { brightness });
      } catch (e) {
        return { faceCount: -1 };
      }
    },
    close() {
      try { if (landmarker && landmarker.close) landmarker.close(); } catch (e) { /* ignore */ }
      landmarker = null;
    },
  };
}
