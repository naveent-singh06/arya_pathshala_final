'use strict';

// Monitoring resolution for a lecture. Pure functions, no I/O.
//
//   Lecture setting -> Batch setting -> Course setting -> OFF
//
// A setting is 'on', 'off' or 'inherit' (missing or unknown values mean 'inherit').
// FREE COURSE RULE (stronger than the chain above): monitoring can only ever be ON for a course whose
// document says `free: false`. A missing course document, a missing `free` field, `true`, or any
// non-boolean value means FREE, so monitoring is OFF whatever the batch or lecture says.
//
// src/engagement/monitoring.js holds the same logic for the browser (Create React App cannot import
// from api/). tests/api/monitoringParity.test.js runs one table through both so they cannot drift.

const SETTINGS = ['inherit', 'on', 'off'];

const normalizeSetting = (v) => (v === 'on' || v === 'off' ? v : 'inherit');

/** Only an explicitly classified paid course (`free === false`) can be monitored. */
const isPaidCourse = (course) => !!course && course.free === false;

/**
 * The batches whose setting applies to a lecture for ONE student: published batches of the same course that
 * include the lecture's subject AND that this student has actually joined. A batch the student has not joined
 * never decides anything for them, so nobody gains (or avoids) a setting through someone else's batch.
 * A student who joined none of them simply has no batch-level setting, and the course setting applies.
 */
function candidateBatches({ batches, classId, subjectId, enrolledIds }) {
  const mine = new Set(enrolledIds || []);
  return (batches || []).filter(
    (b) => b && b.status === 'published' && b.classId === classId && Array.isArray(b.subjectIds) && b.subjectIds.includes(subjectId) && mine.has(b.id),
  );
}

/** Several candidate batches: any 'off' wins, then any 'on', otherwise 'inherit'. */
function batchSetting(batches) {
  const values = (batches || []).map((b) => normalizeSetting(b && b.monitoring));
  if (values.includes('off')) return 'off';
  if (values.includes('on')) return 'on';
  return 'inherit';
}

/**
 * @param {{course?: object|null, batches?: object[], lecture?: object|null}} input
 *   `batches` are already narrowed with candidateBatches().
 * @returns {{allowed: boolean, mode: 'on'|'off', source: string, free: boolean}}
 *   source is one of: free_course, lecture, batch, course, default_off.
 */
function resolveMonitoring({ course, batches, lecture } = {}) {
  if (!isPaidCourse(course)) return { allowed: false, mode: 'off', source: 'free_course', free: true };

  const fromLecture = normalizeSetting(lecture && lecture.monitoring);
  if (fromLecture !== 'inherit') return { allowed: fromLecture === 'on', mode: fromLecture, source: 'lecture', free: false };

  const fromBatch = batchSetting(batches);
  if (fromBatch !== 'inherit') return { allowed: fromBatch === 'on', mode: fromBatch, source: 'batch', free: false };

  if (course.monitoring === 'on') return { allowed: true, mode: 'on', source: 'course', free: false };
  return { allowed: false, mode: 'off', source: course.monitoring === 'off' ? 'course' : 'default_off', free: false };
}

module.exports = { SETTINGS, normalizeSetting, isPaidCourse, candidateBatches, batchSetting, resolveMonitoring };
