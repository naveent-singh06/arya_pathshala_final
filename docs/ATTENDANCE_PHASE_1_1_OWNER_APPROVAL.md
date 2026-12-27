# Watch-progress attendance: master approval and Phase 1.2 execution plan (consolidated)

Status: **APPROVAL DOCUMENT ONLY. Nothing is implemented, committed, pushed, merged or deployed.** First written 2026-12-09; revised 2026-12-09 into the single consolidated approval and execution document (sections 5 to 13 are new). No source code, rules, indexes, tests, environment values or Admin UI were changed to write it,
and no other document was edited (`docs/ATTENDANCE_PHASE_1_1_REVIEW.md` and `docs/ATTENDANCE_PHASE_1_1_FINAL_DECISIONS.md` revision 2 are untouched; only this file was updated).
Baseline: branch `phase3d-camera-review`, commit `e64f0cb`, plus the uncommitted Phase 0, 1 and 1.1 work. `ATTENDANCE_WATCH_PROGRESS_ENABLED` is set nowhere and stays OFF.

How to read the statuses. The owner's message says its decisions are **proposed answers, not permission to implement**. This document maps each proposed answer to the exact question
of revision 2 (section 6 "Remaining questions", Q1 to Q10).
- **APPROVED**: the owner's proposed answer matches the question completely. It still becomes effective only when signed in section 13.
- **NEEDS OWNER DECISION**: the proposal is silent or partial. The question is left **unanswered** and carried to section 13 as an explicit choice. Nothing is assumed.
- **NOT APPLICABLE**: none of the ten questions is not applicable. (Q6's second option, "stored per batch or term", is simply not chosen.)

Where this document and revision 2 differ, the difference is listed in section 2 ("Changes against revision 2"). Revision 2 was not edited; once section 8 is signed, this document
is the later record for those points.

Labels: **(verified)** read in code or run in this session. **(inferred)** reasoning from code, not run. **(proposed)** design that does not exist yet and has not been tried against a real
Firestore server. Rule snippets are pseudo-code, not tested rules.

## 1. Summary

| Q | Subject | Status | Owner's proposed answer in one line |
|---|---|---|---|
| Q1 | Edit `Manager.jsx`, `store.js`, `firestore.rules` | **APPROVED** | Yes, authorised for `publishedAt` and `unpublishedAt` |
| Q2 | Lecture-key scan | **APPROVED** | Read-only script allowed; **the owner runs it**; no credentials requested, created or accessed by me |
| Q3 | When `unpublishedAt` is set | **APPROVED** | On any move out of `published`, to `draft` or `unpublished` |
| Q4 | `unpublishedAt` on republish | **APPROVED, changes revision 2** | **Cleared** on republish (revision 2 and my recommendation were "kept") |
| Q5 | T0 hash input | **APPROVED (changes revision 2)**; sub-question **5a NEEDS OWNER DECISION** | Sorted unique ids, canonical JSON array, SHA-256 |
| Q6 | Window dates source | **APPROVED**; sub-question **6a NEEDS OWNER DECISION** | `startDate`, `endDate`, `asOf` required in every report, no defaults |
| Q7 | Lectures published before joining | **NEEDS OWNER DECISION** | Not stated |
| Q8 | `asOf` semantics (records and status) | **NEEDS OWNER DECISION** | Not stated (only "print `asOf`") |
| Q9 | D7 and E2 limitations accepted | **NEEDS OWNER DECISION** | "Document honestly" is not the same as "accept"; each limitation is a YES/NO |
| Q10 | Emulator test placement and the commit-and-push request | **10a NEEDS OWNER DECISION; 10b NEEDS OWNER DECISION** | Prefer CI, no push merely to trigger CI, never weaken rules |

Questions **not** answered by the proposal, left open on purpose: **Q7, Q8, Q9, Q10a, Q10b, 5a, 6a**. Reason: each one decides a rule or a report meaning, and the owner's text does not state it.

## 2. Changes against revision 2 (read these first)

| # | Point | Revision 2 said | Owner now proposes | Effect |
|---|---|---|---|---|
| C1 | `unpublishedAt` on republish (Q4) | **Kept** (latest withdrawal, never cleared) | **Cleared** | `unpublishedAt` now means "withdrawn since X, and still withdrawn". Once a lecture is republished the trace of the earlier withdrawal is gone. See Q4. |
| C2 | T0 hash input (Q5) | Sorted ids joined by `\n`, empty list hashes the empty string | Sorted, **unique** ids as a **canonical JSON array**, SHA-256 | Different bytes, so different hashes (test vectors in Q5). Empty list now hashes the text `[]`. |
| C3 | Parameter names (Q6) | `from`, `to`, `asOf` | `startDate`, `endDate`, `asOf` | Renamed everywhere. Whether the values are dates or instants is 6a. |
| C4 | Q1 scope | Three files named | Same three files authorised | Test files, `api/_lib/*` and the other files in section 8 are **not** covered by Q1; they need the overall go-ahead in section 8 (row B and the "Tests" row in section 13). |
| C5 | New binding constraint | none | "Do not weaken Firestore security rules to make tests pass" | Recorded in Q10. A rules test that only passes after a rule is loosened is a failed test. |

## 3. The ten questions

### Q1. Admin and rules files

**Revision 2 wording:** "May `src/admin/Manager.jsx`, `src/cms/store.js` and `firestore.rules` be edited in Phase 1.2 for `publishedAt` and `unpublishedAt`?"
**Options:** YES, no visible UI change / NO, no Admin change, so no publication time can ever be written (attendance stays fail-closed).
**Owner's proposal:** "Authorize necessary changes to `Manager.jsx`, `store.js`, and `firestore.rules`." and "Approve `publishedAt: serverTimestamp()`". → **YES**.
**Status: APPROVED** (effective on signature, section 13).

**Technical consequences (proposed)**
- Admin write path, no new field, button or text: `save(status)` (~line 145) and `toggle(item)` (~line 185) in `src/admin/Manager.jsx`, with a helper in `src/cms/store.js`, only for `name === 'lectures'`.
- Transition table (the client sends only what the rules will accept; the rules are the authority):

| Lecture before | Lecture after | `publishedAt` | `unpublishedAt` |
|---|---|---|---|
| (new) | `published` | set `serverTimestamp()` | absent |
| (new) | `draft` or `unpublished` | absent | absent |
| not published, no `publishedAt` (draft, or a legacy lecture) | `published` | **set** `serverTimestamp()` | removed if present |
| not published, has `publishedAt` | `published` (republish) | **unchanged** (first-ever kept) | **removed** |
| `published` | `draft` or `unpublished` | unchanged | **set** `serverTimestamp()` |
| `draft` or `unpublished` | the other of the two (neither side is `published`) | unchanged | unchanged |
| `published` | `published` (ordinary edit, reorder) | unchanged | unchanged |

- Rules, pseudo-code (not tested; replaces the revision 2 sketch for the T1 part):
```
function pub(d)   { return d.get('publishedAt', null); }
function unpub(d) { return d.get('unpublishedAt', null); }

// CREATE
status == 'published' ? (pub(new) == request.time && unpub(new) == null)
                      : (pub(new) == null          && unpub(new) == null)

// UPDATE   becomes = old.status != 'published' && new.status == 'published'
//          leaves  = old.status == 'published' && new.status != 'published'
publishedAt   : pub(old) != null ? pub(new) == pub(old)                  // first-ever value is immutable
                                 : (becomes ? pub(new) == request.time    // first real publication
                                            : pub(new) == null)
unpublishedAt : leaves  ? unpub(new) == request.time                      // server clock only
              : becomes ? unpub(new) == null                              // cleared on republish
              :           unpub(new) == unpub(old)                        // otherwise untouched
```
  "Cleared" is written by the client as a field removal (`deleteField()`), which the rule reads as absent. This is inferred and unverified until an emulator runs.
- **Risk, stale Admin screen (inferred):** if the Admin list is out of date (another admin published the lecture a moment ago), the client may send a `publishedAt` that the rules reject. The
  write fails with a permission error and **no data is corrupted**; reloading fixes it. The rules, not the client, stay the authority.
- **Risk, lockout:** a rules mistake can block all lecture publishing. Mitigation: rules tests written first, run in CI, no deploy before green (Q10).
- The four protected blank-screen files are not touched. `Manager.jsx` and `store.js` are Admin publishing code, not protected, but are changed only under this approval.

**Files affected:** `src/cms/store.js`, `src/admin/Manager.jsx`, `firestore.rules`; and, as tests of the above, `tests/api/rulesStatic.test.js` and a new `tests/rules/lecturePublication.rules.test.js`.

### Q2. Read-only lecture-key scan

**Revision 2 wording:** "Who runs the read-only lecture-key scan, and may I add `scripts/scan-lecture-keys.js`? (No credentials will be requested by me.)"
**Options:** (a) I add the script and the owner runs it; (b) the owner uses the Firebase console export and reports the key list; (c) skip the scan (not acceptable: `hasOnly` would then not be applied).
**Owner's proposal:** "A read-only scan script is permitted. The owner will run it locally using their own production credentials. Do not request, create, or access production credentials.
Do not apply `hasOnly` restrictions until the scan results have been reviewed." → **option (a)**.
**Status: APPROVED.**

**Technical consequences (proposed)**
- The script only reads (`get` and listing), never writes; it prints key names and counts, plus up to a small number of example document ids if the owner wants them, and **no field values**.
- It takes credentials from the owner's own environment (the standard Google application-default mechanism) and project id from the owner's run. I never read, request, create or store them, and I
  cannot run it against production. It is verified here only with a stub database in a unit test of the counting function.
- A guard test asserts the script contains no write call.
- `firebase-admin ^13.10.0` is already a dependency (verified in `package.json`); `package.json` does not change.
- The owner pastes the output back. `hasOnly` (step 6) starts only after that output is reviewed.

**Files affected:** new `scripts/scan-lecture-keys.js`; new `tests/api/scanLectureKeys.test.js` (stub-database unit test). No other file.

### Q3. When `unpublishedAt` is set

**Revision 2 wording:** "T1: is `unpublishedAt` set for **any** move out of `published` (to `unpublished` or to `draft`)? Recommended: yes, any."
**Options:** any move out of `published` / only to `unpublished`.
**Owner's proposal:** "Set `unpublishedAt` when a published lecture transitions to either `draft` or `unpublished`." → **any move out of `published`**.
**Status: APPROVED.**
**Consequences:** both `toggle(item)` and `save('draft')` on a published lecture stamp `unpublishedAt` from the server clock (transition table, Q1). A lecture that moves from `draft` to `unpublished`
(neither side is `published`) does not restamp. A legacy published lecture that is withdrawn gets `unpublishedAt` but still no `publishedAt` (L-a: no fabricated date).
**Files:** same as Q1.

### Q4. `unpublishedAt` when the lecture is republished

**Revision 2 wording:** "T1: when a lecture is republished, is `unpublishedAt` kept (recommended: kept, so it stays the latest withdrawal) or cleared?"
**Options:** kept / cleared.
**Owner's proposal:** "Clear `unpublishedAt` when the lecture is republished. Never overwrite the original `publishedAt`." → **cleared**.
**Status: APPROVED. This is a change against revision 2 and against my earlier recommendation (C1); it is recorded as the owner's decision.**

**Technical consequences (proposed)**
- Meaning of the field becomes: `unpublishedAt` present means "withdrawn since this server time, and not republished". For a lecture that has been live since the rules were deployed:
  `status == 'published'` implies `unpublishedAt` is absent, and a lecture that was published once and is now withdrawn has `unpublishedAt`. This is a useful consistency check.
- **What is lost:** after a republish nothing records that a withdrawal happened. A lecture withdrawn for three months and then republished is indistinguishable from one never withdrawn. T1 is
  therefore **not a complete historical event log** and **not a history**; every document and report must say so (owner's requirement). Past windows cannot be rebuilt exactly. T2 (append-only
  events) remains the only way and is not implemented.
- `publishedAt` is never overwritten (D2.1), so the original publication time survives every cycle.
- Reports evaluate status at generation time (Q8).

**Files:** same as Q1 (`firestore.rules`, `store.js`, `Manager.jsx`, and their tests).

### Q5. T0 hash input

**Revision 2 wording:** "T0 hash input: sorted ascending by string order, joined with `\n`, UTF-8, hex SHA-256, empty list hashes the empty string. Confirm or change."
**Options:** confirm that input / change it.
**Owner's proposal:** "Sorted, unique lecture IDs included in the report, serialized as a canonical JSON array and hashed with SHA-256." → **change**.
**Status: APPROVED** (as a change, C2), with one open sub-question (5a).

**Exact definition to implement (proposed; the owner's words made unambiguous, please confirm by signing)**
1. Take the lecture ids included in the report; remove duplicates.
2. Sort ascending by plain UTF-16 code-unit order (the default JavaScript string sort; uppercase letters sort before lowercase).
3. Serialise with `JSON.stringify` of the array of strings: no spaces, no newlines, standard escaping.
4. Encode as UTF-8, SHA-256, lowercase hex. Output field: `lectureIdListSha256`; the report also prints the lecture count.

Test vectors computed in this session (verified, from a Node one-liner, not from the future implementation):

| Input ids | Canonical text | SHA-256 |
|---|---|---|
| (empty) | `[]` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |
| `b`, `a`, `a` | `["a","b"]` | `0473ef2dc0d324ab659d3580c1134e9d812035905c4781fdd6d529b0c6860e13` |
| `b`, `B`, `a` | `["B","a","b"]` | `756ec021cad39e23f770a62070784c36f95d72f3a6a73be7e37f6ea44e7b058f` |

**Purpose and limit:** an issued report can be shown to match the ids it used. It does **not** make a future re-run identical (Q4, Q8).

**Sub-question 5a. Status: NEEDS OWNER DECISION.** "Lecture IDs included in the report": which list is hashed when students differ (a student can have an extra lecture because a record exists)?
- **5a-A (recommended):** one hash per **student row**, over that student's denominator ids (window lectures plus record-included lectures). Always exactly what that percentage used.
- **5a-B:** one hash per **report**, over the scope's window lecture list only; record-included extras are listed separately by count and id.
- Both are cheap; they differ only in what the printed hash proves.

**Files:** `api/_lib/attendance.js` (`lectureIdListSha256`), new `tests/api/attendanceReport.test.js`. No endpoint is built in Phase 1.2.

### Q6. Source of the reporting-window dates

**Revision 2 wording:** "Window dates: typed into each report request (recommended, nothing stored) or stored per batch or term (new field or collection and an admin screen, out of scope for Phase 1.2)?"
**Options:** typed per report / stored per batch or term.
**Owner's proposal:** "Require explicit `startDate`, `endDate`, and `asOf` for every report. No automatic default dates. Reject missing or invalid dates. Print all parameters and the lecture-list hash
in the report. Do not invent batch dates or academic terms." → **typed per report**.
**Status: APPROVED**, with one open sub-question (6a).

**Technical consequences (proposed)**
- A pure validator rejects, with no default substituted: a missing `startDate`, `endDate` or `asOf`; a value that does not parse; `startDate >= endDate`; `asOf` in the future (server time).
- No batch or term dates exist in the data (verified in the code reviewed) and none are invented or assumed equal across batches. The report names its own `scope` (a course, optionally one batch id).
- Every report prints `scope`, `startDate`, `endDate`, `asOf`, `ruleVersion`, lecture count, `lectureIdListSha256`, `generatedAt` (server time) and the line: "Join time is not verified" plus the Q7
  wording once decided.
- A stored term or batch calendar would need a new field or collection and an Admin screen; out of scope.

**Sub-question 6a. Status: NEEDS OWNER DECISION.** Are `startDate` and `endDate` **calendar dates** or **instants**? The names say "date", but `publishedAt` is an exact instant.
- **6a-A (recommended):** ISO 8601 date-times with an **explicit UTC offset** required (for example `2026-04-01T00:00:00+05:30`). No time zone is assumed; the end is exclusive.
- **6a-B:** date-only `YYYY-MM-DD` plus a required `timeZone` parameter (an IANA name); start inclusive from 00:00, end exclusive at 00:00 of the day **after** `endDate`.
I will not default the time zone to India or anything else. Until chosen, the validator cannot be written.

**Files:** `api/_lib/attendance.js` (window validator, `lecturesForDenominator`), new `tests/api/attendanceReport.test.js`.

### Q7. Do lectures published before the student joined still count?

**Revision 2 wording:** "Is 'lectures published before the student joined still count within the window' accepted for now, with the printed 'join time is not verified' line?"
**Options:** YES (counted, line printed) / NO (needs a verified join time).
**Owner's proposal:** none. The owner's list says nothing about it, and the instruction asks me to "pay particular attention". It is not inferred from deferring E3.
**Status: NEEDS OWNER DECISION. Left unanswered.**

**Consequences of each answer**
- **YES:** a student who joined late is measured against the whole window, so their percentage is lower than their own time in the batch would justify. The report prints "Join time is not verified;
  lectures published before the student joined are counted." Consistent with D-C and with E3 being deferred. No extra code.
- **NO:** requires a trustworthy join time. That does not exist (`enrolledAt` is student-written and unvalidated, verified in `firestore.rules` lines 268 to 279), so it requires **E3**, which the
  owner deferred (D7), plus a legacy-enrolment decision and an enrolment-rule or API change. It cannot be honestly enforced in Phase 1.2.
**Files affected:** YES: none beyond Q6. NO: `firestore.rules` (enrolment rule), `src/cms/userData.js`, possibly a new API; not planned.

### Q8. Exact `asOf` semantics (records and publication status)

**Revision 2 wording:** "`asOf`: should the numerator count only records with `markedAtMs <= asOf`, and may status be 'evaluated at generation time' with that stated in the report?"
**Options (this document splits the question so each part is a clear choice):**
- **8a, records:** **R1** count only records with `markedAtMs <= asOf` (recommended) / **R2** count all of the student's records for lectures in the set, ignoring `asOf`.
- **8b, publication status:** **S1** use the current `status` at generation time and say so in the report (recommended) / **S2** try to reconstruct the status as of `asOf` from `publishedAt` and `unpublishedAt`.
- **8c, window and `asOf`:** **W1** the upper bound of the window is `min(endDate, asOf)`; `asOf` may be earlier than `endDate` for a term in progress and later than `endDate` for late completions
  (recommended) / **W2** require `asOf >= endDate`.
**Owner's proposal:** only "print `asOf`" and "require explicit `asOf`". **Status: NEEDS OWNER DECISION for 8a, 8b and 8c. Left unanswered.**

**Technical consequences**
- 8a R1: the numerator is anchored to `asOf`; the denominator and numerator then refer to the same moment. Records are create-only for clients (verified: `attendanceRecords` rules deny client
  writes), so `markedAtMs` is stable. A lecture is "always included if a record exists" only when that record is itself `<= asOf`. R2 makes the numerator ignore `asOf`, so a report "as of" a past date would
  count later completions while excluding later lectures; the two halves would disagree.
- 8b S1: honest and cheap. S2 **cannot be exact**: with `unpublishedAt` cleared on republish (Q4), a withdrawal that was later reversed leaves no trace, so a past status is unknowable. If S2 is chosen
  it must be labelled "approximate", which I advise against.
- 8c W1: an in-progress term is reportable. A lecture published after `asOf` is excluded even if inside the window.
- Whatever is chosen is printed in every report, so the reader knows what "as of" meant.
**Files:** `api/_lib/attendance.js` (`lecturesForDenominator`, report builder), new `tests/api/attendanceReport.test.js`.

### Q9. Are the D7 and E2 limitations accepted?

**Revision 2 wording:** "Are D7 limitations 1 to 5 accepted, or which are not?"
**Options:** accept all / list the ones not accepted.
**Owner's proposal:** "E2: verify enrollment at session start and bind eligibility to that session. Reverify enrollment at completion. No watch-time before the eligible session should count. Document the
known E2 limitations honestly." These define the behaviour and ask for honest documentation. They do **not** say the limitations are accepted. **Status: NEEDS OWNER DECISION. Left unanswered.**

**What the owner's E2 text does confirm (not a limitation, a behaviour)**
- Eligible time accrues only from sessions that **started while enrolled**. Evidence from a session that started un-enrolled is validated but **never credited** to the eligible counters, and it cannot be
  replayed later. Consequence: a student who watched part of a lecture un-enrolled and then enrols must still cover the 90% in eligible sessions; the earlier part does not count. The existing
  progress and completion calculation for the ordinary lecture progress is unchanged (Option A).
- Enrolment is read again at the completing save, inside the transaction, so a student who left before completion gets no record.

**Limitations to accept or reject (each is YES or NO in section 13)**
| ID | Limitation |
|---|---|
| L1 | No trustworthy join time: `enrolledAt` is student-controlled and is never read for a decision. |
| L2 | No enrolment history: leave and rejoin leave no trace; deleting the enrolment document removes the evidence. |
| L3 | Enrolment immediately before session start may qualify: E2 checks enrolment **state** at start and at completion, not how long the student was enrolled. |
| L4 | "Joined later" cannot be penalised or excused honestly; the report prints "join time is not verified". |
| L5 | Self-enrolment stays a student claim ("enrolled" means "the student says they joined"), as already approved. |
| L6 | A student who joins mid-lecture must reload to start an eligible session. |
| L7 | Leave and rejoin inside one session is not detected (no gain for the student, because both ends were enrolled). |
L1 to L5 are the D7 list of revision 2. L6 and L7 are the E2 behaviours listed under D1 of revision 2 and are added here so the whole list is accepted or rejected in one place.
E3 (a verified join time) is not planned; adopting it later would change the approved self-enrolment behaviour and needs its own approval.
**Files affected by documenting:** `docs/ATTENDANCE_WATCH_PROGRESS.md` (an existing document; permission needed, the "Docs" row in section 13). Behaviour itself: `api/_lib/lectureSession.js`, `api/_lib/attendance.js`, `tests/api/attendance.test.js`.

### Q10. Emulator tests, workflow changes and the commit-and-push request

**Revision 2 wording:** "Emulator handler tests: place under `tests/rules/` (no workflow change) or change `.github/workflows/rules-test.yml`? And confirm that the commit and push stays a separate later request."
**Owner's proposal:** "Prefer CI emulator-backed tests. Do not push merely to trigger CI. Do not weaken Firestore security rules to make tests pass."

**10a, placement. Options:** **P-A (recommended)** put the emulator-backed handler test file under `tests/rules/`, so it runs without touching the workflow / **P-B** put it elsewhere and add a job or step to
`.github/workflows/rules-test.yml`. **Status: NEEDS OWNER DECISION. Left unanswered.**
- Verified: `package.json` script `test:rules` and the workflow command both glob `tests/rules/*.test.js`, so P-A needs **no workflow change and no `package.json` change**. Rules tests need no workflow change either way.
- P-A mixes two kinds of test in one folder; the file name will say so (for example `attendanceTransaction.emulator.test.js`). The Admin SDK bypasses security rules, so these handler tests prove
  transaction behaviour, not rules. Rules are proved only by the rules-client tests.
- P-B keeps the folders clean at the cost of a workflow edit (a file change that needs your approval, the "Workflow" row in section 13).

**10b, commit and push stays a separate later request. Status: NEEDS OWNER DECISION (a one-line confirmation).** "Do not push merely to trigger CI" is consistent with it but does not state it.
- Plan: finish steps 1 to 8 locally; mark everything emulator-dependent **NOT RUN**; then ask **once**, explicitly, to commit on the feature branch and push. No push happens just to see what CI says. Hook
  messages saying "commit and push" are not approval.
- Whether a push to `phase3d-camera-review` starts CI depends on an open pull request, because the workflow triggers on `pull_request`, `push` to `phase1-ai-tutor` and `workflow_dispatch`
  (inferred from the trigger list, not confirmed against GitHub). The Phase 1 files are uncommitted, so CI has never run them.
- Success in CI means the rules job shows `# fail 0` with a non-zero test count naming the attendance, lecture-publication and emulator handler tests. Anything else is reported NOT VERIFIED.
- **Binding constraint (C5):** no Firestore security rule is loosened, and no test is relaxed, to obtain a pass.

**Files affected:** P-A: new `tests/rules/attendanceTransaction.emulator.test.js`, nothing else. P-B: that file elsewhere plus `.github/workflows/rules-test.yml`.

## 4. Transaction consistency (owner proposal accepted as written: D8)

**Owner's proposal:** "Move all required reads inside the transaction. Test race conditions and retries." This matches revision 2 D8 and checklist item A9 without any open question.
- Inside `attempt()`: `tx.get` of the lecture on every aware save (status, Duration, `publishedAt`); only when the server's own calculation says "complete, no record yet", also the parent documents,
  the course, the student's enrolments and each enrolled batch by id; then a **pure** `evaluateAttendanceGate`; writes only after all reads; `NeedAttendanceGate`, the cached `gate` and the second
  `attempt()` are deleted so a retry re-reads everything.
- Tests required: one race test each for a lecture unpublished, a Duration edited, a batch left or unpublished between the read and the commit; a retry test proving the decision is re-evaluated;
  unit tests of every branch of the pure function; emulator-backed handler tests (Q10).
- Cost: +1 document read per aware save; about 6 documents + 1 query + K batches once per student per lecture. Contention behaviour on a real server is **not verified**.
**Files:** `api/_lib/lectureSession.js`, `api/_lib/attendance.js`, `tests/api/attendance.test.js`, optionally `tests/api/fakeDb.js`.

## 5. Verified repository, PR and release state (audit of 2026-12-09)

Nothing below is carried over from earlier reports without a check. "Verified" means a command or API call was run for this document.

| Item | Finding | Evidence |
|---|---|---|
| Branch and HEAD | `phase3d-camera-review`, `e64f0cb0fc571ab643e6a29f33b66f15ff3a0cdf`, 0 commits ahead, 0 staged, 0 stash | `git` (verified) |
| Uncommitted work | 5 modified and 10 untracked paths (the attendance Phase 0/1/1.1 files, the four Admin blank-screen fix files, the four attendance docs) plus untracked `archive/` | `git status --short` (verified) |
| API tests | 340 of 340 pass, 0 fail, with the uncommitted Phase 1 code | `node --test tests/api/*.test.js` run now (verified) |
| React suite, production build, rules tests | **Not re-run for this document.** Earlier reports: React 449 of 449 and `CI=true npm run build` OK. Rules tests (7 attendance cases) **NOT RUN anywhere** | earlier report; egress proxy blocks the emulator download |
| Attendance flag | `ATTENDANCE_WATCH_PROGRESS_ENABLED` unset in this environment; `attendanceEnabled()` is false. **Production and Preview values were not inspected** (listing env values could expose secrets); the plan checks the key **name** only | verified locally; production NOT VERIFIED |
| PR #2 | open, not draft, **head `phase3d-camera-review` (`e64f0cb`) → base `phase1-ai-tutor`, NOT `main`**; 1 commit, 28 files, +1,492 / −16, mergeable `clean` | `gh api repos/.../pulls/2` (verified) |
| PR #1 | open, `phase1-ai-tutor` (`f593b55`) → `main`; **25 commits, 265 files, +30,290 / −2,791**, mergeable `clean` | `gh api repos/.../pulls/1` (verified) |
| CI on `e64f0cb` | checks `unit`, `rules`, `Vercel Preview Comments` all `success`. That run predates the attendance files, so it proves nothing about attendance | check-runs API (verified) |
| `main` | `831bff596a5899ca9922a9ca81ce76d737c837bb`; **not a protected branch** (the protection API returns 404), so GitHub itself would not stop a merge with failing CI | verified |
| Vercel production | project `arya-pathshala-final-paoq` (team `navneet`, hobby plan), the three most recent Production deployments are `READY`, built from `main@831bff5` by Git integration; newest `dpl_BX5KLAwCt1XNFHJwfXhcPh6VFtY9`, marked a rollback candidate | Vercel read-only calls (verified) |
| Firestore rules deployment | `firebase.json` points at `firestore.rules`; there is **no `.firebaserc`**, and Vercel never deploys Firestore rules. Which rules are live in production is **NOT VERIFIED** | repo files; no Firebase access here |
| Tooling limits | `gh` GraphQL is blocked in this environment (REST works); no Firebase or Vercel credentials are requested or used by me | verified |

### 5.1 Audit of the six claims in the previous report

| # | Claim | Result | Evidence |
|---|---|---|---|
| 1 | Phase 1 backend exists | **TRUE** (uncommitted, flag OFF) | `api/_lib/attendance.js` new; `api/_lib/lectureSession.js` modified (`NeedAttendanceGate` line 43; `attendanceOn`, `tx.create`); 340 API tests pass |
| 2 | `visibility_v1` client attendance fields were not shipped | **TRUE** | `visibility_v1`, `clientFeatures`, `eligibleWatchedSeconds`, `hiddenSeconds`, `eligibleRanges` occur only in `api/_lib/attendance.js` and `api/_lib/lectureSession.js`, nowhere under `src/`. `src/engagement/watchTimer.js` has no visibility logic; `TrackedPlayer.jsx` listens only to `pagehide`; `sessionClient.js` sends `watchedSeconds`, `positionSeconds`, `coveredRanges` only |
| 3 | Emulator tests were not run | **TRUE** | the egress proxy denies `storage.googleapis.com` and `dl.google.com`; no cached jar; not bypassed |
| 4 | `publishedAtMs` missing from Admin CMS | **TRUE, and the field is being replaced**: the decided field is a server Timestamp `publishedAt` plus `unpublishedAt` | no `publishedAt`, `publishedAtMs` or `unpublishedAt` under `src/`, `scripts/` or `firestore.rules`; only `api/_lib/attendance.js` reads `publishedAtMs` |
| 5 | Enrolment-at-session-start validation needs improvement | **TRUE** | `start()` stores only `visibilityAware`, `eligibleWatchedSeconds`, `hiddenSecondsReported`; `enrolledBatchIdsAtStart` and `attendanceEligibleSession` do not exist; enrolment is read only in `loadAttendanceGate` at record creation |
| 6 | Transaction reads must move inside the transaction | **TRUE** | `loadLectureContext(...)` is called outside the transaction at `update()` (~line 350); the gate is loaded in the `catch` of `NeedAttendanceGate` (~line 426) and reused across retries |

Additional findings from this audit:
- **No attendance read API exists.** `my_attendance` is not implemented anywhere, and the student UI (`src/pages/hub/LectureWatchProgress.jsx`) shows lecture progress only. A UI that
  distinguishes pending, eligible, marked and unavailable therefore needs server-provided state (decision N2).
- The existing client already has what Option A needs as a base: `watchTimer` keeps `seconds()` and `coverage()`, and `sessionClient` posts every 15 s (`SAVE_EVERY_MS`) and on end.
- Student reads of `attendanceRecords` are allowed only for the owner (rules); there is no client write path (verified in `firestore.rules` and the static rules test).

### 5.2 Conflicts with the request that need your decision before any release step

| ID | Conflict | Why it matters | What this document does |
|---|---|---|---|
| X-A | **PR #2 merges into `phase1-ai-tutor`, not `main`.** The request says "merge PR #2 into `main`". | A merge of PR #2 alone changes no production code. To reach `main` the separate **PR #1** (265 files, 25 commits, the whole Phase 1 AI-tutor line) must also be merged. | Approval F is split into **F1** (PR #2 into `phase1-ai-tutor`) and **F2** (PR #1 into `main`). Nothing is assumed. |
| X-B | **F2 ships far more than attendance**: +30,290 / −2,791 lines, 265 files, including everything on `phase1-ai-tutor` and (after F1) all of PR #2, to the live site. | You approved attendance, not the AI-tutor line, for production. | F2 has its own YES/NO and lists its size. The release stops unless F2 is YES. |
| X-C | **A merge to `main` deploys to Production automatically** (the Production deployments are Git-triggered from `main`). Row G cannot be a separate act without changing Vercel project settings, which is forbidden. | F2 = G in effect. | F2 and G must both be YES; a YES for F2 with G blank is treated as **inconsistent and stops**, because the deploy would happen anyway. |
| X-D | **Firestore rules are not deployed by merging or by Vercel.** New rules (`publishedAt`, `unpublishedAt`, `attendanceRecords`, and every earlier rules change on these branches) go live only when the owner runs a Firebase deploy. | The order matters: **new rules before the new Admin code is live would block all lecture publishing** (a published lecture created without `publishedAt` is rejected). | New row **X2**: rules are deployed by the owner **after** G and after Admin publishing is checked. Rolling back goes in the reverse order (section 11). |
| X-E | The four **Admin blank-screen fix files are uncommitted** and are not attendance changes. | PR #2 already changed `src/App.js` and `src/admin/AdminLayout.jsx` in its commit; the working-tree fix sits on top. Without a commit they are not in any release. | New row **X1**: commit them as their own commit, or leave them out. Default if blank: left out, untouched. |
| X-F | The earlier plan put the browser client (`visibility_v1`) in a later "Phase 4". | The feature cannot produce a record without it. | Included in Phase 1.2 scope as you asked (section 7), still behind the OFF flag. |
| X-G | Standing instructions earlier in this project said "never modify `main`, never merge PR #2, no production deploy". | This document supersedes them **only** for rows marked YES by you, for exactly the stated target. A blank or NO row keeps the earlier rule in force. | Section 10 execution rules. |

## 6. Unresolved decisions, with recommendations (Approval A)

The wording and options are those of revision 2 section 6 (as reproduced in section 3 of this file). Each answer is yours; a blank is **not approved** and the dependent work does not start.
Already approved and not reopened: Q1 to Q6 (including Q4 "clear `unpublishedAt` on republish" with its documented limit, and Q5 canonical-JSON SHA-256).

| ID | Exact question (revision 2) and options | My recommendation and reason | Consequence of each answer |
|---|---|---|---|
| **5a** | "Which list is hashed when students differ?" **5a-A** one hash per student row over that student's denominator ids / **5a-B** one hash per report over the scope's window list, extras listed separately | **5a-A.** The hash then proves exactly what that student's percentage used. | A: one hash per row, cheap. B: one report hash plus a list of record-included extras; the hash proves less. |
| **6a** | "Are `startDate` and `endDate` calendar dates or instants?" **6a-A** ISO 8601 date-times with an explicit UTC offset, end exclusive / **6a-B** date-only plus a required IANA `timeZone`, end inclusive of the whole `endDate` day | **6a-A.** `publishedAt` is an instant; an explicit offset needs no time-zone database and no assumed zone. | A: the validator rejects values without an offset. B: needs a `timeZone` parameter and day-boundary logic (including daylight rules for some zones). |
| **Q7** | "Is 'lectures published before the student joined still count within the window' accepted for now, with the printed 'join time is not verified' line?" **YES** / **NO** | **YES for now.** No trustworthy join time exists (`enrolledAt` is student-written); NO would need E3, which you deferred. | YES: late joiners are measured against the whole window and the report says so. NO: not implementable honestly in 1.2; needs enrolment-rule or API work first. |
| **8a** | Records: **R1** count only records with `markedAtMs <= asOf` / **R2** count all records, ignoring `asOf` | **R1.** Numerator and denominator then describe the same moment. | R1: a report "as of" a past date excludes later completions. R2: numerator can exceed what the denominator reflects. |
| **8b** | Publication status: **S1** current `status` at generation time, stated in the report / **S2** reconstruct as of `asOf` | **S1.** With `unpublishedAt` cleared on republish (Q4) a past status cannot be reconstructed exactly. | S1: honest, cheap. S2: only "approximate"; advised against. |
| **8c** | Window bound: **W1** upper bound `min(endDate, asOf)` / **W2** require `asOf >= endDate` | **W1.** Allows reports for a term still in progress and for late completions. | W1: a lecture published after `asOf` is excluded even inside the window. W2: no in-progress reports. |
| **Q9** | "Are D7 limitations 1 to 5 accepted, or which are not?" plus E2 limits L6 and L7 (section 3, Q9) | Accept **L1 to L7** for the initial release; they are the honest cost of not verifying join time. | Each NO keeps the feature unavailable until that limit is closed (L1 to L5 need E3). |
| **Q10a** | "Emulator handler tests: place under `tests/rules/` (no workflow change) or change `.github/workflows/rules-test.yml`?" **P-A** / **P-B** | **P-A.** `test:rules` and the workflow both glob `tests/rules/*.test.js` (verified), so no workflow, no `package.json` change. | P-A: one new file under `tests/rules/`. P-B: file elsewhere plus a workflow edit. |
| **Q10b** | "Confirm that the commit and push stays a separate later request." | **Superseded by this document**: you asked for one consolidated approval. Commit, push, merge and deploy are now covered by rows D to H, each needing its own YES. | YES here means "rows D to H below are my only commit/push/merge/deploy authority". |
| **N1** (new) | Include the four uncommitted Admin blank-screen fix files in the release? **Separate commit** / **leave out** | **Separate commit** (never mixed with attendance), only if you want the fix to ship; it is what X1 below approves. | Leave out: Production keeps whatever Admin behaviour `phase1-ai-tutor` has. |
| **N2** (new) | Student UI scope in Phase 1.2. **U-A** minimal: the server returns an attendance state and the existing watch-progress card shows `pending / eligible / marked / unavailable` text, no new page / **U-B** client tracking only, no new UI text / **U-C** also a history page (Phase 2 scope) | **U-A.** The states you asked to distinguish need server truth; the client must never decide "marked". | U-A needs an extra read-only state in the existing responses and in `my_progress`; U-B leaves the states unreachable; U-C is the Phase 2 history page and is not covered by this document. |

Definitions used by N2 (proposed, server decides, client only displays):
- `unavailable` (with a short fixed reason code): the flag is off, the course is free, the lecture has no valid Duration or no `publishedAt`, the session was not enrolled at start, or the server could not be reached. Never shown as progress.
- `pending`: an attendance-eligible session is running and the eligible watch time is below 90%.
- `eligible`: the server's eligible time and coverage reached 90% but no record exists (the gate refused, for example the student left the batch); the reason is shown.
- `marked`: the record exists.
A network failure shows `unavailable` and is never turned into `pending`, `eligible` or `marked` by the client.

## 7. Phase 1.2 implementation specification (the coding prompt)

Use this prompt **only after** section 13 is completed. If any needed row is blank or NO, do only what the YES rows allow and stop.

> **Role.** You are implementing Phase 1.2 of watch-progress attendance in `naveent-singh06/arya_pathshala_final` on branch `phase3d-camera-review`, expected HEAD `e64f0cb`.
>
> **0. Preconditions (stop on any mismatch and report).** `git branch --show-current` is `phase3d-camera-review`; `git rev-parse HEAD` is `e64f0cb0fc571ab643e6a29f33b66f15ff3a0cdf`; 0 staged files; the four protected Admin fix files have the sha256 values recorded in the pre-task snapshot; `archive/` untracked; `ATTENDANCE_WATCH_PROGRESS_ENABLED` unset. Save a snapshot of `git status --short` and the sha256 of every uncommitted file to the scratchpad before editing anything, and a patch of your own changes after each step.
>
> **1. Audit first.** Re-verify the six claims of section 5.1 against the code. If any is no longer true, stop and report; do not duplicate finished work. Prove completeness with file and line references and tests where something already exists.
>
> **2. Approved behaviour to implement.**
> 1. Ordinary lecture progress and its completion calculation stay unchanged (Option A). Attendance has separate eligible counters (`eligibleRanges`, `eligibleCoveredSeconds`, `eligibleWatchedSecondsTotal`, `lastEligibleCreditAtMs`, `eligibleRejections`).
> 2. The server decides with 90% of the admin Duration over eligible coverage and eligible watch time; client `completed` or percent is never read.
> 3. `occurrenceId = "default"`; one published lecture is one attendance unit; paid courses only; no historical backfill; no camera, face, biometric or identity data.
> 4. Hidden-tab time never earns eligible credit. Hidden seconds only grow; plausibility checks as already implemented.
> 5. **E2:** at `start()` store `enrolledBatchIdsAtStart` and `attendanceEligibleSession`; credit eligible counters only for sessions that started enrolled; evidence from other sessions is validated and advances the session counters but is never credited; at completion enrolment is read again **inside the transaction** and `batchIds` is the intersection of "enrolled at start" and "enrolled and published now".
> 6. **Transaction (D8):** `tx.get` the lecture on every aware save (status, Duration, `publishedAt`); on a server-computed completion without a record also `tx.get` subject, chapter, topic, course, the student's enrolments and each enrolled batch **by id**; decide with a pure `evaluateAttendanceGate`; write only after every read. Delete `NeedAttendanceGate`, the cached `gate` and the second `attempt()`.
> 7. **Publication:** `publishedAt` is a server Timestamp, written once at the first transition to published, never overwritten (D2.1). `unpublishedAt` is a server Timestamp set on any move out of `published` (Q3) and cleared on republish (Q4). `publicationBasis` accepts a Firestore Timestamp, keeps the 2020-or-later and not-in-the-future checks, and refuses numeric `publishedAtMs`. Legacy lectures stay unstamped (L-a); nothing is invented.
> 8. **Reports (pure functions only, no endpoint):** window validator (required `startDate`, `endDate`, `asOf`; no defaults; invalid refused; format per answer 6a), `lecturesForDenominator` per the answers to Q7 and 8a to 8c, always including a lecture with the student's own record, `lectureIdListSha256` per Q5 and 5a. Test vectors: `[]` → `4f53cda1…b945`, `["a","b"]` → `0473ef2d…0e13`, `["B","a","b"]` → `756ec021…058f` (full values in section 3, Q5).
> 9. **Rules and Admin:** `firestore.rules` and the Admin write path exactly as in section 3, Q1 (transition table and pseudo-code), with `attendanceRecords` unchanged (owner read, no client writes). `hasOnly` on lectures only if the owner's scan output is present; otherwise skip it and report that it is pending. Never loosen a rule or weaken a test to obtain a pass.
> 10. **Client:** add visibility awareness only if still missing: `watchTimer` gets `setVisible(at, pos, visible)` with separate eligible seconds and coverage (hidden gaps never back-credited; existing `seconds()` and `coverage()` unchanged); `TrackedPlayer` reads `document.visibilityState` at mount and listens to `visibilitychange`; `sessionClient` sends `clientFeatures: ["visibility_v1"]` on `start` and cumulative `eligibleWatchedSeconds`, `eligibleRanges`, `hiddenSeconds` (all three or none) on `save` and `end`. The video is never paused. Cumulative values make a lost save harmless; a network failure never produces a mark. No redesign of the Study Hub or player.
> 11. **UI per N2.** U-A: the server returns an attendance state in `start`, `save` and `my_progress`, and `LectureWatchProgress.jsx` shows it using the definitions in section 6. The client never computes `marked`.
> 12. **Flag stays OFF.** Do not set or change any environment variable. With the flag off, behaviour (including requests that carry the new fields) must be byte-identical for progress documents; prove it with a test.
>
> **3. Files.** Only those in section 8. Never touch `src/App.js`, `src/admin/AdminLayout.jsx`, `src/components/ErrorBoundary.jsx`, `src/admin/__tests__/navigation.test.jsx` (their content must stay byte-identical, including under X1 where they are committed as-is), `archive/`, `package.json`, Firebase or Vercel configuration, the Face Tracker, camera, consent and legal flags and the model hash.
>
> **4. Tests to add (all must run green or be reported NOT RUN).** Concurrent updates; transaction retries (decision re-evaluated from fresh reads); duplicate submissions and replays (one record, deterministic id `att1_` + SHA-256, test vector for alice/L1/default); enrolment timing (not enrolled at start, enrolled at start then left, mid-lecture join then reload, leave and rejoin); publication transitions (every row of the section 3 Q1 table, including `deleteField` on republish); denominator and window boundaries (inclusive/exclusive edges, record-included lecture, no Duration, no `publishedAt`, empty denominator, percentage ≤ 100, `asOf` rules); hash vectors; hidden-tab and visibility client tests; flag OFF identity; server-only writes and owner-only reads; no PII or camera data in a record.
>
> **5. Gates before reporting done.** Section 9. Report PASS, FAIL or NOT RUN per command; never claim an unexecuted check.
>
> **6. Stop conditions.** Unexpected working-tree change, protected hash change, baseline mismatch, a decision cell blank, a test that can only pass by weakening a rule, a CI or build failure, any secret in the diff.
>
> **7. Final report.** Files changed with line counts, test counts, hash verification, `git status --short`, staged count, flag status, remaining risks, and what was not run.

## 8. File-change plan (based on the real repository)

Marked **tests** = test file; **existing** = already present (committed or uncommitted); **new** = created. Protected files are listed only to show they are excluded.

| Step | Work | Files expected to change |
|---|---|---|
| 1 | Read-only lecture-key scan (owner runs it) | new `scripts/scan-lecture-keys.js`; new `tests/api/scanLectureKeys.test.js` |
| 2 | Pure functions | `api/_lib/attendance.js` (existing, uncommitted); `tests/api/attendanceId.test.js`, `tests/api/attendance.test.js` (existing, uncommitted); new `tests/api/attendanceReport.test.js` |
| 3 | In-transaction reads and E2; N2 server state | `api/_lib/lectureSession.js` (existing); `api/_lib/attendance.js`; `tests/api/attendance.test.js`; `tests/api/fakeDb.js` (existing, optional, query-read tracking) |
| 4 | Emulator handler test (P-A) | new `tests/rules/attendanceTransaction.emulator.test.js`. P-B instead: that file elsewhere plus `.github/workflows/rules-test.yml` |
| 5 | Publication rules and Admin write path | `firestore.rules` (existing, uncommitted); `src/cms/store.js`; `src/admin/Manager.jsx`; `tests/api/rulesStatic.test.js` (existing, uncommitted); new `tests/rules/lecturePublication.rules.test.js` |
| 6 | `hasOnly` after the scan is reviewed | `firestore.rules`; `tests/api/rulesStatic.test.js`; `tests/rules/lecturePublication.rules.test.js` |
| 7 | Client visibility tracking | `src/engagement/watchTimer.js`, `src/engagement/TrackedPlayer.jsx`, `src/engagement/sessionClient.js`; tests `src/engagement/__tests__/watchTimer.test.js`, `TrackedPlayer.test.jsx`, `sessionClient.test.js` (all existing, committed in PR #2) |
| 8 | UI states per N2 (U-A) | `src/pages/hub/LectureWatchProgress.jsx`, `src/engagement/progressClient.js` (only if the response shape needs a reader); test `src/pages/hub/__tests__/lectureWatchProgress.test.jsx` (existing) |
| 9 | Documentation | `docs/ATTENDANCE_WATCH_PROGRESS.md` (existing, uncommitted: `publishedAt` Timestamp, E2, limits L1 to L7) |
| Never | Excluded | `src/App.js`, `src/admin/AdminLayout.jsx`, `src/components/ErrorBoundary.jsx`, `src/admin/__tests__/navigation.test.jsx`, `archive/`, `package.json`, `firestore.indexes.json` (no new index is expected in 1.2; verify and stop if one is needed), `.github/workflows/*` (unless P-B), env files, `scripts/seed-demo-content.js` |

Files committed by row D are exactly the files above that changed, plus the four attendance documents under `docs/`. If the final `git status` shows any other changed path, the commit stops.

## 9. Testing and release gates

| Gate | Command or check | Evidence required | Can run here? |
|---|---|---|---|
| T1 | `node --test "tests/api/*.test.js"` | pass/fail counts, 0 fail | Yes |
| T2 | `CI=true npx react-scripts test --watchAll=false` (the repo's React suite) | counts | Yes |
| T3 | `CI=true npm run build` | exit 0 | Yes |
| T4 | New and changed client tests (`src/engagement/__tests__`, `src/pages/hub/__tests__`) | pass | Yes |
| T5 | Rules tests with the emulator (`tests/rules/*.test.js`, 7 attendance cases, new publication cases, emulator handler test) | `# fail 0`, non-zero count, files named | **No** (egress block). Runs only in CI after row E, or on the owner's machine with the exact CI command |
| T6 | Static review of `firestore.rules`: attendance records client-unforgeable (no client create, update or delete; owner read only), `publishedAt` and `unpublishedAt` server-clock only, no rule loosened | diff reviewed, rules static test | Yes (static only) |
| T7 | Authentication and authorization: every new API path needs the token uid; responses carry no uid, email, ranges or session ids | tests | Yes |
| T8 | Transaction consistency: race and retry tests (lecture unpublished, Duration edited, batch left) | tests | FakeDb yes; real contention only in CI/Preview |
| T9 | No backfill: no script or code path writes to `attendanceRecords` except the transaction; no migration of old lectures or progress | grep and tests | Yes |
| T10 | Flag OFF: unset in code defaults, tests with fields present, and `ATTENDANCE_WATCH_PROGRESS_ENABLED` absent by **name** in the Vercel project (production, preview) before and after | tests; Vercel env key names | Locally yes; production by name at release time |
| T11 | Secret and env review of the diff: no secret, no new env var, no `REACT_APP_*` addition | diff grep | Yes |
| T12 | Final diff and security review: file list equals section 8; protected hashes unchanged; `archive/` absent | `git diff --stat`, hashes | Yes |

A gate that cannot run is reported NOT RUN. Rows E to H need T1 to T4, T6 to T12 PASS and T5 PASS in CI for the pushed head; a failing or missing T5 stops the release.

## 10. Consolidated approval table (A to H, plus the added rows)

Rules for execution (binding on whoever executes this document):
1. A row executes only with an explicit `[YES]` in section 13. Blank or NO means stop **before** that action, even if later rows are YES.
2. YES for B does not imply D, E, F1, F2, G, X1, X2 or R; each needs its own YES.
3. Execute in this order: A, B, C, D, X1, E, F1, F2, G, H, X2. If a row is not YES, stop there.
4. Stop and ask if the branch, HEAD, PR number, PR base, head SHA, file list or CI state differs from this table. Never force-push, never bypass or skip CI, never merge or deploy with a failing or missing check, never use admin override.
5. Deployment is not activation. The attendance flag is not set in any environment in any row.
6. No production data is deleted, ever, as a rollback shortcut.

| Row | Action | Exact target | Exact files or changes | Risks | Rollback |
|---|---|---|---|---|---|
| **A** | Answer the open decisions (section 6: 5a, 6a, Q7, 8a, 8b, 8c, Q9, Q10a, Q10b, N1, N2) | this document | none | An unanswered item blocks the step that depends on it | Re-answer |
| **B** | Phase 1.2 implementation (local working tree only) | branch `phase3d-camera-review`, working tree, no commit | files of section 8 | Rewriting the completion transaction is the riskiest change; client change touches the lecture player | Reverse-apply the saved patch of my own changes; no reset, checkout or stash |
| **C** | Test execution and security verification | local gates T1 to T4, T6 to T12; T5 only in CI | none | T5 cannot run locally; a skipped gate must be reported | none needed |
| **D** | Commit | branch `phase3d-camera-review` only | exactly the section 8 files plus the four `docs/ATTENDANCE_*.md`; **not** `archive/`, **not** the four protected files unless X1 (then in a separate commit); trailers `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0161Xt4aJVvE31zkGN8RZgFi` | A wrong file in the commit; mitigated by the staged-file review | `git revert <sha>` as a new commit; never reset |
| **E** | Push | `origin phase3d-camera-review` (head of open PR #2); plain push, no force | the commits of row D (and X1) | Updates PR #2 and triggers CI and a Vercel Preview (the Preview uses the existing env; the flag is unset) | Push a revert commit; the branch is not deleted |
| **F1** | Merge PR #2 | `phase3d-camera-review` → **`phase1-ai-tutor`** (not `main`); merge commit unless you choose otherwise here: [ ] merge commit / [ ] squash | PR #2: 28 files as of `e64f0cb` plus row D | Merges into the AI-tutor line only; requires CI `unit`, `rules` green on the pushed head and `mergeable_state: clean` | Revert the merge commit on `phase1-ai-tutor` via a new PR or revert commit |
| **F2** | Merge PR #1 | `phase1-ai-tutor` → **`main`**, **which triggers an automatic Production deployment** | PR #1: **25 commits, 265 files, +30,290 / −2,791** as of `f593b55`, plus whatever F1 adds | Ships the whole AI-tutor line and attendance code (flag OFF) to the live site; `main` is not branch-protected | Revert the merge commit on `main` (section 11) and promote the previous deployment |
| **G** | Production deployment | Vercel project `arya-pathshala-final-paoq`, environment Production, built from the merged `main` commit by Git integration (no manual deploy, no config change) | the merged `main` | A broken build or runtime error on the live site; SSO protection applies to `*.vercel.app` | Promote `dpl_BX5KLAwCt1XNFHJwfXhcPh6VFtY9` (`main@831bff5`, READY, rollback candidate; ID re-checked at execution) |
| **H** | Production smoke tests and release verification | the Production deployment from G | Verify deployment `READY` and `githubCommitSha` equals the merge commit; home page and an `/api/` route respond (an unauthenticated `lecture-session` call must be refused with 401, not 500); no runtime errors in the Vercel logs for the window; flag key absent by name. **Not possible without credentials:** a real student or admin login and any attendance flow (the flag is OFF anyway) | Smoke tests reach only what is public; SSO may block unauthenticated requests, in which case that check is reported NOT RUN, never PASS | none (read-only); a failure triggers R if YES |
| **X1** | Commit the four Admin blank-screen fix files, as their own commit | `phase3d-camera-review` | `src/App.js`, `src/admin/AdminLayout.jsx`, `src/components/ErrorBoundary.jsx`, `src/admin/__tests__/navigation.test.jsx`, byte-identical to the current working tree | They sit on top of PR #2's own edits to `App.js` and `AdminLayout.jsx`; a conflict stops the row | `git revert <sha>` |
| **X2** | Deploy the new Firestore rules (**run by the owner**, not by me: no Firebase credentials are requested) | the production Firebase project, after G and after an Admin publish of a test lecture works with the new code | `firestore.rules` as committed (includes every rules change on `phase1-ai-tutor` and PR #2, not only attendance). `hasOnly` only if the scan was reviewed | New rules before the new Admin code is live block lecture publishing; production's current rules are NOT VERIFIED and may differ from the repo | Redeploy the previous rules file from Firebase's rules history **first**, then roll back code (section 11) |
| **R** | Automatic rollback if H fails | Vercel Production | promote the previous deployment only; no data deleted | A rollback can itself leave new rules active against old code (see X2 order) | Documented in section 11 |

## 11. Rollback plan

1. **Keep the attendance flag OFF.** The flag is never set by any row. After any rollback confirm by key name that `ATTENDANCE_WATCH_PROGRESS_ENABLED` is absent in Production and Preview.
2. **Revert a commit.** `git revert <sha>` creates a new commit; never `reset`, `clean`, `stash`, force-push or delete a branch. For a merged PR, revert the merge commit (`git revert -m 1 <merge sha>`) on the branch it landed on, through a new pull request or, for `main`, only under row F2's approval.
3. **Restore the previous production deployment.** Promote the previous READY Production deployment (`dpl_BX5KLAwCt1XNFHJwfXhcPh6VFtY9`, built from `main@831bff5`) in Vercel, or revert on `main` and let Git integration rebuild. Re-check the deployment id at execution time.
4. **Order matters if rules were deployed (X2).** Roll back **rules first** (redeploy the previous rules from Firebase's history), then code. Old Admin code with the new rules cannot publish a lecture. If only code is rolled back and the new rules stay, lecture publishing breaks until the rules are rolled back.
5. **Never delete attendance records.** Records are create-only for clients and, with the flag OFF, none exist outside tests. Reverting code or rules does not touch stored documents; the extra `publishedAt` and `unpublishedAt` fields on lectures are harmless to old rules (the current `validLecture` has no `hasOnly`). No script, cleanup or data migration is part of any rollback.
6. **After a rollback** report what was reverted, what remains deployed, and re-run T1 to T3 on the resulting commit.

## 12. Risks that remain (stated plainly)

1. Visibility and playback are browser-reported; a modified client can lie. Attendance is never proof of presence, attention or identity.
2. Enrolment is a student claim; enrolling just before a session can qualify (L1 to L7).
3. `unpublishedAt` is cleared on republish, so it is not a history and past windows cannot be rebuilt exactly; only an append-only event log (T2, not planned) would.
4. A tightened `lectures` rule can lock out an admin edit if an existing document has unexpected keys; hence the scan before `hasOnly`.
5. A stale Admin screen can cause a rejected publish write; no data is corrupted.
6. The emulator-backed tests (7 attendance rules cases, publication rules, handler test) are **NOT RUN** in this workspace and prove nothing until CI or an owner-run emulator passes.
7. F2 releases the entire Phase 1 AI-tutor line, not only attendance, and `main` has no branch protection.
8. Which Firestore rules are live in production is not verified; deploying the repository's rules changes more than attendance.
9. A real student or admin login, a real YouTube lecture and a modified-client attempt remain untested (no credentials, no browser control on this plan).
10. Legal and retention rules for attendance records are still an open question; they gate activation, not this release.

## 13. Owner decisions and signature (answer each line; blank means NOT approved)

Replace each `[ ]` with `[YES]` or `[NO]`, or write the letter shown. This section replaces the earlier section 8; the Q1 to Q6 answers below are listed for completeness only.

| # | Decision | Answer |
|---|---|---|
| Q1 to Q6 | Approved earlier (Q1 files, Q2 scan, Q3 any move out of `published`, Q4 clear on republish, Q5 canonical-JSON hash, Q6 dates typed per report) | already approved |
| 5a | Hash per student row (**A**) or per report (**B**) | [A] |
| 6a | Date-times with explicit UTC offset (**A**) or date-only plus required `timeZone` (**B**) | [A] |
| Q7 | Lectures published before the student joined still count within the window, with the printed notice | [YES] |
| 8a | Numerator: **R1** records with `markedAtMs <= asOf`, or **R2** all records | [R1] |
| 8b | Status: **S1** at generation time, stated, or **S2** reconstructed, labelled approximate | [S1] |
| 8c | Window bound: **W1** `min(endDate, asOf)`, or **W2** `asOf >= endDate` required | [W1] |
| Q9 | L1 accepted | [YES] |
| Q9 | L2 accepted | [YES] |
| Q9 | L3 accepted | [YES] |
| Q9 | L4 accepted | [YES] |
| Q9 | L5 accepted | [YES] |
| Q9 | L6 accepted | [YES] |
| Q9 | L7 accepted | [YES] |
| Q10a | **P-A** emulator handler test under `tests/rules/`, or **P-B** elsewhere plus a workflow edit | [P-A] |
| Q10b | Rows D to H below are my only commit, push, merge and deploy authority | [YES] |
| N1 | Admin blank-screen fix files shipped as a separate commit (**X1**) or left out | [LEAVE OUT] |
| N2 | UI scope: **U-A** minimal states in the existing card, **U-B** tracking only, **U-C** history page (not covered) | [U-A] |
| **A** | The decisions above are complete | [YES] |
| **B** | Phase 1.2 implementation on `phase3d-camera-review` (working tree only) | [YES] |
| Tests | Edit the existing test files listed in section 8 (including the committed `src/engagement/__tests__` files and `tests/api/fakeDb.js`) | [YES] |
| Docs | Edit the existing `docs/ATTENDANCE_WATCH_PROGRESS.md` | [YES] |
| Workflow | Edit `.github/workflows/rules-test.yml` (only if Q10a is P-B) | [NO] (not needed: P-A) |
| **C** | Run the local test, security and diff gates (section 9) | [YES] |
| **D** | Commit on `phase3d-camera-review` (the exact file set of row D) | [YES] |
| **X1** | Commit the four Admin fix files as their own commit | [NO] |
| **E** | Push `origin phase3d-camera-review` (no force) | [YES] |
| **F1** | Merge PR #2 into **`phase1-ai-tutor`** (method: merge commit / squash) | [YES, only after reviewing the PR diff and confirming CI is green] |
| **F2** | Merge PR #1 (`phase1-ai-tutor` → **`main`**: 265 files, 25 commits) | [NO] |
| **G** | Allow the automatic Production deployment of the merged `main` (must equal F2) | [NO] |
| **H** | Run the production smoke tests and verify the release | [YES] |
| **X2** | I will deploy the new Firestore rules myself, after G and an Admin publish check | [NOT APPROVED YET: first audit the active Production Firestore rules and prepare a safe migration plan] |
| **R** | Roll back automatically (previous deployment, flag OFF, no data deleted) if H fails | [YES, only after verifying the previous deployment target] |
| Activation | Attendance flag stays OFF; activation is a separate later decision | **fixed: not requested** |

Owner name and date: ______________________________

If every row you need is YES, execution follows section 10 in order without further messages. If any row is NO or blank, execution stops before that row. Until this section is completed: no code, rules, tests,
Admin, environment, commit, push, merge or deployment. The four Admin blank-screen files and all uncommitted Phase 0, 1 and 1.1 work stay exactly as they are.


## 14. Owner answers recorded (Fri 2026-12-11) and status

The answers above are the owner's proposed decisions of 2026-12-09 and 2026-12-11. **They are proposed, not yet confirmed for execution:**
the owner asked to see this table and confirm before any commit, push or merge. Nothing has been committed, pushed or merged.

| Row | Answer | Status now |
|---|---|---|
| A, B, Tests, Docs | YES | Done in the working tree (Phase 1.2): uncommitted |
| C (gates) | YES | Run: see "Gate results" below. T5 (rules emulator) NOT RUN locally |
| D commit | YES | **Waiting for the owner's confirmation** |
| X1 | NO | The four Admin files stay uncommitted, byte-identical |
| E push | YES | **Waiting for confirmation** (plain push, no force) |
| F1 merge PR #2 -> `phase1-ai-tutor` | YES only after the diff review and green CI | **Not started**; needs the push first |
| F2, G | NO | Not done, not planned |
| H | YES | Applies only after a production deployment, which is not authorized: not applicable now |
| R | YES only after verifying the previous deployment target | Not applicable now; the previous target is re-checked at that time |
| X2 | NOT APPROVED | See the X2 plan below. Nothing deployed |

### Gate results (local, 2026-12-11)
- API tests (`npm run test:api`): 376 of 376 pass. React tests: 473 of 473 pass. `CI=true npm run build`: succeeds.
- Rules tests (`tests/rules/*.test.js`) and `tests/rules/attendanceTransaction.emulator.test.js`: written, syntax-checked, **NOT RUN** (the emulator download is blocked here). CI runs them.
- Static rules tests pass. Protected four Admin files: byte-identical (SHA-256 unchanged). Nothing staged. No `archive/` file in any change.
- No secret or credential pattern in the diff. The flag `ATTENDANCE_WATCH_PROGRESS_ENABLED` is set nowhere. No Face Tracker, camera, consent, legal, model or deployment config file was changed.
- `hasOnly` for lectures is **not added**: `scripts/scan-lecture-keys.js` (read-only) must be run by the owner first.

### X2 plan: auditing the active Production rules and a safe migration (nothing is deployed)
1. **Audit (owner action; I hold no Firebase credentials).** In the Firebase console, Firestore > Rules, copy the active ruleset and its publish time. Send me the text (it contains no secret). I compare it with `firestore.rules` at `e64f0cb`, with `phase1-ai-tutor` and with the new file, and list every difference.
2. **Read-only scan.** The owner runs `scripts/scan-lecture-keys.js` with their own credentials and sends the output (field names and counts only). That decides `hasOnly`.
3. **Order.** (a) Merge and deploy the new Admin code first (only when F2/G are separately approved). (b) Check that an Admin can publish a test lecture with the new code. (c) Only then publish the rules. Rules before code blocks all lecture publishing.
4. **Rollback.** Republish the previous rules from the console's rules history FIRST, then roll back code. No data is deleted.
5. **Stop conditions.** If the active rules differ from the repository in a way that is not explained, stop and decide separately.
