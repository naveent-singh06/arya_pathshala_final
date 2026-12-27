# Phase 3: Face Tracker architecture and implementation plan

Status: **PLAN ONLY. Nothing in this document is implemented.** No model was downloaded, no dependency was
added, no camera or biometric code exists or was activated, and no application file, rule or configuration
was changed to produce it. Everything here needs the owner's separate approval before any build starts.

Branch `phase1-ai-tutor`, HEAD `5e7bbab`, with 45 uncommitted changed or new files (15 modified, 30 untracked)
and a verified backup, when this plan was written.

This is an engineering plan. It is **not legal advice and makes no claim of legal compliance.** Legal points
below come from published secondary sources that I read, are marked as such, and must be confirmed against
the official texts by a qualified lawyer.

---

## 0. Executive summary

1. **A legal question comes first, and it may reshape the whole feature.** India's Digital Personal Data
   Protection Act, 2023 (DPDP) defines a child as anyone under 18, and its Section 9(3) prohibits "tracking or
   behavioural monitoring" of children. According to the sources read, this prohibition applies **even with
   parental consent**. A Fourth Schedule exemption exists for "a Data Fiduciary who is an educational
   institution", limited to tracking and behavioural monitoring "for the educational activities of such
   institution" or "in the interests of safety of children enrolled". Whether Arya Pathshala (an online
   course platform) is an "educational institution" in that sense is a question for a lawyer, not for
   engineering. Class 9 and Class 10 students are almost all minors, and many NEET students are too. The
   sources I read put Section 9 and Rules 10 and 12 in force around **13 May 2027**; confirm the date.
   See section 5.1.
2. **Even the shipped Phase 1 watch-time logging is within that question.** It records per-student viewing
   behaviour for paid courses. It involves no camera and no biometrics, but a lawyer should say whether it
   counts as "behavioural monitoring" of minors.
3. **Recommended technology.** For presence, multiple faces and approximate attention, use **MediaPipe Face
   Landmarker, entirely in the browser**, with a self-hosted model file and no frame ever leaving the device,
   **subject to confirming the model file's licence** (the documentation does not state it; see section 3).
   For identity verification I recommend **choosing nothing yet**. The only identity model that looks
   licence-compatible from the sources I read is SFace (Apache-2.0, with YuNet for detection), but its
   training-data provenance is unstated and it has no anti-spoofing. A **non-biometric** fallback (account
   login plus periodic "I'm here" prompts and quiz checkpoints) should be built first and be the default.
4. **Biometrics stay disabled.** Section 6 defines three independent server-side switches that are all
   `false`, and that no Admin screen can turn on.
5. **Recommended build order** (section 8): 3A approval gate, 3B consent infrastructure (no biometrics),
   3D presence, 3E attention, 3F student and Admin reports, and only then 3C identity verification, with
   teacher and parent reports last. Every stage has a go/no-go gate.
6. **Existing free-course rule is preserved and extended.** Every new endpoint reuses the same server-side
   `resolveMonitoring` check, so a free, unclassified or unpublished course can never reach camera,
   biometrics, identity or attention code.

Decisions needed from you are in section 11.

---

## 1. What exists today (inspection findings)

| Area | Finding |
|---|---|
| Study Hub player | `HubTopic.jsx` uses the plain YouTube embed for free, unclassified, unmonitored and signed-out cases. A paid lecture whose monitoring resolves to "on" uses `TrackedPlayer`. |
| `src/engagement/` | Only the **watch-time** layer exists: `TrackedPlayer.jsx`, `watchTimer.js`, `sessionClient.js`, `youtubeApi.js`, `monitoring.js`. It has **no** camera, consent dialog, vision, face or attention code. Phase 3 builds those new. |
| Lecture session API | `api/lecture-session.js` with `start`, `save`, `end`. Token-derived uid, server-clock start, 24 h expiry, idempotent end, cumulative watch time, per-instance rate limits. `start` is refused (403) for free, unclassified, missing or unpublished courses, and every `save` re-reads course and lecture. `end` after revocation adds nothing. Camera/monitoring requests are refused for **everyone** by the constant `CONSENT_WORKFLOW_VERIFIED = false`. |
| Monitoring settings | Lecture, then batch (only batches the student joined; "off" beats "on"), then course, then off. Free-course rule overrides everything. Duplicated in `api/_lib/monitoring.js` (server) and `src/engagement/monitoring.js` (browser), kept identical by a parity test. |
| Session record | `uid, lectureId, courseId, subjectId, chapterId, topicId, monitoringMode, monitoringSource, monitoringRequested, studentAssent, guardianConsentVerified:false, status, startedAtMs, lastSavedAtMs, endedAtMs, endReason, watchedSeconds, positionSeconds, saveCount`. Client writes are denied by rules. Owner-only read in the rules; admins read it only through the server API. |
| Auth | Firebase Auth (Google, email and password). Admin is the signed custom claim `admin: true` (`requireAdmin`, `isAdmin()`, `RequireRole`). There are **no** teacher or guardian roles. |
| User data | No profile document. No date of birth, age, guardian or class field is collected. `users/{uid}` holds subcollections only (`chats`, `hubProgress`, `hubNotes`, `enrollments`). Batch enrollment is self-service. So **age cannot be verified today.** |
| Admin CMS | Courses (with `free`, `monitoring`), batches, lectures (with `monitoring`), teachers (published content records, **not accounts**), subjects, chapters, topics, resources, DPPs, questions, plus `/admin/content/monitoring` for classification. |
| Firestore rules | Content is admin-write. `monitoring: on` is accepted only for a published, explicitly paid parent course (`get()`/`exists()` check). `lectureSessions` is owner-only read in the rules (admins read through the server API), and write is denied to all clients. **These rules have never executed** (emulator blocked in the sandbox); they must pass the GitHub run before any publication. |
| Legacy Flask backend (`backend/app.py`) | **Unsafe, and not reusable.** `CORS(app)` for every origin, `host="0.0.0.0"`, `debug=True` (the Werkzeug debugger allows remote code execution if reachable), no authentication on `/video_feed`, `/upload_student`, `/attendance`, `/grade-assignment`, `/generate-plan`; opens the server's own camera with `cv2.VideoCapture(0)`; loads face data with `pickle.load` (code execution if the file is tampered with); stores embeddings in a pickle committed to Git together with student photos. The React page `FaceRecog.jsx` hard-codes `http://localhost:5000`. Routes are now admin-only and the cards are hidden by default, but the backend itself is unchanged. **None of it should be extended, deployed or reused.** |
| Security audit | `docs/SECURITY_AUDIT_STAGE1_2.md`: free-course gate and revalidation verified by API tests; rules **unverified**; rate limiter per instance; no verified age or guardian consent. |
| Dependencies | `package.json` has no MediaPipe or ML dependency. `public/mediapipe/` does not exist. No model file is tracked except the legacy `backend/student_embeddings.pkl`. |

Implication: Phase 3 is a new build on top of a sound watch-time and policy layer. The camera, consent,
age, enrollment, vision, attention and reporting pieces do not exist.

---

## 2. Architecture

### 2.1 Principles
1. **Privacy by default and by construction.** Raw frames never leave the browser tab and are never stored.
   Only coarse state labels and counters are sent.
2. **Server is the authority.** The browser reports; the server validates against published content, the
   course's free/paid status, the consent state and the role. Every rule is enforced on the server.
3. **Fail closed to ordinary playback.** Any doubt (no consent, no permission, no model, low confidence,
   outage) means the lecture plays normally and monitoring is off. A student is never blocked from learning
   because the camera failed.
4. **Estimates, not verdicts.** Face presence is not attention, attention is not understanding, and a score
   is never used to rank, grade or penalise a student.
5. **Free means free.** The existing free-course rule is checked first by every Phase 3 endpoint.

### 2.2 System context and data flow

```mermaid
flowchart LR
  subgraph Browser["Student browser (all camera work stays here)"]
    P["Study Hub page"]
    YT["YouTube player"]
    CAM["Camera and circular preview"]
    VIS["Face Landmarker, WASM, self-hosted"]
    AGG["Aggregator: coarse states and counters only"]
    P --> YT
    CAM --> VIS --> AGG
  end
  subgraph Vercel["Vercel serverless API"]
    LS["lecture-session"]
    CO["consent"]
    FA["face: enroll, verify, delete"]
    RP["reports"]
    POL["resolveMonitoring plus consent gate plus role check"]
  end
  subgraph Firebase["Firebase"]
    AU["Auth with custom claims"]
    FS[("Firestore")]
  end
  YT -- "play, pause, position" --> LS
  AGG -- "per-minute summaries, no images" --> LS
  P -- "consent and age evidence" --> CO
  VIS -- "embedding vector, no image" --> FA
  LS & CO & FA & RP --> POL
  POL --> FS
  Browser -- "ID token" --> AU
  RP -- "role-filtered views" --> Browser
```

What crosses the network: ID token, lecture ids, play/pause events, per-minute counters, consent actions,
and (identity verification only) one embedding vector. **No image, video or audio ever does.**

### 2.3 Access decision for a monitored lecture (server)

```mermaid
flowchart TD
  A["Request: start, save, enroll, verify or report"] --> B{"Signed in with a valid ID token?"}
  B -- no --> X1["401"]
  B -- yes --> C{"Course published AND free === false?"}
  C -- no --> X2["403 tracking_not_available: free, unclassified, missing, draft or invalid"]
  C -- yes --> D{"Monitoring resolves to on? lecture, then enrolled batch, then course, then off"}
  D -- no --> X3["Plain watch-time only, no camera features"]
  D -- yes --> E{"Feature switches on? CAMERA, BIOMETRICS, CONSENT_WORKFLOW_VERIFIED"}
  E -- no --> X4["403 consent_workflow_unavailable: lecture plays normally"]
  E -- yes --> F{"Age band known, and consent valid, current and not withdrawn?"}
  F -- no --> X5["403 consent_required: ask for consent, else plain playback"]
  F -- yes --> G["Allow: camera features, within the consent's scope"]
```

### 2.4 Camera lifecycle (browser state machine)

```mermaid
stateDiagram-v2
  [*] --> Off
  Off --> AwaitingConsent: lecture is monitored and policy allows
  AwaitingConsent --> Off: declined, or no consent on record
  AwaitingConsent --> AwaitingPermission: valid consent confirmed by server
  AwaitingPermission --> Off: browser permission denied
  AwaitingPermission --> Active: stream granted
  Active --> Paused: video paused or tab hidden, per policy
  Paused --> Active: video resumes
  Active --> Unavailable: device error or stream lost
  Unavailable --> Active: stream restored
  Active --> Off: lecture ended, closed, unmounted, route change or consent withdrawn
  Paused --> Off: lecture ended, closed, unmounted, route change or consent withdrawn
  Unavailable --> Off: lecture ended, closed, unmounted, route change or consent withdrawn
```

Rules: tracks are stopped on every exit; the camera-active indicator is shown whenever a stream exists; a
permanent "Continue without camera" option never loses the lecture; the default pause policy is **release the
camera while paused** (resolved in section 11).

### 2.4a Consent and enrollment sequence (Stage 3B and 3C)

```mermaid
sequenceDiagram
  participant S as Student
  participant B as Browser
  participant API as consent and face APIs
  participant DB as Firestore
  S->>B: Open consent screen
  B->>API: GET consent status, with ID token
  API->>DB: read ageAssurance, consentRecords
  API-->>B: required steps for this student
  Note over S,B: Adult: own consent. Minor: guardian verification first.
  S->>B: Review notice, then Accept
  B->>API: POST consent grant, versioned
  API->>DB: write consentRecords, auditLog
  S->>B: Enroll face, optional and separate consent
  B->>B: capture frames in memory, compute embedding, discard frames
  B->>API: POST enroll, embedding only
  API->>API: re-check consent, free rule and age gate
  API->>DB: write faceTemplates, encrypted, server-only
  API-->>B: enrolled status only
```

### 2.5 Component map

| Layer | New or changed | Notes |
|---|---|---|
| Browser: `src/engagement/` | `camera.js`, `CameraPreview.jsx`, `vision.js`, `attention.js`, `aggregator.js`, `consent/*`, `identity.js` | Feature flag and policy gate first. Lazy-loaded so ordinary pages do not pay for it. |
| Server: `api/_lib/` | `policy.js` (single gate), `consent.js`, `faceTemplate.js`, `crypto.js`, `audit.js`, `roles.js`, `reportQueries.js`, `retention.js` | `policy.js` wraps `resolveMonitoring`. |
| Server: `api/` | `consent.js`, `face.js`, `reports.js`, `retention.js` (cron), extension of `lecture-session.js` | Consolidate with `action` fields. Check the Vercel plan's function-count limit first (section 11). |
| Rules and indexes | new collections (section 4), new composite indexes | Rules reviewed with the emulator on GitHub before any publish. |
| Admin UI | per-course consent/enrollment status, report filters, export | Inside the existing CMS. |

---

## 3. Technology evaluation

Nothing was downloaded or installed. Facts below come from the documentation pages and licence statements I
read on 29 Nov 2026. Items I could not confirm are marked **UNVERIFIED** and are blockers, not assumptions.

### 3.1 Face presence, landmarks and approximate gaze (Stage 3D and 3E)

| Criterion | **A. MediaPipe Face Landmarker** (`@mediapipe/tasks-vision`) | **B. Human** (vladmandic) | **C. face-api.js** | **D. WebGazer.js** |
|---|---|---|---|---|
| What it gives | Face detector (BlazeFace short range), 478 3D landmarks, 52 blendshapes (includes eye-look and blink scores), optional 4x4 head-pose matrix. `numFaces` is configurable (multiple faces). | Wrapper that bundles BlazeFace, FaceMesh and Iris, HSE FaceRes (embedding), emotion and body models. | SSD MobileNet or Tiny face detector, 68-point landmarks, a 128-value recognition descriptor. No iris or gaze output. | Estimates **screen coordinates** from eye images by learning from the user's clicks and cursor. |
| Accuracy and limits | Strong landmarks, but gaze and blendshapes are **proxies** and degrade with glasses, low light and extreme angles. Web supports image and video modes only. | Same underlying models, plus extras we do not need. | 68 points only; no iris. Older models. | Self-calibrating, accuracy varies widely and is not documented on the page I read. |
| Browser and mobile | Web, Android, iOS, Python, Flutter; WASM, with GPU delegate where available. | TensorFlow.js; heavy. | TensorFlow.js; works but old. | Browser only; desktop-oriented. |
| CPU/GPU, size, load time | Model size not stated in the docs I could read. **Measure in 3A** on low-end laptops. | Large bundle; not stated. | Detector about 190 KB (tiny) to 5.4 MB (SSD, quantised); landmarks about 80-350 KB. | Small, but pulls TensorFlow.js. |
| Code licence | Apache-2.0 (package). | **UNVERIFIED**; the page I read points to a LICENSE file without naming it. | **UNVERIFIED** on the page I read (no licence section). | **GPLv3.** LGPLv3 only for companies valued under US$1M. |
| Model weights licence | **UNVERIFIED for the official `.task` file.** The official docs page does not state it. A third-party note says Apache-2.0, and the only model card linked is for a different model (BlazeFace). **Confirm from Google's model card before use.** | Models of mixed provenance; **UNVERIFIED** per model. | No licence given for weights. | n/a |
| Privacy | All inference local. Nothing needs to leave the device. | Local. | Local. | Local, but learns from clicks and cursor movement, which is more behavioural data. |
| Maintenance | Actively published by Google. | Unclear from the page. | 453 open issues and no release info on the page; appears unmaintained. **Verify.** | Official maintenance has ended (its README). |
| Integration effort | Low. Already designed for `import(/* webpackIgnore */ ...)` with a self-hosted bundle and WASM, as in the earlier design. | Medium. | Medium. | Medium, plus a calibration UX. |
| **Verdict** | **Recommended candidate**, pending the weights licence check. | Not recommended (extra surface, mixed licences). | Not recommended (no gaze, unclear licences, ageing). | **Rejected** (GPLv3 is incompatible with a closed commercial product, maintenance ended). |

**How gaze would be approximated with A:** head pose from the transformation matrix (yaw and pitch), eye-look
blendshapes (in, out, up, down), and blink scores. This yields "looking roughly at the screen" versus
"sustained away", **not** a screen position and **not** proof of attention.

### 3.2 Identity verification (Stage 3C)

| Criterion | **A. SFace + YuNet** (OpenCV Zoo) | **B. InsightFace / ArcFace pretrained** | **C. face-api.js recognition net** | **D. Managed cloud face-verification API** | **E. No face identity (non-biometric)** |
|---|---|---|---|---|---|
| Approach | YuNet detects and aligns; SFace (MobileFaceNet) makes an embedding; compare by distance. | ArcFace-family embeddings (for example the `buffalo_l` pack). | dlib-derived ResNet-34 descriptor (128 values; 99.38% on LFW reported by its author). | Vendor does detection and comparison server-side. | Account sign-in plus periodic "I'm here" prompts, quiz checkpoints and teacher spot checks. |
| Licence | Apache-2.0 for SFace files and MIT for YuNet, both stated in the repository READMEs I read. | Code MIT, but **the pretrained models and training data are "for non-commercial research purposes only"**. Commercial use needs a licence from the project. | No licence given for weights. | By contract. | None needed. |
| Commercial use | Looks permitted. **Training-data provenance is not stated on the README I read**, which is a legal and ethical risk to review. | **Not permitted without a paid licence.** | **UNVERIFIED.** | Yes, by contract. | Yes. |
| Redistribution and self-hosting | Apache-2.0 allows it, with notices. | No. | **UNVERIFIED.** | Not applicable. | Not applicable. |
| Accuracy | SFace README reports about 0.994 on its evaluation (benchmark not named on the page). Real-world accuracy on Indian teenagers, webcams and poor lighting is **unknown** and must be measured. | High, but unusable. | Good on benchmarks. | Vendor-claimed. | Not biometric, so no matching error. |
| Anti-spoofing (photo or video replay) | **None.** | None in these packs. | None. | Sometimes offered, at extra cost. | Not applicable. |
| Browser | ONNX Runtime Web or server-side. Detector and recogniser sizes to be measured. | n/a | TensorFlow.js. | n/a | n/a |
| Privacy | Embedding computed locally; one vector sent to the server. | n/a | Same. | **Biometric data goes to a third party**, probably abroad. Highest risk under DPDP. | Best. |
| Cost and maintenance | Free; we own updates and bias testing. | n/a | Ageing library. | Per-call fees and vendor lock-in. | Lowest. |
| **Verdict** | **Only shortlisted candidate**, and only if the owner decides identity verification is worth doing, after a legal and provenance review. | **Excluded** (licence). | Excluded until the weights licence is verified. | Not recommended (third-party biometrics). | **Recommended default** and the mandatory fallback. |

Honest limits that apply to **every** face-verification option: it is not 100% accurate, it has different error
rates for different groups of people, a photo of the student defeats it without liveness checks, and a friend
sitting in front of the camera defeats it. It can support a check; it cannot prove who is learning. It must
never be the only basis for an adverse decision.

### 3.3 Recommended architecture

- **Presence, multiple faces, approximate attention:** client-side MediaPipe Face Landmarker (3.1-A), model
  and WASM self-hosted on our own origin, sampled at a low rate (about 2-5 samples per second, not every
  frame), emitting only a state per sample, aggregated to per-minute counters.
- **Identity:** deferred. If approved later, client-side YuNet + SFace produce one embedding. The server
  compares **1:1** against the caller's own enrolled template, never 1:N. The non-biometric fallback ships
  first and stays available permanently.
- **Where matching runs:** server-side (Vercel function), because a client-side result can be forged. The
  server receives an embedding vector, never an image.
- **Hosting:** the model files are static assets on our domain with an integrity hash recorded in the
  repository and checked at load. Nothing is fetched from a third-party CDN at runtime.
- **Vercel and Firebase fit:** no GPU server is needed, no video infrastructure, no new vendor. Cost is
  mostly the extra Firestore writes (per-minute summaries) and function invocations.

**Alternative worth considering with the owner:** skip the camera entirely and use non-biometric engagement
signals (interaction checkpoints, short in-video questions, completion and revisit patterns). They avoid
biometrics, and may be far easier to defend for minors. See section 5.1.

---

## 4. Data models

All new collections are written **only by the server** (Admin SDK). Rules grant no client writes. "Owner
read" means the signed-in student may read their own document. Field names are proposals.

```mermaid
erDiagram
  USER ||--o| AGE_ASSURANCE : has
  USER ||--o{ CONSENT_RECORD : gives
  USER ||--o| FACE_TEMPLATE : "enrolled as"
  USER ||--o{ LECTURE_SESSION : watches
  LECTURE_SESSION ||--o{ ENGAGEMENT_BUCKET : contains
  USER ||--o{ GUARDIAN_LINK : "linked to"
  USER ||--o{ TEACHER_ASSIGNMENT : "assigned to"
  USER ||--o{ REPORT_ROLLUP : summarised
  USER ||--o{ AUDIT_LOG : "actor or target"
```

| Collection | Purpose | Key fields | Client access |
|---|---|---|---|
| `ageAssurance/{uid}` | Result of age assurance. **Stores a band, not a date of birth.** | `ageBand` (`adult`, `minor`, `unknown`), `method`, `verifiedAtMs`, `expiresAtMs` | Owner read |
| `consentRecords/{id}` | Append-only consent ledger | `uid`, `purpose` (`attention_monitoring`, `face_enrollment`, `identity_verification`), `noticeVersion`, `grantedBy` (`adult_student`, `guardian`), `guardianLinkId`, `grantedAtMs`, `withdrawnAtMs`, `evidenceRef` | Owner read |
| `guardianLinks/{id}` | Verified parent or guardian relationship | `studentUid`, `guardianUid`, `status` (`pending`, `verified`, `revoked`), `verificationMethod`, `verifiedAtMs` | Student and guardian read own |
| `faceTemplates/{uid}` | Encrypted biometric template. **One per student, never an image.** | `ciphertext`, `iv`, `keyId`, `modelId`, `modelSha256`, `consentId`, `createdAtMs`, `status` | **No client access at all** (not even owner, not even Admin in the browser) |
| `faceEnrollmentStatus/{uid}` | Harmless status for the UI | `enrolled`, `enrolledAtMs`, `modelId` | Owner read |
| `verificationAttempts/{id}` | Outcome of an identity check | `uid`, `sessionId`, `result` (`match`, `no_match`, `inconclusive`, `manual_ok`, `manual_rejected`), `confidenceBand` (coarse), `reason`, `atMs`, `reviewerUid` | Owner read |
| `lectureSessions/{id}` (extended) | Adds summary counters, validated server-side | `presenceMs`, `noFaceMs`, `multiFaceMs`, `cameraUnavailableMs`, `focusedMs`, `possiblyDistractedMs`, `unknownMs`, `pauseCount`, `resumeCount`, `identityStatus`, `watchedRanges` (10-second bitmap for true completion), `lectureDurationSec` | Owner-only read (admins through the server API) |
| `lectureSessions/{id}/buckets/{n}` | Per-minute counters (short retention) | same counters per minute | Owner-only read (admins through the server API) |
| `reportRollups/{studentUid_period}` | Weekly and monthly summaries | totals and averages with **coverage** (share of watch time with a reliable estimate) | Owner read; role-filtered API for others |
| `teacherAssignments/{id}` | Which teacher may see which students | `teacherUid`, `batchId` or `studentUid`, `courseId`, `status`, `grantedBy`, `grantedAtMs`, `revokedAtMs` | None directly; API only |
| `auditLog/{id}` | Append-only record of sensitive actions | `actorUid`, `actorRole`, `action`, `targetUid`, `resource`, `atMs`, `requestId` | No browser access; admins through the server API (with its own audit) |
| `config/retention` | Retention periods, read by the cleanup job | `bucketsDays`, `sessionsMonths`, `rollupsMonths`, `templateInactivityMonths`, `auditMonths` | Admin write via server only |

New composite indexes will follow the queries in section 8 (3F).

**Roles.** Keep the signed-claim model that works today: `admin: true` (exists), plus new `teacher: true` and
`guardian: true`, set only by a server-side script run by the owner. A claim is necessary but not sufficient:
teacher and guardian access also needs a live `teacherAssignments` or verified `guardianLinks` document,
checked on every request.

### 4.1 Role and permission matrix

| Data | Student | Teacher | Guardian | Admin |
|---|---|---|---|---|
| Own consent and enrollment status | read, withdraw, delete | none | read for linked child | read |
| Face template | **none** (server only) | none | none | **none** (no read at all) |
| Own lecture reports | read | n/a | n/a | n/a |
| Student reports | own only | **assigned students only** | **linked child only** | all, filtered, logged |
| Export | own report | assigned, logged | linked child, logged | all, logged |
| Change monitoring settings | none | none | none | yes (existing CMS) |
| Turn on camera or biometric switches | none | none | none | **no one in the UI** (code and deploy only) |

---

## 5. Privacy and security design

### 5.1 Legal landscape for minors (confirm with counsel before any build)

What the sources I read say (secondary sources, not the Gazette text):
- A **child** is anyone under 18 (Act, Section 2(f)). Most Class 9 and 10 students, and some NEET students,
  are children.
- Section 9(1): verifiable consent of a parent or lawful guardian before processing a child's data.
  Rule 10: the platform must verify that the person claiming to be the parent is an identifiable adult, for
  example from details it already holds reliably or through a government-authorised virtual token such as
  DigiLocker.
- **Section 9(3): tracking or behavioural monitoring of children is prohibited, and parental consent does not
  lift that.** Section 9(2) separately bars processing likely to harm a child's well-being.
- **Fourth Schedule, Part A, entry 3:** the prohibition does not apply to "a Data Fiduciary who is an
  educational institution", where "processing is restricted to tracking and behavioural monitoring (a) for
  the educational activities of such institution; or (b) in the interests of safety of children enrolled
  with such institution." The sources do not say whether an online course or coaching platform qualifies.
  Even an exempt body remains bound by the Act's other duties (minimisation, security, purpose limits).
- Commencement: sources place Section 9 and Rules 10 and 12 at about **13 May 2027**, and disagree slightly
  on how they describe the Rules' notification date. **Confirm the exact dates from the Gazette.**

**Consequences for design.** Until counsel says otherwise, assume that camera-based attention analytics of
minors may be unlawful whether or not a guardian agrees. This yields three possible policies:

| Policy | When it applies | Effect |
|---|---|---|
| **P1: Exempt and monitored** | Counsel confirms the platform qualifies under the Fourth Schedule for educational activities, and guardian consent is also collected | Monitoring allowed for minors with guardian consent, scoped to learning purposes |
| **P2: Adults only** | Counsel says no, or is unsure | Camera features only for students with a verified `adult` age band and their own consent; all minors get plain playback |
| **P3: No camera** | Owner prefers least risk | Non-biometric engagement signals only, for everyone |

The architecture supports all three because the age band and consent are checked by the server gate
(section 2.3). **I recommend deciding between P1, P2 and P3 in Stage 3A, before writing any camera code.**

### 5.2 Consent workflow

- **Layered notice**, plain language, English and Hindi, versioned: what is collected, why, that frames never
  leave the device, what is stored, for how long, who can see it, and how to withdraw.
- **Separate, unbundled consents** for (1) camera attention monitoring and (2) face enrollment /
  identity verification. Declining either never limits access to the course or the lecture.
- **Student assent** is a real choice, but **never counts as guardian consent.**
- **Withdrawal** is one click, effective immediately: the camera stops, new analysis stops, and the
  template is queued for deletion (section 5.5).
- **Re-consent** whenever the notice version, the purpose, the model or the retention changes.
- Every grant, refusal and withdrawal is recorded in the append-only `consentRecords` ledger.

### 5.3 Age assurance and guardian consent

- **Age assurance** must be proportionate. Candidates, to be chosen by the owner and counsel: a verified
  date-of-birth or age token (for example through DigiLocker), a school or enrollment record the platform
  already holds reliably, or a guardian-supplied record. Store the **band** (`adult` or `minor`), the
  method and an expiry, **not** a date of birth, where the law allows.
- **Guardian verification** (if P1): the guardian creates or links an account, proves they are an adult and
  proves the relationship using a method Rule 10 permits, then gives consent that is recorded and
  revocable. The student cannot self-certify it.
- **Until this exists and is approved, the server constant `CONSENT_WORKFLOW_VERIFIED` stays `false` and
  every request for camera or biometric features returns 403.** That is already enforced today.

### 5.4 Biometric template protection

- Raw photos are **never** stored. Frames used for enrollment live in memory only and are discarded as soon
  as the embedding is computed.
- The embedding is encrypted by the server with **AES-256-GCM** before it is written, using a versioned key
  (`keyId`) held outside the database. The first version can use a Vercel Sensitive environment variable; a
  managed key service (for example Google Cloud KMS) is better and should be considered (section 11).
- `faceTemplates` has **no client read or write at all**. A leaked database export is ciphertext only.
- Embeddings are treated as personal data of the same sensitivity as the face itself: embeddings can be
  partly reversed into face-like images, so "just numbers" is not a safe assumption.
- **1:1 only.** Verification compares a live embedding with the **caller's own** template, selected by the
  uid from the verified token. There is no 1:N search, no gallery and no duplicate search across students.
- The template records the **model id and hash**. A model change invalidates templates, so students
  re-enroll (with fresh consent) instead of silently mixing versions.
- No embeddings, templates or frames in logs, error messages, analytics or the audit log.

### 5.5 Retention and deletion (proposal, all values configurable and to be confirmed by counsel)

| Data | Proposed retention |
|---|---|
| Raw camera frames | **Never stored** |
| Per-minute engagement buckets | 90 days |
| Session summaries (counters and status) | 12 months, or until the account is deleted |
| Weekly and monthly rollups | 24 months, or until the account is deleted |
| Biometric template | Until withdrawal or deletion; automatically after 12 months of inactivity or when the course access ends |
| Verification attempts (coarse outcome only) | 12 months |
| Consent ledger | Kept as evidence after withdrawal for the period counsel specifies |
| Audit log | 12 months or the legally required minimum |

- **Deletion on request** removes the template and the enrollment status within a target of 30 days (the
  default behaviour is immediate removal; the grace period is only for backups).
- **Re-enrollment** deletes the old template first. A new consent record is required if the notice or model
  version changed.
- A scheduled job (Vercel cron or a manual admin action while on a plan that does not allow cron) applies
  the periods in `config/retention`, writes an audit entry, and never deletes anything that is not past its
  period.
- Existing tracked student photos, `student_embeddings.pkl` and `authentication-backend/` are **not** part of
  this and remain a separate decision for the owner (Phase B, not approved).

### 5.6 Secure API design

All endpoints: POST with a JSON body, `Cache-Control: no-store`, Firebase ID token required, uid taken only
from the token, strict input validation, fixed error codes and no internals in errors, and structured
logging without personal or biometric content.

| Endpoint (action) | Guards, in order |
|---|---|
| `lecture-session` start/save/end (extended) | token, **free/paid gate**, monitoring resolution, switches, age band, valid consent, ownership, revalidation on every save |
| `consent` status/grant/withdraw | token, age band, guardian link when required, notice version, append-only ledger, audit |
| `face` enroll | token, **free/paid gate for the course context**, switches, consent for `face_enrollment`, recent sign-in, rate limit, 1 template per uid, audit |
| `face` verify | token, ownership, switches, consent, per-session challenge (nonce), 1:1 compare, coarse result only, rate limit, audit |
| `face` delete | token, owner or admin on request, deletes template and status, audit |
| `reports` student/admin/teacher/guardian/export | token, role claim **and** live assignment or link check, field-level filtering, audit of every read of another person's data |
| `retention` run | admin or cron secret, dry-run first, audit |

Rate limiting: today's limiter is per serverless instance and is only a brake. Biometric endpoints should
not go live until a shared limiter (Upstash Redis or Vercel KV, atomic increment with expiry) and Firebase
App Check are in place (section 8, 3B).

### 5.7 Audit logging

Append-only `auditLog`, server-written. Logged: consent grant/withdraw, enrollment, deletion, verification
attempts (outcome only), role-based report reads and exports, Admin changes to monitoring settings,
retention runs, and every refusal by the policy gate. Never logged: images, embeddings, tokens, or full
reports.

### 5.8 Threat model (summary)

| Threat | Mitigation |
|---|---|
| Student uses someone else's identity | UID-bound template; 1:1 matching against the caller's own template only; enrollment needs the signed-in owner and recent sign-in; no lookup of other students' templates |
| Student writes fake reports | Client cannot write sessions; the server validates counters against elapsed time and watch time, caps and monotonic rules |
| Database leak | Template ciphertext only, key kept outside Firestore; no images stored |
| Photo or replay spoofing | **Not prevented** (no liveness). Documented limitation; verification is a deterrent only, never decisive |
| Look-alike or poor camera causes a false mismatch | Coarse outcome, retry, then **manual verification** by an authorised reviewer; never an automatic penalty |
| Insider misuse (Admin, teacher) | Templates unreadable by anyone; role-scoped reports; audit of every read |
| Model supply-chain tampering | Self-hosted files, hash pinned in the repository and checked at load |
| Free course used to collect biometrics | Server rejects with 403 before any camera or biometric logic; tested like the existing free-course tests |
| Consent bypass from a modified client | Server refuses without a valid consent record; client claims are ignored |
| Feature enabled by mistake | Three switches default `false`, only changed in code and deployed (section 6) |

---

## 6. Free and paid course rules, and the safety switches

The existing policy is preserved exactly and applied to every new endpoint:

1. `free: true` means ordinary playback only. No camera, no biometrics, no identity check, no attention.
2. Missing or invalid `free`, a missing course, or a draft or unpublished course means **FREE**.
3. Only a published course with `free === false` is eligible, and an Admin must also explicitly enable
   monitoring (lecture, then enrolled batch, then course, then off).
4. The free-course rule overrides every other setting, and is enforced on the server by the same function
   that exists today, which the new `policy.js` calls first.
5. A course that becomes free or unpublished revokes access on the next call, including saves for sessions
   that are already open (already implemented and tested for watch time; extended to engagement summaries).

**Three independent server switches, all `false` by default and not settable from any UI:**

| Switch | Meaning |
|---|---|
| `CAMERA_FEATURES_ENABLED` | Any camera-based feature may run |
| `BIOMETRICS_ENABLED` | Face enrollment or identity verification may run |
| `CONSENT_WORKFLOW_VERIFIED` | The age and consent process has been verified and approved (already exists) |

Camera features need the first and third; biometrics need all three. Changing a switch requires a code
change, review and deployment, so it is visible in Git. The browser build also has a flag, but the browser
flag is cosmetic: the server decides. Until the consent workflow is verified and approved, every camera and
biometric request returns 403 and the lecture plays normally.

---

## 7. Attention estimation design (Stage 3E)

**Per-sample states** (a sample is one reading every 200-500 ms, and none of them stores an image):

| State | Meaning |
|---|---|
| `PAUSED` | Video paused or tab hidden; not counted as watch time |
| `CAMERA_UNAVAILABLE` | No stream (denied, lost, in use elsewhere) |
| `NO_FACE` | No face detected for the sustained period |
| `MULTIPLE_FACES` | More than one face detected |
| `FACING_SCREEN` | Face present, head pose and eye-look consistent with facing the screen |
| `POSSIBLY_DISTRACTED` | Sustained head turn and eye direction away from the screen |
| `UNKNOWN` | Estimate unreliable (dim light, face too small or partly out of frame, low landmark confidence, glasses glare, extreme pose) |

**Conservative rules** (thresholds are placeholders to be calibrated on a consented adult test set in 3A,
not truths):
- A state changes only after it persists for several seconds (smoothing), so a glance away is not recorded.
- `POSSIBLY_DISTRACTED` needs **both** head pose and eye direction to indicate "away" for a sustained
  period. One signal alone is `UNKNOWN`.
- Looking **down** is never counted as distracted (students take notes), and eyes closed briefly is a blink.
- Quality gates (brightness, face size, landmark confidence) send ambiguous samples to `UNKNOWN`.
- Face presence is reported separately from attention. "Face detected" never implies "paying attention".

**Reported metrics** are percentages of *estimable* playing time, always shown with **coverage** (the share
of watch time that could be estimated). Labels say **"Estimated focus"** and **"Possibly distracted"**, with
an explanation that this is an approximation and that **gaze does not show understanding or learning**.
Estimates are **never used for ranking, grading, penalties or automated decisions.**

---

## 8. Implementation roadmap

Each sub-stage is independently testable, ends with a review and needs its own approval. **No stage starts
without your written approval of the previous one.** Common to all stages: work on `phase1-ai-tutor`, no
commit, push or deployment without separate approval, no Firebase writes outside approved staging.

**Recommended execution order:** 3A, 3B, 3D, 3E, 3F (student and Admin), 3C, then 3F (teacher and parent).
Presence needs only consent, while identity is the riskiest and least certain part, so it goes last and
only if the owner wants it.

### Stage 3A: Model evaluation and architecture approval (no product code)
- **Output:** legal opinion on section 5.1 and the policy choice (P1, P2 or P3); written confirmation of the
  Face Landmarker `.task` licence and Google's model card; a decision on identity verification; evidence of
  provenance review for any identity model; a benchmark protocol; decisions D1-D13 (section 11).
- **Files likely to change:** `docs/` only (decision record). Optionally an offline benchmark harness kept
  outside the app.
- **APIs and collections:** none.
- **Dependencies:** none; no model is downloaded until the licence is confirmed in writing.
- **Security requirements:** benchmark only with consenting adult volunteers; no student data; no photos in
  the repository.
- **Tests:** a measurement plan: model size and load time on low-end laptops, frame rate, CPU use,
  accuracy under glasses, low light, head angle, and with several faces.
- **Acceptance criteria:** signed-off policy; licence evidence on file; measured performance is acceptable;
  owner approves 3B.
- **Risks and fallback:** counsel says minors cannot be monitored: choose P2 or P3 and continue with those.

### Stage 3B: Consent, age assurance and enrollment foundation
Split into B1 (consent and age, no biometrics) and B2 (face enrollment, only if identity verification is approved).
- **Files likely to change:** `api/consent.js`, `api/_lib/{policy,consent,audit,roles,crypto}.js`,
  `src/engagement/consent/*`, `firestore.rules`, `firestore.indexes.json`, `docs/PRIVACY_AND_RETENTION.md`,
  tests. B2 adds `api/face.js`, `api/_lib/faceTemplate.js`, `src/engagement/identity.js` (enroll).
- **APIs and collections:** `consent` (status, grant, withdraw); `ageAssurance`, `consentRecords`,
  `guardianLinks`, `auditLog`, and in B2 `faceTemplates`, `faceEnrollmentStatus`.
- **Dependencies:** B1 none. B2: an approved identity model and an ONNX runtime, only after 3A approval.
  Shared rate limiter and Firebase App Check before B2.
- **Security requirements:** append-only ledger; no client writes; template encrypted with a key outside the
  database; 1:1 only; recent sign-in for enrollment; withdrawal and deletion tested end to end; free-course
  and switch gates first.
- **Test cases:** free, unclassified, draft and invalid courses are refused; minors without a verified
  guardian are refused; client-claimed consent is ignored; withdrawal stops access immediately; deletion
  removes the template; a student cannot read or write another student's records; no image, embedding or
  token appears in logs; rules emulator tests pass on GitHub.
- **Acceptance criteria:** consent can be given, shown and withdrawn; every gate is server-enforced; the
  rules emulator run is green; switches remain `false` in production.
- **Risks and fallback:** no workable guardian-verification method: stay on P2 (adults only) or P3. Age
  assurance friction lowers uptake: keep the lecture fully usable without it.

### Stage 3C: Identity verification (only if approved)
- **Files likely to change:** `src/engagement/identity.js` (verify), `api/face.js`, `api/_lib/faceTemplate.js`,
  `src/engagement/IdentityGate.jsx`, `src/admin/ManualVerification.jsx`, rules, tests.
- **APIs and collections:** `face` verify and manual review; `verificationAttempts`, `auditLog`.
- **Dependencies:** the approved identity model and runtime; the shared rate limiter; App Check.
- **Security requirements:** 1:1 server-side comparison; per-session nonce; coarse results only; authorised
  reviewer role for manual review; every attempt audited; no raw score exposed to clients.
- **Test cases:** correct student matches; a different student does not; low light, no face, multiple
  faces, camera failure and timeout each lead to retry and then the manual path; the lecture never blocks
  indefinitely; template of another uid is unreachable; replayed nonce is refused; free courses refused.
- **Acceptance criteria:** measured false-accept and false-reject rates on a consented test set are
  documented and acceptable to the owner; the manual path works; a failed check never penalises a student.
- **Risks and fallback:** bias or poor accuracy, spoofing, provenance of the model. Fall back to the
  non-biometric check and teacher spot checks.

### Stage 3D: Live face presence and multiple-face detection
- **Files likely to change:** `src/engagement/{camera.js,CameraPreview.jsx,vision.js,aggregator.js}`,
  `TrackedPlayer.jsx` (hook-in), `api/lecture-session.js` and `api/_lib/lectureSession.js` (engagement
  fields), `public/mediapipe/*` (self-hosted, after licence confirmation), `package.json`, rules, tests.
- **APIs and collections:** extended `lecture-session` save; session counters and per-minute buckets.
- **Dependencies:** `@mediapipe/tasks-vision` (Apache-2.0 package) and the confirmed model file, with the
  hash pinned.
- **Security requirements:** consent and age gate first; the camera starts only after server-confirmed
  consent **and** browser permission; counters validated and bounded on the server; no frames sent or stored.
- **Test cases:** camera not started before consent or permission; stops on pause (per policy), end, close,
  unmount, route change, tab close and withdrawal; permission denied, device lost, second tab holding the
  camera; no-face and multiple-face timing; the circular preview shows the active indicator; free course
  never mounts the camera code; mocked streams in unit tests, and a manual real-browser checklist.
- **Acceptance criteria:** every exit path releases the camera (verified by tests and a manual check); counters
  match a scripted fake stream; the lecture is unaffected when the model fails to load.
- **Risks and fallback:** low-end devices slow down: lower the sampling rate or switch off automatically;
  model fails to load: plain playback and an "unavailable" state.

### Stage 3E: Approximate gaze and attention estimation
- **Files likely to change:** `src/engagement/{attention.js,qualityGate.js}`, tests, calibration notes in `docs/`.
- **APIs and collections:** none new; adds attention counters to session summaries.
- **Dependencies:** none beyond 3D.
- **Security requirements:** same as 3D; no per-frame data leaves the device.
- **Test cases:** table-driven tests with synthetic landmark and blendshape inputs: glance away is not
  recorded, sustained away is `POSSIBLY_DISTRACTED`, looking down is not distracted, blinks ignored,
  dim light and small face give `UNKNOWN`, both signals are required.
- **Acceptance criteria:** on a consented adult test set, the rules behave as documented, every report shows
  coverage, and the wording never claims understanding or learning.
- **Risks and fallback:** estimates are noisy, so widen thresholds and prefer `UNKNOWN`; if still unreliable,
  report presence only.

### Stage 3F: Student, Admin, Teacher and Parent analytics
Split into F1 (student), F2 (Admin), F3 (teacher), F4 (parent).
- **Files likely to change:** `api/reports.js`, `api/_lib/reportQueries.js`, `api/_lib/retention.js`,
  `src/pages/hub/StudentReport.jsx`, `src/admin/Reports.jsx`, `src/admin/Export.js`, rules, indexes, tests.
- **APIs and collections:** `reports` (student, admin, teacher, guardian, export); `reportRollups`,
  `teacherAssignments`, `guardianLinks`, `auditLog`.
- **Dependencies:** none heavy; a CSV writer, and a PDF generator only if the owner wants PDF.
- **Report content:**
  - Student: total lecture duration, actual watch time, completion % (from watched ranges, not just the
    furthest position), face detection %, estimated focus %, possibly distracted %, no-face time, camera
    unavailable time, pause and resume counts, weekly and monthly progress, always with coverage.
  - Admin: student-wise analytics, course, batch, subject and lecture filters, historical progress, CSV export.
  - Teacher: only assigned students, through `teacherAssignments`.
  - Parent: only a verified linked child, after guardian verification.
- **Security requirements:** role claim plus live assignment or link on every request; server-side filtering,
  never client-side; every read of someone else's data audited; exports logged and rate limited; no
  ranking or penalty views.
- **Test cases:** a student sees only their own report; a teacher cannot see unassigned students and loses
  access when the assignment is revoked; a guardian sees only the linked child and nothing without a verified
  link; Admin filters and pagination; export contents; metrics are correct for scripted sessions; free
  courses produce no engagement data.
- **Acceptance criteria:** numbers match scripted fixtures; role isolation tests pass; audit entries exist;
  rules emulator run is green.
- **Risks and fallback:** the data is too sparse or noisy for useful reports: show watch time and
  completion only, and hide engagement percentages below a coverage threshold. F3 and F4 stay postponed
  until the owner decides on teacher and parent accounts.

---

## 9. Test strategy

- **Unit:** pure functions (policy gate, state machine, aggregation, attention rules, report metrics) with
  table-driven tests; camera and vision mocked.
- **API:** the existing in-memory database harness runs every handler for each gate: free, unclassified,
  missing, draft and invalid courses; consent missing, expired, withdrawn; age band; roles; ownership; revoked
  access while a session is open; duplicate and out-of-order events.
- **Rules emulator:** every new collection (owner read, no client writes, teacher/guardian denial, template
  unreachable). Runs on GitHub Actions because the sandbox cannot download the emulator. **No rules
  behaviour is claimed as tested until that run is green.**
- **Privacy tests:** no image, embedding, token or personal data in logs, errors or stored documents (extends
  the existing scanners).
- **Manual browser checklist:** camera permission paths, indicator visibility, release of the camera on every
  exit, low-end laptop performance, phones, poor light, two tabs.
- **Acceptance evidence:** each stage ends with exact test results and an honest list of what was **not**
  verified.

---

## 10. Remaining limits that no stage fixes

- Face recognition and gaze estimation are approximate and make mistakes, differently for different people.
- A photo, a video or a friend can defeat identity checks without liveness detection.
- Engagement estimates describe where a face points, not what the student understands.
- Client-reported values can be tampered with; the server limits and cross-checks them but cannot prove them.
- The rate limiter is per instance until a shared store is added.
- None of this is legal advice; the owner needs qualified counsel for Sections 9(1), 9(3) and Rule 10.

---

## 11. Decisions needed from the owner

| # | Decision | Needed by |
|---|---|---|
| D1 | Obtain a lawyer's opinion on DPDP Section 9(3) and Fourth Schedule for an online course platform, including whether Phase 1 watch-time logging of minors is affected | 3A |
| D2 | Choose policy P1 (exempt and monitored), P2 (adults only) or P3 (no camera) | 3A |
| D3 | Age assurance method (DigiLocker token, school record, guardian record) | 3B |
| D4 | Guardian verification method and who operates it | 3B (if P1) |
| D5 | Do you want identity verification at all, or only the non-biometric fallback? | 3A |
| D6 | If yes: approve a model after a licence and training-data provenance review (SFace + YuNet is the only shortlisted candidate) | 3C |
| D7 | Written confirmation of the licence of Google's `face_landmarker.task` | 3D |
| D8 | Retention periods in section 5.5 | 3B |
| D9 | Camera policy while paused: release the camera (recommended) or keep it | 3D |
| D10 | Key management: Vercel Sensitive variable or Google Cloud KMS | 3B |
| D11 | Who performs manual identity review (Admin, a reviewer role) | 3C |
| D12 | Teacher and parent accounts: model them now or later | 3F |
| D13 | Vercel plan, to confirm serverless function limits and cron availability | 3B |

---

## 12. Sources (read on 29 Nov 2026)

Legal (secondary sources; confirm against the Gazette):
- 100xlawyers, "Processing Children's Data Under DPDP: Section 9" (https://100xlawyers.in/articles/dpdp-children-data-parental-consent)
- Sansa Legal, "Verifiable Parental Consent Under the DPDP Rules" (https://www.sansalegal.com/post/how-to-design-a-verifiable-parental-consent-process-under-the-dpdp-rules-2025)
- PrivacyLawHub, DPDP Rules 2025 Fourth Schedule (https://privacylawhub.com/bare-acts/dpdp-rules-2025/schedule-iv-fourth-schedule-exemptions-from-section-9-1-and-9-3-)
- LexOrbis, DPDP FAQs 2026 (https://www.lexorbis.com/wp-content/uploads/2026/10/DPDP-FAQs-2026.pdf)

Technology:
- MediaPipe Face Landmarker guide (https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
- Third-party licence note for `face_landmarker.task` (https://huggingface.co/spaces/Akjava/mediapipe-face-detect/blob/56e166f80522ec6a319d39ad0996e4590849521f/face_landmarker.task.txt)
- OpenCV Zoo SFace (https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/README.md)
- OpenCV Zoo YuNet (https://huggingface.co/opencv/face_detection_yunet/blob/main/README.md)
- InsightFace README (https://raw.githubusercontent.com/deepinsight/insightface/HEAD/README.md)
- WebGazer.js README (https://cdn.jsdelivr.net/gh/brownhci/webgazer@master/README.md)
- Human library README (https://cdn.jsdelivr.net/gh/vladmandic/human@main/README.md)
- face-api.js README (https://github.com/justadudewhohacks/face-api.js/blob/master/README.md)
