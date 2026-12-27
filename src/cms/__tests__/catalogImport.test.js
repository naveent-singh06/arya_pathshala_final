import { buildCatalogImport, DEMO_CATALOG_SOURCE } from '../catalogImport';

test('publishes only reviewed, deterministic, connected demo catalog records', () => {
  const docs = buildCatalogImport();
  const by = c => docs.filter(d => d.collection === c);
  const exists = (c, id) => by(c).some(d => d.id === id);
  expect(buildCatalogImport()).toEqual(docs);
  expect(new Set(docs.map(d => `${d.collection}/${d.id}`)).size).toBe(docs.length);
  expect(by('batches')).toHaveLength(9);
  expect(by('chapters').filter(d => d.data.classId === 'neet' && d.data.grade === 11)).toHaveLength(19);
  expect(by('chapters').filter(d => d.data.classId === 'neet' && d.data.grade === 12)).toHaveLength(13);
  expect(by('topics').filter(d => d.data.classId === 'neet')).toHaveLength(294);
  expect(by('lectures')).toHaveLength(1);
  expect(by('lectures')[0].data.youtubeVideoId).toBe('Hh_hNQIMCp0');
  expect(by('questions')).toHaveLength(10);
  expect(by('resources')).toHaveLength(1);
  expect(by('questions').filter(d => d.data.set === 'dpp')).toHaveLength(3);
  expect(by('questions').filter(d => d.data.set === 'quiz')).toHaveLength(2);
  expect(by('questions').filter(d => d.data.set === 'pyq')).toHaveLength(0);
  docs.forEach(({ id, data }) => {
    expect(id.length).toBeLessThan(100);
    expect(data.demo).toBe(true);
    expect(data.importSource).toBe(DEMO_CATALOG_SOURCE);
    expect(data.status).toBe('published');
  });
  by('batches').forEach(d => {
    expect(d.data.name).toMatch(/\(Demo\)$/);
    expect(d.data.monitoring).toBe('off');
    expect(d.data.catalogType).toBe('free');
    d.data.subjectIds.forEach(id => expect(exists('subjects', id)).toBe(true));

  });
  by('batches').filter(d => d.data.classId !== 'neet').forEach(d => expect(d.data.catalogKey).toBeUndefined());
  by('chapters').forEach(d => expect(exists('subjects', d.data.subjectId)).toBe(true));
  by('topics').forEach(d => expect(exists('chapters', d.data.chapterId)).toBe(true));
  [...by('questions'), ...by('lectures'), ...by('resources')].forEach(d => expect(exists('topics', d.data.topicId)).toBe(true));
  expect(by('subjects').filter(d => d.data.classId === 'neet').map(d => d.data.name)).toEqual(['Biology']);
});
