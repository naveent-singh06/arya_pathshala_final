# Camera attention estimate: approvals and readiness record

Status: **NOT APPROVED FOR ANY USE. The camera and the Face Tracker are OFF everywhere.**
Last updated: 2026-12-17 (Phase 1 of the camera readiness plan, after the audit cleanup).

This file is a record, not a permission. It is not legal advice and it does not claim that the feature complies with any
law (for example the DPDP Act, 2023). Nothing in this file switches anything on. A box is ticked **only** when the written
evidence exists and is linked in the "Evidence" column. Today **no approval below is complete**. If an entry is unclear,
treat it as NOT done.

Legend: `[ ]` not done, `[~]` partly done (the missing part is named), `[x]` done with evidence.

## 1. The switches (must all stay as shown until section 9 is fully signed)

**What this section can and cannot say.** Everything in the "Repository evidence" column was observed in files of this repository
(`.env.example`, source code) on 2026-12-17. That is repository-level configuration evidence only. **The live Vercel environment
variables (Production, Preview, Development) and the live Firebase settings have NOT been independently verified.** Nobody has
inspected them with authorised access for this record. So this file does **not** state that any switch is OFF in production. It states
only what the repository contains and what the automated tests check. Someone with authorised Vercel access must read the real values
and write the result and date here (section 9, step 0).

Two different things look alike and must not be mixed up:
- **Explicitly configured OFF:** a line such as `REACT_APP_FACE_TRACKER_CAMERA=` exists in `.env.example` with an empty value.
- **Entry absent:** the name does not appear in `.env.example` at all. The code then treats the variable as not set, which is OFF by
  the code's own default, but nobody has "configured" it. Only `.env.example` is a template; it is not the live environment.

| Switch | Where | Required value today | Repository evidence (observed in files) | Live value | Covered by automated tests? |
|---|---|---|---|---|---|
| `REACT_APP_FACE_TRACKER_CAMERA` | client build env | unset / empty | **Explicit empty entry** at `.env.example:65`; code default OFF (`cameraFeatureEnabled`) | NOT verified | **Yes.** `mockedCameraStream.test.jsx` checks the `.env.example` line is empty and that the helper is false for unset, empty and non-`"true"` values. |
| `FACE_TRACKER_ENGAGEMENT_ENABLED` | server env | unset | **Explicit empty entry** at `.env.example:68`; server default OFF | NOT verified | **Yes.** `.env.example` has no value (`mockedCameraStream.test.jsx`); server refusal `engagement_disabled` is tested in `tests/api/engagementSessions.test.js`. |
| `CONSENT_WORKFLOW_VERIFIED` | `api/_lib/lectureSession.js:56` | `false` | Hard-coded `false` in source | Not an env var; it is in the deployed code only if this branch is deployed (not verified) | **Yes.** Source text is checked (`mockedCameraStream.test.jsx`). |
| `MINORS_TRACKING_PERMITTED` | `api/_lib/consent.js:39` | `false` | Hard-coded `false` in source | Same as above | **Yes.** Source text is checked; behaviour covered by API tests. |
| `MODEL.sha256` | `src/engagement/faceTracker/visionEngine.js:15` | `null` (no approved model) | `null` in source | Same as above | **Yes.** `expect(MODEL.sha256).toBeNull()` and the real engine's `model_not_approved` refusal. |
| `REACT_APP_SHOW_CONSENT_FORM` | client build env | unset | **Entry absent** from `.env.example`; code default hidden (`=== 'true'`) | NOT verified | **Partly.** Tests show the form is hidden when the prop is not passed; no test reads the env or `.env.example` for this name. |
| `ATTENDANCE_WATCH_PROGRESS_ENABLED` | server env | unset (separate feature; camera is never attendance) | **Entry absent** from `.env.example`; code default OFF | NOT verified | **Not by the Phase 1 tests.** Existing attendance tests (`tests/api/attendanceId.test.js`) check that empty and non-`"true"` values mean OFF. |

Not guarded by any test: whether Vercel has any of these names set to a value. A test cannot see Vercel.

## 2. Technical readiness

| Item | Status | Notes |
|---|---|---|
| Camera adapter: video only, small, no audio, `stop()` releases all tracks | `[x]` built and tested with a mocked camera | `cameraAdapter.js` |
| Camera never opens by itself; only on student's button, after server eligibility and model ready | `[x]` built and tested with a mocked camera | `trackingSession.js` |
| Visible "Camera is ON" sign, Stop, Pause/Resume, no auto-reconnect | `[x]` built and tested with a mocked camera | `FaceTrackerPanel.jsx` |
| Stops on Stop, lecture end, leaving page, tab close, consent withdrawal, server 403 | `[x]` tested with a mocked camera | |
| No image, video or face data is sent or stored (numbers only) | `[x]` tested (allow-list of fields, with a fake vision engine) | Per-second timelines (presence intervals) ARE stored until deleted; see residual risks. **Not tested:** the real vision engine's brightness code (`visionEngine.js` `readBrightness`) draws the video into a 32x24 offscreen canvas and reads pixels in memory. It is not sent or stored, but no automated test exercises that real code path. |
| Server recomputes numbers, rate limits, window rules, minimum group size 5 | `[x]` built, tested | `api/_lib/engagement.js`; rate limits are per instance |
| Consent records, withdrawal, age/guardian verification API, audit events | `[~]` built and tested; no real operating procedure | see section 5 |
| Firestore rules for consent/engagement collections | `[~]` 58/58 on CI emulator; not run locally | |
| Concurrency of the server on real Firestore | `[ ]` tested on an in-memory fake only | |
| Real-browser behaviour with a real camera | `[ ]` never done | see section 7 |
| Vision model | `[ ]` none bundled, none approved | see section 4 |
| Vercel function-count limit for the engagement endpoint | `[ ]` open | see `PHASE3D_CAMERA_TRACKING.md` |

## 3. Legal review status

| Item | Status | Evidence |
|---|---|---|
| Lawyer engaged and instructed with `LEGAL_READINESS_CHECKLIST.md` | `[ ]` | none |
| Written answers to the open legal questions (list below) | `[ ]` | none |
| Consent wording (English and Hindi) reviewed and approved in writing | `[ ]` Drafts exist, labelled "DRAFT – PENDING LEGAL REVIEW" | `consentText.js` (`POLICY_VERSION = 'draft-1'`) |
| Written statement that the school may run this feature at all | `[ ]` | none |

Open legal questions (also kept in `LEGAL_OPEN_QUESTIONS` in `consentText.js`; fuller list in `LEGAL_READINESS_CHECKLIST.md`).
None of them is answered:

1. Is the school a Data Fiduciary, and does any exemption apply?
2. Is on-device face detection (face position and head angle, no identity) biometric or sensitive personal data?
3. Students under 18: is camera estimation permitted at all, and what counts as verifiable parental consent?
4. How is age verified, and who verifies it?
5. Is the wording, language and level of the notice acceptable?
6. Is the purpose specific enough, and is any other use excluded?
7. How long may the numbers be kept, and how is deletion proven?
8. How long is a consent valid, and what must happen when the wording changes?
9. What rights do a student and a guardian have, and how are they handled?
10. What is the breach-response duty, and who handles it?
11. Which processors and storage locations are involved, and does any data go abroad?
12. May combined summaries go to teachers or parents, and in what form?
13. Who may read audit logs, and for how long are they kept?
14. Is the vision model licence suitable for a paid, student-facing product?

## 4. Model licensing approval status

| Item | Status | Evidence |
|---|---|---|
| MediaPipe Face Landmarker: licence and intended-use clearance | `[ ]` not cleared. The model card lists surveillance and identity recognition as out of scope; use-case fit unconfirmed. | `PHASE3D_MODEL_LICENSING_AUDIT.md` |
| YuNet fallback: provenance clearance | `[ ]` not cleared. Code licence is MIT, but the training data (WIDER FACE / SCRFD labels) is non-commercial; whether that reaches the weights is unanswered. | `PHASE3D_YUNET_LICENSING_AUDIT.md` |
| Written confirmation from model authors or a lawyer | `[ ]` | none |
| Exact model file chosen, hosted by us, `MODEL.sha256` pinned | `[ ]` `MODEL.sha256` stays `null` | `visionEngine.js` |
| Presence-only option (no direction estimate) considered | `[ ]` open design choice | |

While `MODEL.sha256` is `null`, the code refuses to load any model (`model_not_approved`) and the camera is never requested.

## 5. Consent and guardian verification requirements

Requirements (the design already follows them; the process around it does not exist yet):

- Camera consent is separate from account creation, enrolment and paid access. Having an account or a paid batch is never consent.
- Consent is voluntary, informed (approved text, EN and HI), revocable at any time, and the camera stops before withdrawal is recorded.
- A changed notice (new `POLICY_VERSION`) invalidates older consent. Client and server values must be changed together.
- Under 18: tracking stays refused (`MINORS_TRACKING_PERMITTED = false`) even with a verified guardian, until written legal approval says otherwise.
- The tick-box is never guardian consent. A guardian must be verified by an admin through an approved procedure.
- Paid entitlement (`entitlements/{uid}_{courseId}`, admin-granted, NEET only) is required in addition to consent.

| Item | Status |
|---|---|
| Approved consent text, EN and HI | `[ ]` |
| Age-verification procedure (who, what proof, where stored) | `[ ]` |
| Guardian-verification procedure (identity, relationship, proof, expiry, withdrawal) | `[ ]` |
| Decision on students under 18 | `[ ]` |
| Student and guardian rights handling (access, correction, deletion, complaint) | `[ ]` |
| Consent form shown to students (`REACT_APP_SHOW_CONSENT_FORM`) | `[ ]` stays hidden until the text is approved |

## 6. Retention and deletion requirements

| Item | Status |
|---|---|
| Retention period for session counters and presence intervals decided in writing | `[ ]` (`RETENTION_ENGAGEMENT_DAYS` is intentionally empty; no default) |
| Retention for consent records and audit events decided in writing | `[ ]` |
| Scheduled deletion job reviewed and enabled | `[ ]` off by default |
| Student self-deletion of camera-tracking data | `[x]` built (`delete_my_reports`); not run on real data |
| Admin erasure of one student's camera data | `[~]` built; production use blocked until a trusted way to verify the requester exists |
| Backups and exports: how deleted data leaves them | `[ ]` not decided |
| Proof of deletion (what is recorded) | `[ ]` |

## 7. Real-browser calibration requirements

The thresholds in `attention.js` have **not** been validated on real people. Before any pilot:

- `[ ]` Test with a real camera and **volunteer staff or adult testers who gave informed consent** (never student footage, never recorded).
- `[ ]` Several lighting conditions, glasses, head positions, note-taking (looking down), second person in view, low-end laptops and phones.
- `[ ]` Measure how often "not enough confidence" appears and confirm it is never counted as looking away.
- `[ ]` Check browsers: current Chrome, Edge, Firefox, Safari, Android Chrome; permission denied/blocked/revoked behaviour on each.
- `[ ]` Check that the red "Camera is ON" sign matches the browser's own camera light, and Stop turns it off at once.
- `[ ]` Record results in writing. Do not store any frame or recording from these tests.

## 8. Required written approvals

| # | Approval | Who | Status | Evidence |
|---|---|---|---|---|
| 1 | Legal opinion on the open questions in section 3 | Lawyer | `[ ]` | |
| 2 | Consent notice EN and HI, final wording | Lawyer and school | `[ ]` | |
| 3 | Decision on under-18 students and guardian process | Lawyer and school | `[ ]` | |
| 4 | Model licence and use-case clearance, exact file and hash | Lawyer / model authors | `[ ]` | |
| 5 | Retention and deletion periods | School and lawyer | `[ ]` | |
| 6 | Accepted residual risks (section 10) | School owner | `[ ]` | |
| 7 | Real-browser calibration report | Project owner | `[ ]` | |
| 8 | Written permission to flip `CONSENT_WORKFLOW_VERIFIED` | School owner, after 1 to 3 | `[ ]` | |
| 9 | Written permission to flip `MINORS_TRACKING_PERMITTED` (if ever) | Lawyer and school owner | `[ ]` | |
| 10 | Written permission for a limited pilot (who, how many, how long) | School owner | `[ ]` | |

## 9. Production activation checklist

Do **not** start any step until every item in section 8 is `[x]` with linked evidence. Each switch is a separate, explicit decision
made by the owner in writing, one at a time, with a way to switch it off again.

0. `[ ]` An authorised person has read the **live** Vercel environment variables (Production, Preview, Development) and recorded the real values of the section 1 switches, with the date. Until then "OFF in production" is unverified.
1. `[ ]` All section 8 approvals are complete and linked.
2. `[ ]` Approved consent text is in `consentText.js`; `POLICY_VERSION` bumped in client and server together.
3. `[ ]` Approved model file hosted by us; `MODEL.sha256` set to its hash in a reviewed change.
4. `[ ]` Retention and deletion periods configured; deletion job tested.
5. `[ ]` Real-Firestore rules and concurrency tests run and recorded.
6. `[ ]` Real-browser calibration report accepted.
7. `[ ]` `CONSENT_WORKFLOW_VERIFIED` set by a reviewed change, after owner's written permission.
8. `[ ]` Server `FACE_TRACKER_ENGAGEMENT_ENABLED` set for the pilot environment only.
9. `[ ]` Client `REACT_APP_FACE_TRACKER_CAMERA=true` for the pilot build only, not globally.
10. `[ ]` Pilot limited to adult, consenting, entitled NEET students in one named batch; first lecture has an admin-set window.
11. `[ ]` Someone is named to watch for problems and can switch the camera off (unset the client flag) the same day.
12. `[ ]` After the pilot: review results, deletion, complaints; decide in writing whether to continue.

## 10. Outstanding blockers (today)

1. No approved vision model (licence and use-case unresolved). The camera cannot produce any estimate.
2. No lawyer review: consent text is a draft; 14 open legal questions.
3. Under-18 handling and guardian verification: no legal decision, no operating procedure.
4. `CONSENT_WORKFLOW_VERIFIED` and `MINORS_TRACKING_PERMITTED` are `false` on purpose.
5. Retention and deletion periods undecided; backup behaviour undecided.
6. No real-browser, real-camera calibration.
7. Firestore rules not run locally; concurrency verified only on an in-memory fake.
8. Vercel function-count limit for the engagement endpoint unresolved.
9. Residual risks not signed: comparing reports across lectures can narrow down individuals; per-second presence intervals
   stay stored until deleted; rate limits are per server instance; a small group (the minimum is 5) can still be sensitive.
10. Entitlement erasure is blocked in production (no trusted requester verification).
11. Live Vercel environment values have not been verified with authorised access (section 1).
12. The real brightness/canvas code path of the vision engine has no automated test (section 2).

## 11. What the estimate must never be used for

Not for marks, grades, ranking, attendance, punishment, discipline, comparing students, or telling parents or teachers about one
student. Looking at the screen does not prove learning or attention. The student pages and the admin page show these words
("Approximate attention estimate"); tests check that the label is present.

## 12. Known wording issues in student pages

- `src/pages/AttentionReports.jsx` (student report page intro) and `src/pages/Dashboard.jsx` (link caption, shown only when the
  camera build flag is on) used the older words "Rough estimates" / "estimates, not learning scores". They were changed in the
  Phase 1 cleanup (working tree, not yet committed) to "Approximate attention estimates", with the statements that looking at the
  screen does not prove learning and that this is not a grade, ranking, disciplinary decision or verified attendance. The report page
  text is covered by a test; the Dashboard caption is not (it renders only when the camera flag is on, and the Dashboard is not
  rendered in these tests).
- The Hindi consent text has not been read by a native or legal reviewer.

## 13. Change log

- 2026-12-17: file created (Phase 1). Consent text drafted in English and Hindi, `POLICY_VERSION` moved `draft-0` to `draft-1`
  because the wording changed in substance (no real consent exists, so nothing is invalidated). Labels changed to
  "Approximate attention estimate". Mocked-camera tests added. No switch was changed.
- 2026-12-17 (cleanup after the read-only audit): section 1 now separates repository evidence from live values (live Vercel values
  NOT verified), explicit-empty entries from absent entries, and tested from untested switches. Stale `draft-0` statements in four
  other docs were updated to `draft-1` (historical mentions kept). Student page wording aligned. Test lint errors fixed and one
  over-claiming test renamed. No switch was changed; no approval was marked complete.

## Change log: 2026-12-18
Added `docs/CAMERA_FEATURE_REQUIREMENTS.md` (12 behaviours mapped to code, tests and blockers). Docs and tests only; no approval marked complete and no flag changed.
