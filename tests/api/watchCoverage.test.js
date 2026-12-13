'use strict';

// How watch ranges are STORED. Firestore cannot hold an array directly inside an array (INVALID_ARGUMENT, found by the emulator
// diagnostic), so ranges are stored as [{ s, e }] and read back as [start, end] pairs. Damaged or oversized stored data is refused
// explicitly (StoredRangesError); nothing is ever dropped, repaired or truncated.

const test = require('node:test');
const assert = require('node:assert/strict');
const cov = require('../../api/_lib/watchCoverage');
const { assertFirestoreSafe } = require('./fakeDb');

const refused = (fn, reason) => assert.throws(fn, (e) => e instanceof cov.StoredRangesError && e.code === 'stored_ranges_invalid' && (reason === undefined || e.reason === reason));

test('toStored writes maps, and the result is something Firestore accepts', () => {
  const out = cov.toStored([[0, 100], [200.5, 300]]);
  assert.deepEqual(out, [{ s: 0, e: 100 }, { s: 200.5, e: 300 }]);
  assert.doesNotThrow(() => assertFirestoreSafe({ ranges: out }));
  assert.throws(() => assertFirestoreSafe({ ranges: [[0, 100]] }), /array value in an array value/); // the old shape is not storable
  assert.deepEqual(cov.toStored([]), []);
});

test('round trip: toStored then fromStored gives back the same pairs', () => {
  const pairs = [[0, 12.5], [30, 60], [100, 100.1]];
  assert.deepEqual(cov.fromStored(cov.toStored(pairs)), pairs);
});

test('fromStored reads the stored form, the older pair form, and "nothing yet"', () => {
  assert.deepEqual(cov.fromStored([{ s: 0, e: 100 }, { s: 150, e: 200 }]), [[0, 100], [150, 200]]);
  assert.deepEqual(cov.fromStored([[0, 100], [150, 200]]), [[0, 100], [150, 200]]);
  assert.deepEqual(cov.fromStored(undefined), []);
  assert.deepEqual(cov.fromStored(null), []);
  assert.deepEqual(cov.fromStored([]), []);
});

test('fromStored refuses damaged data explicitly: nothing is dropped, repaired or guessed', () => {
  const bad = [
    ['not a list', 'x', 'not_a_list'], ['a number', 5, 'not_a_list'], ['a single map', { s: 0, e: 10 }, 'not_a_list'],
    ['a string entry', ['0-10'], 'bad_entry'], ['null entry', [null], 'bad_entry'], ['number entry', [5], 'bad_entry'],
    ['pair of three', [[0, 5, 9]], 'bad_entry'], ['pair of one', [[0]], 'bad_entry'],
    ['missing e', [{ s: 1 }], 'bad_entry'], ['missing s', [{ e: 9 }], 'bad_entry'], ['extra key', [{ s: 0, e: 10, x: 1 }], 'bad_entry'],
    ['end before start', [{ s: 5, e: 2 }], 'bad_entry'], ['empty range', [{ s: 5, e: 5 }], 'bad_entry'], ['negative start', [{ s: -1, e: 4 }], 'bad_entry'],
    ['string numbers', [{ s: '0', e: '10' }], 'bad_entry'], ['NaN', [{ s: NaN, e: 4 }], 'bad_entry'], ['Infinity', [{ s: 0, e: Infinity }], 'bad_entry'],
    ['one bad entry among good ones', [{ s: 0, e: 10 }, { s: 'x', e: 20 }, { s: 30, e: 40 }], 'bad_entry'],
    ['mixed shapes', [[0, 10], { s: 20, e: 30 }], 'mixed_shapes'],
  ];
  for (const [name, value, reason] of bad) {
    assert.throws(() => cov.fromStored(value), (e) => e instanceof cov.StoredRangesError && e.reason === reason, name);
  }
});

test('MAX_STORED_RANGES: exactly the limit is fine, one more is refused and never cut down', () => {
  const make = (n) => Array.from({ length: n }, (_, i) => ({ s: i * 2, e: i * 2 + 1 }));
  assert.equal(cov.fromStored(make(cov.MAX_STORED_RANGES)).length, cov.MAX_STORED_RANGES);
  refused(() => cov.fromStored(make(cov.MAX_STORED_RANGES + 1)), 'too_many');
  const pairs = make(cov.MAX_STORED_RANGES).map((r) => [r.s, r.e]);
  assert.equal(cov.toStored(pairs).length, cov.MAX_STORED_RANGES);
  refused(() => cov.toStored([...pairs, [9999, 10000]]), 'too_many');
});

test('toStored refuses what is not a valid list of ranges instead of writing it', () => {
  refused(() => cov.toStored('x'), 'not_a_list');
  refused(() => cov.toStored([[5, 2]]), 'bad_entry');
  refused(() => cov.toStored([{ s: 0, e: 5 }]), 'bad_entry'); // input must be pairs
  refused(() => cov.toStored([[0, NaN]]), 'bad_entry');
});

test('the error carries a fixed code and reason, never the stored values', () => {
  try { cov.fromStored([{ s: 'secret-student-id-123', e: 1 }]); assert.fail('should have thrown'); } catch (e) {
    assert.equal(e.code, 'stored_ranges_invalid');
    assert.equal(JSON.stringify([e.message, e.code, e.reason]).includes('secret'), false);
  }
});

test('the wire format is untouched: readRanges still takes and returns [start, end] pairs', () => {
  assert.deepEqual(cov.readRanges([[0, 10.04], [20, 30]], 600), [[0, 10], [20, 30]]);
  assert.equal(cov.readRanges([{ s: 0, e: 10 }], 600), null); // maps are not accepted from the browser
});
