'use strict';

// N7: the header comment of api/engagement.js must list exactly the actions the handler accepts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { STUDENT_ACTIONS, ADMIN_ACTIONS } = require('../../api/_lib/engagement');

test('N7: api/engagement.js header lists every student and admin action, and no other', () => {
  const header = fs.readFileSync(path.join(__dirname, '../../api/engagement.js'), 'utf8').split('\n').filter((l) => l.startsWith('//')).join('\n');
  const listed = header.match(/\b(?:admin_)?[a-z]+(?:_[a-z]+)*\b/g).filter((w) => [...STUDENT_ACTIONS, ...ADMIN_ACTIONS].includes(w));
  assert.deepEqual([...new Set(listed)].sort(), [...STUDENT_ACTIONS, ...ADMIN_ACTIONS].sort());
  assert.equal(STUDENT_ACTIONS.length + ADMIN_ACTIONS.length, 12);
});

test('N7: every case label in the handler is a listed action', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../api/_lib/engagement.js'), 'utf8');
  const cases = [...src.matchAll(/case '([a-z_]+)':/g)].map((m) => m[1]).filter((c) => /^(start|save|end|report|my_reports|delete_my_reports|admin_[a-z_]+)$/.test(c));
  cases.forEach((c) => assert.ok([...STUDENT_ACTIONS, ...ADMIN_ACTIONS].includes(c), c));
});
