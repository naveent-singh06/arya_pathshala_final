// CBSE academic session 2026-27; titles only, no copied lesson text or invented resources.
// Official reference: https://cbseacademic.nic.in/curriculum_2027.html
// Grade 9 NCERT: Ganita Manjari I/II, Exploration and Kaveri; CBSE supplementary topics are labelled.
import NEET_BIOLOGY from '../data/neetBiologyCurriculum.json';
import { chapterQuiz } from '../data/neetChapterQuizBank';
import { NEET_CHAPTER_SOURCE, chapterTrackBatchId, chapterTrackKeys, trackFor, mostExpectedPartCount } from './catalogTracks';
export const SCHOOL_SOURCE = 'ncert-2026-27-one-shot-v1';
const group = (grade, slug, name, book, chapters) => ({ classId: `class-${grade}`, grade, slug, name, book, chapters, id: `school-one-shot-2026-${grade}-${slug}` });
export const SCHOOL_SERIES = [
  group(9, 'maths', 'Maths', 'Ganita Manjari I & II (NCERT)', [
    'Orienting Yourself: The Use of Coordinates','Introduction to Linear Polynomials','The World of Numbers','Exploring Algebraic Identities','I’m Up and Down, and Round and Round','Measuring Space: Perimeter and Area','The Mathematics of Maybe: Introduction to Probability','Predicting What Comes Next: Exploring Sequences and Progressions','Propositions and their Converses','How Quantities Combine: Understanding Data','The World of Algorithms','Quadrilaterals','Two Variables, One Line','Math of Space: Surface Area and Volume','Introduction to Euclid’s Geometry (CBSE supplement)','Lines and Angles (CBSE supplement)','Triangles – Congruence Theorems (CBSE supplement)'
  ]),
  group(9, 'science', 'Science', 'Exploration (NCERT)', [
    'Exploration: Entering the World of Secondary Science','Cell: The Building Block of Life','Tissues in Action','Describing Motion Around Us','Exploring Mixtures and their Separation','How Forces Affect Motion','Work, Energy, and Simple Machines','Journey Inside the Atom','Atomic Foundations of Matter','Sound Waves: Characteristics and Applications','Reproduction: How Life Continues','Patterns in Life: Diversity and Classification','Earth as a System: Energy, Matter, and Life'
  ]),
  group(9, 'english', 'English', 'Kaveri (NCERT)', [
    'How I Taught My Grandmother to Read','Bharat Our Land (Poem)','The Pot Maker','Gifts of Grace: Honouring Our Vocations (Poem)','Winds of Change','Canvas of Soil (Poem)','Vitamin-M','I Cannot Remember My Mother (Poem)','The World of Limitless Possibilities','Nine Gold Medals (Poem)','Twin Melodies','A Friend Found in Music (Poem)','Carrier of Words','Words (Poem)','Follow That Dream','Believe in Yourself (Poem)'
  ]),
  group(10, 'maths', 'Maths', 'Mathematics (NCERT)', [
    'Real Numbers','Polynomials','Pair of Linear Equations in Two Variables','Quadratic Equations','Arithmetic Progressions','Triangles','Coordinate Geometry','Introduction to Trigonometry','Some Applications of Trigonometry','Circles','Areas Related to Circles','Surface Areas and Volumes','Statistics','Probability'
  ]),
  group(10, 'science', 'Science', 'Science (NCERT)', [
    'Chemical Reactions and Equations','Acids, Bases and Salts','Metals and Non-metals','Carbon and its Compounds','Life Processes','Control and Coordination','How do Organisms Reproduce?','Heredity and Evolution (check formative assessment guidance)','Light – Reflection and Refraction','The Human Eye and the Colourful World','Electricity','Magnetic Effects of Electric Current','Our Environment','Periodic Classification of Elements (formative reading)'
  ]),
  group(10, 'english', 'English', 'First Flight, Footprints Without Feet, Words and Expressions II (NCERT)', [
    'A Letter to God','Nelson Mandela – Long Walk to Freedom','Two Stories About Flying','From the Diary of Anne Frank','Glimpses of India','Mijbil the Otter','Madam Rides the Bus','The Sermon at Benares','The Proposal (Play)',
    'Dust of Snow (Poem)','Fire and Ice (Poem)','A Tiger in the Zoo (Poem)','How to Tell Wild Animals (Poem)','The Ball Poem','Amanda! (Poem)','The Trees (Poem)','Fog (Poem)','The Tale of Custard the Dragon (Poem)','For Anne Gregory (Poem)',
    'A Triumph of Surgery','The Thief’s Story','The Midnight Visitor','A Question of Trust','Footprints Without Feet','The Making of a Scientist','The Necklace','Bholi','The Book That Saved the Earth',
    ...[1,2,3,4,7,8,9,10,11].map(n => `Words and Expressions II – Unit ${n}`)
  ]),
  group(9, 'social-science', 'Social Science', 'Understanding Society: India and Beyond, Parts I & II (NCERT)', [
    'Understanding Social Science','Shaping of the Earth’s Surface','Atmosphere and Climate','Early Humans and Beginning of Civilisation','State and Society up to 1000 CE','Democracy','Elections','Building Blocks in Economics: The Problem of Choice','The Price Puzzle: What Drives the Market','Oceans and Life','Life on Earth','Resistance and Resilience (1000–1700 CE)','Governance and Public Policy','Managing Your Personal Finances','From Ideas to Startups'
  ]),
  group(10, 'social-science', 'Social Science', 'India and the Contemporary World II, Contemporary India II, Democratic Politics II, Understanding Economic Development (NCERT)', [
    'History: The Rise of Nationalism in Europe','History: Nationalism in India','History: The Making of a Global World (board and project sections)','History: The Age of Industrialisation (periodic assessment)','History: Print Culture and the Modern World',
    'Geography: Resources and Development','Geography: Forest and Wildlife Resources','Geography: Water Resources','Geography: Agriculture','Geography: Minerals and Energy Resources','Geography: Manufacturing Industries','Geography: Lifelines of National Economy (map work and project)',
    'Political Science: Power-sharing','Political Science: Federalism','Political Science: Gender, Religion and Caste','Political Science: Political Parties','Political Science: Outcomes of Democracy',
    'Economics: Development','Economics: Sectors of the Indian Economy','Economics: Money and Credit','Economics: Globalisation and the Indian Economy (board and project sections)','Economics: Consumer Rights (project work)'
  ]),
];
const CLASS_9_COVERS = {
  maths: '/assets/Class_9_One_Shot_Maths_Navneet.png',
  science: '/assets/Class_9_One_Shot_Science_Prem.png',
  english: '/assets/Class_9_One_Shot_English_Pavan.png',
  'social-science': '/assets/Class_9_One_Shot_Social_Science_Soni.png',
};
const CLASS_10_COVERS = {
  maths: '/assets/Class_10_One_Shot_Maths_Board_Mission.png',
  science: '/assets/Class_10_One_Shot_Science_Prem_Board_Mission.png',
  english: '/assets/Class_10_One_Shot_English_Pavan_Board_Mission.png',
  'social-science': '/assets/Class_10_One_Shot_Social_Science_Soni_Board_Mission.png',
};
const SCHOOL_COVERS = { 9: CLASS_9_COVERS, 10: CLASS_10_COVERS };
export const schoolBatchId = series => `${series.id}-batch`;
export const schoolBatch = (series, order) => ({
  id: schoolBatchId(series), classId: series.classId, name: `One Shot ${series.name}`, description: `${series.book} · Class ${series.grade} · 2026–27. Chapter-wise learning outline; teacher lectures and resources will be added separately.`,
  ...(SCHOOL_COVERS[series.grade]?.[series.slug] ? { coverUrl: SCHOOL_COVERS[series.grade][series.slug] } : {}), session: '2026-27', subjectIds: [`${series.id}-subject`], teacherIds: [], status: 'published', catalogType: 'free', monitoring: 'off', order, importSource: SCHOOL_SOURCE
});
export function schoolImportGroups() {
  return SCHOOL_SERIES.map((series, order) => {
    const subjectId = `${series.id}-subject`;
    const base = { classId: series.classId, status: 'published', importSource: SCHOOL_SOURCE };
    const docs = [{ collection: 'subjects', id: subjectId, data: { ...base, name: series.name === 'Maths' ? 'Mathematics' : series.name, description: `${series.book}; academic session 2026–27.`, order } }];
    series.chapters.forEach((title, i) => {
      const chapterId = `${series.id}-ch${i+1}`;
      docs.push({ collection: 'chapters', id: chapterId, data: { ...base, subjectId, title, number: i+1, order: i+1, description: 'Chapter outline only. Teaching resources can be added in Manage Content.' } });
      docs.push({ collection: 'topics', id: `${chapterId}-one-shot`, data: { ...base, subjectId, chapterId, title: `One Shot – ${title}`, description: 'One Shot lesson slot; no video or notes have been uploaded yet.', difficulty: 'Easy', order: 1 } });
    });
    const { id, ...data } = schoolBatch(series, order);
    docs.push({ collection: 'batches', id, data });
    return docs;
  });
}


// Create real, editable chapter outlines. No demo lectures or synthetic resources.
export function neetChapterImportGroups() {
  return chapterTrackKeys.map((key, order) => {
    const track = trackFor(key);
    const batchId = chapterTrackBatchId(key);
    const subjectId = `${batchId}-biology`;
    const base = { classId: 'neet', status: 'published', importSource: NEET_CHAPTER_SOURCE };
    const docs = [{ collection: 'subjects', id: subjectId, data: { ...base, name: 'Biology', description: 'NCERT Biology, chapter-wise Class 11 and 12.', order: 1 } }];
    const numbers = { 11: 0, 12: 0 };
    NEET_BIOLOGY.forEach((entry, i) => {
      const number = ++numbers[entry.grade];
      const chapterId = `${subjectId}-${entry.grade}-ch${number}`;
      docs.push({ collection: 'chapters', id: chapterId, data: { ...base, subjectId, grade: entry.grade, title: entry.title, number, order: i + 1 } });
      const count = key === 'neet-most-expected' ? mostExpectedPartCount(entry.title) : 1;
      for (let part = 1; part <= count; part++) {
        const topicId = chapterId + '-chapter' + (part === 1 ? '' : '-part-' + part);
        const title = count === 1 ? entry.title : entry.title + ' - Part ' + part;
        docs.push({ collection: 'topics', id: topicId, data: { ...base, subjectId, chapterId, title, description: 'Teacher resource slot. Videos and notes will be added separately.', difficulty: 'Easy', order: part } });
      }
    });
    docs.push({ collection: 'batches', id: batchId, data: { ...base, name: track.label, description: track.description, subjectIds: [subjectId], teacherIds: [], catalogGrade: 'both', catalogType: track.access, monitoring: 'off', order: order + 2 } });
    return docs;
  });
}


// Original practice, not PYQ. Import in small idempotent transactions; preserve existing edits.
export function neetPracticeImportGroups() {
  const quizTracks = ['neet-one-shot', 'neet-fast-track', 'neet-most-expected'];
  const docs = neetChapterImportGroups().filter(group => quizTracks.some(key => group.some(e => e.collection === 'batches' && e.id === chapterTrackBatchId(key)))).flatMap(group => {
    const chapters = group.filter(e => e.collection === 'chapters');
    return chapters.flatMap(c => {
      const topic = group.find(e => e.collection === 'topics' && e.data.chapterId === c.id && e.data.order === 1);
      return chapterQuiz(c.data.title).map((q, i) => ({
        collection: 'questions', id: topic.id + '-practice-' + (i + 1),
        data: { ...q, classId: 'neet', subjectId: c.data.subjectId, chapterId: c.id, topicId: topic.id, status: 'published', importSource: NEET_CHAPTER_SOURCE, set: 'practice', type: 'mcq' }
      }));
    });
  });
  return Array.from({ length: Math.ceil(docs.length / 100) }, (_, i) => docs.slice(i * 100, (i + 1) * 100));
}