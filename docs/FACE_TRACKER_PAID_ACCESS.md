# Face Tracker: paid NEET access and the single free demo lecture

Status: server-side access policy only. **No camera, no face model, no biometric, no attendance identity check is enabled or built here.**
`CONSENT_WORKFLOW_VERIFIED=false`, `MINORS_TRACKING_PERMITTED=false`, `REACT_APP_FACE_TRACKER_CAMERA` unset and
`ATTENDANCE_WATCH_PROGRESS_ENABLED` unset all stay as they were, so nobody is eligible in production.

## Paid access
`users/{uid}/enrollments` is written by the student's own browser and the repository has no payment system, so neither proves payment.
Paid access is an **entitlement**: `entitlements/{uid}_{courseId}`, written only by `/api/consent` for a signed admin
(`admin_grant_entitlement`, `admin_revoke_entitlement`, `admin_list_entitlements`; reason required, audited, 1 to 400 days, NEET only,
the course must be published and `free: false`, an admin cannot grant themselves, and the target must be a real, enabled Firebase Auth
account: an unknown or disabled uid, an Auth outage or a missing lookup all refuse the grant and write nothing. Revoking does not need the
account to exist, so stale records can still be cleaned up). It is re-read on every eligibility, consent-record
and tracking-start request, so expiry or revocation applies at once. `evaluateTracking` returns `not_entitled` unless it is active.
The new collections have no Firestore rule, so the default deny applies (no rules change, nothing to deploy).
This records an administrator's decision; it does not process or check payments.

When a running session is refused because paid access ended, the server answers `403 tracking_revoked` with reason `not_entitled`
(consent withdrawn still answers `consent_revoked`).

## Erasure and retention (final policy)
1. **Consent withdrawal never touches paid access.** Withdrawing consent, and the camera-data erasure flows (`delete_my_reports`,
   `admin_erase_student_engagement`, scope `camera_tracking_data_only`), do not delete, revoke or shorten an entitlement. A student who
   withdraws can give consent again later without a new grant. Covered by separate tests.
2. **`admin_erase_student_entitlements` erases the paid-access records of one student after a verified deletion request.**
   It is **not** a complete account deletion. It deletes that student's `entitlements` records (any course), ends paid access at once, and
   redacts the entitlement audit events about them (point 3). It does **not** delete the Firebase Auth account, consent records, camera
   data, watch time, notes, progress or anything else; those need their own steps (camera data has its own erasure flow).
   Events where the deleted account itself acted as an administrator are not touched.
   - **Evidence: `evidenceRef` is NOT verified evidence.** It is an opaque id that an administrator types; the server checks only its
     format (letters, numbers, `-`, `_`). This repository has **no store of verified deletion requests**, so nothing can confirm that the
     request exists, is genuine or belongs to this student. Because of that the action is **blocked in production**: it needs a trusted
     verifier (`deps.verifyDeletionEvidence`, which must return exactly `true`) and `api/consent.js` wires none. Without one it answers
     `403 evidence_not_verifiable` and changes nothing; a verifier that says no answers `403 evidence_not_verified`, one that errors
     answers `503 evidence_check_unavailable`. **Blocker:** the owner must provide an independent source of verified deletion requests
     (for example a request register kept outside the admin's control) before this can be switched on. The verifier is a seam only; no
     verification system was built or assumed. Even with a verifier, the admin's `reason` and `evidenceRef` are recorded in the audit trail.
   - **Atomic, so no partial failure.** Deleting the records, redacting the audit events, writing the per-request record and writing the
     completion event are ONE database transaction. Either all of it happens or none of it. If any write fails the request fails with
     a generic 500, nothing changed, and no identifying audit detail can be left next to a deleted record (or the reverse). **Recovery:**
     repeat the same request. A student with more than 400 matching records is refused (`409 too_large_for_one_step`, nothing changed)
     rather than split into several steps; that case needs a developer.
   - **Idempotent and bound to one student.** Each processed request leaves `entitlementErasures/{evidenceRef}` holding a one-way
     SHA-256 hash of the uid (pseudonymous, not the uid), who ran it and the counts. The same evidence for the same student again is a
     no-op that returns the original counts with `alreadyCompleted: true` (it will never erase a grant made afterwards, and writes no
     second completion event). The same evidence for a different student is refused (`409 evidence_reused`). A new grant later needs
     a new, separately verified request to erase.
3. **Audit information kept, minimal.** For that student the `entitlement_granted` and `entitlement_revoked` events are rewritten to:
   event type, course, the acting ADMIN's id, the day (not the time) and the policy version, marked `erased`. The student's uid, the
   free-text reason, the exact expiry and the day count are removed. The completion event `entitlement_erased` names the admin, the
   evidence reference and counts, never the student. These events then follow `RETENTION_AUDIT_DAYS` like every other audit event.
4. **`RETENTION_ENTITLEMENT_DAYS` stays unset** (listed empty in `.env.example`, no default period) until a retention period is formally
   approved. When set, the planner (`api/_lib/retention.js`) only removes records already revoked or expired for longer than the period,
   never an active one, and only with `RETENTION_DELETION_ENABLED=true` plus an admin run with `confirm: true`.
5. **Still open (owner and lawyer):** a trusted source of verified deletion requests (without it the erasure stays blocked), the
   audit-retention period (`RETENTION_AUDIT_DAYS`), the entitlement retention period, and what an "account deletion" must remove across the
   whole product beyond paid-access records.

## Free demo lecture
`faceTrackerSettings/demo` holds at most one lecture id (`admin_set_demo_lecture`, `admin_clear_demo_lecture`). `demo_status` tells a
signed-in student whether the lecture they opened is that one; the page then shows a labelled, camera-free notice. It reads and writes
nothing about the student, grants no paid access and is not attendance. Unpublishing the lecture or removing the designation stops it.

## Not built (blockers)
Face profile photo and biometric enrolment (Module A), identity-verified attendance and liveness (Module B), DPP/practice monitoring
(Module D): need a lawyer's decisions (DPDP, minors, guardian consent, biometric classification), a secure encrypted template store,
an approved matching/liveness library and licence, and a DPP session model that does not exist yet. See `docs/LEGAL_READINESS_CHECKLIST.md`.
Class 9 and Class 10 are refused by design at the grant step.
