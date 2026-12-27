/**
 * Guard: personal data must never be committed under src/, because everything imported from src/ ends up in the public
 * JavaScript bundle (readable without logging in, whatever the route guards say).
 * Scans every non-test source file for phone numbers, university roll numbers and personal mailbox addresses.
 * Test fixtures use example.com / a@b.co and are not scanned (this file and other tests are skipped).
 */
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..");
const TEXT = /\.(js|jsx|ts|tsx|json|css|html|md|txt|svg)$/i;
const IS_TEST = /(__tests__|\.test\.|\.spec\.|setupTests)/;

const PATTERNS = [
  ["Indian mobile number", /(?<![\d.])[6-9]\d{9}(?![\d.])/],
  ["placeholder phone number", /1234567890/],
  ["university roll number", /\bUEM?\d{6}\b/],
  ["personal mailbox address", /[A-Za-z0-9._%+-]+@(gmail|googlemail|hotmail|outlook|live|yahoo|ymail|rediffmail|icloud|proton|protonmail)\.[a-z.]+/i],
];
const FORBIDDEN_DIRS = ["components/DashboardAdmin/List", "components/Dashboard/StudRegister"]; // retired student pages

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(SRC);

test("no phone number, roll number or personal email address is written in the source", () => {
  const hits = [];
  for (const f of files.filter((x) => TEXT.test(x) && !IS_TEST.test(x))) {
    const text = fs.readFileSync(f, "utf8");
    for (const [label, re] of PATTERNS) if (re.test(text)) hits.push(`${path.relative(SRC, f)}: ${label}`);
  }
  expect(hits).toEqual([]);
});

test("the retired student list and registration folders (with their photos) do not exist", () => {
  for (const d of FORBIDDEN_DIRS) expect(fs.existsSync(path.join(SRC, d))).toBe(false);
});

test("no photo (.jpg/.jpeg) sits in a student-related folder or is named after a student number", () => {
  const photos = files.filter((f) => /\.jpe?g$/i.test(f)).map((f) => path.relative(SRC, f));
  expect(photos.filter((f) => /(student|list|register|roster|face|embedding)/i.test(f) || /(^|\/)\d{2,4}\.jpe?g$/i.test(f))).toEqual([]);
});

test("the guard itself detects what it is meant to detect", () => {
  const sample = [
    `name: 'A', phone: '${["9", "876543210"].join("")}'`,
    `mail: 'someone@${["gmail", "com"].join(".")}'`,
    `roll: '${["UEM", "223000"].join("")}'`,
  ].join("\n");
  const found = PATTERNS.filter(([, re]) => re.test(sample)).map(([l]) => l);
  expect(found).toEqual(["Indian mobile number", "university roll number", "personal mailbox address"]);
});
