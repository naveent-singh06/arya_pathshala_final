import { SCHOOL_SERIES, schoolImportGroups, SCHOOL_SOURCE } from '../schoolCurriculum';
import { buildLocalPreview } from '../localPreview';
import { buildTree, visibleData } from '../model';
test('eight independent One Shot batches contain the full 2026–27 outlines with resource slots', () => {
  expect(SCHOOL_SERIES.map(s => s.chapters.length)).toEqual([17,13,16,14,14,37,15,22]);
  const groups = schoolImportGroups();
  expect(groups).toHaveLength(8);
  const flat = groups.flat();
  expect(new Set(flat.map(e => `${e.collection}/${e.id}`)).size).toBe(flat.length);
  expect(flat.filter(e => e.collection === 'chapters')).toHaveLength(148);
  expect(flat.filter(e => e.collection === 'topics')).toHaveLength(148);
  expect(flat.every(e => e.data.status === 'published' && e.data.importSource === SCHOOL_SOURCE)).toBe(true);
  expect(flat.some(e => ['lectures','resources','questions'].includes(e.collection))).toBe(false);
  const data = visibleData(buildLocalPreview());
  for (const group of SCHOOL_SERIES) {
    const batch = data.batches.find(b => b.id === `${group.id}-batch`);
    const subject = buildTree(data, group.classId).find(s => s.id === batch.subjectIds[0]);
    expect(subject.chapters).toHaveLength(group.chapters.length);
    expect(subject.chapters.every(c => c.topics.length === 1)).toBe(true);
  }
  expect(buildLocalPreview({forLegacyImport:true}).batches.some(b => b.importSource === SCHOOL_SOURCE)).toBe(false);
});
