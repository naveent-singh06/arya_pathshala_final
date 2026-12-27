'use strict';

// Guards the Vercel deployment shape. Vercel turns EVERY file in api/ into its own serverless function, except
// files whose names start with "_" or "." and *.d.ts (Vercel docs: "Advanced configuration"). So the function count is
// the number of such files. The Hobby plan has been reported (Vercel's own error message) to allow at most 12 per deployment;
// the official limits page only says "framework-dependent", so this test keeps a margin and warns before it matters.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const FUNCTION_BUDGET = 8; // our own margin below the 12 reported for Hobby

function listFunctions(dir = path.join(root, 'api'), prefix = 'api') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_') || entry.name.startsWith('.') || entry.name.endsWith('.d.ts')) continue;
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFunctions(path.join(dir, entry.name), rel));
    else if (/\.(js|mjs|cjs|ts)$/.test(entry.name)) out.push(rel);
  }
  return out.sort();
}

test('the number of serverless functions is known and inside our margin', () => {
  const fns = listFunctions();
  assert.deepEqual(fns, ['api/admin-session.js', 'api/consent.js', 'api/engagement.js', 'api/lecture-session.js', 'api/tutor-status.js', 'api/tutor.js']);
  assert.ok(fns.length <= FUNCTION_BUDGET, `${fns.length} functions; budget ${FUNCTION_BUDGET} (Hobby is reported as 12). Merge routes before adding more.`);
});

test('every function exports a request handler; shared code stays under api/_lib', () => {
  for (const f of listFunctions()) assert.equal(typeof require(path.join(root, f)), 'function', f);
  const lib = fs.readdirSync(path.join(root, 'api/_lib'));
  assert.ok(lib.length > 0);
});

test('vercel.json: every configured function exists, API paths are not rewritten to the website, and nothing sets a secret', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  for (const key of Object.keys(cfg.functions || {})) assert.ok(fs.existsSync(path.join(root, key)), `${key} is configured but missing`);
  assert.ok(cfg.rewrites.every((r) => /\(\?!api\/\)/.test(r.source)), 'the catch-all rewrite must exclude api/');
  assert.doesNotMatch(JSON.stringify(cfg), /secret|private_key|AIza/i);
});

test('the CI workflow: read-only, no secrets, no deploy, emulator tests must really run', () => {
  const y = fs.readFileSync(path.join(root, '.github/workflows/rules-test.yml'), 'utf8');
  assert.match(y, /permissions:\s*\n\s*contents: read/);
  assert.doesNotMatch(y, /secrets\./);
  assert.doesNotMatch(y, /vercel|firebase deploy|firebase-tools@\d+ deploy|FIREBASE_TOKEN|GOOGLE_APPLICATION_CREDENTIALS/i);
  assert.match(y, /emulators:exec --only firestore --project demo-/); // a demo project: never the real one
  assert.doesNotMatch(y, /arya-pathshala/);
  assert.match(y, /# tests \[1-9\]/); // zero executed tests must fail
  assert.match(y, /timeout-minutes/);
  assert.match(y, /workflow_dispatch/);
});
