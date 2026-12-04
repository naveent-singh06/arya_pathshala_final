# Phase 3D - Camera-based presence and attention ESTIMATES

Status: built, tested with fakes, **switched off everywhere**. Nothing here has been run against a real camera, a real
Firebase project or the real face model. Wording shown to students is DRAFT and not legally reviewed. This document does
not claim DPDP compliance and does not give legal advice.

## The locks (all must open; today all are closed)
1. Client build flag `REACT_APP_FACE_TRACKER_CAMERA=true` (unset).
2. Server env `FACE_TRACKER_ENGAGEMENT_ENABLED=true` (unset).
3. Existing eligibility (`evaluateTracking`): paid published course, monitoring ON (lecture > batch > course), current
   consent, age verified by an admin, guardian verified for under-18, `MINORS_TRACKING_PERMITTED` (false),
   `CONSENT_WORKFLOW_VERIFIED` (false). Anything missing = camera never requested.
4. Model gate: `visionEngine.MODEL.sha256` is `null`, so the loader throws `model_not_approved` before any camera prompt.
   No model file and no vision package is bundled or downloaded.

## Architecture
- `api/engagement.js` + `api/_lib/engagement.js`: actions start / save / end / report / my_reports / admin_reports.
  Server re-checks eligibility on every call, validates counters (caps, monotonic, growth <= real elapsed time),
  rate-limits (6 starts/min, 60 calls/min, saves >= 5 s apart), computes all percentages itself, ignores any
  client-sent percentage. There is NO automatic expiry: records are kept until deleted (student/admin deletion or a future retention run); the retention period is PENDING LEGAL APPROVAL and `RETENTION_ENGAGEMENT_DAYS` is empty. (The 24 h figure in the code only limits how long an unfinished session can still accept saves.) Admin views are audited. Function count is now 6.
- `firestore.rules`: `engagementSessions` readable by the owner only (admins use the aggregate API), never writable by clients; `activeEngagement`, `engagementWindows`, `engagementSnapshots`, `engagementErasures` have no browser access at all (static tests pass; emulator test written, NOT executed).
- Client (`src/engagement/faceTracker/`): `cameraAdapter` (only getUserMedia, video only, 320x240, <=15 fps),
  `visionEngine` (only face-library use; samples ~2.5/s; keeps only head angles, face size, brightness, face count),
  `attention` (coarse classifier + hold times), `aggregator` (time counters and presence intervals),
  `trackingSession` (flow, Pause/Resume/Stop; after an interruption the student restarts it with an explicit click, there is no automatic recovery), `FaceTrackerPanel` (below the player, never over it),
  `ReportView`, student page `/attention-reports`, admin page `/admin/content/attention`.
- Only counters and presence intervals leave the browser. No image, video, landmark or embedding is stored or sent
  (enforced by a static "privacy by construction" test).

## Behaviour
- Camera asked for only after the student presses "Start camera tracking" AND the server approved AND the model loaded.
- Red "Camera is ON" indicator while active. Pause releases the camera; Resume re-requests it; Stop releases it first.
- Camera is released on: Stop, lecture end, unmount/navigation, `pagehide`, consent withdrawal, a 403 from the server.
- Time is counted only while the video plays and the tab is visible. Hidden tab = paused time.
- States: facing screen / looking away (needs ~3 s, never from looking down) / face not detected / not enough confidence
  (dark, small, off-edge, detector error, doubtful pose) / more than one face (counted, never profiled). Doubt is never "away".
- Interruptions: camera lost -> up to 5 reconnect tries 3 s apart, else tracking ends ("camera_lost").
- Report: duration tracked, face present/absent, facing/away, unknown, uptime, interruptions. Labelled estimates; no
  ranking, no score, no discipline.

## Model licence (secondary-source check, not legal advice)
Candidate: MediaPipe Face Landmarker (landmarks, head pose, blendshapes; cannot identify people). Google's guide page
states no licence. The linked Hugging Face card (litert-community/MediaPipe-FaceLandmarker) lists Apache-2.0 but also says
surveillance or identity recognition is "explicitly out of scope", faces >80 deg rotated or <50% visible are out of scope,
and does not mention monitoring or training data. **Open question for the owner/lawyer: is classroom attention estimation
within the intended use?** Until answered the gate stays closed. Alternatives were not adopted.

## Browser compatibility (expected, NOT verified on real devices)
getUserMedia needs HTTPS and a recent Chrome/Edge/Firefox/Safari (desktop); WebAssembly/WebGL needed by the model.
Mobile browsers, low-end devices and Safari are untested; thresholds are uncalibrated.

## Remaining blockers
1. Model use-case/licence question above (then set `sha256`, host the file).
2. Indian privacy lawyer approval of the whole approach; `MINORS_TRACKING_PERMITTED` stays false.
3. `CONSENT_WORKFLOW_VERIFIED` stays false; verified age and guardian methods do not exist yet.
4. DPDP advice on notice, retention (no period is set; it is PENDING LEGAL APPROVAL), processors.
5. Firestore rules emulator tests unexecuted (download blocked).
6. Real-browser calibration of thresholds; battery/CPU measurement.
7. Vercel plan function limit (6 used; Hobby limit reported as 12, unconfirmed).
8. Camera feature must stay off in production until all above are closed.


## Window, aggregate report and deletion (code only; nothing enabled)

- **Window per lecture** (`engagementWindows/{lectureId}`, server only): no window = nothing tracked and no report. An admin sets the
  closing time explicitly (no default length); it can only be shortened or closed, never extended or reopened; every change is audited
  with a reason. 400 days ahead is only a typo guard on the date, never a default.
- **Admin report** = one frozen aggregate per lecture, only after the window closed, only for >= 5 distinct students with >= 60 tracked
  seconds each in an ended session (a technical threshold, not proof of attention). No uid, name, email or session id. A reason is
  required and the view is audited before data is returned (fails closed).
- **"Delete camera-tracking data"** deletes engagement sessions, active-session pointers and affected snapshots, and redacts uid, session id,
  course id and exact time (coarsened to the UTC day) on tracking audit events. It does NOT delete consent records, guardian evidence,
  lectureSessions watch time, the Firebase Auth account or other app data. If any step fails it stays pending and is retried
  (`admin_retry_erasures`, aggregate counts only); it is never reported as deleted until verified.

## Residual risks (not solved by this code)

- Retention period, audit-log retention and consent-record retention: PENDING LEGAL APPROVAL; Firestore backups / point-in-time recovery
  may still hold deleted data (not checked); whether `lectureSessions` must also be erased is a legal question.
- Differencing: two snapshots or a student's own report compared with a small group could narrow down individuals; 5 is a policy choice.
- Linkability of consent/audit records to a student remains until counsel decides what to keep.
- Automated tests use an in-memory database; they do not prove real camera, browser, Firebase, model-licence or legal readiness.

## Audit remediation (code only; nothing enabled, nothing deployed)

| Finding | Fix | Evidence |
|---|---|---|
| H1 camera lifecycle | `trackingSession.js`: phase re-checked after every awaited `camera.start()` (start, resume); a stream that opens after Stop, route exit, withdrawal or a hidden tab is closed at once; the visibility listener exists before the permission prompt; nothing reopens the camera by itself | deferred-camera tests in `trackingSession.test.js` (React, mocks only: no real camera or browser) |
| H2 snapshot vs erasure | `engagementMeta/erasureEpoch` counter raised by EVERY erasure run before it deletes anything; a snapshot is stored only inside a transaction that re-reads the epoch, and nothing is served if the epoch moved or an erasure is pending | `engagementRemediation.test.js` interleaves a full erasure into the middle of a report; the same tests fail against the pre-fix code (checked in a scratch copy). FakeDb now has optimistic transactions, but it is one process: this is NOT proof of behaviour on a real Firestore server |
| H3 admin direct reads | rules: no browser read of `auditEvents`, none by admins of `consents` or `lectureSessions`, owner reads kept; `engagementMeta` denied | static rules tests pass; emulator tests written and **NOT executed** (emulator download blocked), so the rules are not emulator-verified |
| M1 individual timelines | `admin_list_audit` never returns `tracking_started` / `tracking_ended` (400 `type_not_available` by type, filtered out by student) | `auditViewing.test.js` |
| M3 audit/erasure consistency | the "erased" audit record and the clearing of the pending flag are ONE transaction (all or nothing); `finishCourseErasure` updates only the flag fields (a concurrent consent or guardian change is never overwritten). If it fails, the state is "pending although the data is already deleted"; any retry finishes it and writes the record once | failure-injection tests in `engagementRemediation.test.js` |
| M5 reconnect | no automatic reconnect: after a hardware interruption the student must press "Restart camera" | React tests |
| M6 duplicate tabs | a second tab tells the first (BroadcastChannel) to stop its camera immediately; without the channel the server's 409 still stops it at the next save (up to 15 s) | React tests + server concurrency tests |

### Re-audit fixes (N1-N7; code only, nothing enabled, nothing deployed)

| Finding | Fix | Evidence |
|---|---|---|
| N1 Stop then Start while a permission prompt is open | `trackingSession.start()` is guarded by `startInFlight`: a second Start is refused until the first start flow (including a pending permission prompt or server call) has finished, so an older start can no longer be mistaken for the new one | two N1 tests in `trackingSession.test.js` (mocks only) |
| N3 lost updates on consent records | every consent change (`record`, `revoke`, admin age / guardian verification, guardian withdrawal) goes through `mutateConsent`: one transaction reads the CURRENT record, decides, and writes the record and its audit event together; a withdrawal or `erasurePending` can no longer be overwritten by a stale copy | `consentConcurrency.test.js` (FakeDb optimistic transactions, single process: NOT proof on real Firestore) |
| N2 course id for the pending-erasure check | the check covers the course of the window record, of the lecture and of every stored session; if none can be resolved it fails closed | `engagementCourseId.test.js` |
| N5 error logs | no `err.message`, provider detail or stack in any server log; code or name only | `errorLogging.test.js` (incl. a static scan of `api/`) |
| N6 stale docs | Firestore admin reads and camera "recovery" corrected in the Phase 3 docs | text review |
| N7 action list | `api/engagement.js` header lists all 12 actions; a test keeps it in sync with `STUDENT_ACTIONS` / `ADMIN_ACTIONS` | `errorLogging.test.js` is not involved; see `engagementActions.test.js` |

### Known limits and unresolved items
- **M2 rate limits are per serverless instance** (in-memory). They cannot be made reliable without shared infrastructure (a datastore-backed counter or an external limiter), which this change does not add. Data integrity does not depend on them (server clock and counter checks), but write volume and the admin report-view limit are best effort. The affected paths stay behind the closed switches and admin-only access.
- **L1** `erasureInProgress` is global for full erasures: one stuck erasure pauses ALL snapshot serving (availability only; the admin retry clears it).
- **L2/L3** unchanged by design: snapshot building reads one consent per student (cost, capped by `snapshot_too_large`); `admin_set_window` requires a paid course but not monitoring on.
- **L4** the student page now says deleting data does not withdraw consent.
- **L5** retention stays inert; if it is ever enabled it must also cover snapshots (a deleted-by-retention student's contribution would otherwise remain in a snapshot).
- **L6** the API error log no longer prints error messages (they can contain document paths with student ids).
- **L7** unchanged: per-second presence timelines per session are stored until deleted.
- A real Firestore transaction/contention test, the rules emulator tests, a real browser and camera test, model licensing and all legal items remain unexecuted or open.
