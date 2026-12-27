'use strict';

// N5: server logs must carry safe codes/names only, never an error message (it can hold document paths, student ids, prompts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLectureSessionHandler } = require('../../api/_lib/lectureSession');
const { toHttpError } = require('../../api/_lib/handler');
const { ProviderError, ConfigError } = require('../../api/_lib/errors');
const { requireUser } = require('../../api/_lib/auth');
const { MockRes } = require('./helpers');
const { FakeDb } = require('./fakeDb');

const SECRET = 'consents/student-uid-12345_paid SECRET-QUESTION-TEXT';
function capture(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.map(String).join(' '));
  return Promise.resolve().then(fn).then(() => lines, (e) => { throw e; }).finally(() => { console.error = orig; });
}

test('N5: tutor toHttpError logs neither the error message nor provider detail', async () => {
  const lines = await capture(() => {
    toHttpError(new Error(SECRET));
    toHttpError(new ProviderError(SECRET, { kind: 'http', status: 500, detail: SECRET }));
  });
  assert.ok(lines.length >= 2);
  assert.ok(!lines.join('\n').includes('SECRET'));
  assert.ok(!lines.join('\n').includes('student-uid'));
});

test('N5: lecture-session unexpected errors log a code or name only', async () => {
  const db = new FakeDb({});
  db.beforeRead = async () => { throw Object.assign(new Error(SECRET), { code: 'boom' }); };
  const handler = createLectureSessionHandler({ verifyIdToken: async () => ({ uid: 'alice' }), db, now: () => 1, randomId: () => 'a'.repeat(32) });
  const lines = await capture(async () => {
    const res = new MockRes();
    await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { action: 'start', lectureId: 'L10' } }, res);
    assert.equal(res.statusCode, 500);
  });
  assert.ok(lines.some((l) => l.includes('[lecture-session] unexpected error')));
  assert.ok(!lines.join('\n').includes('SECRET'));
  assert.ok(!lines.join('\n').includes('student-uid'));
});

test('N5: static check: no server log call prints err.message / e.message / err.detail', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '../../api');
  const files = [];
  (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); }); })(dir);
  const bad = [];
  files.forEach((f) => fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    if (/console\.(error|warn|log)\(/.test(l) && /\.(message|detail|stack)\b/.test(l)) bad.push(`${path.relative(dir, f)}:${i + 1}`);
  }));
  assert.deepEqual(bad, []);
});
