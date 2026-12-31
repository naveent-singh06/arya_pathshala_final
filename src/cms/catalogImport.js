import { buildLocalPreview } from './localPreview';
import { DEMO_CELL_TOPIC_ID, DEMO_CELL_NOTES_URL, CELL_SHOWCASE_QUESTIONS } from './cellShowcase';

// Copy only the reviewed demo curriculum into dedicated CMS records. Subjects are
// shared across batches so edits in Manage Content apply to every relevant batch.
export const DEMO_CATALOG_SOURCE = 'local-curriculum-v1';
const prefix = 'catalog-demo-v1-';
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function buildCatalogImport() {
  const preview = buildLocalPreview({ forLegacyImport: true });
  const docs = new Map();
  const ids = new Map();
  function add(collection, id, data) {
    const fields = { ...data }; delete fields.id;
    const key = `${collection}/${id}`;
    if (!docs.has(key)) docs.set(key, { collection, id, data: { ...fields, demo: true, importSource: DEMO_CATALOG_SOURCE, status: 'published' } });
  }
  preview.subjects.forEach((s) => {
    const id = `${prefix}${s.classId}-${slug(s.name)}`;
    ids.set(s.id, id);
    add('subjects', id, { ...s, description: 'Demo curriculum outline. Add or edit teaching resources in Manage Content.' });
  });
  preview.chapters.forEach((c) => {
    const subjectId = ids.get(c.subjectId);
    const id = `${subjectId}-${c.grade || 'school'}-ch${c.number}`;
    ids.set(c.id, id);
    add('chapters', id, { ...c, subjectId });
  });
  preview.topics.forEach((t) => {
    const chapterId = ids.get(t.chapterId);
    const id = `${chapterId}-t${t.order}`;
    ids.set(t.id, id);
    add('topics', id, { ...t, subjectId: ids.get(t.subjectId), chapterId, description: 'Demo outline. Published teacher resources appear here when available.' });
  });
  preview.lectures.forEach((l) => {
    const topicId = ids.get(l.topicId);
    add('lectures', `${topicId}-video`, { ...l, subjectId: ids.get(l.subjectId), chapterId: ids.get(l.chapterId), topicId,
      youtubeUrl: `https://youtu.be/${l.youtubeVideoId}`, duration: '25:07', monitoring: 'off', description: 'Teacher-supplied demo lecture.' });
  });
  preview.questions.forEach((q) => {
    const topicId = ids.get(q.topicId);
    add('questions', `${topicId}-q${q.order}`, { ...q, subjectId: ids.get(q.subjectId), chapterId: ids.get(q.chapterId), topicId });
  });
  // The exact supplied Cell lecture gets a complete, clearly labelled lesson demonstration.
  const scope = { classId: 'neet', subjectId: 'catalog-demo-v1-neet-biology', chapterId: 'catalog-demo-v1-neet-biology-11-ch8', topicId: DEMO_CELL_TOPIC_ID };
  CELL_SHOWCASE_QUESTIONS.forEach(([set, difficulty, question, options, correctIndex, explanation], i) =>
    add('questions', `${DEMO_CELL_TOPIC_ID}-showcase-q${i+1}`, { ...scope, set, difficulty, type: 'mcq', question: `Demo: ${question}`, options, correctIndex, explanation, order: i+1 }));
  add('resources', `${DEMO_CELL_TOPIC_ID}-showcase-notes`, { ...scope, type: 'Chapter Notes', title: 'Prokaryotic vs Eukaryotic Cells (Demo PDF)', externalUrl: DEMO_CELL_NOTES_URL, description: 'Original sample notes for this demonstration, not teacher-uploaded material. Replace or add your own Google Drive PDFs in Manage Content.', order: 1 });
  preview.batches.forEach((b) => {
    const { catalogKey, ...fields } = b;
    add('batches', `${prefix}${slug(catalogKey)}`, { ...fields, name: `${b.name} (Demo)`,
      description: 'Demo curriculum outline. Actual videos, notes and DPPs are added by teachers in Manage Content.',
      subjectIds: b.subjectIds.map(id => ids.get(id)), catalogType: 'free', monitoring: 'off',
      ...(b.classId === 'neet' ? { catalogKey, catalogGrade: 'both' } : {}) });
  });
  return [...docs.values()];
}
