import { resolveMonitoring, monitoringForLecture, describeSource } from '../monitoring';

const paid = { id: 'class-10', status: 'published', free: false };

test('free, unclassified or missing courses are never monitored, whatever the lecture and batch say', () => {
  for (const course of [null, {}, { free: true, monitoring: 'on' }, { monitoring: 'on' }, { free: 'no', monitoring: 'on' }]) {
    expect(resolveMonitoring({ course, batches: [{ monitoring: 'on' }], lecture: { monitoring: 'on' } })).toMatchObject({ allowed: false, source: 'free_course' });
  }
});

test('lecture, then batch, then course, then off', () => {
  const course = { ...paid, monitoring: 'on' };
  expect(resolveMonitoring({ course, batches: [], lecture: {} })).toMatchObject({ allowed: true, source: 'course' });
  expect(resolveMonitoring({ course, batches: [{ monitoring: 'off' }], lecture: {} })).toMatchObject({ allowed: false, source: 'batch' });
  expect(resolveMonitoring({ course, batches: [{ monitoring: 'off' }], lecture: { monitoring: 'on' } })).toMatchObject({ allowed: true, source: 'lecture' });
  expect(resolveMonitoring({ course: paid, batches: [], lecture: {} })).toMatchObject({ allowed: false, source: 'default_off' });
});

describe('monitoringForLecture (reads the published content the student loaded)', () => {
  const lecture = { id: 'l1', classId: 'class-10', subjectId: 's1', monitoring: 'on' };
  const batches = [{ id: 'b1', status: 'published', classId: 'class-10', subjectIds: ['s1'] }];

  test('a built-in course with no document is free', () => {
    expect(monitoringForLecture({ courses: [], batches }, lecture, []).allowed).toBe(false);
  });
  test('a course document that is not classified is free', () => {
    expect(monitoringForLecture({ courses: [{ id: 'class-10', status: 'published', monitoring: 'on' }], batches }, lecture, []).allowed).toBe(false);
  });
  test('an unpublished course document is ignored', () => {
    expect(monitoringForLecture({ courses: [{ ...paid, status: 'draft', monitoring: 'on' }], batches }, lecture, []).allowed).toBe(false);
  });
  test('a classified paid course honours the lecture setting', () => {
    expect(monitoringForLecture({ courses: [paid], batches }, lecture, []).allowed).toBe(true);
    expect(monitoringForLecture({ courses: [paid], batches }, { ...lecture, monitoring: 'inherit' }, []).allowed).toBe(false);
  });
  test('no lecture gives off', () => {
    expect(monitoringForLecture({}, null, []).allowed).toBe(false);
  });
});

test('every source has a plain-language description', () => {
  for (const s of ['free_course', 'lecture', 'batch', 'course', 'default_off']) expect(describeSource(s).length).toBeGreaterThan(5);
});

describe('only the batches the student joined can set monitoring', () => {
  const lecture = { id: 'l1', classId: 'class-10', subjectId: 's1' };
  const mk = (id, monitoring) => ({ id, status: 'published', classId: 'class-10', subjectIds: ['s1'], monitoring });
  const courseOff = { ...paid, monitoring: 'off' };
  const courseOn = { ...paid, monitoring: 'on' };

  test('another batch set to "on" does not switch monitoring on for a student who did not join it', () => {
    const r = monitoringForLecture({ courses: [courseOff], batches: [mk('b1', 'on')] }, lecture, []);
    expect(r).toMatchObject({ allowed: false, source: 'course' });
  });
  test('another batch set to "off" does not switch the course setting off for a student who did not join it', () => {
    expect(monitoringForLecture({ courses: [courseOn], batches: [mk('b1', 'off')] }, lecture, []).source).toBe('course');
  });
  test('a joined batch decides; with two joined batches "off" wins', () => {
    const data = { courses: [courseOff], batches: [mk('b1', 'on'), mk('b2', 'off')] };
    expect(monitoringForLecture(data, lecture, ['b1'])).toMatchObject({ allowed: true, source: 'batch' });
    expect(monitoringForLecture(data, lecture, ['b1', 'b2'])).toMatchObject({ allowed: false, source: 'batch' });
  });
  test('free-course protection beats every joined batch', () => {
    const data = { courses: [{ id: 'class-10', status: 'published', free: true, monitoring: 'on' }], batches: [mk('b1', 'on')] };
    expect(monitoringForLecture(data, lecture, ['b1'])).toMatchObject({ allowed: false, source: 'free_course' });
  });
});
