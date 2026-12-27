'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveMonitoring, candidateBatches, batchSetting, isPaidCourse, normalizeSetting } = require('../../api/_lib/monitoring');

const paid = (extra = {}) => ({ id: 'class-10', status: 'published', free: false, ...extra });

test('free course rule: missing course, missing free, true, or a non-boolean all mean FREE and OFF', () => {
  for (const course of [null, undefined, {}, { free: true }, { free: undefined }, { free: 'false' }, { free: 0 }, { free: null }, { monitoring: 'on' }]) {
    const r = resolveMonitoring({ course, batches: [{ monitoring: 'on' }], lecture: { monitoring: 'on' } });
    assert.equal(r.allowed, false, JSON.stringify(course));
    assert.equal(r.mode, 'off');
    assert.equal(r.source, 'free_course');
    assert.equal(r.free, true);
  }
});

test('only free === false counts as paid', () => {
  assert.equal(isPaidCourse({ free: false }), true);
  for (const v of [true, undefined, null, 'false', 0, '']) assert.equal(isPaidCourse({ free: v }), false);
  assert.equal(isPaidCourse(null), false);
});

test('a paid course with nothing switched on is OFF', () => {
  const r = resolveMonitoring({ course: paid(), batches: [], lecture: {} });
  assert.deepEqual([r.allowed, r.source], [false, 'default_off']);
});

test('inheritance: lecture beats batch beats course', () => {
  const course = paid({ monitoring: 'on' });
  assert.deepEqual(pick(resolveMonitoring({ course, batches: [], lecture: {} })), [true, 'course']);
  assert.deepEqual(pick(resolveMonitoring({ course, batches: [{ monitoring: 'off' }], lecture: {} })), [false, 'batch']);
  assert.deepEqual(pick(resolveMonitoring({ course, batches: [{ monitoring: 'off' }], lecture: { monitoring: 'on' } })), [true, 'lecture']);
  assert.deepEqual(pick(resolveMonitoring({ course: paid({ monitoring: 'off' }), batches: [{ monitoring: 'on' }], lecture: {} })), [true, 'batch']);
  assert.deepEqual(pick(resolveMonitoring({ course, batches: [{ monitoring: 'on' }], lecture: { monitoring: 'off' } })), [false, 'lecture']);
  assert.deepEqual(pick(resolveMonitoring({ course, batches: [{ monitoring: 'inherit' }], lecture: { monitoring: 'inherit' } })), [true, 'course']);
});

test('unknown or malformed settings are treated as inherit, never as on', () => {
  for (const v of ['ON', 'yes', true, 1, null, undefined, {}, 'enabled']) assert.equal(normalizeSetting(v), 'inherit');
  const r = resolveMonitoring({ course: paid(), batches: [{ monitoring: 'yes' }], lecture: { monitoring: true } });
  assert.equal(r.allowed, false);
});

test('several batches: any off wins, then any on', () => {
  assert.equal(batchSetting([{ monitoring: 'on' }, { monitoring: 'off' }]), 'off');
  assert.equal(batchSetting([{ monitoring: 'on' }, {}]), 'on');
  assert.equal(batchSetting([{}, { monitoring: 'inherit' }]), 'inherit');
  assert.equal(batchSetting([]), 'inherit');
});

test('candidateBatches: only published batches of this course and subject that THIS student joined', () => {
  const batches = [
    { id: 'a', status: 'published', classId: 'c', subjectIds: ['s1'] },
    { id: 'b', status: 'published', classId: 'c', subjectIds: ['s1', 's2'] },
    { id: 'd', status: 'draft', classId: 'c', subjectIds: ['s1'] },
    { id: 'e', status: 'published', classId: 'other', subjectIds: ['s1'] },
    { id: 'f', status: 'published', classId: 'c', subjectIds: ['s9'] },
    { id: 'g', status: 'published', classId: 'c' },
  ];
  // A student who joined nothing gets no batch setting at all: someone else's batch never applies to them.
  assert.deepEqual(candidateBatches({ batches, classId: 'c', subjectId: 's1', enrolledIds: [] }), []);
  assert.deepEqual(candidateBatches({ batches, classId: 'c', subjectId: 's1' }), []);
  assert.deepEqual(candidateBatches({ batches, classId: 'c', subjectId: 's1', enrolledIds: ['b', 'zzz'] }).map((b) => b.id), ['b']);
  assert.deepEqual(candidateBatches({ batches, classId: 'c', subjectId: 's1', enrolledIds: ['a', 'b'] }).map((b) => b.id), ['a', 'b']);
  // Joined but not eligible: draft, other course, wrong subject, no subject list.
  assert.deepEqual(candidateBatches({ batches, classId: 'c', subjectId: 's1', enrolledIds: ['d', 'e', 'f', 'g'] }), []);
  assert.deepEqual(candidateBatches({ batches, classId: 'c', subjectId: 's2', enrolledIds: ['a', 'b'] }).map((b) => b.id), ['b']);
});

function pick(r) {
  return [r.allowed, r.source];
}
