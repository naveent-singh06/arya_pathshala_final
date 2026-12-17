# Face Tracker foundation (Phase 3, first stage)

Status: foundation only. **No camera is used. No face model is loaded. No biometric data is collected or stored.**
Everything below was built and tested with automated tests only. Nothing was run against the real Firebase,
Vercel or a real browser, and the Firestore rules additions are UNVERIFIED (the emulator has not run).

> Updated for Phase 3B: verification fields, expiry, admin verification actions and retention now exist. See `docs/PHASE3B_COMPLIANCE_FOUNDATION.md` and `docs/LEGAL_READINESS_CHECKLIST.md`. Where this older page says age is "only self-declared", that remains true until an admin verifies it.

## What exists

| Piece | Where | What it does |
|---|---|---|
| Status panel | `src/engagement/faceTracker/FaceTrackerPanel.jsx` | Shown BELOW the lecture video for monitored lectures only. Shows camera, permission, tracking and consent status, the privacy notice, a Stop tracking button and (if consent exists) Withdraw my consent. |
| Tracker state machine | `trackerController.js` | `off` / `active` / `stopped`. Starts only if the server says `eligible === true` AND a real camera adapter exists. The only adapter today cannot start. |
| Consent client | `consentClient.js` | Calls `/api/consent`; any failure means tracking OFF. |
| Privacy text | `consentText.js` | DRAFT, not legally reviewed. `POLICY_VERSION = 'draft-1'` (earlier `draft-0`); neither is legally approved. |
| Consent API | `api/consent.js`, `api/_lib/consent.js` | `eligibility`, `record`, `revoke`. Sign-in required, App Check guard (off by default), per-user rate limit, audit events. |
| Rules | `firestore.rules` | `consents`: owner-only read; `auditEvents`: no client access at all (deny-all); no browser writes to either. Admins read both ONLY through the server API (`api/consent.js`), never from the browser. UNVERIFIED. |
| Admin controls | existing `src/admin/*` | Lecture, batch and course monitoring settings (Lecture -> Batch -> Course -> OFF) already existed; verified by tests, not rebuilt. |

## The single eligibility rule (server)

Tracking may run only if ALL are true: course is published and explicitly `free: false`; monitoring resolves to ON;
consent is on file, not revoked, for the current policy version; age is VERIFIED; a guardian is VERIFIED for anyone
not in the 18+ band; and the server constant `CONSENT_WORKFLOW_VERIFIED` is true. Anything missing, unknown or
failing means OFF. A missing `free` field means FREE. Today the answer is always OFF, for three reasons: age is only
self-declared, no guardian verification exists, and the switch is false.

## Consent model

- Age bands: `under13`, `13to17`, `18plus`, self-declared (`ageVerified: false` always).
- Under 18 (or unknown): status `pending_guardian`. A student's own tick-box is never guardian consent.
- 18+: `student_assent_recorded`. Still not enough on its own, because age is not verified.
- Revocation: always allowed for the owner, even after a course turns free. Idempotent. Audited.
- Stored per consent: uid, courseId, ageBand, ageVerified, studentAssent, guardian status, status, policyVersion, timestamps.
  No name, email, photo, frame or embedding. Audit events: type, uid, courseId, time, policyVersion (and ageBand when recorded).
- The consent form in the panel is hidden unless `REACT_APP_SHOW_CONSENT_FORM=true`, so no one is asked for age or consent
  under a draft notice until a lawyer has reviewed it.

## Not built (deliberately)

Camera access, face detection, identity recognition, liveness, guardian verification, age verification, reports,
attendance or marks decisions, data retention jobs. Face presence is never treated as attention or learning.

## Remaining prerequisites before ANY camera code

1. Indian privacy-law advice (DPDP Act 2023 and rules; children's data, verifiable parental consent, the educational-institution exemption).
2. Final privacy notice and consent wording, then a new `POLICY_VERSION`.
3. A real age and guardian verification process, built and reviewed.
4. Retention and deletion policy for consent and audit records.
5. A reviewed decision on the face-detection library and its model licence.
6. Rules emulator tests executed (GitHub Actions run) and a real-browser check.
7. Vercel plan check: this adds a fifth serverless function (`api/consent.js`).

## Operating notes

- New environment variables: none required. Optional: `REACT_APP_SHOW_CONSENT_FORM` (leave unset).
- New collections `consents` and `auditEvents` are created on first server write only; none was written during development.
- The in-memory rate limiter is per server instance (same limitation as `/api/lecture-session`).
