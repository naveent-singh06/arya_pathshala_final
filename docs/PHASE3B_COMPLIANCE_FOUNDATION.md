# Phase 3B: compliance foundation (technical safeguards)

Status: **technical groundwork only. It is not legal advice and does not make the product compliant with any law.**
No camera, face detection, identity recognition or biometric collection exists. Tracking is OFF for everyone,
because two server constants are deliberately `false` (see section 6). Verified by automated tests only; nothing
was run against the real Firebase, Vercel or a browser, and the Firestore rules are UNVERIFIED (emulator blocked here).

## 1. What data is collected, and why

| Data | Where | Why | Who can read it |
|---|---|---|---|
| Consent record: uid, course id, age band, age-verified flag, verification method + time, guardian status + method + times, status, policy version, created/updated/revoked/expiry times | `consents/{uid_courseId}` | To know whether tracking is allowed for this student and course, and to honour withdrawal and expiry | The student (own record), admins |
| Audit event: type, uid, course id, time, policy version; for admin actions also the admin uid, method and an opaque evidence reference | `auditEvents/{id}` | To prove who changed consent or verification and when | Admins only |
| Watch-time sessions (existing, Stage 1) | `lectureSessions` | Seconds watched per lecture | The student, admins |

**Not collected, by design:** camera images or video, face embeddings or any biometric template, identity documents
(no Aadhaar, passport, school ID or photo uploads), names, emails, phone numbers of students or guardians, device
fingerprints. The guardian has no account and nothing about the guardian (not even a name) is stored; only
"verified / rejected / withdrawn", a method, and dates. The evidence reference is an opaque id of an OFFLINE record
(for example a ticket number the school keeps itself); it lives in the audit log only, never in the student-readable record.

## 2. Age and guardian verification design

- **Self-declared age is never treated as verified.** The student picks an age band (under 13, 13 to 17, 18+). It is stored with `ageVerified: false`.
- **Only an administrator can verify** (`admin_verify_age`, signed `admin: true` claim, checked on the server). The verified band REPLACES the declared one, so a student who says "18+" but is verified as a minor becomes a minor.
- **Under 18 (or an unknown band) needs an independently verified guardian**: `admin_verify_guardian`. The student's tick-box, and any `guardian`/`ageVerified` field a student sends, are ignored.
- **Guardian withdrawal**: the guardian has no account, so an administrator records it (`admin_withdraw_guardian`). Effect is immediate.
- **Method**: the only value is `admin_review` (an administrator checked offline; nothing uploaded). It is a placeholder. No verification method has been legally approved; counsel must choose the real one (see the checklist).
- **Re-recording** keeps existing verification only if the age band and policy version are unchanged and consent was not withdrawn; otherwise verification starts again.
- **Expiry**: consent and guardian verification each carry an expiry (technical default 365 days; the real period is a legal decision). A missing or invalid expiry counts as expired (fail closed).

```
student: record (self-declared) ──► pending verification
admin:   verify age ──► (18+ ? done : needs guardian) ──► admin: verify guardian ──► verified
student: revoke ──► revoked (immediately ineligible)       guardian withdrawn ──► ineligible
expiry passes ──► ineligible                              policy version changes ──► ineligible
```

## 3. The eligibility decision (server, every call, nothing cached)

Tracking may run only if ALL are true: course published and explicitly `free: false`; monitoring resolves to ON
(Lecture > Batch > Course > OFF; a missing `free` field means FREE); consent exists, is not revoked, matches the
current policy version, has assent and is not expired; age is VERIFIED; for under-18: guardian is VERIFIED and not
expired; AND `MINORS_TRACKING_PERMITTED` is true; AND `CONSENT_WORKFLOW_VERIFIED` is true. The browser's opinion is never used.

## 4. Retention and deletion architecture

`api/_lib/retention.js`. Safe by default:
- **No default periods exist.** Records are kept until the school sets `RETENTION_*_DAYS` (names in `.env.example`).
- Deletion needs ALL of: a period set for that kind of record; `RETENTION_DELETION_ENABLED=true`; an administrator running `admin_retention_run` with `confirm: true`.
- `admin_retention_plan` is a dry run that returns counts only.
- It only ever touches `consents` and `auditEvents`, at most 500 records per run, and writes its own audit event.
- Nothing is scheduled. There is no cron. A person must run it.
- Known limit: it reads whole collections, which is fine at school scale but should become a date-filtered query before large volumes.

## 5. Firestore rules (UNVERIFIED)

`consents`: read by the owner only; no client write, update or delete. `auditEvents`: denied to every client (read and write). Admins see consent records and audit events only through the server API, which verifies the signed admin claim. No existing rule was loosened.
The rules and `tests/rules/consent.rules.test.js` (student, another signed-in person, signed-out, admin; read, edit, delete, forge) exist but have
never been executed: the emulator download is blocked here (HTTP 403). Run them on GitHub Actions before relying on them. The always-on text checks in `tests/api/rulesStatic.test.js` pass but only check the rules' text.

## 6. Switches that keep everything OFF

- `CONSENT_WORKFLOW_VERIFIED = false` (`api/_lib/lectureSession.js`).
- `MINORS_TRACKING_PERMITTED = false` (`api/_lib/consent.js`). This is stricter than "needs a guardian": until counsel decides whether anyone under 18 may be tracked at all, minors are refused even with a verified guardian.
- The consent form in the panel is hidden unless `REACT_APP_SHOW_CONSENT_FORM=true`. The notice text is marked DRAFT and `POLICY_VERSION` is now `draft-1` (it was `draft-0` when this page was written). Changing the version does not mean the text was legally reviewed or approved, and no real consent exists yet. See `docs/CAMERA_APPROVALS.md`.

## 7. Tests

`tests/api/compliance.test.js` (20): adult, 13 to 17 and under-13 flows; missing, rejected, withdrawn and expired guardian; revoked and expired consent; fail-closed records; unauthorised, student and signed-out access to admin actions; free and unclassified courses; retention (no policy, disabled, unconfirmed, confirmed; only named records deleted).
`tests/api/consent.test.js` (12) and `src/engagement/faceTracker/__tests__` cover the student paths and the panel.
