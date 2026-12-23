'use strict';

// The in-memory FakeDb must refuse what real Firestore refuses, or it hides bugs (it hid the nested-array 500 that the emulator found).

const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeDb, assertFirestoreSafe } = require('./fakeDb');

test('an array directly inside an array is refused, with the same code and text as Firestore', () => {
  assert.throws(() => assertFirestoreSafe({ ranges: [[0, 560]] }), (e) => e.code === 3 && /Cannot convert an array value in an array value/.test(e.message));
  assert.throws(() => assertFirestoreSafe({ a: { b: [[1]] } }), /array value in an array value/);
  assert.throws(() => assertFirestoreSafe({ a: [{ ok: 1 }, [2]] }), /array value in an array value/);
});

test('undefined, functions and symbols are refused, at any depth', () => {
  assert.throws(() => assertFirestoreSafe({ a: undefined }), /undefined/);
  assert.throws(() => assertFirestoreSafe({ a: { b: [undefined] } }), /undefined/);
  assert.throws(() => assertFirestoreSafe({ a: () => 1 }), /not a Firestore value/);
  assert.throws(() => assertFirestoreSafe({ a: Symbol('x') }), /not a Firestore value/);
});

test('safe values pass: maps in arrays, arrays of scalars, null, numbers, strings, booleans', () => {
  assert.doesNotThrow(() => assertFirestoreSafe({ ranges: [{ s: 0, e: 1 }], ids: ['a', 'b'], n: null, x: 1.5, ok: true, t: 'x', m: { deep: [1, 2, { z: [3] }] } }));
});

test('every write path refuses them: create, set and the three transaction writes; nothing is stored or logged', async () => {
  const db = new FakeDb({ 'c/existing': { a: 1 } });
  const bad = { ranges: [[0, 1]] };
  await assert.rejects(db.collection('c').doc('x').create(bad), /array value in an array value/);
  await assert.rejects(db.collection('c').doc('x').set(bad), /array value in an array value/);
  for (const op of ['set', 'create', 'update']) {
    await assert.rejects(db.runTransaction(async (tx) => { tx[op](db.collection('c').doc(op === 'update' ? 'existing' : 'y'), bad); }), /array value in an array value/, op);
  }
  await assert.rejects(db.runTransaction(async (tx) => { tx.set(db.collection('c').doc('z'), { a: undefined }); }), /undefined/);
  assert.equal(db.data.has('c/x'), false);
  assert.equal(db.data.has('c/y'), false);
  assert.deepEqual(db.data.get('c/existing'), { a: 1 });
  assert.deepEqual(db.writes, []);
});
