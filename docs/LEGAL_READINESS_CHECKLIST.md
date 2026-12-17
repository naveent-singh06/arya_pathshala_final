# Legal readiness checklist: questions for an Indian privacy lawyer

**This is not legal advice and nothing here claims that Arya Pathshala is, or will be, compliant with the Digital Personal Data
Protection Act, 2023 (DPDP) or any other law. No exemption is assumed.** Items below are open decisions. The product must not
turn on any camera feature until a qualified lawyer has answered them and the owner has approved separately.
(Earlier research notes said commencement is expected around May 2027 and that children's tracking/behavioural monitoring is
restricted with an educational-institution exemption; those came from secondary sources and must be confirmed.)

## A. Implemented technical safeguards (exist in code; legal sufficiency NOT confirmed)

| Safeguard | Status |
|---|---|
| Tracking OFF unless every condition holds; any missing/invalid input means OFF | Implemented, tested |
| Free and unclassified courses never monitored; server decides | Implemented, tested |
| Versioned consent records (policy version, timestamps, status) | Implemented, tested |
| Withdrawal by the student at any time; immediate effect | Implemented, tested |
| Expiry of consent and guardian verification; fail closed | Implemented, tested |
| Student cannot edit consent, verification or audit records (server-written only) | Implemented; rules UNVERIFIED |
| Audit trail of consent and verification events, with the acting admin | Implemented, tested |
| Self-declared age never shown or used as verified | Implemented, tested |
| Student's own tick-box never counts as guardian consent | Implemented, tested |
| Under 18 refused even with a verified guardian (`MINORS_TRACKING_PERMITTED=false`) | Implemented, tested |
| Retention planner, off by default, no default periods | Implemented, tested |
| No images, embeddings, biometric data or identity documents stored | By design, tested for the server code |

## B. Decisions that need a lawyer (nothing below is decided)

1. **Applicability and role.** Is Arya Pathshala a Data Fiduciary? Is it an "educational institution" for any exemption, and does that exemption cover camera-based attention tracking? Which provisions, rules and dates apply when?
2. **Children (under 18).** May a child's behaviour be tracked or monitored at all, with or without a guardian's consent? If yes, on what conditions? (Decides whether `MINORS_TRACKING_PERMITTED` can ever be true.)
3. **Verifiable parental consent.** Which verification method is acceptable for a guardian (and for age)? Is an administrator's offline review enough? Who may act as a guardian? What must be recorded?
4. **Age verification.** Which method, if any, is required and proportionate for 18+ students? How to avoid collecting more identity data than necessary?
5. **Notice and consent wording.** Final text, languages (English/Hindi/others), plain-language requirements, separate consent per purpose, and whether camera processing on the device only (nothing uploaded) changes the analysis. Until approved the text stays DRAFT (currently `draft-1`; the earlier version was `draft-0`; neither is approved).
6. **Is on-device face detection "biometric" or sensitive here?** Even if no template is stored. What is the classification of presence or attention signals?
7. **Purpose limitation.** Is "attention estimation" a lawful purpose for an educational service? Which uses are prohibited (marks, attendance, discipline, fees)? Wording for teachers and parents.
8. **Retention and deletion.** The periods for consent records, audit events and unverified records; deletion on withdrawal; backups; legal-hold needs. (These become `RETENTION_*_DAYS`.)
9. **Consent validity period** (currently a technical default of 365 days) and renewal rules.
10. **Rights of the student/guardian.** Access, correction, erasure, grievance redressal, nominee rights; the process and response times; a named contact.
11. **Breach response.** Detection, notification to the Board and to people, and a runbook.
12. **Cross-border and processors.** Hosting regions and processors (Firebase, Vercel, any email/SMS provider for guardian contact): contracts and transfer rules.
13. **Reports to teachers or parents.** Whether and how any tracking-derived information may be shared (not built).
14. **Audit-log access.** Who may see it and for how long; whether admin evidence references are acceptable.
15. **Licences (not legal-privacy, but required before camera code):** the face-detection library and model files (for example MediaPipe `face_landmarker.task`) and their training-data terms.

## B2. Added with the window / aggregate / deletion code (all open, none decided)

- Retention period for camera-tracking sessions (`RETENTION_ENGAGEMENT_DAYS`, empty): PENDING LEGAL APPROVAL. Audit-log retention too.
- Whether `lectureSessions` (watch time) must be erased with camera data; backups / point-in-time recovery contents (unknown).
- Whether 5 distinct students and 60 tracked seconds are adequate safeguards; differencing and linkability residual risks.
- What to do with consent / withdrawal audit records kept after deletion (kept, admin-only, pending review).

## C. Operational prerequisites (not legal, but required first)

- Run the Firestore rules tests on GitHub Actions (emulator) and fix any failure without loosening rules.
- Check real-browser behaviour of the Study Hub panel.
- Check the Vercel plan allows the extra function (`api/consent.js`; five functions now).
- Name a person responsible for verification reviews and for running retention.

## D. What must NOT happen until sections B and C are answered

No camera permission prompt, no face model download, no consent form shown to students, no flipping of
`CONSENT_WORKFLOW_VERIFIED` or `MINORS_TRACKING_PERMITTED`, no retention deletion switched on, no claim of legal compliance.
