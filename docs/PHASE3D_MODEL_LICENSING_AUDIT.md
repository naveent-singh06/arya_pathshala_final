# Phase 3D - Model licensing and technical suitability audit

Date: 2026-12-02. Read-only audit. No model, package or file was downloaded into the project, the camera was not
requested, and no application code, Firebase, Vercel, Git or environment setting was changed. This is a technical
review, **not legal advice**. Nothing here says that any model may lawfully be used for classroom attention
estimation; that question is listed as unresolved for an Indian privacy/IP lawyer.

## 1. Bottom line

1. **No candidate is cleared.** Licence text (what you may copy and run) and a model card's intended-use text (what the
   maker says the model is for) are different things. Apache-2.0 / MIT label does not answer the second question.
2. **MediaPipe Face Landmarker is the best technical fit and the only candidate whose cards explicitly say it does not
   identify people**, but its cards also say "Any form of surveillance or identity recognition is explicitly out of scope".
   Continuous camera monitoring of students during lectures may or may not be "surveillance" in Google's sense; that
   needs written clarification from Google or a lawyer's opinion. Until then the model gate stays closed.
3. **Fallback with no stated intended-use restriction: OpenCV Zoo YuNet (MIT)** plus our own coarse geometry. Weaker
   attention signal, new adapter work, and training-data provenance is not documented (WIDER FACE terms unchecked).
4. **Excluded:** dlib 68-point model (non-commercial training data, author says so), InsightFace/SCRFD/buffalo
   (model weights non-commercial research only, identity-recognition oriented), face-api.js (bundles recognition, age
   and gender models; provenance unclear; superseded).
5. Arya Pathshala sells paid courses, so treat all use as **commercial**.

## 2. How the evidence was gathered, and its limits

Fetched with a summarising web tool. Several primary hosts were blocked by the sandbox allowlist
(`storage.googleapis.com`, `raw.githubusercontent.com` for mediapipe, GitHub LICENSE pages). Consequences:

- Google's model-card PDFs were read through a **third-party mirror** (dcmpx.remotevs.com) - quotes must be re-checked
  against the original PDFs before anyone relies on them.
- The Hugging Face card was reachable but the tool partly paraphrased it; quotes are lower confidence.
- The MediaPipe repository LICENSE file, the TensorFlow.js LICENSE and the face-api LICENSE were **not read**.
- **Action for the owner:** open each source below in a normal browser and confirm the wording before any decision.

## 3. Candidates and evidence

### 3.1 MediaPipe Face Landmarker (face detector + 478 landmarks + blendshapes + head-pose matrix)

- Licence: model cards say "Apache License, Version 2.0" (BlazeFace Short Range card; Face Mesh V2 card). The Google
  guide pages say page content is CC BY 4.0 and code samples Apache 2.0, and give **no separate licence for the model
  bundle**. Hugging Face card (litert-community/MediaPipe-FaceLandmarker): `license: apache-2.0`, "Stated as Apache
  License, Version 2.0 in the bundled upstream Google model-card PDFs." Repository LICENSE: not read.
- Intended use (cards): "Detection of human facial surface landmark from monocular video"; "Optimized for videos
  captured on front-facing cameras of smartphones"; "The primary intended application is AR entertainment." Guide page:
  identify facial expressions, facial filters/effects, virtual avatars. **Classroom attention or education monitoring is
  not mentioned.**
- Out of scope / cautions (cards): "Any form of surveillance or identity recognition is explicitly out of scope and not
  enabled by this technology" (BlazeFace card; repeated on the Hugging Face card); "not intended for human life-critical
  decisions"; HF card also lists crowd counting and faces ">80° rotated / <50% visible". Also:
  "Predicted face landmarks do not provide facial recognition or identification and do not store any unique face
  representation."
- Age: no age restriction or age statement found. Commercial: no commercial/non-commercial wording found.
- Training data: only "diverse set of smartphone cameras", "different light, noise and motion conditions", and (BlazeFace
  card) "consented images of people using a mobile AR application". No dataset description. Not disclosed in detail.
- Size: `face_landmarker.task` about 3.76 MB (FP16) per the HF card. Runs in browsers through MediaPipe Tasks Vision
  (WASM). Browser support text from a primary page: not confirmed in this audit.
- Sources:
  - https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker
  - https://developers.google.com/edge/mediapipe/solutions/vision/face_detector/index
  - https://huggingface.co/litert-community/MediaPipe-FaceLandmarker
  - Model-card PDFs in the `mediapipe-assets` Google Cloud bucket (BlazeFace Short Range; Face Mesh V2; Blendshape V2 not read)
- Does it fit the "no identity, no embeddings, no stored images" preference? Yes by design (no recognition head), and
  our code keeps only angles, face size, brightness and counts. Caveat: it does compute 478 landmarks per frame in
  memory; they are never stored or sent (enforced by a test).
- Fit risk: designed for smartphone selfie video; laptop webcams at desk distance, glasses, low light and head angles
  will need real-device calibration.

### 3.2 OpenCV Zoo YuNet (face detector + 5 landmarks)

- Licence: README "All files in this directory are licensed under MIT License"; LICENSE "MIT License ... Copyright (c)
  2020 Shiqi Yu" (Hugging Face mirror of opencv_zoo; GitHub original blocked). Code and weights in one directory, one licence.
- Intended use / prohibitions: none stated. Training data: no section; README reports WIDER FACE validation and points to
  libfacedetection.train. **WIDER FACE's own terms were not checked.**
- Size: about 233 kB (100 kB int8). Format ONNX; README mentions OpenCV DNN only, no browser statement. Browser use would
  need onnxruntime-web (licence not checked) or OpenCV.js.
- Attention signal: box + eyes/nose/mouth points. Rough yaw by landmark geometry is possible, pitch and gaze poor. No
  identity head; no embeddings.

### 3.3 face-api.js / vladmandic face-api - not recommended
Browser-ready and tiny, but the package is "Face Description & Recognition, Age & Gender & Emotion Prediction"; the
recognition weights are by a third party; the landmark data provenance is not stated; the project says it is superseded.
Licence file not read. Importing it also puts recognition code in the bundle, against our "privacy by construction" test.

### 3.4 TensorFlow.js face-landmarks-detection
Runs the same MediaPipe FaceMesh model family (468 points) in the browser. Licence not read (tfjs-models is believed to be
Apache-2.0 - unverified). Inherits section 3.1's intended-use question with an older model and no blendshapes/pose matrix.

### 3.5 Ultra-Light-Fast-Generic-Face-Detector-1MB
MIT on a Gitee mirror; trained on WIDER FACE. About 1 MB. Detector only (presence, no pose). Primary GitHub repo not read.
Same WIDER FACE question as YuNet.

### 3.6 dlib 68-point shape predictor - excluded
Models repo: "trained on the ibug 300-W dataset ... The license for this dataset excludes commercial use ... the trained
model therefore can't be used in a commercial product. So you should contact a lawyer". Not usable for a paid product.

### 3.7 InsightFace / SCRFD / buffalo - excluded
README: code MIT, but training data "and the models trained with these data ... are available for non-commercial research
purposes only", and downloads follow that policy. Also identity-recognition oriented. Excluded on both counts.

## 4. Comparison

| | MediaPipe Face Landmarker | YuNet (+own geometry) | Others |
|---|---|---|---|
| Licence label | Apache-2.0 (cards) | MIT | see above |
| Explicit "no identification" | Yes | Not stated | face-api: has recognition |
| Intended-use text mentions surveillance out of scope | **Yes** | No statement | n/a |
| Education/monitoring mentioned | No | No | No |
| Training data stated | Vague | WIDER FACE (terms unchecked) | varies |
| Head pose out of the box | Yes (matrix) | No (geometry only) | no |
| Eye direction | Blendshapes | No | no |
| Browser path | MediaPipe Tasks (WASM) | needs onnxruntime-web/OpenCV.js | varies |
| Size | about 3.8 MB | about 0.1-0.25 MB | |
| Fit with current adapter | Built for it | New adapter | |

## 5. Recommendation

**Primary (conditional): MediaPipe Face Landmarker**, because it is the safest *technically suitable* option for coarse
screen-facing estimates and the only one whose makers state it performs no identification. It must **not** be adopted
until the questions in section 6 are answered in writing. **Fallback: YuNet** if the lawyer/Google answer is no, accepting
presence plus very coarse direction only (and reporting "unknown" far more often). If neither is acceptable the product
should ship presence-only (face detector) or no camera feature at all.

## 6. Unresolved legal / licensing questions (nothing below is decided)

1. Does "any form of surveillance ... explicitly out of scope" cover consented, per-lecture, on-device attention
   estimation for paid students? Ask Google (written) and/or a lawyer; check whether it is a licence term, a disclaimer
   or both under the actual licence text.
2. Confirm the licence text from the original Google PDFs and the repository LICENSE/NOTICE (not just mirrors).
3. Confirm the licence of `@mediapipe/tasks-vision` (npm) and its WASM files, and Apache-2.0 attribution/NOTICE duties.
4. Training-data provenance and consent for MediaPipe; WIDER FACE terms for YuNet/Ultra-Light.
5. Whether processing facial landmarks of minors/adults on-device is personal-data processing under India's DPDP Act
   even without identification; children's rules; lawful basis. (Existing blockers: `MINORS_TRACKING_PERMITTED=false`,
   `CONSENT_WORKFLOW_VERIFIED=false`.)
6. Whether any store/distribution terms (e.g. Google developer terms) apply to the hosted model bundle.

## 7. Review of the current adapter (`src/engagement/faceTracker/visionEngine.js`)

What it does now: `MODEL` (`bundle`, `wasmDir`, `url`, `sha256: null`); `defaultLoader` throws `model_not_approved` while
`sha256` is null, otherwise fetches the file, verifies SHA-256, dynamically imports a self-hosted bundle
(`webpackIgnore`), and builds a `FaceLandmarker` (`runningMode: VIDEO`, `numFaces: 2`, blendshapes and transformation
matrices on). `sampleFromResult` reduces a result to `{faceCount, faceSize, inFrame, yaw, pitch, eyeAway, brightness}`.
Nothing is stored; a 32x24 brightness canvas is the only pixel read. No model or package is in the repo (`package.json`
has no mediapipe/onnx entry; `public/` has no `mediapipe` folder).

**If MediaPipe is approved (changes needed, none made):**
1. Owner obtains the files from the official source, records version and SHA-256; set `MODEL.sha256`.
2. Self-host `face_landmarker.task`, the Tasks Vision bundle and WASM under `public/mediapipe/` (no third-party CDN at
   runtime); add Apache-2.0 LICENSE/NOTICE files and an attribution page entry.
3. Add or review security headers in `vercel.json` (currently no CSP or Permissions-Policy): allow WASM execution for
   self, and set `Permissions-Policy: camera=(self)`. Needs your approval as a deployment-config change.
4. Real-device calibration of `THRESHOLDS` (yaw 30/45, pitch 35, eyeAway 0.45, minFaceSize 0.12, minBrightness 35)
   against the card's limits (">80° rotated / <50% visible" is out of scope), on laptop webcams, glasses, low light.
5. Consider dropping `outputFaceBlendshapes` if eye-direction proves unreliable (less data computed).
6. Performance test at ~2.5 samples/s on low-end laptops; add a lighter fallback if needed.

**If YuNet is chosen instead:** new loader (onnxruntime-web or OpenCV.js, licences to verify); `sampleFromResult` replaced
by a function mapping box + 5 points to `{faceCount, faceSize, inFrame, yaw}` (no `pitch`, no `eyeAway`, so
`classifySample` must return low-confidence when pitch is missing or be given a yaw-only path); a new test set. The
`trackingSession`, aggregator, server API, UI and reports are model-independent and need no change.

**Presence-only variant:** a face detector (BlazeFace or YuNet) with no landmarks; report only present / absent /
unknown, and drop the "facing / away" rows.

## 8. Current status
Model gate closed (`sha256: null`), camera feature flags unset, minors blocked, consent workflow unverified.
