// Monitoring resolution for a lecture (browser copy of api/_lib/monitoring.js).
//
//   Lecture setting -> Batch setting -> Course setting -> OFF
//
// FREE COURSE RULE: monitoring can only be ON for a course document that says `free: false`.
// A missing course document, a missing `free` field, `true` or any other value means FREE: OFF,
// whatever the batch or lecture says. The server enforces the same rule on its own; this copy only
// decides what the page shows. tests/api/monitoringParity.test.js keeps the two identical.

export const SETTINGS = ['inherit', 'on', 'off'];

export const normalizeSetting = (v) => (v === 'on' || v === 'off' ? v : 'inherit');

/** Only an explicitly classified paid course (`free === false`) can be monitored. */
export const isPaidCourse = (course) => !!course && course.free === false;

/**
 * The batches whose setting applies to a lecture for ONE student: published batches of the same course that
 * include the lecture's subject AND that this student has actually joined. A batch the student has not joined
 * never decides anything for them, so nobody gains (or avoids) a setting through someone else's batch.
 * A student who joined none of them simply has no batch-level setting, and the course setting applies.
 */
export function candidateBatches({ batches, classId, subjectId, enrolledIds }) {
  const mine = new Set(enrolledIds || []);
  return (batches || []).filter(
    (b) => b && b.status === 'published' && b.classId === classId && Array.isArray(b.subjectIds) && b.subjectIds.includes(subjectId) && mine.has(b.id),
  );
}

/** Several candidate batches: any 'off' wins, then any 'on', otherwise 'inherit'. */
export function batchSetting(batches) {
  const values = (batches || []).map((b) => normalizeSetting(b && b.monitoring));
  if (values.includes('off')) return 'off';
  if (values.includes('on')) return 'on';
  return 'inherit';
}

export function resolveMonitoring({ course, batches, lecture } = {}) {
  if (!isPaidCourse(course)) return { allowed: false, mode: 'off', source: 'free_course', free: true };

  const fromLecture = normalizeSetting(lecture && lecture.monitoring);
  if (fromLecture !== 'inherit') return { allowed: fromLecture === 'on', mode: fromLecture, source: 'lecture', free: false };

  const fromBatch = batchSetting(batches);
  if (fromBatch !== 'inherit') return { allowed: fromBatch === 'on', mode: fromBatch, source: 'batch', free: false };

  if (course.monitoring === 'on') return { allowed: true, mode: 'on', source: 'course', free: false };
  return { allowed: false, mode: 'off', source: course.monitoring === 'off' ? 'course' : 'default_off', free: false };
}

/** What the page needs for one lecture: resolves from the published content the student already loaded. */
export function monitoringForLecture(data, lecture, enrolledIds) {
  if (!lecture) return resolveMonitoring({});
  const course = ((data && data.courses) || []).find((c) => c.id === lecture.classId && c.status === 'published') || null;
  const batches = candidateBatches({ batches: (data && data.batches) || [], classId: lecture.classId, subjectId: lecture.subjectId, enrolledIds });
  return resolveMonitoring({ course, batches: isPaidCourse(course) ? batches : [], lecture });
}

/** Plain-language label for an Admin screen. */
export function describeSource(source) {
  return {
    free_course: 'Off: this course is free (or not classified yet)',
    lecture: 'Set on this lecture',
    batch: 'Set on the batch',
    course: 'Set on the course',
    default_off: 'Off: nothing has switched it on',
  }[source] || 'Off';
}
