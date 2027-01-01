import { buildLocalPreview, canUseLocalPreview } from '../localPreview';
import { batchesForTrack, NEET_TRACKS, NEW_NEET_SERIES, courseLearningPath } from '../catalogTracks';
import { splitQuestions, buildTree } from '../model';
import { MANAGERS } from '../../admin/configs';

test('each NEET track resolves to its own local Biology-only batch', () => {
  const data = buildLocalPreview();
  const ids = NEET_TRACKS.map((t) => {
    const matches = batchesForTrack(data.batches, 'neet', t.value);
    expect(matches).toHaveLength(1);
    expect(matches[0].subjectIds).toEqual(NEW_NEET_SERIES.some(series => series.value === t.value) && !['neet-one-shot','neet-fast-track'].includes(t.value) ? [] : [`preview-${t.value}-biology`]);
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
