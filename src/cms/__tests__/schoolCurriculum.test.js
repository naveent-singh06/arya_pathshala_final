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


test('NEET One Shot and FastTrack publish distinct grade-specific chapter slots without demo records or unsupported rule fields', () => {
  const { neetChapterImportGroups } = require('../schoolCurriculum');
  const { batchTrackKey, chapterTrackKeys } = require('../catalogTracks');
  const groups = neetChapterImportGroups();
  expect(groups).toHaveLength(5);
  expect(groups.flat()).toHaveLength(396);
  expect(new Set(groups.flat().map(e => `${e.collection}/${e.id}`)).size).toBe(396);
  groups.forEach((group, index) => {
    const batch = group.find(e => e.collection === 'batches');
    const subject = group.find(e => e.collection === 'subjects');
    const chapters = group.filter(e => e.collection === 'chapters');
    const topics = group.filter(e => e.collection === 'topics');
    expect(batchTrackKey({ id: batch.id, ...batch.data })).toBe(chapterTrackKeys[index]);
    expect(batch.data.catalogKey).toBeUndefined();
    expect(batch.data.subjectIds).toEqual([subject.id]);
    expect(chapters.filter(e => e.data.grade === 11)).toHaveLength(19);
    expect(chapters.filter(e => e.data.grade === 12)).toHaveLength(13);
    expect(topics).toHaveLength(chapterTrackKeys[index] === 'neet-most-expected' ? 98 : 32);
    if (chapterTrackKeys[index] !== 'neet-most-expected') chapters.forEach(c => expect(topics.filter(t => t.data.chapterId === c.id)).toHaveLength(1));
    expect(group.every(e => e.data.status === 'published' && !e.data.demo)).toBe(true);
    expect(topics.every(e => e.data.difficulty === 'Easy')).toBe(true);
  });
});

test('real NEET question import has 2400 labelled original questions, valid references and safe transaction sizes', () => {
  const { neetChapterImportGroups, neetPracticeImportGroups } = require('../schoolCurriculum');
  const topics = new Set(neetChapterImportGroups().flat().filter(e=>e.collection==='topics').map(e=>e.id));
  const chunks = neetPracticeImportGroups();
  const items = chunks.flat();
  expect(items).toHaveLength(2400);
  expect(new Set(items.map(e=>e.id)).size).toBe(2400);
  expect(chunks.every(c=>c.length<=100)).toBe(true);
  expect(items.every(e=>topics.has(e.data.topicId) && e.data.topicId.length<=100 && e.data.origin==='original-neet-style' && e.data.set==='practice' && e.data.options.length===4 && !e.data.demo)).toBe(true);
});