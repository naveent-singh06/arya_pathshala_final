# Security and validation audit: lecture sessions and monitoring controls (Stage 1 and 2)

Scope: `api/lecture-session.js`, `api/_lib/lectureSession.js`, `api/_lib/monitoring.js`,
`src/engagement/*`, `firestore.rules`, the Admin monitoring controls. Nothing here covers camera,
face, enrollment or identity recognition, which are not built.

## Status of verification (read this first)

| Check | Status |
|---|---|
| API tests (`npm run test:api`) | PASS, 104 of 104 |
| React tests | PASS, 208 of 208 (18 suites) |
| Production build | PASS |
| Server behaviour described in section 2a (free-course gate, revalidation on every save) | VERIFIED by API tests that execute the real handler against an in-memory database |
| Static checks of `firestore.rules` text (`tests/api/rulesStatic.test.js`) | PASS (text checks only, they do not run the rules) |
| Firestore emulator rules tests (`tests/rules/monitoring.rules.test.js`) | **UNVERIFIED, no rules behaviour is claimed as tested**. Written, never executed. The emulator download is blocked in this sandbox (HTTP 403, host `storage.googleapis.com` is not allowlisted). |
| New rules syntax | **UNVERIFIED**. No offline parser exists. The first real check is the GitHub run below. |

Do not publish `firestore.rules` until the GitHub run of the emulator tests is green.

### How to run the emulator tests on GitHub (no secrets, nothing is written to Firebase)
The workflow `.github/workflows/rules-test.yml` is in the working tree but not committed or pushed.
After you approve a commit and push of `phase1-ai-tutor`:
1. Open the repository on GitHub, then the **Actions** tab.
2. Choose **Firestore rules tests**. It also runs automatically on every push to `phase1-ai-tutor`.
3. If you start it by hand: **Run workflow**, branch `phase1-ai-tutor`. (A manual button can be missing for a
   workflow that exists only on a feature branch; a push triggers it anyway.)
4. A green run means the rules tests passed against the local emulator. Open the job log and confirm that
   `tests/rules/monitoring.rules.test.js` shows its tests as passed, not skipped.
5. If it is red, send me the failing test names and the log lines around them.

## 1. Firestore rules: the parent course CAN be checked

Earlier I reported that rules cannot read the parent course. That was wrong. Rules can use `get()` and
`exists()` on another document, and a batch or lecture already carries `classId`, which is the course
document id (`class-9`, `class-10`, `neet`, or an added course's id).

Implemented in `firestore.rules`:
- `courseAllowsMonitoring(classId)`: the course exists, `status == 'published'`, and
  `get('free', true) == false`. A missing `free` field defaults to **true** (free). A draft or unpublished
  course, a missing course, `true`, `'false'`, `0` or `null` all fail.
- `optSetting(d)`, used by batches and lectures: `inherit` and `off` are always allowed (they switch nothing
  on). `on` is allowed only when `courseAllowsMonitoring(d.classId)`. `classId` is validated by `okClass`
  before it is used in a path, and the rules run that check first.
- Courses (unchanged from Stage 2): `monitoring: 'on'` needs `free == false` in the same document.
- Enrollments (`users/{uid}/enrollments/{batchId}`): the batch must exist, be published, and its `classId`
  must equal the enrollment's `classId`. A made-up id, a draft batch or another course's batch is refused.
- `lectureSessions`: owner read only (earlier text said "owner or admin"; admins read through the server API, never from a browser), `create, update, delete: if false` for everyone. Students and
  admins cannot write sessions from a browser. Course, batch, lecture writes remain admin-only.

Cost: `get()` runs only when a document sets `monitoring: 'on'` (the `||` short-circuits), so ordinary
saves and bulk creates are unaffected. Each such write reads one course document, which is well inside
Firestore's limit of 10 document reads per rule evaluation.

**Limit that remains, and how it is covered.** Rules run only when a document is written. If an Admin later
marks a course Free, or unpublishes it, lectures and batches that already say `on` keep that stored value;
rules cannot rewrite other documents. This is not a bypass, because the server and the browser apply the
free-course rule again every time a lecture is played, and a stale `on` resolves to OFF
(`free_course`). Tested in `tests/api/lectureSession.test.js` and `src/engagement/__tests__/monitoring.test.js`.
A possible later improvement is a small Admin action that resets child settings to `inherit` when a course
is made free. It is not needed for safety.

Direct Firestore access: a student cannot write any monitoring setting (all content collections are
admin-write), cannot write lecture sessions, and cannot read other students' sessions. An Admin writing
directly is held to the same cross-document checks.

## 2a. Free courses and revoked access (server, VERIFIED by API tests)

These rules are enforced by `api/_lib/lectureSession.js`, independently of the browser and of Firestore rules.

**Starting a session.** `start` returns `403 tracking_not_available` and creates no session and no
watch-time record when the lecture's course is any of:
- marked `free: true`;
- unclassified (no `free` field);
- a non-boolean `free` value (a string such as `"false"`, `0`, `null`, an object);
- missing (no course document);
- a draft or unpublished course.

Batch and lecture settings are never consulted for these cases, so a lecture or batch that says
`monitoring: 'on'` changes nothing. A request for camera monitoring on such a course still returns the more
specific `403 monitoring_not_allowed`. Only an explicitly paid, published course (`free === false`) can have
a session. A paid course whose monitoring setting is off still allows plain watch-time sessions.
A lecture that is not published, or whose subject, chapter or topic is not published, still returns 404.

**Every save is revalidated.** Before accepting watch time, `save` re-reads the current lecture, its subject,
chapter and topic, and the course. If the course is no longer explicitly paid and published (it became free,
unclassified, missing, unpublished or invalid), or the lecture or one of its parents is no longer published,
`save` returns `403 tracking_revoked` and adds nothing. The check reads fresh data each time, so a paid course
turned free during an active session stops accepting watch time on the next save, even while batch and lecture
documents still contain `monitoring: 'on'`. If the course is made paid again, saves resume.
- The ownership check runs first. Another student's session id still returns `404 session_not_found`
  and reveals nothing about the lecture or its course.
- A database fault during the re-check is a `500`. It is never treated as a revocation and never silently allowed.
- Cost: about 5 Firestore reads per save (a client saves every 15 seconds). It is not cached, so revocation is immediate.

**End after revocation.** `end` stays allowed so a session can be closed safely. If access has been revoked,
`end` marks the session ended but ignores the reported watch time and position: the stored values stay as they
were, even if the client reports a larger number. After that, `save` returns 409 and a repeated `end` changes nothing.

**Ordinary playback is unaffected.** The browser already uses the plain YouTube player for these lectures and
never calls this API for them (tested in `src/engagement/__tests__/hubTopicPlayback.test.js`).

Tests: `tests/api/lectureSession.test.js` covers nine free, unclassified, missing, invalid and unpublished
course states (403, no record written), a paid-to-free change during an active session, an unclassified,
missing, draft or invalid course and each unpublished parent after the session started, a course made paid
again, end after revocation, the stranger case, and a database fault. These run for real.

## 2. Guardian consent correction

NEET is no longer exempt. `GUARDIAN_EXEMPT_COURSES` is removed. There is now a server constant
`CONSENT_WORKFLOW_VERIFIED = false`. While it is false, **every** request for camera or biometric
monitoring is refused with `403 consent_workflow_unavailable`, for every course, whatever the browser
claims (student agreement, guardian tick-box, age, adult flags). Nothing is written when it refuses.
- Consent is not derived from the course category. Age verification and a guardian-consent workflow do not
  exist yet, so nothing can satisfy it.
- No biometric enrollment exists or was added. Nothing collects face data.
- Fallback: the lecture plays normally. The current browser code never even asks for monitoring. What is
  tracked in a monitored lecture is watch time only, with no camera and no biometric data. The page says so.
- Not a legal conclusion. The real workflow (verified age, guardian consent, withdrawal) needs your
  decision and legal review before the constant can ever change.

## 3. Monitoring inheritance audit

Order, in `resolveMonitoring` (server `api/_lib/monitoring.js`, browser `src/engagement/monitoring.js`,
kept identical by `tests/api/monitoringParity.test.js`):

1. **Free-course rule, absolute priority.** Unless the course document exists, is published and has
   `free === false`, the result is OFF (`free_course`). Lecture and batch settings are never read.
   A missing course, a missing `free` field, `true`, a string and a draft course all mean FREE.
2. Lecture setting (`on` or `off`), if set.
3. Batch setting, if set (see below).
4. Course setting (`on` only if the course says so).
5. Otherwise OFF (`default_off`).

**Defect found and fixed.** A student who had joined no batch used to receive the settings of *every*
published batch that included the lecture's subject. So another batch set to `on` could switch monitoring
on for a student who was not in it. Now only batches the student has actually joined
(`users/{uid}/enrollments`, uid from the verified token) count. A student who joined none has no
batch-level setting, and the course setting applies. An enrollment pointing at a draft batch, another
course's batch or a made-up id changes nothing.

**Conflicting batches** (a student joined several batches for the same subject): `off` wins, then `on`,
otherwise inherit. Privacy-first: one explicit "no monitoring" setting among the student's own batches is
respected. A lecture-level setting still overrides the batch, by design.

Residual: enrollment is self-service (a student can join or leave a batch). So a student could join a
batch set to `off`. This is not a privilege escalation, since monitoring cannot be forced on a student in
any case (consent is refused above), but if paid batches must be admin-assigned, enrollment needs an
Admin-controlled flow. It is not built.

## 4. Security and API audit

| Area | Finding |
|---|---|
| Token verification | Bearer token verified with the Firebase Admin SDK on every action. Missing, malformed or invalid tokens return 401. Verification does not check for revoked tokens (`checkRevoked`). A revoked user keeps access until the token expires (up to 1 hour). Low risk here (watch-time data only). Can be enabled later at the cost of one extra call. |
| Student UID | Taken only from the verified token. A `uid` in the body is ignored (tested). |
| Session ownership | `save` and `end` load the session in a transaction and compare `uid`. Someone else's session returns 404, the same as a missing one. |
| Admin authorization | The session API has no admin action. Admins read sessions through the Firestore rule (`admin` custom claim). Admin writes to content go through the rules above. |
| Rate limiting | `start`: 10 per minute per student. `save`: one per session per 2 seconds. In memory, per server instance. See below. |
| Session expiry | A session older than 24 hours is refused (409). `end` on an ended session is idempotent. |
| Free courses and revocation | Free, unclassified, missing, invalid and unpublished courses cannot start a session (403). Every save re-reads the lecture and course and refuses (403) once access is revoked. `end` closes without adding watch time. See section 2a. |
| Watch-time manipulation | Server clock sets the start. Reported time cannot exceed elapsed time at 2x plus 10 seconds, can never decrease, caps at 12 hours. A client that plays at 2x for real can still report that; this is inherent to any client-reported time. Values are sanitized as finite numbers. |
| Duplicate events | Client timer ignores repeated play and pause, seeks and stalls. Server `end` is idempotent and `save` is cumulative. |
| Unpublished content | The lecture, its subject, chapter and topic must be published to start (404). A draft or missing course is treated as free and cannot start a session (403). Both are re-checked on every save (403 `tracking_revoked`). |
| Direct API abuse | Method must be POST. Body must be a JSON object. IDs match a strict pattern. `monitoring` must be an object. Unknown fields are ignored and never stored. Errors return fixed messages and codes, with no stack traces. `save` cannot create a session. Session ids are 128-bit random. |
| Gap noted, not fixed | The lecture's `classId` is not cross-checked against its subject's, chapter's and topic's `classId`. Only an Admin can create such a mismatch. A hardening step for a later stage. |

### In-memory rate limiter: limitation and proposal
Vercel runs several short-lived serverless instances, and each keeps its own counters. So the limit is
per instance, not global: a client that is spread across instances can exceed it, and counters vanish when
an instance is recycled. It is a cheap brake, not a security boundary. The other defences do not depend on
it: the server-clock cap on watch time, the strict ownership check, and idempotent saves.

Proposal for production, in order of effort:
1. Firebase App Check on `/api/lecture-session` (rejects calls from outside the real app).
2. A shared counter in a managed store (Upstash Redis or Vercel KV, using an atomic increment with a TTL)
   keyed by uid. Replace `createLimiter` in `lectureSession.js`; the interface (`start(uid)`, `save(id)`) stays.
3. Vercel Firewall rate-limit rules by IP in front of the route.
4. A cap on active sessions per student, enforced in a transaction.

## Remaining risks (as of this document)
1. **Firestore rules are UNVERIFIED.** The rules tests exist but have never executed here (emulator blocked, HTTP 403).
   The new `get()` / `exists()` syntax has not been parsed by anything. Do not publish `firestore.rules` before the
   GitHub emulator run is green. The server behaviour in section 2a does not depend on the rules.
2. **Legacy `/facerecog`** (and `/attendance`, `/studregister`, `/personalattendance`) are routed without any guard in
   `src/App.js`, the student dashboard lists "Face recognition" for every signed-in student, and the admin dashboard
   links to it. It opens the visitor's camera and posts to `http://localhost:5000`, so it only works where a Flask
   backend runs on the visitor's own machine. Not changed. Proposed separate fix: a role guard on the legacy routes
   (admin for `/facerecog`, `/attendance`, `/studregister`, signed-in for the others), hide the tool cards behind a
   default-off setting, leave the code in place.
3. The in-memory rate limiter is per instance (see above). Verified age and guardian consent do not exist, so camera
   and biometric monitoring are refused for everyone.
4. Nothing was tested in a real browser, a real Firebase project or Vercel.
5. Student photos, `student_embeddings.pkl` and `authentication-backend/` are still tracked. Rotating the exposed
   MongoDB credential is the owner's task.
6. Low-risk gaps: revoked tokens stay valid until they expire; a lecture's course is not cross-checked against its
   subject's, chapter's and topic's course (only an Admin could set that up); batch enrollment is self-service.

## Files changed in this pass
- `firestore.rules` (cross-document monitoring check, enrollment check)
- `api/_lib/lectureSession.js` (no course exempt from consent, enrolled batches only; free-course gate on `start`;
  revalidation on every `save`; `end` after revocation adds nothing)
- `api/_lib/monitoring.js`, `src/engagement/monitoring.js` (`candidateBatches`: enrolled batches only)
- Tests: `tests/api/lectureSession.test.js` (also covers section 2a), `tests/api/monitoring.test.js`, `tests/api/rulesStatic.test.js`,
  `tests/rules/monitoring.rules.test.js`, `src/engagement/__tests__/monitoring.test.js`
- `docs/SECURITY_AUDIT_STAGE1_2.md` (this file)

Nothing was committed, pushed, merged or deployed. No Firebase or Vercel setting was touched.
