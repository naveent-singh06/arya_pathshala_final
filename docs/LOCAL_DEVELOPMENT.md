# Local development and isolated Firebase testing

This repository supports a local development-only visual Study Hub preview when Firebase is absent. It uses deliberately labeled sample structure and browser-only progress. It does not simulate a signed-in user, admin privileges, paid eligibility, real lecture playback, or actual published PYQ questions.

## Start the live local preview

Run `npm ci` then `npm start` in the local checkout. Open http://localhost:3000/hub. No production data or server credentials are required. The preview is disabled in production builds and on non-loopback hosts.

## Authentic local Firebase emulator flow

Install Java (supported JDK for the Firestore emulator) if not already available. Start the emulators in a separate terminal with:
```
npx --yes firebase-tools@13 emulators:start --only auth,firestore --project demo-arya-local
```
Use the dedicated demo project only. Do not supply a real service account or a real Firebase project ID.

In a second PowerShell terminal:
```
$env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'
$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8080'
node scripts/seed-local-emulators.js
```
The seed creates two dummy test accounts and labeled local content only.

In a third terminal:
```
$env:REACT_APP_LOCAL_FIREBASE_EMULATOR='true'
npm start
```
Sign in with admin@arya.test or student@arya.test and password LocalDemo123! (dummy emulator credentials). This mode uses only localhost ports 9099 and 8080 and is blocked in production.

Verify admin create/edit/publish/unpublish of a dummy topic, student visibility, separate NEET track mapping, and persisted progress. Real Vercel API behavior, live Firebase rules, paid-course access and camera activation require separate verification. Camera flags stay off. No production changes or push are authorized by this document.

## Local AI Tutor API

The CRA development server registers `/api/tutor`. Without the isolated local configuration it returns an explicit 503 (not a fake answer). For a genuine provider test, add the test provider credentials to the git-ignored `.env.development.local` as `ARYA_LOCAL_LLM_API_KEY`, `ARYA_LOCAL_LLM_BASE_URL`, and `ARYA_LOCAL_LLM_MODEL`. Do not use a `REACT_APP_` prefix for the key. The key stays in the server process. Start the frontend with the loopback `HOST=127.0.0.1`, both emulator host variables from above, and `REACT_APP_LOCAL_FIREBASE_EMULATOR=true`. The route refuses any other configuration; it never connects to the production Firebase project. The actual model test requires a valid test key and running emulators.

## Cell chapter demo

The local-only Cell: The Unit of Life chapter is NEET Biology Class 11 chapter 8 (NCERT order). Its 27 topic outline is based on the NMC NEET syllabus Unit 3 (https://nmc.org.in/MCIRest/open/getDocument?path=%2FDocuments%2FPublic%2FPortal%2FLatestNews%2FneetUG2025.pdf) and NCERT Class XI Cell exemplar (https://www.ncert.nic.in/pdf/publication/exemplarproblem/classXI/biology/keep408.pdf). Difficulty and question format are suggested teaching metadata, not official exam ratings. Practice examples are original locally labeled demo MCQs, not PYQs. Teachers can add actual YouTube links, DPPs, and Drive PDF notes via Manage Content. Student personal notes are separate. The topic AI Tutor link pre-fills a draft for the signed-in student; it does not auto-send, and real AI generation still needs the configured backend.

## NEET Biology curriculum outline

The 19 Class 11 and 13 Class 12 chapters with 294 topic rows follow the chapter numbers in the NCERT 2026–27 reprints (https://www.ncert.nic.in/textbook/pdf/kebo1ps.pdf and https://ncert.nic.in/textbook/pdf/lebo1ps.pdf), cross-checked against NMC's NEET UG 2026 syllabus (https://nmc.org.in/whats-new/download/920). All have the same local demo actions; not a question bank or actual published videos/notes. Grade selection applies to Biology chapters, not a verified split of the other two subjects. Admin can classify the NEET batch's catalogue grade independently of access and payments.
