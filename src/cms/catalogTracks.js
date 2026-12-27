export const NEET_TRACKS = [
  { value: 'neet-topic-wise', label: 'NEET Topic-wise' },
  { value: 'neet-pyq-series', label: 'NEET PYQ Series' },
  { value: 'neet-practice', label: 'NEET Chapter-wise Practice Course' },
];
export const trackFor = (key) => NEET_TRACKS.find((track) => track.value === key);
export function batchesForTrack(batches, classId, key) {
  return (batches || []).filter((batch) => batch.classId === classId && (!key || (classId === 'neet' && trackFor(key) && batch.catalogKey === key)));
}
export const courseLearningPath = (course) => course.categoryId === 'neet' && trackFor(course.id)
  ? `/hub/neet?track=${encodeURIComponent(course.id)}`
  : `/hub/${course.categoryId}`;