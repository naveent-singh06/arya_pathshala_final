# Watch-progress attendance: Phase 1.1 blocker review

Status: **REVIEW AND PLAN ONLY. No source code, rules, indexes, environment values or Admin code were changed to write this.**
Baseline: branch `phase3d-camera-review`, commit `e64f0cb`, with the uncommitted Phase 1 work described in
`docs/ATTENDANCE_WATCH_PROGRESS.md` (Phase 0 spec plus "Phase 1 implementation notes"). The attendance flag
`ATTENDANCE_WATCH_PROGRESS_ENABLED` is set nowhere and stays OFF.

Labels: **(verified)** = read in the code or run in this session. **(inferred)** = reasoning from the code, not run.
**(proposed)** = design that does not exist yet. Nothing proposed here has been tried against a real Firestore server.

## 0. Bottom line

Attendance is **not activation-ready**, for five reasons. Two of them mean no record can be created at all today:

| # | Blocker | Effect today | Severity |
|---|---|---|---|
| 1 | Enrolment is checked only when the record is created; eligible credit is not tied to enrolment at all. And `enrolledAt` cannot be trusted. | A student can watch fully while not enrolled, join later, and get a record on the next eligible save. | Integrity gap |
| 2 | Nothing writes a publication time, and the rules would let an admin client write any value. | Fail-closed: no lecture can produce a record. | Hard stop |
| 3 | There is no agreed denominator. | No percentage can be defined or audited. | Policy gap |
| 4 | Publication, enrolment, lecture and duration are read **before** the transaction. | Stale decisions are possible in a short window. | Consistency gap |
| 5 | The Firestore emulator cannot be downloaded here (egress policy), so no rules test and no transaction-on-Firestore test has run. | The 7 attendance rules tests are written but **NOT RUN anywhere**. | Verification gap |

A sixth item is not a blocker but gates activation: no shipped client sends the visibility fields yet (Phase 4), so even with
1 to 5 fixed no real student can earn a record until that client work exists.

## 1. Current implementation findings

### 1.1 The Phase 1 attendance path (verified)

- `api/_lib/lectureSession.js`
  - `start()` (line 262): reads the lecture context with `loadLectureContext(db, uid, lectureId)` (line 265), which already reads the
    student's `users/{uid}/enrollments` and the published batches of the course (lines 168 to 173) to resolve monitoring. It then
    stores `visibilityAware`, `eligibleWatchedSeconds`, `hiddenSecondsReported` on the session when the flag is ON and the client declares
    `visibility_v1` (line 294).
  - `update()` (line 315): reads the session (`first`), then **outside the transaction** calls `loadLectureContext(..., {withBatches:false})`
    (line 350) to learn `revoked`, `adminDuration` and `currentLecture`. Inside `attempt()` (line 362) the transaction reads session, progress and
    the attendance document (lines 363 to 370), computes eligible counters, and on an eligible completion either throws `NeedAttendanceGate`
    (line 407) or calls `tx.create` (line 418). The catch block (line 427) loads the gate with `att.loadAttendanceGate(...)` and runs `attempt()` again.
- `api/_lib/attendance.js`
  - `loadAttendanceGate` (line 220): checks `publicationBasis(lecture)`, then queries published batches of the course and the student's
    enrolments (`candidateBatches`: same class, published, subject in `subjectIds`, student enrolled). Returns `batchIds`.
  - `publicationBasis` (line 186): accepts only a whole-millisecond **number** `lecture.publishedAtMs`, 2020 or later, not in the future.
  - `nextEligible` (line 131): eligible counters. It has **no input about enrolment**.

### 1.2 Enrolment data (verified)

- Writers: the student's browser only. `src/cms/userData.js:55` `enroll()` does `setDoc(users/{uid}/enrollments/{batchId}, { classId, enrolledAt: serverTimestamp() })`;
  `:56` `leave()` deletes the document. UI: `src/pages/hub/HubBatch.jsx:48-49`, `HubCourse.jsx:45`, `Batches.jsx:34`.
- Rules (`firestore.rules`, `match /users/{uid}/enrollments/{batchId}`, lines 268 to 279): the owner may create **and update** when the keys are a subset of
  `['classId','enrolledAt']`, `classId` is a string and matches a published batch of that course. **There is no check on `enrolledAt` at all**: it may be
  absent, any type, or any past time, and the student can overwrite it or delete and recreate the document. There is no history.
- Consequence: `enrolledAt` is student-controlled, and nothing proves when a student joined. The existing test seed even uses `{ joinedAt: 1 }`
  documents, which shows the field name is not enforced.

### 1.3 Publication data (verified)

- Admin writes go straight from the browser to Firestore, allowed by `isAdmin()` (a signed `admin` claim):
  - `src/admin/Manager.jsx:145` `save(status)` builds `payload = { ...doc, status }` and calls `createItem` (`src/cms/store.js:64`, `addDoc` with `createdAt`/`updatedAt` server timestamps)
    or `updateItem` (`store.js:75`, `updateDoc` with `updatedAt`).
  - `Manager.jsx:185` `toggle(item)` flips `status` between `published` and `unpublished` through `updateItem(name, id, { status: next })`.
  - `store.js:94` `createMany` (bulk topics only; lectures are not bulk-created).
  - `scripts/seed-demo-content.js:50` writes demo content with the Admin SDK (`status: PUBLISHED`, `demo: true`), bypassing rules.
- The lecture form (`src/admin/configs.js`, `lectures.build`) does not produce any publication field.
- Rules for `lectures` (`firestore.rules` lines 227 to 231): `allow create, update: if isAdmin() && validLecture(request.resource.data)`. `validLecture`
  (lines 145 to 150) checks listed fields only; **it has no `hasOnly`**, so an admin client can add any extra field, including a forged `publishedAtMs`.
- Nothing in `src`, `api`, `scripts` or `firestore.rules` writes or reads `publishedAt` or `publishedAtMs` except the Phase 1 attendance code.
- Hence Phase 1 fails closed everywhere: `tests/api/attendance.test.js` "publication time missing or malformed fails closed".

### 1.4 What is already safe (verified)

Flag OFF changes nothing (tested: progress documents identical ON/OFF). Records are created only inside the progress transaction, with a deterministic id and
`tx.create`; duplicates, retries and a concurrent completion produce one record (FakeDb). `attendanceRecords` rules: owner read, no client writes.

## 2. Blocker 1: enrolment timing

### 2.1 The problem
1. Eligible counters accrue whether or not the student is enrolled (`nextEligible` has no enrolment input).
2. Enrolment is checked once, in `loadAttendanceGate`, at the moment a record would be created.
3. So "watch fully, then join a matching batch" yields a record on the next eligible save of any later session (documented in a Phase 1 test and in the Phase 1 notes, item 3).
4. `enrolledAt` cannot be used to prove the join time (section 1.2), so "was enrolled during the watching period" cannot be derived from stored enrolment data today.

### 2.2 Options

| Option | How | Pros | Cons |
|---|---|---|---|
| **E1: verify at every aware save** | Each visibility-aware save reads enrolments and batches, and credits eligible time only when enrolled at that save | Strongest; credit is tied to enrolment moment by moment | About 2 to 4 extra reads per save (every 15 s per viewer); heavier cost |
| **E2: bracket each session (recommended)** | At `start()` record `enrolledBatchIdsAtStart` on the session (computed from the context the function already reads, so no extra read). Eligible credit accrues **only** for sessions that started while enrolled. Re-verify at creation inside the transaction (section 5). | No extra reads per save; closes the "watch first, join later" gap; enrolment is checked at both ends of the period | A student who joins mid-lecture must reload to start a new eligible session; leaving and rejoining inside one session is not detected (no benefit to the student, since both ends were enrolled) |
| E3: server-authoritative enrolment ledger | Change the enrolment rule so `enrolledAt == request.time` on create and updates are denied, or write enrolments through an API | Gives a trustworthy join time (also needed for denominator option D-B) | Changes the approved "self-enrolment unchanged" decision; legacy documents stay untrusted; needs a migration |

**Recommendation: E2 now.** It needs no change to how students enrol. Take E3 only if the owner chooses a denominator that depends on a verified join time (section 4).

### 2.3 What E2 changes (proposed)
- `api/_lib/lectureSession.js` `start()`: when attendance is ON and the client is visibility-aware, derive `enrolledBatchIdsAtStart` from the same `candidateBatches` result already computed in `loadLectureContext` (return the matching batch ids from it, instead of only the monitoring result). Store it, and an `attendanceEligibleSession: boolean`.
- `update()`: if the session is not `attendanceEligibleSession`, evaluate eligible evidence for validation but **do not credit it** to `lectureProgress` eligible counters (advance the session counters so the evidence cannot be replayed later; do not advance the progress counters).
- `api/_lib/attendance.js` `nextEligible`: accept a `credit: boolean`.
- Data: two new session fields. No change to `lectureProgress` or to enrolment documents. No migration (sessions are short-lived and new).
- The eligible counters already stored for a student by the Phase 1 code are unaffected (the flag has never been ON, so none exist outside tests).

## 3. Blocker 2: publication timestamp

### 3.1 The problem
The attendance backend needs a trustworthy "published at". The admin flow records none, and the rules do not stop a forged one. A **number** cannot be made
server-authoritative by rules, because a browser cannot know `request.time`; only a Firestore server timestamp can be checked against it.

### 3.2 Smallest safe change (proposed)

Store a **server timestamp** `publishedAt` on lectures, enforced by rules, and let the attendance backend convert it.

1. **Admin write path** (the only UI-adjacent change): in `src/cms/store.js` add a helper, and call it from the two places that change a lecture's status:
   - `src/admin/Manager.jsx` `save(status)` (line 145): when `name === 'lectures'`, `status === 'published'` and the item is new or not currently published, add `publishedAt: serverTimestamp()` to the payload.
   - `src/admin/Manager.jsx` `toggle(item)` (line 185): same, when the next status is `published`.
   - No visible UI change: no new field, button or text.
2. **Rules** (`firestore.rules`, `match /lectures/{id}`): add `validPublication(before, after)`:
   - create: if `status == 'published'` then `publishedAt == request.time`; if not published then `publishedAt` is absent.
   - update: if the status changes **to** published from a non-published state, then `publishedAt == request.time`; otherwise `publishedAt` must be unchanged (present or absent), so it cannot be edited or forged and a legacy published lecture is **not** stamped by an ordinary edit.
   - Semantics: for a lecture that already has the field, a republish keeps the **first** publication time. For a legacy lecture with no field, the first republish stamps the real time of that republish.
   - Also constrain extra fields on lectures (for example `d.keys().hasOnly([...known fields..., 'publishedAt', 'createdAt', 'createdBy', 'updatedAt'])`) so no forged `publishedAtMs` or other attendance-related field can be added. This tightens, never loosens, the rule; the exact key list must come from the lecture form and be checked against existing documents first (a migration risk: any existing lecture with other keys would become unwritable until fixed).
3. **Attendance backend**: `publicationBasis` (attendance.js line 186) must accept a Firestore `Timestamp` (an object with `toMillis()`; also the serialised `{_seconds,_nanoseconds}` form used by test doubles) in the field `publishedAt`, and keep the 2020-or-later and not-in-the-future checks. The Phase 1 test "timestamp object" case in `tests/api/attendance.test.js` and `tests/api/attendanceId.test.js` currently asserts such an object is **refused**; it must be inverted, and a numeric `publishedAtMs` must then be refused (or ignored) to avoid two sources of truth.
4. **Demo seed**: `scripts/seed-demo-content.js` creates published demo lectures without the field. Demo lectures would not count. If the owner wants demo content to count, the script (Admin SDK, bypasses rules) would add `publishedAt: serverTimestamp()`. Not needed for production.

### 3.3 Why not the alternatives
- A client-written `publishedAtMs: Date.now()`: forgeable and cannot be rule-checked against server time.
- A new API for publishing: changes the whole admin write path (a larger, riskier change).
- Using `createdAt` or `updatedAt` as the publication time: **rejected**. `createdAt` is when a draft was created; `updatedAt` changes on every edit. Using either would fabricate dates.

### 3.4 Legacy lectures (no fabrication)

| Option | What happens | Notes |
|---|---|---|
| **L-a (recommended default)** | Existing lectures stay unstamped. They produce no attendance and are left out of every denominator. An admin can make one count by unpublishing and publishing it again, which stamps the real time of that action. | Honest and automatic; students already watching that lecture are affected only from the republish moment |
| L-b | A one-off, owner-approved Admin SDK script (same pattern as `scripts/seed-demo-content.js`) writes `publishedAt` for named lectures from a date **the owner declares** per course or lecture, with `publishedAtSource: 'owner_declared'`, a dry run first and an audit record | Gives history, but the date is the owner's statement, not an observed fact; must be labelled as such. Needs the owner's dates |
| L-c | Use `createdAt` | Rejected (section 3.3) |

Attendance records already say `evidenceLevel: browser_reported`; they would also carry `publishedAtSource` (`server_timestamp` or `owner_declared`) if L-b is chosen.

### 3.5 Schema migration
None for L-a. For L-b a script and an approved date list. For the rule change: a read-only scan of existing `lectures` documents (Admin SDK) listing any keys outside the allowed set, **before** the `hasOnly` rule is deployed.

## 4. Blocker 3: the attendance denominator

### 4.1 What must be decided
A percentage needs "attendance units expected of a student". The data available: lectures with a (future) `publishedAt`; the student's enrolled published batches whose `subjectIds` cover a lecture's subject (the same rule `candidateBatches` uses); the student's records. Missing today: a verified join time (section 1.2) and any history of unpublish/republish or of a batch's `subjectIds` changing.

### 4.2 Options

| Option | Denominator for one student | Late joiner | Later-published lecture | Needs |
|---|---|---|---|---|
| **D-A: everything, as of now** | All currently published lectures of the student's enrolled batches with an established `publishedAt` | Penalised for lectures published before they joined | Lowers the percentage immediately | Only `publishedAt` |
| D-B: since joining | Lectures with `publishedAt` at or after the student's **verified** first enrolment | Fair | Lowers the percentage from publication | Trusted join time = E3 (rules or API change plus a legacy decision) |
| **D-C: explicit window, as of a date (recommended)** | Lectures whose `publishedAt` is within `[from, to]` and which are published at `asOf`, in scope of the student's enrolled batches at report time; a lecture the student has a record for is always included (so the numerator is never larger than the denominator). Every report states `from`, `to`, `asOf`, the rule version and the lecture count. | Not adjusted until a verified join time exists; the report says "join time not verified" | Counts only inside the window being reported | `publishedAt` only; reports are reproducible except where lectures were unpublished or batches edited since |
| D-D: frozen term snapshots | An admin closes a term; the lecture list and roster are written as an immutable document | Fully stable and auditable | Frozen | A new collection, an admin action and storage per term; the most work |

### 4.3 Direct answers to the questions asked
- **Should lectures published before a student's enrolment count?** Fairness says no (D-B), but that needs a verified join time, which today does not exist. Until then no option can enforce it honestly. D-C can add the rule later without redoing the data.
- **How do later-published lectures affect the percentage?** In D-A they lower it at once. In D-C they affect only the window that contains their publication time; closing a window (or D-D) makes a past percentage stop moving.
- **Lectures with no valid Duration** can never be completed, so they are excluded from the denominator and listed as "cannot count yet" (consistent with the Phase 1 rule).
- **Unpublished later:** excluded from the denominator unless the student already has a record for it. Because no "unpublished at" time exists, a past window cannot be rebuilt exactly after unpublishing. Adding `unpublishedAt` (same rule pattern as `publishedAt`) would remove that limit; it is optional and **not** in the minimal change.
- **Batch subject edits:** `batches.subjectIds` has no history, so a past window can shift if an admin changes it. Documented limitation; D-D removes it.

**Recommendation: D-C**, with the report always printing its parameters, and E3 plus a "since joining" rule (D-B) as a later step if the owner wants it.

## 5. Blocker 4: transaction consistency

### 5.1 What is read outside the transaction today (verified)

| Read | Where | Used for |
|---|---|---|
| Lecture, subject, chapter, topic, course | `update()` line 350 via `loadLectureContext` | `revoked`, `adminDuration`, `currentLecture` (publication time, `classId`, `subjectId`) |
| Published batches and the student's enrolments | `att.loadAttendanceGate` (attendance.js line 220), called from the catch block at `lectureSession.js:427` | the enrolment gate and `batchIds` |

### 5.2 Races (inferred from the code; not run on a real server)

- **R1, stale lecture state.** The lecture, a parent or the course can be unpublished, or the course turned free, after the read at line 350 and before the commit. A record can be created for content that was just withdrawn. The window includes **two** network round trips because the first attempt may throw `NeedAttendanceGate`.
- **R2, stale duration.** `adminDuration` is read at line 350. If an admin edits the Duration meanwhile, completion is judged against the old length and the record stores that old `durationSeconds`.
- **R3, stale enrolment.** The gate is read between attempts. A student who leaves the batch (or an admin who unpublishes it) after that read still gets a record. Not a student-gain race (leaving does not help them), but the record is wrong.
- **R4, gate reused across retries.** `gate` is cached for the whole call. If the transaction is retried because of contention, the old gate is reused, not refreshed.
- **R5, sentinel exception.** `NeedAttendanceGate` is thrown inside the transaction callback to trigger a second run. With the Admin SDK a thrown non-retryable error should roll back and propagate (inferred; **not verified** on a real server).
- **R6, test blind spot.** `tests/api/fakeDb.js` does not track queries for conflicts (its own header says so), so even a correct in-transaction query cannot be shown to be conflict-safe by the current tests.

### 5.3 Proposed solution: read everything inside the transaction, conditionally

Inside `attempt()`:
1. **Every aware save:** `tx.get(lectures/{id})` (one extra document read) and use it for `status`, `duration` and `publishedAt`, so completion is judged on the current Duration.
2. **Only when the server's own calculation says "complete and no record yet":** read, still before any write: the subject, chapter and topic documents and the course; `tx.get` the student's `enrollments` collection; then `tx.get` each enrolled batch document by id (not a query). These are about 5 reads plus one query plus the number of enrolled batches, **once per student per lecture**.
3. Evaluate with a **pure** function (proposed `evaluateAttendanceGate({ lecture, parents, course, enrollmentIds, batchDocs, nowMs })`) so it can be unit-tested without a database.
4. Only after all reads, perform the writes (`tx.update`, `tx.set`, `tx.create`), as the code already does.
5. Delete `NeedAttendanceGate`, the `gate` variable and the second `attempt()` call. The whole decision is then one serialisable unit and is re-evaluated on every retry.

Rejected: keeping the outside reads and "fixing up" with a later void (it leaves a window and needs a correction flow); caching the gate with a version check (more state, same window).

Combined with E2 (section 2) the enrolment check is also evaluated at both ends of the session.

### 5.4 What it costs and what it needs
- Reads: +1 document per aware save; about 6 documents + 1 query + K batches on the single completing save. Negligible against current per-save reads.
- Code: `api/_lib/lectureSession.js` (`update`), `api/_lib/attendance.js` (replace `loadAttendanceGate` with the pure evaluator), `tests/api/fakeDb.js` (track query reads, or add emulator-backed handler tests, see section 7).
- `firebase-admin` is `^13.10.0` (package.json), which supports reading queries and documents inside a transaction; behaviour under contention is **not verified** here.

## 6. Blocker 5: Firestore emulator verification

### 6.1 Why the download returned HTTP 403 (verified)
- `firebase-tools@13` (resolves to 13.35.1 from the npm registry, which is allowed) tries to download `cloud-firestore-emulator-v1.19.8.jar`.
- The failure text is: `download failed, status 403: request blocked: no rule or allowlist entry allows host "storage.googleapis.com"`. That is this session's egress proxy, not Firebase, rules or credentials. `/root/.ccr/README.md` says such 403s are policy denials: report them, do not route around them.
- The same policy blocks `gcloud components list` (`dl.google.com`: "no rule or network setting allows this host"), so the gcloud emulator component is not an alternative here.

### 6.2 Is an emulator already available? (verified)
- `~/.cache/firebase/emulators` exists and is **empty**; a filesystem search finds no `*firestore-emulator*.jar`.
- Java 21 is installed. `firebase-tools` is not installed locally (only fetched by `npx`). A `docker` command exists but there is no daemon (`docker images` fails to connect).

### 6.3 Approved routes (none was used or attempted beyond the single download that failed)

| Route | Who acts | Notes |
|---|---|---|
| **GitHub Actions** (`.github/workflows/rules-test.yml`, job `rules`) | The owner pushes or starts "Run workflow" | Already worked for PR #2 (31 of 31). It runs `tests/rules/*.test.js`, so the new attendance rules test would be included. **The Phase 1 files are uncommitted, so CI has not run them.** Pushing needs the owner's approval. |
| Ask the environment owner to allow `storage.googleapis.com` (the firebase-preview-drop path) for this session | Owner | A policy decision; no workaround attempted |
| The owner downloads the jar and places it at `~/.cache/firebase/emulators/cloud-firestore-emulator-v1.19.8.jar` | Owner | `firebase-tools` verifies the file's checksum |
| The owner runs the exact CI command on a machine with internet, Node 22 and Java 21 | Owner | Command: `npx --yes firebase-tools@13 emulators:exec --only firestore --project demo-arya-rules "node --test --test-concurrency=1 --test-reporter=tap tests/rules/*.test.js"` |

### 6.4 Current verification status
- `tests/rules/attendance.rules.test.js` (7 cases): **NOT RUN.** Syntax-checked only (`node --check`).
- `tests/api/rulesStatic.test.js` (text checks of the rules): runs and passes; it proves the rule text, not behaviour.
- Everything transactional ran against `FakeDb` only.
- No test passing is claimed that was not executed.

## 7. Tests required before activation

Existing (Phase 1): 14 helper tests, 39 handler tests, 7 rules tests (not run), the unchanged progress, session and duration suites (340 API and 449 React tests passed in this workspace).

Add or change before the flag may be turned on anywhere:

**Enrolment (E2)**
- A student not enrolled at session start earns no eligible credit, whatever they send, and a later enrolment does not convert it.
- A student enrolled at start and not enrolled at the completing save gets no record.
- Joining mid-lecture then reloading (a new session) can earn a record.
- A started-enrolled session that leaves and rejoins in between: documented behaviour, tested.
- Free course, unpublished batch, batch not covering the subject, other course's batch: no credit (existing cases moved to the new rule).
- Remove or invert the Phase 1 test that documents "join later and the next save creates it".

**Publication**
- `publishedAt` as a Timestamp is accepted; a number, string, missing, malformed, before 2020, in the future and a `publishedAtMs` forgery are refused.
- Legacy lecture (no field) never produces attendance and is absent from a denominator.
- Rules tests (emulator): an admin cannot create or update a lecture with a `publishedAt` other than `request.time`; cannot change it later; an ordinary edit of a legacy published lecture does not stamp it; a draft cannot carry it; non-admins cannot write lectures; no extra field can be added (`hasOnly`).
- A read-only scan of every existing lecture for unknown keys before the `hasOnly` rule is deployed.

**Denominator (after the decision)**
- Pure-function tests: window bounds, lectures without a valid Duration, lectures without `publishedAt`, a lecture the student already has a record for, numerator never above denominator, percentage never above 100, an empty denominator returns "no percentage".

**Transactions**
- Unit tests of the pure gate evaluator (all branches).
- A race test for each of R1 to R4 (lecture unpublished, Duration edited, batch left or unpublished between the read and the commit): the record must not be created or must reflect the current state.
- Handler tests against the **Firestore emulator** in CI (a new test file and a step in the `rules` job, or a third job), because `FakeDb` cannot prove contention behaviour.
- Retry test: the decision is re-evaluated on a retried transaction and the old state is not reused.

**Rules and infrastructure**
- All 7 attendance rules tests plus the existing 31 executed in CI with `# fail 0` and a non-zero test count.
- Static rules test updated for the lecture rule changes.

**End to end (separate from this review)**
- Real browser on a production build (hidden tab, picture-in-picture, seeking, resume), after the Phase 4 client exists.
- A Preview with real Firebase and YouTube, and an attempt with a modified client, recorded as PASS, FAIL or NOT TESTED.
- Real Firestore index checks for any query the later phases add (none verified so far).

## 8. Exact files that would need changes (when approved; none touched now)

| Blocker | Files / functions |
|---|---|
| 1 (E2) | `api/_lib/lectureSession.js` (`loadLectureContext` return the matching batch ids; `start`, `update`), `api/_lib/attendance.js` (`nextEligible` credit switch), `tests/api/attendance.test.js` |
| 2 | `src/cms/store.js` (publish helper), `src/admin/Manager.jsx` (`save`, `toggle`), `firestore.rules` (`validPublication`, key restriction on `lectures`), `api/_lib/attendance.js` (`publicationBasis`, `lecturesForDenominator`), `tests/api/attendanceId.test.js`, `tests/api/attendance.test.js`, `tests/api/rulesStatic.test.js`, new `tests/rules/lecturePublication.rules.test.js`, optionally `scripts/seed-demo-content.js`; for L-b a new one-off script |
| 3 | Decision first; then `api/_lib/attendance.js` (denominator function), later-phase endpoints. Under E3: `firestore.rules` (enrolment rule), `src/cms/userData.js`, a legacy-enrolment decision |
| 4 | `api/_lib/lectureSession.js` (`update`), `api/_lib/attendance.js` (pure `evaluateAttendanceGate`; remove `loadAttendanceGate`), `tests/api/fakeDb.js` or new emulator-backed tests, `.github/workflows/rules-test.yml` |
| 5 | No source change; `.github/workflows/rules-test.yml` only if an emulator-backed handler test is added |

**Protected files.** `src/App.js`, `src/admin/AdminLayout.jsx`, `src/components/ErrorBoundary.jsx` and `src/admin/__tests__/navigation.test.jsx` hold the uncommitted blank-screen fix and are **not** in this list. `src/admin/Manager.jsx` and `src/cms/store.js` are Admin publishing code and are not protected, but they are the Admin write path and need the owner's explicit approval to touch.

## 9. Risks that remain even after these fixes

1. Visibility and playback are browser-reported; a modified client can lie. Attendance is never proof of presence, attention or identity.
2. Self-enrolment stays student-controlled under E2: "enrolled" means "the student says they joined" at the checked moments.
3. Without `unpublishedAt` and subject-list history, a past window can shift after later edits (D-C), unless D-D snapshots are adopted.
4. A tightened `lectures` rule can lock out an admin edit if an existing document has unexpected keys; scan first.
5. No client sends the visibility fields yet; the feature cannot work in practice until Phase 4.
6. Retention, access and erasure rules for attendance records are a legal question that is still open.

## 10. Decisions that require the owner's approval

| # | Decision | Recommended |
|---|---|---|
| D1 | How enrolment is tied to the watching period | **E2** (bracket each session); E1 only if the extra reads are acceptable; E3 only with D3-B |
| D2 | Publication field: a server timestamp `publishedAt` enforced by rules, replacing the numeric `publishedAtMs` | **Yes**; and permission to touch `src/admin/Manager.jsx`, `src/cms/store.js` and `firestore.rules` for it |
| D3 | Restrict `lectures` documents to known keys (`hasOnly`) | Yes, after a read-only scan of existing lectures |
| D4 | Legacy lectures | **L-a** (leave unstamped; republish to count). Use L-b only with owner-declared dates |
| D5 | Whether to add `unpublishedAt` as well | Optional; yes if past reports must be rebuildable |
| D6 | Denominator policy | **D-C** (explicit window, as-of date, parameters printed); decide separately whether lectures published before joining should count (needs a verified join time) |
| D7 | Whether to adopt a verified enrolment time (E3) | Only if D6 chooses "since joining" |
| D8 | In-transaction reads (section 5.3) and handler tests against the emulator in CI | **Yes** |
| D9 | How to get the rules and emulator tests executed: push so CI runs them, allowlist the host, or supply the jar | Push or "Run workflow" (needs your separate approval for any push) |

Nothing above is started. Implementation waits for these decisions and for the review of this document.
