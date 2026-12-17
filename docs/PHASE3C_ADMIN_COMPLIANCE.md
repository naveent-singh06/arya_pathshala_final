# Phase 3C: admin compliance dashboard

Status: built and tested with automated tests only. **Camera tracking is off for everyone. Nothing here is legal advice or a claim of
compliance with the DPDP Act or any other law.** Consent wording is still DRAFT (`draft-1`; it was `draft-0` when this page was written; neither version is legally reviewed) and `MINORS_TRACKING_PERMITTED` is still `false`.
Not run against the real Firebase, Vercel or a browser; the Firestore rules are still unverified.

## What an administrator can do (Admin Panel > Compliance, `/admin/content/compliance`)

- See every consent record: student account ID, course, **declared** age band, **verified** age band, guardian status and expiry, consent expiry, withdrawal.
- Filter: pending verification, verified, rejected, expired, withdrawn (with counts).
- Open a record to see its audit history (who, when, method, evidence reference, reason).
- Verify or reject age; verify or reject a guardian; record a guardian's withdrawal. Each needs a **reason** (3 to 200 characters) and an **evidence reference** (an opaque id of an offline record). Method is fixed to `admin_review`.
- Retention: see the configured periods, a dry-run preview, the run history, and (only if the server allows it) run a deletion after typing `DELETE` and giving a reason.

Students appear by account ID only: this system stores no names, emails or documents. Nothing is uploaded.

## Security model

- **Server-enforced.** All reading and writing goes through `/api/consent`. The browser never reads `consents` or `auditEvents`; hiding the page from students is only a convenience.
- **Recheck on every call.** Admin actions verify the ID token again with `checkRevoked`, so a removed or signed-out admin loses access at once (`api/consent.js`). They also require the signed `admin: true` claim (`requireAdmin`).
- **No self-verification.** An administrator cannot verify, reject or withdraw their own consent (403 `self_verification`); students cannot call admin actions at all (403).
- **Audit.** Every decision writes an audit event with the acting admin, method, evidence reference and reason. These live in `auditEvents`, which no browser can read (deny-all rules); admins reach them only through the server API. The student-readable consent record never contains them. The audit list returns an explicit whitelist of fields.
- **Rate limit:** 30 calls per minute per user (per server instance).
- **App Check:** the route uses the existing guard; the default mode is still `off`.
- **Rules:** unchanged this phase. Never loosened. Still UNVERIFIED until the emulator tests run.
- Reading consent records is not itself audited (it would create noise); this is a decision to confirm with counsel.
- Known limit: listing reads the whole `consents` collection and returns the 200 most recently changed. Fine at school scale; use a date-filtered query before large volumes.

## Retention (unchanged safe defaults)

No period exists until the owner sets `RETENTION_*_DAYS`. Deletion also needs `RETENTION_DELETION_ENABLED=true` on the server, a dry run, an admin reason and the typed confirmation, each time. Nothing runs on a schedule. A refused run is audited too. No data was deleted during development: all tests use an in-memory fake.

## CI for the rules tests (`.github/workflows/rules-test.yml`)

Two jobs, no secrets, read-only, no deployment, a `demo-` emulator project only:
- `unit`: API tests, React tests, production build.
- `rules`: caches the emulator, tries the download 3 times and **fails the job if it cannot**, runs the rules tests, then fails unless at least one test ran and none failed.
It runs only when the owner pushes to `phase1-ai-tutor`, opens a pull request or clicks "Run workflow". **It has not been run.** The emulator download is blocked in this working environment (HTTP 403), which I did not bypass. Nothing was pushed to trigger it.

## Vercel function audit

Vercel turns every file in `api/` into a serverless function except names starting with `_` or `.` (Vercel docs, "Advanced configuration"). Current count: **5** (`admin-session`, `consent`, `lecture-session`, `tutor-status`, `tutor`); `api/_lib/*` is not counted.
- Hobby limit: Vercel's own error message and community reports say **12 per deployment**; the official limits page only says "framework-dependent", so treat 12 as likely, not certain. `tests/api/deployment.test.js` keeps a budget of 8 and fails before that.
- `vercel.json` sets `maxDuration: 60` for `api/tutor.js` only. Whether the Hobby plan allows 60 s for your runtime was not confirmed; check the plan page.
- The catch-all rewrite excludes `/api/`, so routes are not swallowed by the website.
- Vercel itself recommends fewer, bundled functions; if more routes are needed, merge them (as the admin actions already share `/api/consent`).
- Hobby is for non-commercial use under Vercel's terms; check this against how Arya Pathshala is run (not verified here).
- No Vercel setting was changed.
