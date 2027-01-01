import { orderTopicWiseChapters } from '../catalogTracks';
import { buildLocalPreview, canUseLocalPreview } from '../localPreview';
import { batchesForTrack, NEET_TRACKS, NEW_NEET_SERIES, courseLearningPath } from '../catalogTracks';
import { splitQuestions, buildTree } from '../model';
import { MANAGERS } from '../../admin/configs';

test('each NEET track resolves to its own local Biology-only batch', () => {
  const data = buildLocalPreview();
  const ids = NEET_TRACKS.map((t) => {
    const matches = batchesForTrack(data.batches, 'neet', t.value);
    expect(matches).toHaveLength(1);
    expect(matches[0].subjectIds).toEqual(NEW_NEET_SERIES.some(series => series.value === t.value) && !['neet-one-shot','neet-fast-track','neet-chapter-tests','neet-rank-booster','neet-most-expected'].includes(t.value) ? [] : [`preview-${t.value}-biology`]);
    expect(courseLearningPath({ categoryId: 'neet', id: t.value })).toBe('/hub/neet?track=' + t.value);
    return matches[0].id;
  });
  expect(new Set(ids).size).toBe(NEET_TRACKS.length);
  expect(data.lectures.map(l => l.youtubeVideoId)).toEqual(['Hh_hNQIMCp0']);
  expect(data.lectures[0].topicId).toMatch(/^preview-neet-topic-wise-biology-/);
  expect(data.resources).toEqual([]);
  expect(data.questions.length).toBeGreaterThan(0);
  expect(data.questions.every(q => q.demo === true && q.set === 'practice')).toBe(true);
  expect(buildTree(data, 'neet').length).toBeGreaterThan(0);
});
test('no local preview when Firebase is configured, host is remote, or build is not development', () => {
  expect(canUseLocalPreview(false, 'localhost')).toBe(false);
  expect(canUseLocalPreview(true, 'localhost')).toBe(false);
  expect(canUseLocalPreview(false, 'example.org')).toBe(false);
});
test('track mapping never falls back to an unrelated batch', () => {
  expect(batchesForTrack([{ id: 'old', classId: 'neet' }], 'neet', 'neet-pyq-series')).toEqual([]);
  const result = MANAGERS.batches.build({ classId: 'neet', name: 'PYQ Batch', catalogKey: 'neet-pyq-series' });
  expect(result.errors).toEqual({});
  expect(result.data.catalogKey).toBe('neet-pyq-series');
  expect(MANAGERS.batches.build({ classId: 'class-9', name: 'Wrong', catalogKey: 'neet-pyq-series' }).errors.catalogKey).toBeTruthy();
});
test('PYQ and quiz are distinct from normal practice and DPP', () => {
  const ids = [{ id: 'p', set: 'practice' }, { id: 'd', set: 'dpp' }, { id: 'y', set: 'pyq' }, { id: 'q', set: 'quiz' }];
  const result = splitQuestions(ids);
  expect(result.practice.map(q => q.id)).toEqual(['p']);
  expect(result.dpp.map(q => q.id)).toEqual(['d']);
  expect(result.pyq.map(q => q.id)).toEqual(['y']);
  expect(result.quiz.map(q => q.id)).toEqual(['q']);
});
test('PYQ admins must supply original year and source', () => {
  const base = { classId: 'neet', subjectId: 's', chapterId: 'c', topicId: 't', question: 'Fixture only?', o0: 'a', o1: 'b', o2: 'c', o3: 'd', correctIndex: '0', set: 'pyq' };
  expect(MANAGERS.questions.build(base).errors.year).toBeTruthy();
  expect(MANAGERS.questions.build(base).errors.source).toBeTruthy();
  const result = MANAGERS.questions.build({ ...base, year: '2024', source: 'Verified source reference fixture' });
  expect(result.errors).toEqual({});
  expect(result.data).toMatchObject({ set: 'pyq', year: 2024, source: 'Verified source reference fixture' });
});

test('360/360 custom Class 11 order leaves other tracks and grade 12 untouched', () => {
  const chapters = [
    {grade:11,title:'The Living World'}, {grade:11,title:'Biological Classification'}, {grade:11,title:'Animal Kingdom'}, {grade:11,title:'Cell: The Unit of Life'}, {grade:11,title:'Biomolecules'}, {grade:11,title:'Cell Cycle and Cell Division'}, {grade:12,title:'Human Reproduction'}
  ];
  expect(orderTopicWiseChapters(chapters,'neet-topic-wise').map(c=>c.title)).toEqual(['Cell: The Unit of Life','Cell Cycle and Cell Division','Biomolecules','The Living World','Biological Classification','Animal Kingdom','Human Reproduction']);
  for (const track of ['neet-one-shot','neet-fast-track','neet-most-expected']) expect(orderTopicWiseChapters(chapters,track)).toEqual(orderTopicWiseChapters(chapters,'neet-topic-wise'));
  expect(orderTopicWiseChapters(chapters,'neet-chapter-tests')).toBe(chapters);
});

test('all four teaching series have identical Class 11 order and complete unchanged Class 12 sheets', () => {
  const data=buildLocalPreview();
  const tree=buildTree(data,'neet');
  const titles=[];
  for(const key of ['neet-topic-wise','neet-one-shot','neet-fast-track','neet-most-expected']){
    const batch=batchesForTrack(data.batches,'neet',key)[0];
    const subject=tree.find(s=>batch.subjectIds.includes(s.id));
    const grade11=orderTopicWiseChapters(subject.chapters.filter(c=>c.grade===11),key).map(c=>c.title);
    const grade12=subject.chapters.filter(c=>c.grade===12);
    expect(grade11).toHaveLength(19);
    expect(grade11[0]).toBe('Cell: The Unit of Life');
    expect(grade11[18]).toBe('Animal Kingdom');
    expect(grade11.indexOf('Structural Organisation in Animals')+1).toBe(grade11.indexOf('Breathing and Exchange of Gases'));
    expect(orderTopicWiseChapters(grade12,key)).toEqual(grade12);
    expect(grade12).toHaveLength(13);
    titles.push(grade11);
  }
  expect(titles.every(t=>JSON.stringify(t)===JSON.stringify(titles[0]))).toBe(true);
});
