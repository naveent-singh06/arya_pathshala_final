# Watch-progress attendance: Phase 1.1 final decision matrix (D1 to D9), revision 2

Status: **DECISION DOCUMENT ONLY. Nothing is implemented.** No source code, rules, indexes, tests, environment values or Admin UI were changed to write this revision.
Source documents: `docs/ATTENDANCE_PHASE_1_1_REVIEW.md` (the "review doc") and revision 1 of this file. Baseline: branch `phase3d-camera-review`, commit `e64f0cb`,
plus the uncommitted Phase 0, 1 and 1.1 work. The flag `ATTENDANCE_WATCH_PROGRESS_ENABLED` is set nowhere and stays OFF.
Revision 2 (2026-12-08) records the owner's ten proposed answers and reconciles each one against the exact A1 to A10 checklist of revision 1.

Labels: **(verified)** read in code or run in this session. **(inferred)** reasoning from code, not run. **(proposed)** design that does not exist yet and has **not been
tried against a real Firestore server**. Rule snippets are pseudo-code for review, not tested rules. Approval for this document is **not** approval to implement.

## 1. Final decision matrix

| # | Decision | Review-doc option | Status after reconciliation |
|---|---|---|---|
| D1 | Enrolment bound to the watching session at start | **E2** | Settled, pending confirm in section 2 (A1) |
| D2 | `publishedAt: serverTimestamp()` enforced by rules | D2 as written | **Not yet approved to implement**: Admin and rules edit permission still to be stated (A2) |
| D2.1 | Keep the first-ever `publishedAt`; never overwrite on republish | (new in rev 1) | Settled (A3) |
| D3 | `hasOnly` on lectures only after a read-only scan | D3 | Scan owner, credentials and script permission to be stated (A4) |
| D4 | Legacy lectures unstamped | **L-a** | Settled (A5) |
| D5 | Audit tiers **T0 + T1**, no T2 | optional `unpublishedAt` | Settled in principle; T1 semantics need three answers (section 2, A6) |
| D6 | Denominator D-C with an explicit term/batch window and as-of date, printed in every report | **D-C** | Settled in principle; window source and as-of meaning need answers (A7) |
| D7 | No verified enrolment time (E3) initially | E3 only with D-B | Settled except which limitations are accepted (A8) |
| D8 | All required reads inside the transaction | in-transaction reads | Settled (A9) |
| D9 | Emulator tests in CI; no push merely to trigger CI | CI route | Settled except any workflow-file change (A10) |

Corrections to the review doc, carried over from revision 1:
1. Review doc section 3.2 item 2 contradicts itself: the rule bullet says every transition to published sets `publishedAt == request.time`, the semantics bullet says a
   republish keeps the first time. Resolved by D2.1: **keep the first time**.
2. Review doc section 10, D1 row says "E3 only with D3-B". It means denominator option **D-B** (D6). Wording slip only.

## 2. A1 to A10 reconciliation

The checklist items below are quoted from revision 1 of this file ("Approval checklist"). The owner's ten answers use a different numbering for two items: **owner
item 4 is the legacy-lecture answer (checklist A5) and owner item 5 is the `hasOnly` answer (checklist A4).** They are matched by content, not by number.

Verdict key: **MATCH** the answer covers the whole checklist item. **NEEDS CLARIFICATION** the answer covers part of it, or leaves something open. **CONFLICT** the answer
contradicts the item. No CONFLICT was found. No option was reinterpreted; where the answer adds detail, the added text is marked "added".

| Checklist item (exact text) | Owner's answer | Verdict | Explanation | Explicit approval still needed |
|---|---|---|---|---|
| **A1** "D1: adopt E2, accepting 'enrol one second before play' for now" | Owner 1: E2. Owner 8 documents that enrolment immediately before session start may qualify. | **MATCH** | The limitation is accepted through owner item 8. | No, beyond this reconciliation. |
| **A2** "D2: edit `src/admin/Manager.jsx`, `src/cms/store.js`, `firestore.rules` for `publishedAt`" | Owner 2: use `publishedAt: serverTimestamp()`. | **NEEDS CLARIFICATION** | The field choice matches. The checklist item is a **permission to edit three files** (two are Admin publishing code). The answer does not grant it, and this task forbids touching them. Permission is therefore treated as **not granted**. | **Yes**: say whether those three files may be edited in Phase 1.2. |
| **A3** "D2.1: keep the first publication time (recommended) or re-stamp on every republish" | Owner 3: preserve the first-ever timestamp; do not overwrite on republish. | **MATCH** | Same as "keep the first publication time". | No. |
| **A4** "D3: add a read-only `scripts/scan-lecture-keys.js`; who runs it; `hasOnly` only after the result" | Owner 5: read-only scan first; `hasOnly` only after reviewing results. | **NEEDS CLARIFICATION** | "`hasOnly` only after the result" matches. Not answered: (a) may a new file `scripts/scan-lecture-keys.js` be added, (b) who runs it, because it needs production read credentials only the owner holds. I will not request or invent credentials. | **Yes**: (a) and (b). |
| **A5** "D4: L-a, no fabricated dates" | Owner 4: L-a, leave old lectures unstamped, never fabricate dates. | **MATCH** | Same option. | No. |
| **A6** "D5: tier T0, T1 or T2" | Owner 6: T0 + T1, no T2. Added: T0 hashes the sorted lecture-id list; T1 is `unpublishedAt` for the latest unpublish event. | **NEEDS CLARIFICATION** | The checklist offered **one** tier; "T0 + T1" is a combination. That is compatible, because T1 builds on T0 and does not replace it, so it is not a conflict. Added detail is accepted as written. Open points are in section 6 (Q3 to Q5): when `unpublishedAt` is set, whether it survives a republish, and the exact hash input. | **Yes**: the T1 semantics (Q3, Q4) and hash input (Q5). |
| **A7** "D6: D-C; default window rule; 'published before joining counts' accepted for now" | Owner 7: D-C with an explicit academic term/batch window and as-of date, both printed; include eligible lectures published in the window; always include a lecture with a record; never fabricate timestamps. Window dates must be configurable, no invented default. | **NEEDS CLARIFICATION** | D-C matches. "Default window rule" is answered as **no default, configurable**, which satisfies it. Not answered: (a) "published before joining counts, accepted for now" (the owner's text is silent; it is implied only if E3 is deferred, so it is not assumed); (b) where the term/batch dates come from (section 3, D6); (c) what "as of" means for records and status. | **Yes**: Q6, Q7, Q8. |
| **A8** "D7: no E3 initially; limitations 1 to 5 accepted" | Owner 8: E3 not required initially; document that enrolment immediately before session start may qualify. | **NEEDS CLARIFICATION** | "No E3 initially" matches. The answer names only limitation 3. Limitations 1, 2, 4 and 5 (section 3, D7) are not explicitly accepted. | **Yes**: accept limitations 1 to 5 or list exceptions (Q9). |
| **A9** "D8: in-transaction reads and removal of the sentinel" | Owner 9: all required reads inside the transaction; address race conditions. | **MATCH** | Removal of `NeedAttendanceGate` and the second `attempt()` is a direct consequence (review doc 5.3 step 5), so it is not a separate decision. | No. |
| **A10** "D9: CI route; one explicit commit-and-push approval later; any workflow change" | Owner 10: prefer CI emulator tests; do not push merely to trigger CI. | **NEEDS CLARIFICATION** | CI route and "no push just to trigger CI" match. Not answered: whether `.github/workflows/rules-test.yml` may change, which depends on where emulator-backed handler tests are placed (Q10). The later commit-and-push approval stays separate. | **Yes**: workflow-file change, and the later commit and push. |

Items that still require the owner's explicit approval before Phase 1.2: **A2, A4, A6, A7, A8, A10**, plus the commit and push at the end. A1, A3, A5 and A9 are matched and
only need the owner's go-ahead for Phase 1.2 as a whole.

## 3. Decisions in detail

### D1. Enrolment timing: E2

**Review-doc option (section 2.2):** *"E2: bracket each session (recommended). At `start()` record `enrolledBatchIdsAtStart` on the session (computed from the context the
function already reads, so no extra read). Eligible credit accrues only for sessions that started while enrolled. Re-verify at creation inside the transaction (section 5)."*

**Behaviour (proposed)**
- `start()` stores `enrolledBatchIdsAtStart` and `attendanceEligibleSession: boolean`, from data `loadLectureContext` already reads (verified), so no extra read per save.
- `update()` validates evidence for a non-eligible session and advances the **session** counters (no replay), but does **not** credit `lectureProgress` eligible counters
  (`nextEligible` gets a `credit` switch).
- At completion, inside the transaction (D8), enrolment is read again; `batchIds` = batches enrolled at start **and** enrolled and published now. A student who left before the
  completing save gets no record.
- No change to `lectureProgress`, enrolment documents or the 18 record fields; no migration. The Phase 1 test that documents "join later, next save creates the record" is inverted.

**E2 limitation, stated plainly:** E2 ties credit to enrolment **state at two moments, not to how long the student was enrolled**. A student who enrols immediately before the
session starts, and is still enrolled at completion, **may qualify**. Also: a student who joins mid-lecture must reload to start an eligible session; leave and rejoin inside one
session is not detected (no gain to the student); "enrolled" means "the student says they joined" because self-enrolment is unchanged. Further limits are in D7.

**Risks:** the limitation above is a policy gap, not a bug; closing it needs E3 (D7).
**Files:** `api/_lib/lectureSession.js`, `api/_lib/attendance.js`, `tests/api/attendance.test.js`.

### D2 and D2.1. `publishedAt: serverTimestamp()`, first publication time kept

**Review-doc option (section 3.2):** *"Store a server timestamp `publishedAt` on lectures, enforced by rules, and let the attendance backend convert it."* Rejected there: a
client-written `publishedAtMs`, a new publishing API, and `createdAt` or `updatedAt` as the publication time.

**D2.1 semantics (decided):** `publishedAt` is written **once**, at the first transition of a lecture to `published` (or at creation as published), by the server clock. It is
**never edited and never re-stamped**, including after unpublish and republish. A republish therefore keeps the original date.
Consequence to remember: a lecture withdrawn, corrected and republished is dated by its **first** publication, so a window report may place it earlier than students could see the
corrected version. That is the price of immutability; T1 (below) records the withdrawal.

**Rules, pseudo-code (not tested; includes T1):**
```
function pub(d)   { return d.get('publishedAt', null); }
function unpub(d) { return d.get('unpublishedAt', null); }

// CREATE
status == 'published' ? (pub(new) == request.time && unpub(new) == null)
                      : (pub(new) == null          && unpub(new) == null)

// UPDATE (old = resource.data, new = request.resource.data)
becomes = old.status != 'published' && new.status == 'published'
leaves  = old.status == 'published' && new.status != 'published'
publishedAt   : pub(old) != null ? pub(new) == pub(old)                      // immutable once set
                                 : (becomes ? pub(new) == request.time        // first real publication
                                            : pub(new) == null)               // legacy or draft stays unstamped
unpublishedAt : leaves ? unpub(new) == request.time                           // server time of the latest withdrawal
                       : unpub(new) == unpub(old)                             // never client-valued, never cleared
```
**Admin write path (no visible UI change):** `src/admin/Manager.jsx` `save(status)` (~line 145) and `toggle(item)` (~line 185), with a helper in `src/cms/store.js`, add
`publishedAt: serverTimestamp()` only when `name === 'lectures'`, the lecture is becoming published, and it has no `publishedAt`; and `unpublishedAt: serverTimestamp()` only when a
published lecture leaves `published` (both `toggle` and `save('draft')` can do that). Reorder (`applyOrder`) and ordinary edits add nothing.
**Backend:** `publicationBasis` (`api/_lib/attendance.js` ~line 186) accepts a Firestore `Timestamp` from `publishedAt` (an object with `toMillis()`, plus the serialised
`{_seconds,_nanoseconds}` form used by test doubles), keeps the 2020-or-later and not-in-the-future checks, and **refuses** numeric `publishedAtMs` (one source of truth). The record
keeps its `publishedAtMs` field, derived from the timestamp (still 18 fields). The demo seed stays unstamped, so demo lectures do not count.
**Risks:** a rules mistake can block lecture publishing in production; `== request.time` and `.get()` are unverified until an emulator runs. Rules tests first, in CI, before any deploy.
**Files:** `src/cms/store.js`, `src/admin/Manager.jsx`, `firestore.rules`, `api/_lib/attendance.js`, `tests/api/attendanceId.test.js`, `tests/api/attendance.test.js`,
`tests/api/rulesStatic.test.js`, new `tests/rules/lecturePublication.rules.test.js`. The four protected blank-screen files are **not** touched.

### D3. `hasOnly` on lectures after a read-only scan

**Review-doc option (3.2 item 2, 3.5):** *"Also constrain extra fields on lectures ... `d.keys().hasOnly([...])` ... the exact key list must come from the lecture form and be checked
against existing documents first (a migration risk: any existing lecture with other keys would become unwritable until fixed)."*

**Candidate key list (verified from code; the scan decides):** `classId`, `subjectId`, `chapterId`, `topicId`, `title`, `teacherName`, `youtubeUrl`, `youtubeVideoId`, `duration`,
`description`, `monitoring`, `order`, `status` (form builder `src/admin/configs.js`); `createdBy`, `createdAt`, `updatedAt` (`src/cms/store.js`); new: `publishedAt`, `unpublishedAt`.
Possible extras already in data: `demo` (seed script) and older field names; finding those is the purpose of the scan.
**Why scan first:** `hasOnly` is judged on the whole resulting document and admin updates merge into the existing one, so one stray legacy key would make every later publish toggle
of that lecture fail (inferred from `updateItem` using `updateDoc`).
**Scan:** read-only, Admin SDK, outputs only document ids and key names with counts, no field values. It needs production read credentials only the owner holds; none will be
requested or invented. Until the result is reviewed, `hasOnly` is **not** implemented.
**Files:** `firestore.rules`, `tests/api/rulesStatic.test.js`, `tests/rules/lecturePublication.rules.test.js`; a new read-only `scripts/scan-lecture-keys.js` only if approved (A4).

### D4. Legacy lectures: L-a

**Review-doc option (3.4):** *"L-a (recommended default). Existing lectures stay unstamped. They produce no attendance and are left out of every denominator. An admin can make one count
by unpublishing and publishing it again, which stamps the real time of that action."*
No migration, no script, no fabricated date. Under the D2 rules a legacy published lecture is stamped by its first real transition to published after the rule is live; because it has no
`publishedAt`, unpublish then republish stamps the republish time (and T1 records the unpublish). Reports list "not counted: no publication time". **Files:** none beyond D2.

### D5. Publication audit: T0 + T1 (no T2)

**Review-doc option (4.3, 10):** *"Adding `unpublishedAt` (same rule pattern as `publishedAt`) would remove that limit; it is optional and not in the minimal change."*

- **T0 (decided):** every attendance report prints `lectureIdListSha256`, the SHA-256 of the **sorted** lecture-id list used. Proposed exact input (to confirm, Q5): ids sorted
  ascending by plain code-unit string order, joined with a single `\n`, UTF-8, lowercase hex. An empty list hashes the empty string and the report says "no lectures". The report also
  prints the lecture count. Purpose: an issued report can be shown to match its inputs; it does not make a **future re-run** identical.
- **T1 (decided):** `unpublishedAt`, a server timestamp rule-enforced like `publishedAt` (section D2 pseudo-code). It records only the **latest** withdrawal; with several publish cycles
  earlier withdrawals are overwritten. It is therefore a "latest unpublish time", not a history, and must never be described as history in any document or report.
  `status` stays the authority for "published now": `unpublishedAt` later than `publishedAt` does **not** by itself mean the lecture is unpublished now (it may have been republished).
- **T2 (not implemented):** append-only event history remains available later if exact rebuilds of past periods become a requirement.

**Risks:** one more Admin write and one more rule (same untested-until-CI caveat). **Files:** same set as D2.

### D6. Denominator: D-C with an explicit academic term/batch window

**Review-doc option (4.2):** *"D-C: explicit window, as of a date (recommended). Lectures whose `publishedAt` is within `[from, to]` and which are published at `asOf`, in scope of the
student's enrolled batches at report time; a lecture the student has a record for is always included (so the numerator is never larger than the denominator). Every report states
`from`, `to`, `asOf`, the rule version and the lecture count."*

**Window definition (proposed; nothing is invented):**
- **Parameters, supplied per report, no defaults:** `scope` (a course, optionally narrowed to one batch id), `from`, `to`, `asOf`. All three dates are **required**, written as ISO 8601
  with an explicit UTC offset (no timezone is assumed), `from < to`, `asOf` not in the future. A report with a missing or invalid parameter is **refused**, never defaulted.
- **No assumption that batches share a duration or term.** Each report names its own window. Term or batch dates are not read from any existing field because none exists (verified: the
  batch documents carry no term dates in the code reviewed).
- **Denominator for one student** = lectures in `scope` with a valid `publishedAt` inside `[from, to]` and `<= asOf`, currently `status == published`, with a valid Duration, reachable
  through an enrolled, published batch whose `subjectIds` cover the lecture's subject (the `candidateBatches` rule), **plus** every lecture for which the student already has an
  attendance record (even if it is outside the window or since unpublished).
- **Excluded and listed as "cannot count yet":** no valid Duration; no `publishedAt` (legacy, D4). Missing timestamps are never filled in.
- **Numerator** = the student's records for lectures in that set. Percentage never above 100; an empty denominator prints **"no percentage"**, never 0 or 100.
- **Printed in every report:** `scope`, `from`, `to`, `asOf`, `ruleVersion`, lecture count, `lectureIdListSha256` (D5 T0), `generatedAt` (server time), and the line "Join time is not
  verified; lectures published before the student joined are counted."

**Open points:** the owner's wording says "academic term/batch window". If the dates should be **stored** per batch or term (rather than typed into each report), that needs a new field or
collection and an admin screen; it is **out of scope for Phase 1.2** and needs a separate approval (Q6). How `asOf` applies to records and to status is Q8. Past-`asOf` reports cannot
reconstruct earlier unpublish states exactly (T1 keeps only the latest); the report must say "status evaluated at generation time".
**Files (later phase, not Phase 1.2 handlers):** `api/_lib/attendance.js` (`lecturesForDenominator`, `lectureIdListSha256`), and a new pure-function test file. No endpoint is built in Phase 1.2.

### D7. Verified enrolment time (E3): not initially

**Review-doc option (2.2, 10):** *"E3: server-authoritative enrolment ledger. Change the enrolment rule so `enrolledAt == request.time` on create and updates are denied, or write
enrolments through an API."* Recommended only if the denominator is D-B.

Without E3 (limitations 1 to 5, to be accepted explicitly, Q9):
1. No trustworthy join time: `enrolledAt` is student-controlled (verified, `firestore.rules` lines 268 to 279) and must not be read for any decision.
2. No enrolment history: leave and rejoin leave no trace.
3. Enrol, watch, leave is possible: enrolment immediately before session start may qualify (the E2 limitation above).
4. "Joined later" cannot be penalised or excused honestly, hence the printed "join time is not verified" line.
5. Self-enrolment stays a student claim, as already approved.
E3 later would change the approved self-enrolment behaviour, so it needs its own approval, a rules change, possibly an API, and a legacy-enrolment decision. **Files now:** none.

### D8. Transaction consistency

**Review-doc option (5.3):** *"Read everything inside the transaction, conditionally"*; rejected: outside reads with a later void, and a cached gate with a version check.

**Plan (proposed)** inside `attempt()`:
1. Every aware save: `tx.get(lectures/{id})` for `status`, Duration and `publishedAt`, so completion uses the current Duration (closes R2) and current status (R1).
2. Only when the server's own calculation says "complete and no record yet", still before any write: subject, chapter, topic and course documents; `tx.get` of the student's
   `enrollments`; `tx.get` of each enrolled batch **by id** (closes R1, R3).
3. A pure `evaluateAttendanceGate({ lecture, parents, course, enrollmentIds, batchDocs, nowMs })` decides, testable without a database.
4. Writes only after all reads.
5. Delete `NeedAttendanceGate`, the cached `gate` and the second `attempt()` (closes R4 and R5), so a retried transaction re-evaluates from fresh reads.
R6 (the test double does not track query reads) is a test-infrastructure gap addressed by emulator-backed handler tests (D9) and, optionally, query tracking in `tests/api/fakeDb.js`.
**Cost:** +1 document read per aware save; about 6 documents + 1 query + K batches once per student per lecture. **Risks:** more contention retries; `firebase-admin ^13.10.0`
supports transactional reads, but contention behaviour is **not verified here**. This is the riskiest code change of Phase 1.1 and ships only with its tests.
**Files:** `api/_lib/lectureSession.js`, `api/_lib/attendance.js`, `tests/api/attendance.test.js`, `tests/api/fakeDb.js` (optional).

### D9. Emulator and CI plan

**Review-doc option (6.3, 10):** *"push so CI runs them, allowlist the host, or supply the jar"*; recommended *"Push or 'Run workflow' (needs your separate approval for any push)"*.

**Facts (verified):** the egress proxy denies `storage.googleapis.com` and `dl.google.com`; no cached jar, no docker daemon; I will not route around it. Therefore the 7 attendance rules
tests, the existing rules tests and any new emulator test are **NOT RUN** here and no pass is claimed. `.github/workflows/rules-test.yml` triggers on `pull_request`, `push` to
`phase1-ai-tutor` and `workflow_dispatch`; a push to `phase3d-camera-review` alone does not start it unless a pull request is open (inferred from the trigger list, not confirmed against
GitHub). The Phase 1 files are uncommitted, so CI has never run them.

**Plan (proposed)**
1. Implement and test locally everything that can run here (pure functions, `FakeDb` handler tests); write the rules tests and emulator-backed handler tests but mark them **NOT RUN**.
2. **Do not push to see what happens.** Batch the complete set, then ask once, explicitly, for permission to commit on the feature branch and push. Hook text saying "commit and push" is
   not approval.
3. Success means the `rules` job reports `# fail 0` with a non-zero test count and names the attendance, lecture-publication and emulator handler tests. Anything else is NOT VERIFIED.
4. Emulator handler test placement (Q10): either put the file under `tests/rules/` so the existing glob `tests/rules/*.test.js` runs it with **no workflow change**, or add a step or job
   to the workflow (a workflow change needing approval).
5. Owner alternatives at any time: run the exact CI command locally (`npx --yes firebase-tools@13 emulators:exec --only firestore --project demo-arya-rules "node --test
   --test-concurrency=1 --test-reporter=tap tests/rules/*.test.js"`), allow the host for this session, or place the jar at `~/.cache/firebase/emulators/cloud-firestore-emulator-v1.19.8.jar`.
**Risks:** delayed feedback on rules and transaction defects; mitigated by the pure-function split and by deploying nothing before CI is green. Indexes and real contention need a Preview test.

## 4. Exact implementation order (after approval; nothing starts before)

Each step lists the files **expected** to change. A file not listed is not touched. The four protected Admin fix files, `archive/`, environment values and Firebase or Vercel config are
never touched. No step stages, commits or pushes.

| Step | Work | Files expected to change | Needs approval first |
|---|---|---|---|
| 0 | Approvals for A2, A4, A6, A7, A8, A10 and the answers to Q1 to Q10 | none | yes |
| 1 | Read-only scan of existing lecture keys | new `scripts/scan-lecture-keys.js` (only if approved); output read by the owner or supplied to me | A4 |
| 2 | Pure functions and unit tests: `publicationBasis` for `Timestamp` (numeric `publishedAtMs` refused), `evaluateAttendanceGate`, `lecturesForDenominator`, `lectureIdListSha256` | `api/_lib/attendance.js`; `tests/api/attendanceId.test.js`; `tests/api/attendance.test.js`; new `tests/api/attendanceReport.test.js` | A6, A7 |
| 3 | D8 in-transaction reads and D1 (E2) session fields; remove `NeedAttendanceGate`; invert the "join later" test; race and retry tests | `api/_lib/lectureSession.js`; `api/_lib/attendance.js`; `tests/api/attendance.test.js`; optionally `tests/api/fakeDb.js` | A1, A9 |
| 4 | Emulator-backed handler tests (written, NOT RUN locally) | new test file under `tests/rules/` (no workflow change) **or** a new file elsewhere plus `.github/workflows/rules-test.yml` | A10 |
| 5 | D2, D2.1 and T1: rules and Admin write path | `firestore.rules`; `src/cms/store.js`; `src/admin/Manager.jsx`; `tests/api/rulesStatic.test.js`; new `tests/rules/lecturePublication.rules.test.js` | A2, A6 |
| 6 | D3 `hasOnly`, only after the scan result is reviewed | `firestore.rules`; `tests/api/rulesStatic.test.js`; `tests/rules/lecturePublication.rules.test.js` | A4 |
| 7 | Update the Phase 1 notes (numeric `publishedAtMs` becomes a `publishedAt` Timestamp; E2 behaviour) | `docs/ATTENDANCE_WATCH_PROGRESS.md` (an existing document, so it needs its own permission) | yes |
| 8 | Local verification of what can run here (API suite, React suite, build, hashes of protected files); everything emulator-dependent reported NOT RUN | none | none |
| 9 | One explicit request to commit on the feature branch and push; CI run; per-file PASS, FAIL or NOT RUN report | none (the commit is a git operation) | A10, separately |
| 10 | Activation gate: flag stays OFF until CI is green, a Preview test with real Firebase and YouTube passes, the Phase 4 client sending `visibility_v1` exists and a real-browser test is done, and you approve in writing; legal and retention questions for attendance records remain open | none | owner |

Step 5 may be reordered after step 3 only if the owner wants the backend ready before the rules; because the flag is OFF either order is safe. Steps 2 and 3 do not need the Admin files.

## 5. Risks that remain after all of this

1. Visibility and playback are browser-reported; a modified client can lie. Attendance is never proof of presence, attention or identity.
2. Enrolment is a student claim, and E2 can be satisfied by enrolling just before the session (D1, D7).
3. `unpublishedAt` is latest-only; a past window can still shift after later unpublish or `subjectIds` edits (D5, D6).
4. A tightened `lectures` rule can lock out an admin edit if an existing document has unexpected keys (D3; scan first).
5. No client sends the visibility fields yet; no real student can earn a record until the Phase 4 client exists.
6. All rules and transaction behaviour stays unverified until CI or an owner-run emulator passes.

## 6. Remaining questions requiring explicit approval

| Q | Question | Related item |
|---|---|---|
| Q1 | May `src/admin/Manager.jsx`, `src/cms/store.js` and `firestore.rules` be edited in Phase 1.2 for `publishedAt` and `unpublishedAt`? | A2 |
| Q2 | Who runs the read-only lecture-key scan, and may I add `scripts/scan-lecture-keys.js`? (No credentials will be requested by me.) | A4 |
| Q3 | T1: is `unpublishedAt` set for **any** move out of `published` (to `unpublished` or to `draft`)? Recommended: yes, any. | A6 |
| Q4 | T1: when a lecture is republished, is `unpublishedAt` kept (recommended: kept, so it stays the latest withdrawal) or cleared? | A6 |
| Q5 | T0 hash input: sorted ascending by string order, joined with `\n`, UTF-8, hex SHA-256, empty list hashes the empty string. Confirm or change. | A6 |
| Q6 | Window dates: typed into each report request (recommended, nothing stored) or stored per batch or term (new field or collection and an admin screen, out of scope for Phase 1.2)? | A7 |
| Q7 | Is "lectures published before the student joined still count within the window" accepted for now, with the printed "join time is not verified" line? | A7 |
| Q8 | `asOf`: should the numerator count only records with `markedAtMs <= asOf`, and may status be "evaluated at generation time" with that stated in the report? | A7 |
| Q9 | Are D7 limitations 1 to 5 accepted, or which are not? | A8 |
| Q10 | Emulator handler tests: place under `tests/rules/` (no workflow change) or change `.github/workflows/rules-test.yml`? And confirm that the commit and push stays a separate later request. | A10 |

Not requested and not done: any code change, rules change, deploy, flag change, commit, push or merge. The four Admin blank-screen files and all uncommitted Phase 0, 1 and 1.1 work are unchanged.
