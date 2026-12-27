'use strict';

// The Admin form (browser copy) and the server must accept exactly the same lecture durations, so the form can never
// accept a value the server then ignores, or the other way round.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const server = require('../../api/_lib/watchCoverage');

async function loadBrowserCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duration-parity-'));
  const file = path.join(dir, 'lectureDuration.mjs');
  fs.copyFileSync(path.join(__dirname, '../../src/engagement/lectureDuration.js'), file);
  return import(pathToFileURL(file).href);
}

const SAMPLES = ['24:30', '0:10', '0:09', '10:00', '105:30', '1:05:00', '12:00:00', '12:00:01', '13:00:00', '99:99', '10:60', '1:60:00', '1:2:3', '10', '10:5', '', ' ', ' 24:30 ', 'abc', '-5:00', '1e3:00', '10:00:00:00', '0001:00', '720:00', '721:00', '00:30', '5:07', undefined, null, 600, true, ['10:00'], {}];

test('server and browser duration parsers agree on every sample', async () => {
  const browser = await loadBrowserCopy();
  for (const v of SAMPLES) assert.equal(browser.parseDurationText(v), server.parseDurationText(v), JSON.stringify(v));
});

test('only mm:ss and h:mm:ss between 10 seconds and 12 hours are valid', () => {
  assert.equal(server.parseDurationText('24:30'), 1470);
  assert.equal(server.parseDurationText('1:05:00'), 3900);
  assert.equal(server.parseDurationText('0:09'), null);
  assert.equal(server.parseDurationText('12:00:01'), null);
  assert.equal(server.parseDurationText('99:99'), null);
  assert.equal(server.parseDurationText(600), null);
});
