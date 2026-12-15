# Watch-progress attendance: specification (Phase 0)

Status: **SPECIFICATION ONLY. Nothing in this document is implemented.** No application code, Firestore rules, indexes,
environment variables or feature flags were changed to write it. Baseline: branch `phase3d-camera-review`, commit `e64f0cb`.

Every statement under "Existing architecture" was read from the code at that commit. Statements marked **(inferred)** are
reasoning from the code and were NOT run in a real browser or against a real Firestore server. Statements marked
**(proposed)** are design, not fact.

## 0. What this feature is, and what it is not

"Attendance" here means: *the server recorded that this signed-in student's browser reported playing at least 90% of a
published lecture of a paid course, with timing the server found plausible.*

It is **not** proof that the student was physically present, that they were paying attention, or that they are the account
holder. A browser reports where the video position was; a determined person can send those reports without watching.
Account sharing, a second device playing the video, muted playback and a covered window all look the same to the server.
The UI, reports and exports MUST say "watched" (for example "Watched 90%+") and MUST NOT say "present in person".

No camera, face, biometric, IP or device data is used by, stored by or shown in this feature. The Face Tracker and its
locks (see `docs/PHASE3D_CAMERA_TRACKING.md`) are untouched and independent.

## A. Product requirements (approved decisions)

1. One published lecture = one attendance unit.
2. `occurrenceId = "default"` initially. A future repeat-class feature may add a `lectureOccurrences` collection. The
   schema carries `occurrenceId` from the first day so no migration of attendance records is needed later.
3. Existing self-enrollment is preserved (`users/{uid}/enrollments/{batchId}`, written by the student).
4. Phase 1 supports **paid courses only**. Free-course progress is a separate future phase.
5. A hidden browser tab earns **no eligible watch-time credit** (section C).
6. **No historical attendance backfill.** Lectures completed before the feature is enabled never produce attendance.
7. Threshold is 90%, using the existing completion logic (section B).
8. Camera and face recognition are not part of this feature.

Note: the approved-decisions list that started this phase says "five decisions" but lists eight; all eight are recorded above.

## Existing architecture (verified at `e64f0cb`)

| Area | Fact | Where |
|---|---|---|
| Progress storage | One doc per student and lecture, id `${uid}_${lectureId}`. Browsers may read their own, never write. | `api/_lib/lectureSession.js` (`progressId`, `PROGRESS_COLLECTION`); `firestore.rules` `match /lectureProgress/{progressId}` |
| Watching sessions | `lectureSessions`: one per browser viewing, created by `start`. **This is not a class session**, so the new code uses the word `occurrence`. | `lectureSession.js` `start()`, `COLLECTION` |
| Completion rule | `coveredSeconds >= 0.9 * duration` AND `watchedTotal >= 0.9 * duration`. Never taken back (`wasCompleted ||`). | `api/_lib/watchCoverage.js` `isComplete`, `COMPLETE_FRACTION`; `lectureSession.js` `nextProgress` |
| Duration | Only the admin-entered `lecture.duration` (`mm:ss` or `h:mm:ss`, 10 s to 12 h) via `parseDurationText`. A browser `durationSeconds` is validated but ignored. | `watchCoverage.js`; `lectureSession.js` `update()` |
| Crediting cap | One shared **time budget** per student and lecture (`budgetSeconds`, `budgetClockMs` on the progress document). It grows at most `2 x` the real time that has passed, counted once however many sessions are open; total credit is capped at `budget + 10 s` (ONE fixed slack, `BUDGET_SLACK_SECONDS`, never a slack per save). New coverage must fit in the remaining budget and the whole union may not be longer than the credited watch time (+ `COVERAGE_MARGIN_SECONDS` 5 s and 0.5 s per stored range for merge gaps). See "Phase 1.3" below. | `nextProgress`, `watchCoverage.accrueBudget`, `budgetRemaining`, `coverageAllowed`, `MAX_PLAYBACK_RATE` |
| Per-save checks | Session owned by token uid; not ended; not older than 24 h; `watched <= elapsed*2 + 10 s`; the ranges sent in one request add up to at most `watched + 10 s + 0.2 s per range` (else 400); new coverage is stored only if its growth fits in the remaining shared time budget AND the whole stored union is not longer than the credited watch time `+ 5 s` (`COVERAGE_MARGIN_SECONDS`, once) `+ 0.5 s per stored range` (the merge-gap allowance), otherwise it is ignored and counted in `coverageRejections` (an overlap or replay that grows nothing is always accepted); saves at most every 2 s per session (in-memory limiter). | `update()`, `createLimiter` |
| Atomicity | `update()` runs one `db.runTransaction`: reads session and progress, then `tx.update(session)` and `tx.set(progress)`. All reads precede writes. | `lectureSession.js` `update()` |
| Revalidation | Every save re-reads lecture, parents and course; unpublished or free-again content refuses the save (403 `tracking_revoked`). | `loadLectureContext(db, uid, id, {withBatches:false})` |
| Enrollment | Student self-writes `{classId, enrolledAt}`; rules only require a real, published batch of that course. They can join and leave freely. | `src/cms/userData.js` `useEnrollments`; `firestore.rules` `users/{uid}/enrollments` |
| Batch to lecture link | A batch counts for a lecture when it is published, same `classId`, its `subjectIds` contains the lecture's `subjectId`, and the student enrolled. | `api/_lib/monitoring.js` `candidateBatches` |
| Publishing | `status` is `draft`/`published`/`unpublished`. **No `publishedAt` field exists.** `createdAt`/`updatedAt` are written by the admin editor (`src/cms/store.js`). | `firestore.rules` `okStatus`; `src/cms/store.js` |
| Free courses | `start` refuses (403 `tracking_not_available`); no progress doc is ever created. | `lectureSession.js` `start()`; test `lectureProgress.test.js` "a free course creates no progress record" |
| Player | YouTube IFrame API only. A 1 s tick feeds `watchTimer`; saves every 15 s (`SAVE_EVERY_MS`); `end('left')` on unmount and `pagehide`. Drive links exist only on resources and DPPs, with no video tracking. | `src/engagement/TrackedPlayer.jsx`, `sessionClient.js`, `watchTimer.js`; `firestore.rules` `validLecture` |
| Client timing | Plays-only time; seeks (position jump > wall time x rate + 2 s) credit nothing and record nothing; a gap over `MAX_TICK_GAP_MS` (5 s) is capped. | `watchTimer.js` `credit()` |
| Tab visibility | **No use of `visibilityState`, `visibilitychange` or `document.hidden` outside the Face Tracker.** `pagehide` ends the session only when the page is unloaded or frozen. | grep of `src/engagement` (excluding `faceTracker`) |
| API surface | `POST /api/lecture-session` with actions `start`, `save`, `end`, `my_progress`, `admin_progress`. App Check guard, `verifyIdToken`, admin via `verifyIdToken(token, true)`. 6 Vercel functions exist; the Hobby limit (reported as 12) was never confirmed, so new actions go into the existing function. | `api/lecture-session.js`; `lectureSession.js` handler |
| Admin report pattern | Mandatory 3-200 char reason validated before any read; audit event written before data is returned (fail closed); names only; max 200 rows with `truncated`; per-student enrollment reads (N+1). | `adminProgress`, `readReason` |
| Indexes | `firestore.indexes.json` has three composite indexes, all on `lectureSessions`. None for `lectureProgress` (single-field `where` needs none). | `firestore.indexes.json` |
| Student UI | `LectureWatchProgress.jsx` (dashboard card, calls `my_progress`). Admin: `src/admin/WatchProgress.jsx` (course or lecture id + reason). Nav and route live in `AdminLayout.jsx` and `App.js`, which hold **uncommitted** blank-screen fixes. | files named |
| Tests | `lectureProgress.test.js` (40), `lectureSession.test.js` (30), `durationParity.test.js` (2), `tests/rules/lectureProgress.rules.test.js` (4), `rulesStatic.test.js`; `fakeDb.js` has optimistic transactions and failure injection (`db.fail`) but is single-process. CI ran the rules emulator: 31/31 passed. | `tests/` |

### Reusable functions

`nextProgress`, `cov.isComplete`/`mergeRanges`/`totalLength`/`clipRanges`/`parseDurationText`, `loadLectureContext`,
`candidateBatches`, `readReason`, `adminProgress` (as the template for audited reads), `titles()`, `deps.lookupUsers`,
`requireAdmin` with the revocation-aware verifier, `createProgressClient`/`formatDuration`, `FakeDb`.

### Verified limitations that shape the design

- L1. Hidden tabs are credited today. **(inferred)** Browsers throttle timers in background tabs but do not stop a playing
  YouTube video, so a hidden tab can still accumulate plausible credit. Chrome's stronger throttling of long-hidden tabs
  would make `watchTimer` treat large position jumps as seeks, so a long-hidden tab probably earns little by accident. A
  tab that plays audio is exempt from some throttling. None of this is a control and none of it was tested.
- L2. Enrollment is self-service, so "the batch roster" means "students who say they joined".
- L3. There is no publish date, so "how many lectures should this student have watched" has no clean denominator.
- L4. Free courses create no progress, so they can never produce attendance in Phase 1.
- L5. The in-memory rate limiter is per server instance; it is a brake, not a boundary.
- L6. `progressId` is `${uid}_${lectureId}` and ids may contain `_`, so two different pairs can in principle map to one id.
  The code stores and checks `uid` inside the document, which prevents cross-user reads; it does not make the id unambiguous.
  Attendance uses a different, unambiguous id (section D).
- L7. Admin content writes (lectures, batches) come from the browser under admin rules, not from an audited server API.

## B. Completion logic

Attendance reuses the **same** function as progress, `cov.isComplete(coveredSeconds, watchedTotal, duration)`: the union of
really-played ranges must cover 90% of the admin Duration **and** credited watch time must reach 90% of it.

Server-side validation (all existing, all kept):

- **Client percentages are never read.** The browser sends `watchedSeconds`, `positionSeconds` and `coveredRanges`
  (intervals). The server computes coverage and percent. `durationSeconds` from the browser is accepted as a field and ignored.
- **Duration** comes only from `lecture.duration`. Missing or invalid means `completionStatus = duration_not_configured`
  and no attendance, whatever the browser claims.
- **Seeking.** `watchTimer` credits nothing for a position jump larger than wall time x rate + 2 s, and the server accepts
  new coverage only if it fits in the remaining shared time budget and the union stays within the credited watch time, so
  jumping to the end adds no coverage.
- **Playback speed.** The shared time budget grows at most 2x real time (`MAX_PLAYBACK_RATE`), counted once across all sessions, and
  credit never exceeds it plus one fixed 10 s slack.
- **Repeated requests.** Re-sending the same ranges adds nothing (the union does not grow); `watchedSecondsTotal` is bounded by the time budget.
- **Concurrency.** The time budget is stored per student and lecture and updated in the same transaction, so N parallel sessions
  cannot add up to more than 2x real time plus the one fixed slack (before Phase 1.3 a 3 s slack was added on every save, which let
  parallel sessions reach about 4x with 3 sessions and 8x with 9); progress is updated inside a transaction.

Attendance trigger **(proposed)**: inside the same transaction, when the evaluated state is complete and no attendance
record exists. See sections C (which numbers are evaluated) and F (how it is written).

## C. Hidden-tab policy (proposed)

Rule: **no eligible credit for time during which `document.visibilityState === 'hidden'`.**

### Client

- `watchTimer` gets `setVisible(at, pos, visible)`. On hide it credits the interval up to the hide moment (the tab was
  visible until then), then marks itself ineligible. While ineligible, `credit()` still moves `lastAt`/`lastPos` forward but
  adds **no** watched seconds and **no** range. On show it resets its baseline to `(at, pos)` and resumes crediting, so
  the hidden gap is never back-credited and the position jump is not read as watching.
- `TrackedPlayer` listens to `visibilitychange` (and reads `document.visibilityState` at mount, so a lecture opened in a
  background tab starts ineligible). The video itself is not paused (that would break picture-in-picture and annoy
  students); a visible note says "Time while this tab is hidden does not count toward attendance."
- `sessionClient` sends cumulative `hiddenSeconds` on every `save`/`end`, and `clientFeatures: ["visibility_v1"]` on `start`.
- Pages hidden for a long time may stop running JavaScript; the existing 5 s gap cap and seek rule already ignore the
  resulting large jumps.

### Server

- Three optional save fields, sent together or not at all (**as implemented in Phase 1**): `eligibleWatchedSeconds`
  (cumulative visible playing seconds of the session), `eligibleRanges` (the parts of the video played while visible) and
  `hiddenSeconds` (cumulative hidden seconds). Malformed values are `400 invalid_request`; `hiddenSeconds` only ever grows
  (a late older, smaller value is kept at the larger one, not refused).
- The eligible time budget (`nextEligible`) grows by `(wallSeconds - deltaHidden) x 2`, where `deltaHidden` is the
  growth of reported hidden time since the last save, clamped to `[0, wallSeconds]`; the same single 10 s slack applies. A client that reports hidden time gets
  no credit for it; a client that over-reports hides only its own credit.
- Sessions record `visibilityAware: true` only when `start` carried `visibility_v1`. **Attendance is evaluated only from
  visibility-aware sessions** (section F), so old cached clients cannot create attendance.

### Which numbers decide attendance (decision to confirm)

Today progress credits hidden time. Two options:

- **Option A (recommended): parallel eligible counters.** `lectureProgress` gains `eligibleRanges` and
  `eligibleWatchedSecondsTotal`, grown only by visibility-aware saves with hidden time removed. Attendance is decided with
  `cov.isComplete` over those numbers. The existing `ranges`, `completed`, resume and the student's "Completed" label keep
  working exactly as today. Cost: more stored ranges per progress doc (existing cap `MAX_STORED_RANGES = 400`, same again).
- Option B: change progress itself so hidden time never counts. Simpler, but changes what existing students already see as
  "Completed". Rejected for Phase 1 because it would alter existing lecture-progress behaviour.

Under Option A, a student who watched 85% before the feature existed does not gain attendance from that history: only
eligible-counter coverage counts (this is the same "no backfill" rule applied inside a lecture).

### Limitations (do not overstate)

- `visibilityState` is reported by the student's browser. A modified client can send `visible` forever, or never send
  `hiddenSeconds`. The server can only refuse impossible combinations and refuse attendance from clients that do not declare visibility awareness.
- A window covered by another window, or on another monitor, is usually still `visible`. Picture-in-picture, a phone beside the laptop, or audio-only listening cannot be told apart from watching.
- This policy reduces casual background-tab crediting. It **does not prevent manipulation** and does not prove attention or presence.

## D. Firestore schema (proposed)

### `attendanceRecords/{attendanceId}`

**Id:** `att1_` + lowercase hex SHA-256 of the UTF-8 bytes of `JSON.stringify(["attendance-v1", uid, lectureId, occurrenceId])`.

- JSON array serialization quotes and escapes every element, so no separator can make two different inputs collide
  (unlike `uid_lectureId`, limitation L6). No truncation of the hash.
- Inputs are validated first: `uid` from the verified token; `lectureId` and `occurrenceId` match `^[A-Za-z0-9_-]{1,100}$`.
- Test vectors (computed with Node `crypto` during Phase 0):
  - `["attendance-v1","alice","L1","default"]` -> `att1_121d3557f5c6e1b5452950ef0f8a2a11d4f1588d0d3f31bd0f0e5d763fd9a019`
  - `uid "a_b", lecture "c"` -> `att1_60c397a4423d9bd9658c54dd939001c0fb3e3c819b4bc47a1cff2ea7ba2b3bf2`
  - `uid "a", lecture "b_c"` -> `att1_1b8f46e98ac64df117bbba7654e002e2452951013fef21b2c434a292b1c0963e` (differs from the line above; `a_b`+`c` and `a`+`b_c` would collide under `uid_lectureId`)

**Fields (all server-computed; none come from the browser):**

| Field | Meaning |
|---|---|
| `uid`, `lectureId`, `occurrenceId` (`"default"`), `courseId`, `subjectId` | Token and server-read content |
| `batchIds` | Published batches the student had joined that match the lecture's course and subject at marking time (snapshot) |
| `status` | `present`, or `voided` after an audited admin correction |
| `method` | `watch_progress_90` |
| `ruleVersion` | `1`; bumped if the rule changes, so old records stay interpretable |
| `evidenceLevel` | `browser_reported` (always; the honest label) |
| `eligibleCoveredSeconds`, `eligibleWatchedSeconds`, `durationSeconds`, `percentAtMark` | Values the decision used |
| `visibilityAware` | `true` (attendance requires it) |
| `completingSessionId` | The watching session whose save crossed the threshold |
| `markedAtMs` | Server clock at creation; **never changes on retries** |
| `voidedAtMs`, `voidedBy`, `voidReasonCode` | Set only by `admin_void_attendance`; otherwise `null` |

Not stored: names, emails, ranges, camera, face, IP address, user agent or any device data.

### `lectureProgress` additions (proposed, additive only)

`eligibleRanges`, `eligibleWatchedSecondsTotal`, `hiddenSecondsTotal`; existing fields and their meaning are unchanged.
`lectureSessions` additions: `visibilityAware`, `hiddenSecondsReported`.

### Future: `lectureOccurrences/{occurrenceId}` (not Phase 1)

`lectureId`, `batchId` (optional), `label`, `scheduledDate`, `status`. A repeated class gets a new occurrence id, hence a
new attendance id. Per-occurrence progress would require `progressId` to include the occurrence id; that is a migration
and is out of scope until needed.

## E. API contract (proposed)

All actions are added to the existing `POST /api/lecture-session` handler (no new Vercel function). App Check applies as for every action.
Responses never contain uid, email, phone, ranges, session ids or camera data.

Common errors: `405 method_not_allowed`, `401` (missing or invalid token), `403` (not an admin, for admin actions),
`400 invalid_request`, `429 rate_limited`, `500 internal_error` (never the raw message).

### `my_attendance` (student)

Request: `{ "action": "my_attendance", "courseId"?: string, "pageToken"?: string }`
The student is always the token uid; nothing in the body widens that.

Response:
```
{ ok: true,
  items: [{ lectureId, lectureTitle, courseId, courseName, occurrenceId, status, markedAtMs, percentAtMark }],
  summary: { courseId, present, eligible, percent },   // percent = null when eligible = 0
  nextPageToken: string | null,
  basis: "watched_progress" }                          // always; UI wording must follow it
```
Page size 50, ordered by `markedAtMs` descending. `eligible` and `percent` are defined in section H.

### `admin_attendance` (admin)

Request: `{ "action": "admin_attendance", "scope": "batch"|"student"|"lecture", "batchId"?|"studentRef"?|"lectureId"?, "from"?: ms, "to"?: ms, "reason": string, "pageToken"?: string }`

- Role: `requireAdmin` with `verifyAdminToken` (revocation-aware). 401 without a token, 403 for a student.
- `reason`: 3-200 chars, plain text, validated **before any read**; an invalid reason returns no data and writes no audit event.
- Audit event `attendance_viewed` is written **before** data is returned; if it cannot be written, return 500 and no data (fail closed).
  The event holds the admin uid, scope kind, the scope id, date range, reason and result count; no student ids, names or camera data.
- Scope must name one batch, student or lecture; there is no "everyone" listing.
- Student scope uses an opaque reference returned by a prior report row (not an email lookup).
- Response: `items` (student display name, lecture title, status, `markedAtMs`, `percentAtMark`, batch names), `aggregates`
  (per lecture and per batch: marked count, eligible roster size, percent), `truncated`, `nextPageToken`, and `rosterNote`
  stating that rosters are self-enrolled.
- Page size at most 200 (the existing report limit).

### `admin_void_attendance` (admin; appropriate and recommended)

Request: `{ "action": "admin_void_attendance", "attendanceId": string, "reason": string }`

- Sets `status = voided`, `voidedAtMs`, `voidedBy`, `voidReasonCode`; the record is **never deleted** and `markedAtMs` is kept.
- Audit event `attendance_voided` is written in the same transaction as the update. Idempotent (voiding twice changes nothing; 200).
- 404 for an unknown id; 400 for a malformed id. There is no "create attendance manually" action in Phase 1; manual
  marking would be a separate, legally reviewed decision.

## F. Transaction design (proposed)

Inside the existing `update()` transaction, after `nextProgress`:

1. **Reads first.** Existing `tx.get(sessionRef)` and `tx.get(progressRef)`; add `tx.get(attendanceRef)` (id from section D).
   Enrollment and batch documents are read before the transaction opens, together with the lecture re-check that `update()` already does, or inside it as reads; no read may follow the first write.
2. **Evaluate** `cov.isComplete` over the eligible counters. Create attendance only if **all** hold:
   feature switch on (below); lecture, parents and course published; course paid (`free === false`); at least one enrollment in a
   published batch with the lecture's `classId` and `subjectId` (via `candidateBatches`); the session is `visibilityAware`;
   the attendance doc does not exist.
3. **Writes.** Existing `tx.update(session)` and `tx.set(progress)`, plus `tx.create(attendance)` (or `set` guarded by the read) with `markedAtMs = now()`.
4. **Retries and duplicates.** A retry or a concurrent request that loses the optimistic transaction re-runs and now sees the
   attendance doc, so it writes none and leaves `markedAtMs` unchanged. The deterministic id makes a second record
   impossible even if two requests race.
5. **Failure.** If any write fails, the whole transaction rolls back: progress and attendance move together. A request that
   cannot reach attendance never makes the student's playback fail; lecture playback is separate from this API.
6. **Compatibility.** `lectureProgress` fields and the response `progress: { completed, percent }` are unchanged. A new optional
   `attendance: { marked: boolean }` may be added to the save response.

**Feature switch (proposed):** a server constant or env value, off by default, evaluated inside the transaction. Phase 1 can
merge with attendance **off**. It must not be turned on until Phase 4 (visibility) ships, because until then hidden tabs are credited.
This is a new feature switch; no existing Face Tracker, camera, consent, legal or model flag is touched.

## G. Security rules (proposed; not implemented)

```
match /attendanceRecords/{attendanceId} {
  allow read: if signedIn() && resource.data.uid == request.auth.uid;
  allow create, update, delete: if false;    // Admin SDK only
}
```

- Students read only their own; browsers can never create, update or delete (so no forged attendance and no self-voiding).
- Admins have no direct browser read (same as `lectureSessions`); reports go through `admin_attendance`, which audits.
- The catch-all deny at the bottom of `firestore.rules` already covers everything else.
- Rules tests (emulator, `--test-concurrency=1`): owner can read; owner and others cannot write; another user cannot read; signed-out cannot read.
- `rulesStatic.test.js` gets the same assertions; the emulator cannot run in the restricted sandbox, so CI is the check.
- Indexes (verify against real Firestore before relying on them): `attendanceRecords` by `uid` + `markedAtMs` desc (student
  history); by `lectureId` (+ `markedAtMs`) and by `courseId` (+ `markedAtMs`) for admin scopes; a batch scope needs
  `batchIds` array-contains + `markedAtMs`. A batch **roster** needs a collection-group query over `enrollments` filtered by `classId`
  and matched on document id, which is not verified and may need a field (`batchId`) the current enrollment rule (`hasOnly(['classId','enrolledAt'])`) forbids.

## H. UI specification (proposed)

### Student
- Dashboard card next to `LectureWatchProgress`, and a history page: per course a percentage and a list (lecture, date marked).
- Wording: "Lectures you watched 90% or more". Never "present in person". A note explains that hidden-tab time does not count.
- `eligible` (denominator) = published lectures of the student's course whose subject is in a published batch the student
  joined, counted at report time. **Because no publish date exists, the denominator changes when lectures are published, unpublished or when the student joins or leaves a batch.** The card shows the count it used.
- Lectures with no valid Duration are shown as "cannot count yet" and excluded from the denominator.

### Admin (`AttendanceReports`, new route under `/admin/content`)
- Filters: batch, student (opaque ref), lecture, date range; mandatory reason field (as in `WatchProgress.jsx`).
- Views: batch-wise, student-wise, lecture-wise, each with marked / eligible / percent and a visible "self-enrolled roster" note.
- A banner states: **"Based on watched video progress reported by the student's browser. It does not prove physical presence."**
- Void action with a reason; voided rows stay listed and are labelled.
- Export is out of scope for Phase 1.

### Roster interpretation
Because students can join or leave any published batch of a course themselves, "absent" means "joined but has no attendance record",
not "was expected by the school". A report for a past date reflects today's enrollments, not those on that date, unless `enrolledAt` is used
(it is a server timestamp the student's write sets; it is not an authoritative class-roster date).

## I. Testing plan

Automated (in-memory `FakeDb`, so they prove logic, not a real server):

| Case | Expectation |
|---|---|
| Forged progress | Browser percentage or duration ignored; forged ranges refused; no attendance |
| Seeking | Jump to end gives no coverage and no attendance |
| Playback speed | At most 2x; 10-minute lecture cannot finish in seconds |
| Hidden tab | Time reported hidden adds no eligible credit; a hidden-only watch never marks attendance; attendance needs visibility-aware sessions; inconsistent `hiddenSeconds` is 400; a smaller later value changes nothing |
| Repeated requests | 20 identical saves/ends give one record; `markedAtMs` unchanged |
| Parallel requests | Concurrent completing saves from several sessions give exactly one record |
| Unenrolled student | No attendance; enrolled in another course's batch also none |
| Unpublished lecture / parent | No attendance; a lecture unpublished mid-session stops crediting |
| Free course | No progress, no attendance |
| Unauthorized | No token 401; student on admin actions 403; revoked admin refused; student cannot read another's history |
| Duplicate | Same lecture twice gives one record; ids match the section D vectors |
| Admin | Reason validated before reads; audit before data; audit failure returns no data; names only; void is idempotent and audited |
| Rules | Section G tests in the emulator (CI) |
| Regression | Existing `lectureProgress`, `lectureSession`, `durationParity`, rules, React suites unchanged |

Not automated and required before enabling:
- A real Firestore test of transaction contention and of every new index and query (the in-memory fake cannot prove either).
- A real browser test (hidden tab, picture-in-picture, background throttling, seeking, resume) on the production build.
- A Preview check with real Firebase and YouTube.
- A manual abuse attempt with a modified client, recorded in the report as what it could and could not do.

## J. Rollback and failure handling

- No historical backfill: only completions after enablement can create records.
- `lectureProgress` is never deleted or rewritten by this feature; its meaning is unchanged.
- Switching the feature off stops creation of new records; existing records remain readable and auditable.
- Wrong or abusive attendance is handled by `admin_void_attendance` (record kept, `status = voided`, audited), never by deletion.
- If a correct record was voided by mistake, a second audited action `admin_restore_attendance` may be added later (not in Phase 1);
  until then the voided record plus its audit event preserves the evidence.
- A failed transaction leaves both progress and attendance unchanged; the student's next save retries.
- Erasure/retention of attendance records is a **legal question not answered here** and must be settled before launch (see
  `docs/LEGAL_READINESS_CHECKLIST.md`).

## Implementation checklist and exact files

### Phase 1: backend, transaction, schema, rules, API tests (attendance switch OFF)
- New `api/_lib/attendance.js`: `attendanceId`, `evaluateAttendance`, `eligibleSummary`.
- `api/_lib/lectureSession.js`: `update()` (extra read and write in the transaction), `nextProgress` (eligible counters and hidden allowance), `start()` (store `visibilityAware`), handler dispatch (`my_attendance`; admin actions added with Phase 3), `module.exports`; keep `loadLectureContext` and `candidateBatches` reused.
- `api/_lib/watchCoverage.js`: reuse only (no change expected).
- `firestore.rules` (new `attendanceRecords` block), `firestore.indexes.json` (student history index).
- Tests: new `tests/api/attendance.test.js`, `tests/api/attendanceId.test.js`, `tests/rules/attendance.rules.test.js`; extend `tests/api/rulesStatic.test.js`, `tests/api/fakeDb.js` only if a needed feature is missing.

### Phase 2: student history and dashboard
- `src/engagement/progressClient.js` (or new `attendanceClient.js`): `myAttendance()`.
- New `src/pages/hub/MyAttendance.jsx`; `src/pages/Dashboard.jsx` (card; this repo currently has the legacy `/personalattendance` link, which uses the Flask backend and is unrelated); `src/App.js` route (**uncommitted fix present: edit only after it is committed or explicitly coordinated**).
- Tests: component tests next to the existing `src/pages/hub/__tests__/lectureWatchProgress.test.jsx`.

### Phase 3: admin reports, audited corrections, UI
- `api/_lib/lectureSession.js` (`adminAttendance`, `adminVoidAttendance`, audit events), `api/lecture-session.js` only if a new dependency (user lookup) is needed; index additions in `firestore.indexes.json`.
- New `src/admin/AttendanceReports.jsx`; `src/admin/AdminLayout.jsx` (nav item) and `src/App.js` (route): **both contain the uncommitted blank-screen fix**.
- Tests: admin API tests as in section I; `src/admin/__tests__/` component tests (the existing `navigation.test.jsx` must keep passing).

### Phase 4: visibility safeguards and browser verification
- `src/engagement/watchTimer.js` (`setVisible`, ineligible state), `src/engagement/TrackedPlayer.jsx` (visibility listener, notice), `src/engagement/sessionClient.js` (`hiddenSeconds`, `clientFeatures`), server `nextProgress` and `update()` validation as in section C.
- Tests: `watchTimer.test`, `TrackedPlayer.test`, `sessionClient.test` additions; real-browser run on a production build.
- Only after this phase may the attendance switch be considered.

### Phase 5: real Firebase, Preview and regression
- Real Firestore contention and index tests, rules emulator in CI, Preview verification with the existing checklist, full regression (API, React, build), documentation of results as PASS / FAIL / NOT TESTED.

## Unresolved risks

1. Option A versus B in section C needs the owner's confirmation.
2. No publish date, so the percentage denominator is unstable (section H). A `publishedAtMs` captured on publish would fix it but changes the admin editor and rules.
3. Self-enrollment makes rosters unreliable; batch roster queries are unverified.
4. Browser-reported visibility and playback cannot prove presence; the wording rules in section 0 are mandatory.
5. Real-Firestore behaviour (contention, indexes) is untested.
6. Legal and privacy review of attendance records (retention, student and guardian access, erasure) is open.
7. Admin and route files carry uncommitted changes; Phases 2 and 3 must not start from a state that would overwrite them.
8. Hobby function limit unconfirmed, so no new function is added.


## Phase 1 implementation notes (backend only; feature OFF)

Implemented on branch `phase3d-camera-review` on top of `e64f0cb`; nothing committed. Files: `api/_lib/attendance.js` (new),
`api/_lib/lectureSession.js` (`start`, `update`), `firestore.rules` (`attendanceRecords`), `tests/api/attendance.test.js`,
`tests/api/attendanceId.test.js`, `tests/rules/attendance.rules.test.js`, `tests/api/rulesStatic.test.js`. No student page, dashboard
card, admin report, admin navigation, correction UI or client change exists yet.

### How the pieces work
- **Flag.** `ATTENDANCE_WATCH_PROGRESS_ENABLED` is read per request and is ON only for the exact text `true`. Missing, empty or any other
  value is OFF. It is set nowhere (not in `.env.example`, `vercel.json` or any environment). To enable it later, an owner sets it as a
  server environment value for one environment, after the blockers below are cleared. With it OFF nothing new is read, validated or
  written: sessions and progress documents are byte-for-byte what they were.
- **Declaring support.** `start` accepts `clientFeatures: ["visibility_v1"]`. Only such a session gets `visibilityAware`,
  `eligibleWatchedSeconds` and `hiddenSecondsReported`. **No shipped client sends this yet (Phase 4), so in practice no attendance can
  be created until the client work exists.**
- **Evidence and eligible counters (Option A).** A visibility-aware save may carry `eligibleWatchedSeconds`, `eligibleRanges`,
  `hiddenSeconds`. The server requires: eligible time is not more than total watch time; eligible ranges are not longer than the eligible
  time and lie inside the validated `coveredRanges`; hidden time is not more than the session age; visible time is not more than
  `(session age - hidden) x 2 + 10 s`. Credit is then limited like lecture progress (a shared time budget), but from a separate budget
  (`eligibleBudgetSeconds`, `eligibleBudgetClockMs`) with the hidden time earning nothing, across all sessions. Stored on `lectureProgress`: `eligibleRanges`,
  `eligibleCoveredSeconds`, `eligibleWatchedSecondsTotal`, `lastEligibleCreditAtMs`, `eligibleRejections`, `eligibleBudgetSeconds`, `eligibleBudgetClockMs`. The existing progress
  fields are computed by the unchanged `nextProgress` and are identical with the flag ON or OFF (tested).
- **Decision.** `cov.isComplete(eligibleCovered, eligibleWatched, duration)`: the same function and the same 90%. A client "completed"
  flag, percentage or attendance field is never read.
- **Creation.** Inside the existing `update()` transaction: the attendance document is READ with the session and progress (all reads
  before writes); it is created with `tx.create` only when it does not exist. Id: `att1_` + SHA-256 of
  `JSON.stringify(["attendance-v1", uid, lectureId, "default"])` (vectors in section D). The extra reads (publication time, enrolment)
  happen only once an eligible completion is reached: the transaction asks for them, they are loaded, and it runs again.
- **Record.** `uid, lectureId, occurrenceId, courseId, batchIds, status ("present"), method, ruleVersion, evidenceLevel
  ("browser_reported"), percentAtMark, eligibleRanges, eligibleCoveredSeconds, eligibleWatchedSecondsTotal, durationSeconds,
  publishedAtMs, completingSessionId, completedAtMs, markedAtMs`. No void fields yet (a later phase adds them with its own endpoint).
- **Rules.** `attendanceRecords`: owner read only; create, update and delete denied for every browser client.
- **Indexes.** `firestore.indexes.json` is unchanged: Phase 1 runs no query on `attendanceRecords` (only reads by deterministic id).
  Indexes for history and reports belong to Phases 2 and 3 and must be verified against real Firestore then.

### Blockers and behaviours to know before anyone enables it (Phase 1 text, superseded where Phase 1.2 says so)
These are the Phase 1 findings. Items 1, 2, 3 and 5 are replaced by the Phase 1.2 notes below; items 4, 6 and 7 still stand.
1. ~~`publishedAtMs` is never written~~ Replaced: see "Publication time" below (`publishedAt`, a server Timestamp).
2. ~~No client reports visibility~~ Replaced: the client now sends it (see "Client").
3. ~~Enrolment is checked only at record creation~~ Replaced: see "Session-bound enrolment (E2)".
4. **Hidden time is client-reported.** A modified client can report "never hidden"; a test records this limitation. Nothing here is
   tamper-proof and nothing proves physical presence, attention or identity.
5. ~~The reads happen before the transaction~~ Replaced: every read now happens inside the transaction (D8).
6. Join time is not verified (self-enrolment): lectures published before the student joined are counted in the denominator, and every
   report prints that notice (Q7).
7. Verified with the in-memory `FakeDb` and unit tests only. The rules tests and the emulator transaction test are written but were
   NOT RUN in the build environment (emulator download blocked); CI runs them.

## Phase 1.2 implementation notes (owner-approved decisions; feature still OFF)

Decisions are in `docs/ATTENDANCE_PHASE_1_1_OWNER_APPROVAL.md` section 13. Nothing here enables attendance, deploys rules or backfills data.

### Publication time
- Field: **`lectures/{id}.publishedAt`, a Firestore Timestamp written by the server clock** (`request.time`), once, at the FIRST transition to
  `published`. It is immutable afterwards and is never overwritten by a republish. A plain number cannot be checked against the server
  clock, so a numeric `publishedAtMs` is **not** accepted (a lecture that only has it produces no attendance: `publication_time_missing`).
- **`unpublishedAt`**: set to the server time when a lecture leaves `published` (to draft or to unpublished) and **removed when it is
  republished**. It means "withdrawn since", not a history. **Limitation:** once a lecture is republished, the earlier withdrawal leaves no trace.
- **Legacy lectures (L-a):** lectures published before this rule stay unstamped. They are stamped only when first published again.
  Until then they produce no attendance and are not counted in the denominator. Nothing is backfilled or guessed.
- Rules (`validPublicationOnCreate`, `validPublicationOnUpdate`): only an admin writes; both times can only equal `request.time`; a
  published create needs `publishedAt == request.time`; `publishedAt` cannot change once set. The Admin screen writes them through
  `lecturePublicationFields` (`src/cms/publication.js`). A stale Admin screen opened before the update can be refused by the rules
  (publishing is blocked until the page is reloaded); it can never write a wrong time.
- **Deployment order matters.** The new Admin code must be live BEFORE the new rules, or publishing a lecture is blocked
  (a published lecture without `publishedAt` is refused). Rollback is the reverse: rules first, then code. Rules are not deployed by Vercel or by merging.
- **`hasOnly` key allow-list: not added.** It needs the real set of lecture field names. `scripts/scan-lecture-keys.js` is a read-only scan
  (key names and counts only, no writes) that the owner runs with their own credentials; its output decides whether an allow-list is safe.

### Session-bound enrolment (E2)
`start` records `enrolledBatchIdsAtStart` and `attendanceEligibleSession` (enrolled in a published batch of this paid course at the start).
A session that was not eligible at start never credits attendance. At completion the same checks run again inside the transaction
(lecture, parents, course, enrolment and batches): the student must still be enrolled in a matching published batch. `batchIds` on the record
is the intersection of the batches at start and now (limited to `MAX_ENROLLED_BATCH_READS = 100`).

### Transaction (D8)
All reads (session, progress, attendance record, lecture, subjects/chapters/topics/course, the student's enrolments and each batch) are done
inside the one transaction; no attendance decision uses a value read before it. `evaluateAttendanceGate` is pure. The in-memory test database
tracks collection reads so a concurrent enrolment change forces a retry (tested). A real-Firestore version of the same checks is
`tests/rules/attendanceTransaction.emulator.test.js` (NOT RUN locally).

### Student state (U-A)
The server returns the attendance state; the browser never decides "marked": `unavailable` (+reason), `pending`, `eligible` (+reason when
not countable), `marked`. With the flag OFF no `attendance` key appears anywhere (tested). `my_progress` adds it per lecture only when ON.

### Client
`watchTimer.setVisible`, `eligibleSeconds`, `eligibleCoverage`, `hiddenSeconds` keep visible playback apart from hidden playback.
`TrackedPlayer` follows `document.visibilityState` and `visibilitychange`; the video is never paused. `sessionClient` sends
`clientFeatures: ['visibility_v1']` and the three cumulative evidence fields together. A small notice appears only when the server says
attendance applies. Lecture progress (`seconds()`, `coverage()`) is unchanged. If the page is offline nothing is fabricated.

### Reports (pure helpers only; no endpoint, no UI)
`parseReportWindow` (ISO-8601 with explicit UTC offset, end exclusive, `asOf` required and not in the future; upper bound `min(endDate, asOf)`),
`lecturesForDenominator` (window first, then records; numerator only records with `markedAtMs <= asOf`; percentage floored; null when empty),
`lectureIdListSha256` (SHA-256 of the sorted unique ids as a canonical JSON array, one hash per student row), `buildReportHeader`
(prints the join-time notice and the status-at-generation notice).

### Stored range format (found by the emulator; fixed in Phase 1.2)
Firestore cannot hold an array directly inside an array (INVALID_ARGUMENT, gRPC code 3: "Cannot convert an array value in an array value").
The first design stored watch ranges as `[[start, end], ...]`; the real emulator refused every completing `end` request with a 500
(`tests/rules/diagnoseNestedArrays.emulator.test.js` records the observation and the exact failing fields).
- **Stored form:** `[{ s, e }, ...]` (start and end second of video) in `lectureProgress.ranges`, `lectureProgress.eligibleRanges` and
  `attendanceRecords.eligibleRanges`. Everything else in the server works on `[start, end]` pairs; `toStored` / `fromStored`
  (`api/_lib/watchCoverage.js`) convert at the three write sites and the two read sites. The range calculations are unchanged.
- **Wire format unchanged:** the browser still sends `coveredRanges` and `eligibleRanges` as `[[start, end], ...]`, and no response returns ranges.
- **Never repaired, never cut:** `fromStored` accepts the stored form and the older pair form, and treats an absent field as "no ranges yet".
  Anything else (not a list, a bad entry, an extra key, a start that is not before its end, mixed shapes, or more than `MAX_STORED_RANGES`
  = 400 entries) raises `StoredRangesError` (`stored_ranges_invalid`). The request then stops BEFORE anything is computed or written, answers
  500 `internal_error`, and logs only that fixed code. `toStored` also refuses more than 400 entries instead of cutting the list.
  `start` reads the progress before it creates the session, so a damaged list creates no session.
- **Existing data:** nothing is migrated, deleted or overwritten. A document written in the older shape could never have been stored in
  Firestore, so none is expected; the older shape is read only for safety. A student's normal next save rewrites that student's own
  progress document in the stored form, as every save always did.
- **Test double:** `tests/api/fakeDb.js` now refuses what Firestore refuses (an array inside an array, `undefined`, functions, symbols) on
  every write, so this cannot be hidden again. Before the fix, that strictness made 59 of 376 API tests fail.
- **Emulator tests (run only in CI):** the completing `end` request, and a save followed by an `end`, must store all three fields as maps and
  read them back exactly (`tests/rules/attendanceTransaction.emulator.test.js`).

### Phase 1.3: shared time budget (parallel-session credit fix; feature still OFF)

**Problem found in review.** Credit used to be `2 x (time since the last credit) + 3 s` on EVERY save (and coverage `+ 5 s` per save). With
several sessions open the saves multiply, so the slack multiplied too: crafted API requests (never a normal player) could credit about
4.1x real time with 3 parallel sessions and 8.4x with 9 (measured on the pure credit function, not on a real server).

**Invariant now.** For one student and one lecture, total credited watch time (and, separately, the eligible counters) is at most
`2 x (real time covered by any open session, counted once) + 10 s`.

- `budgetSeconds` / `budgetClockMs` are stored on the progress document (`eligibleBudgetSeconds` / `eligibleBudgetClockMs` for the eligible
  counters). They are server-only: never sent to the browser, never writable from a browser.
- On every save the budget grows by `2 x (t - max(budgetClockMs, session start))`. Real time that two sessions share is counted once, and a
  gap between sittings (for example days) earns nothing. Hidden time reported by a visibility-aware client earns nothing.
- Credit this save = `min(new watched time, budget + 10 s - already credited)`. The 10 s slack (`BUDGET_SLACK_SECONDS`) is a one-off total
  for the lecture, not per save.
- New coverage is accepted only if it fits in the remaining budget AND the whole union is not longer than the credited watch time plus
  `COVERAGE_MARGIN_SECONDS` (5 s, once) plus 0.5 s per stored range (the gap `mergeRanges` closes). An overlap or replay adds nothing and
  is not counted as suspicious.
- A document without these fields (written before Phase 1.3) starts with a budget equal to what it already credited and its clock at its
  last credit, so it gets no extra room and nothing has to be migrated. A damaged value is treated as missing.
- Everything happens inside the existing `runTransaction` (read progress, compute, `tx.set`), so a conflicting save retries from the fresh
  document.

**Accepted limitations.**
- *Budget banking.* Unused budget carries over, so a student can be idle and then credit up to 2x the real time of all their sessions
  together (as one session could before). The server cannot tell "paused" from "watching". Banking is deliberate: it keeps honest viewers
  with timer jitter or 1x playback from being refused.
- *Merge-gap margin.* Up to 0.5 s per stored range (at most 400 ranges, about 200 s) of coverage can be "free" once; it does not grow with
  the number of saves.
- *No clawback.* A progress document that was already inflated before this change keeps its credit.
- *Tests.* Concurrency is tested with the in-memory `FakeDb`, which models conflicts between interleaved requests in one process. It does not
  prove behaviour on a real Firestore server. The per-session 2 s save limiter is in memory and per server instance; the budget itself is in
  Firestore and does not depend on it.
- Tests: `tests/api/lectureProgressBudget.test.js` (1, 3 and 9 sessions, greedy and optimal attackers, high-frequency saves, repeats, replays,
  seeking, legitimate 1x and 2x playback, pause and resume, two sittings days apart, legacy documents, conflicts) plus the attendance and
  lecture-progress tests.

### Limitations (L1 to L7, accepted)
L1 hidden time is client-reported; L2 no proof of presence, attention or identity; L3 join time is not verified; L4 legacy lectures are
not counted until re-published; L5 `unpublishedAt` is cleared on republish; L6 publication status in a report is the status when it
was generated; L7 a stale Admin screen can be refused by the rules until reloaded.

### Not done on purpose
No flag value anywhere; no deploy; no backfill; no admin report endpoint or UI; no void/correction endpoint; no camera, face or biometric data.
