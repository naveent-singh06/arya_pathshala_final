import NEET_BIOLOGY from '../data/neetBiologyCurriculum.json';
export const NEW_NEET_SERIES = [
  { value: 'neet-one-shot', label: 'ONE SHOT SERIES', coverUrl: '/assets/Arya_Pathshala_One_Shot_Prem_Raj.png', description: 'Chapter-wise Biology one-shot lectures.', access: 'free' },
  { value: 'neet-fast-track', label: 'Fasttrack Revision Course', coverUrl: '/assets/Arya_Pathshala_Fasttrack_Prem_Raj.png', description: 'Quick Biology revision for NEET.', access: 'free' },
  { value: 'neet-most-expected', label: 'Most Expected Questions (Chapter-wise)', coverUrl: '/assets/Arya_Pathshala_Most_Expected_Prem_Raj.png', description: 'Important Biology questions organised chapter by chapter.', access: 'free' },
  { value: 'neet-chapter-tests', label: 'Chapter-wise Test Series', coverUrl: '/assets/Arya_Pathshala_Chapterwise_Test_Series.png', description: 'Biology chapter tests for focused practice.', access: 'paid' },
  { value: 'neet-rank-booster', label: 'Rank Booster Test Series', coverUrl: '/assets/Arya_Pathshala_Rank_Booster_Test_Series.png', description: 'NEET Biology mock tests and revision practice.', access: 'paid' },
];
export const NEET_TRACKS = [
  { value: 'neet-topic-wise', label: '360/360 Course (Topic-wise)' },

  { value: 'neet-practice', label: 'NEET Chapter-wise Practice Course' },
  ...NEW_NEET_SERIES,
  { value: 'neet-pyq-series', label: 'Last 10 Years PYQ Series', coverUrl: '/assets/Arya_Pathshala_NEET_PYQ_10_Years.png' },
];
const hiddenNEETTracks = new Set(['neet-practice', 'class-9-foundation', 'class-9-mathematics', 'class-9-science', 'class-10-board-batch', 'class-10-mathematics', 'class-10-english']);
export const isVisibleNEETTrack = (key) => !hiddenNEETTracks.has(key);
export const visibleNEETTracks = NEET_TRACKS.filter(track => isVisibleNEETTrack(track.value));
export const trackFor = (key) => NEET_TRACKS.find((track) => track.value === key);
// Exact deterministic IDs for newly published chapter-series batches. Keep existing Firestore rules unchanged.
export const NEET_CHAPTER_SOURCE = 'ncert-neet-chapter-series-v1';
export const chapterTrackBatchId = key => `${NEET_CHAPTER_SOURCE}-${key}-batch`;
export const chapterTrackKeys = ['neet-one-shot', 'neet-fast-track', 'neet-most-expected', 'neet-chapter-tests', 'neet-rank-booster'];
export function batchTrackKey(batch) {
  if (!batch || batch.classId !== 'neet') return batch?.catalogKey;
  const imported = batch.importSource === NEET_CHAPTER_SOURCE && chapterTrackKeys.find(key => batch.id === chapterTrackBatchId(key));
  return imported || batch.catalogKey;
}
export function batchesForTrack(batches, classId, key) {
  return (batches || []).filter((batch) => batch.classId === classId && (!key || (classId === 'neet' && trackFor(key) && batchTrackKey(batch) === key)));
}
export const courseLearningPath = (course) => course.categoryId === 'neet' && trackFor(course.id)
  ? `/hub/neet?track=${encodeURIComponent(course.id)}`
  : `/hub/${course.categoryId}`;
/** Custom teaching sequence for 360/360 Class 11; other tracks and grade 12 retain published order. */
export function orderTopicWiseChapters(chapters, track) {
  if (!['neet-topic-wise','neet-one-shot','neet-fast-track','neet-most-expected'].includes(track)) return chapters;
  const first = ['cell: the unit of life','cell cycle and cell division','biomolecules','the living world'];
  const key = c => {
    if (Number(c.grade) !== 11) return 7;
    const title = String(c.title || '').trim().toLowerCase();
    if (title === 'animal kingdom') return 6;
    const index = first.indexOf(title);
    return index < 0 ? 5 : index;
  };
  const ordered = [...chapters].sort((a,b)=>key(a)-key(b));
  const named = (c,title) => Number(c.grade) === 11 && String(c.title || '').trim().toLowerCase() === title;
  const structural = ordered.find(c=>named(c,'structural organisation in animals'));
  const breathing = ordered.find(c=>named(c,'breathing and exchange of gases'));
  if (structural && breathing) {
    ordered.splice(ordered.indexOf(structural),1);
    ordered.splice(ordered.indexOf(breathing),0,structural);
  }
  return ordered;
}

export function mostExpectedPartCount(title) {
  if (['The Living World', 'Structural Organisation in Animals'].includes(title)) return 1;
  if (['Biomolecules', 'Principles of Inheritance and Variation', 'Molecular Basis of Inheritance', 'Biological Classification', 'Plant Kingdom', 'Animal Kingdom'].includes(title)) return 4;
  return 3;
}

// 2017-2026 calendar; separate sittings, never imply question papers are already uploaded.
export const PYQ_EXAM_SESSIONS = [
  {id:'2017-main', year:2017, title:'2017 NEET'},
  {id:'2018-main', year:2018, title:'2018 NEET'},
  {id:'2019-main', year:2019, title:'2019 NEET'},
  {id:'2020-main', year:2020, title:'2020 NEET'},
  {id:'2021-main', year:2021, title:'2021 NEET'},
  {id:'2022-main', year:2022, title:'2022 NEET'},
  {id:'2023-main', year:2023, title:'2023 NEET'},
  {id:'2024-main', year:2024, title:'2024 NEET'},
  {id:'2025-main', year:2025, title:'2025 NEET'},
  {id:'2026-main', year:2026, title:'2026 NEET (Original Sitting)', detail:'3 May - subsequently cancelled', source:'https://neet.nta.nic.in/2026/'},
  {id:'2026-retest', year:2026, title:'2026 Re-NEET', detail:'21 June - re-examination', source:'https://nta.ac.in/Download/Notice/Notice_20260625183832.pdf'}
];

// Latest official syllabus verified on 2027-01-01: https://neet.nta.nic.in/document/syllabus-for-neet-ug-2026-examination/
// Chapter whitelist plus explicit per-question review, because chapters can also contain deleted subtopics.
export const PYQ_SYLLABUS_VERSION = 'NEET-UG-2026';
export const PYQ_SYLLABUS_CHAPTERS = NEET_BIOLOGY.map(chapter => chapter.title);
export function reviewedYearPyq(question, session) {
  return !!session && question.set === 'pyq' && question.classId === 'neet' && question.year === session.year &&
    question.examSession === session.id && question.syllabusVersion === PYQ_SYLLABUS_VERSION &&
    question.syllabusReview === 'included' && PYQ_SYLLABUS_CHAPTERS.includes(question.syllabusChapter) &&
    !!String(question.syllabusTopic || '').trim() && !!String(question.source || '').trim() &&
    !!String(question.explanation || '').trim() && question.reuseAuthorized === true;
}