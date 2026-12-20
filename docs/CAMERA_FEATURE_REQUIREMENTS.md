# Opt-in camera attention estimate: requirements, status and blockers

Date: 2026-12-18. Status: **everything below is built behind switches that stay OFF. Nothing here turns the camera on, in production or in Preview.**
Not legal advice. No legal, guardian, retention or model approval is claimed. See `docs/CAMERA_APPROVALS.md` for the approvals record.

Intended rollout (owner's wish, not a decision): paid batches, **NEET first**; Class 9 and Class 10 considered later. Today the server
refuses Class 9/10 (`course_not_in_launch`) and any student under 18 (`MINORS_TRACKING_PERMITTED = false`).

## The 12 required behaviours

| # | Requirement | Status | Where | Tests |
|---|---|---|---|---|
| 1 | Camera OFF by default | Built | `cameraAdapter.js` (`cameraFeatureEnabled`, flag `REACT_APP_FACE_TRACKER_CAMERA` empty); server flag `FACE_TRACKER_ENGAGEMENT_ENABLED` empty | `mockedCameraStream.test.jsx` (config, flag-off, build-only cases) |
| 2 | Student must press "Start camera tracking" | Built | `FaceTrackerPanel.jsx` (`onStartCamera`) | `mockedCameraStream.test.jsx` (explicit interaction), `panelCamera.test.jsx` |
| 3 | Browser permission asked only after that action, and only after the server says eligible and the model is ready | Built | `trackingSession.js` order: server, model, camera | `trackingSession.test.js`, `mockedCameraStream.test.jsx` (ineligible, refusal, unapproved model) |
| 4 | Clear "Camera is ON" indicator | Built | `FaceTrackerPanel.jsx` (`ft-camera-on`) | `panelCamera.test.jsx`, `mockedCameraStream.test.jsx` |
| 5 | Working Stop button | Built | `FaceTrackerPanel.jsx` (`onStop`) | `mockedCameraStream.test.jsx` (tracks stopped) |
| 6 | Camera stops on Stop, leaving the lecture, tab close or session end, and consent withdrawal | Built | `trackingSession.js` (`stop`, `pagehide`), panel (unmount, withdraw: camera first, then record) | `mockedCameraStream.test.jsx`, `trackingSession.test.js` |
| 7 | No automatic camera activation or reconnect | Built | `trackingSession.js` (no auto-reconnect; "Restart camera" is a button) | `mockedCameraStream.test.jsx` (unplug, stop, denied: one `getUserMedia` call only) |
| 8 | No camera-based identity recognition | Built (by design) | `visionEngine.js` keeps only head angles, face size, brightness and face count | Allow-list test in `mockedCameraStream.test.jsx`; no identity code exists |
| 9 | No face images or video stored or uploaded | Built | Only numeric counters and presence intervals are sent; server recomputes | `mockedCameraStream.test.jsx` (allow-list, no capture/recording/storage API); engagement API tests |
| 10 | Estimates are approximate, never attendance, grades, rankings or discipline | Built (wording and design) | `ReportView.jsx`, student and admin pages, server `DISCLAIMER` | `consentAndLabels.test.jsx`, `reportPages.test.jsx`. See note A |
| 11 | Normal lecture playback works without camera permission or consent | Built | `TrackedPlayer` and `FaceTrackerPanel` are separate; the camera never gates the player or watch progress | `cameraIndependence.test.jsx` (new) |
| 12 | Paid entitlement checked independently of camera consent | Built | `evaluateTracking` needs `entitled === true` (`not_entitled`) on consent, session start and every save; consent never grants it | `tests/api/entitlement.test.js`, `mockedCameraStream.test.jsx` (`not_entitled`) |

**Note A (requirement 10, group level).** The admin page shows only a combined summary (after the window closes, at least 5 students).
A student can also see their **own** per-lecture report on `/attention-reports`. That is individual, visible only to that student,
and labelled approximate. If the owner wants strictly group-level output even for students, that is a product decision and a change
to remove the student report; it was not done here.

## What is implemented now (scaffolding behind OFF flags)
Explicit opt-in panel, permission-state handling (denied, no camera, busy, unsupported, lost), start/pause/resume/stop lifecycle,
cleanup on unmount and page exit, consent-state validation on the server, entitlement and monitoring checks, the draft EN/HI consent
text, approximate labels, and mocked-stream tests. This task added tests showing that lecture playback and watch progress do not
depend on camera consent or permission (`cameraIndependence.test.jsx`).

## What stays blocked, and why (nothing was switched on or invented)
| Blocker | Effect | Needs |
|---|---|---|
| `CONSENT_WORKFLOW_VERIFIED = false` | Server refuses tracking (`workflow_unavailable`) | Written legal sign-off on the consent workflow |
| `MINORS_TRACKING_PERMITTED = false` | Under-18 refused even with a guardian | Legal decision on minors and verifiable guardian consent. **Class 9/10 depend on this** |
| `MODEL.sha256 = null` | No vision model loads (`model_not_approved`) | Licence and use-case clearance, an exact model file and its hash |
| Consent text is `draft-1` | Not approved text; form hidden (`REACT_APP_SHOW_CONSENT_FORM` unset) | Lawyer-approved EN/HI wording |
| No retention periods | Nothing deleted automatically | Owner and legal decision |
| No real-browser calibration | Thresholds unvalidated on real people | Consenting adult testers; written report |
| Live env values not verified | "OFF in production" is not claimed | Authorised read of Vercel env |

## Not done here
No flag was changed. No model hash, legal approval, guardian consent or retention period was set or invented. Production and Preview
stay camera-off. Class 9/10 stay refused.
