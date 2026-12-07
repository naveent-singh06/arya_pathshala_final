import { parseDurationText } from '../../engagement/lectureDuration';
import { MANAGERS } from '../configs';

// The lecture form must refuse a duration the server would ignore, so an admin finds out at once instead of
// discovering later that students' lectures can never be completed.
const lectureForm = (duration) => ({ title: 'L', youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ', classId: 'c', subjectId: 's', chapterId: 'ch', topicId: 't', duration });
const config = () => Object.values(MANAGERS).find((c) => c.singular === 'lecture');

test('valid durations are accepted by the form', () => {
  for (const d of ['24:30', '1:05:00', '0:10', '']) expect(config().build(lectureForm(d)).errors.duration).toBeUndefined();
});

test('invalid durations are refused with a helpful message', () => {
  for (const d of ['abc', '10', '99:99', '0:05', '13:00:00', '1:2:3']) expect(config().build(lectureForm(d)).errors.duration).toMatch(/minutes:seconds/);
});

test('the form helper text says completion needs a duration', () => {
  const f = config().fields.find((x) => x.key === 'duration');
  expect(f.label).toMatch(/needed for completion/i);
  expect(f.help).toMatch(/can never be marked completed/);
});

test('the parser used by the form', () => {
  expect(parseDurationText('24:30')).toBe(1470);
  expect(parseDurationText('nope')).toBeNull();
});
