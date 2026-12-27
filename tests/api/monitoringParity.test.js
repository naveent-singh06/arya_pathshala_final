'use strict';

// The browser copy (src/engagement/monitoring.js, ES module) and the server copy must agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const server = require('../../api/_lib/monitoring');

async function loadBrowserCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-'));
  const file = path.join(dir, 'monitoring.mjs');
  fs.copyFileSync(path.join(__dirname, '../../src/engagement/monitoring.js'), file);
  return import(pathToFileURL(file).href);
}

test('server and browser resolvers give the same answer for every combination', async () => {
  const browser = await loadBrowserCopy();
  const frees = [undefined, true, false, 'false', null];
  const settings = [undefined, 'inherit', 'on', 'off', 'bogus'];
  let checked = 0;
  for (const free of frees) {
    for (const cm of settings) {
      for (const bm of settings) {
        for (const lm of settings) {
          const input = { course: { free, monitoring: cm }, batches: [{ monitoring: bm }], lecture: { monitoring: lm } };
          assert.deepEqual(browser.resolveMonitoring(input), server.resolveMonitoring(input), JSON.stringify(input));
          checked += 1;
        }
      }
    }
  }
  assert.deepEqual(browser.resolveMonitoring({}), server.resolveMonitoring({}));
  assert.equal(checked, 625);
});

test('server and browser pick the same batches', async () => {
  const browser = await loadBrowserCopy();
  const batches = [
    { id: 'a', status: 'published', classId: 'c', subjectIds: ['s'] },
    { id: 'b', status: 'draft', classId: 'c', subjectIds: ['s'] },
    { id: 'c2', status: 'published', classId: 'c', subjectIds: ['s'] },
  ];
  for (const enrolledIds of [[], ['a'], ['c2', 'zz']]) {
    const args = { batches, classId: 'c', subjectId: 's', enrolledIds };
    assert.deepEqual(browser.candidateBatches(args), server.candidateBatches(args));
  }
});
