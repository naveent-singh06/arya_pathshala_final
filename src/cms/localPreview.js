// Explicitly isolated, localhost-only visual fixture. Never supplies Firebase auth or admin access.
import { useEffect, useMemo, useState } from 'react';
import { COURSES } from '../data/courses';
import CELL_TOPICS from '../data/cellTopics.json';
import NEET_BIOLOGY from '../data/neetBiologyCurriculum.json';
import { COLLECTIONS } from './model';
import { chapterQuiz } from '../data/neetChapterQuizBank';
import { mostExpectedPartCount, PYQ_EXAM_SESSIONS } from './catalogTracks';
import { schoolImportGroups } from './schoolCurriculum';

export function canUseLocalPreview(hasDatabase, hostname) {
  return process.env.NODE_ENV === 'development' && !hasDatabase &&
    ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
}

export function buildLocalPreview({ forLegacyImport = false } = {}) {
  const data = Object.fromEntries(COLLECTIONS.map((name) => [name, []]));
  data.socialLinks = [];
  for (const course of COURSES) {
    if (forLegacyImport && course.newSeries) continue;
    const id = `preview-${course.id}`;
    const subjectIds = [];
    const chapterSeries = ['neet-one-shot', 'neet-fast-track', 'neet-chapter-tests', 'neet-rank-booster', 'neet-most-expected'].includes(course.id);
    if (chapterSeries) {
      const sid = `${id}-biology`;
      subjectIds.push(sid);
      data.subjects.push({ id: sid, classId: 'neet', name: 'Biology', description: course.id === 'neet-most-expected' ? 'NCERT Biology chapter-wise expected-question practice. Teacher questions and resources will be published separately.' : course.id === 'neet-rank-booster' ? 'NEET Biology unit tests, review tests and mocks.' : course.id === 'neet-chapter-tests' ? 'NCERT Biology chapter tests for Class 11 and 12. Teacher tests and PDFs are added through Admin.' : course.id === 'neet-fast-track' ? 'NCERT Biology Fasttrack Revision, Class 11 and 12. One revision row per chapter; resources will be published separately.' : 'NCERT Biology One Shot, Class 11 and 12. One complete chapter per lecture; resources will be published separately.', order: 1, status: 'published', demo: true });
      const chapterNumbers = { 11: 0, 12: 0 };
      NEET_BIOLOGY.forEach((entry, index) => {
        const number = ++chapterNumbers[entry.grade];
        const cid = `${sid}-${entry.grade}-ch${number}`;
        data.chapters.push({ id: cid, classId: 'neet', subjectId: sid, grade: entry.grade, number, title: entry.title, order: index + 1, status: 'published', demo: true });
        data.topics.push({ id: `${cid}-${course.id === 'neet-most-expected' ? 'expected-questions' : ['neet-chapter-tests','neet-rank-booster'].includes(course.id) ? 'test' : course.id === 'neet-fast-track' ? 'revision' : 'one-shot'}`, classId: 'neet', subjectId: sid, chapterId: cid, title: entry.title, order: 1, status: 'published', demo: true, description: course.id === 'neet-most-expected' ? 'Chapter-wise expected questions. Teacher resources not yet published.' : ['neet-chapter-tests','neet-rank-booster'].includes(course.id) ? 'Chapter test and question paper.' : course.id === 'neet-fast-track' ? 'Full chapter revision. Teacher lecture, quiz, DPP and notes are not published yet.' : 'Full chapter One Shot. Teacher lecture, quiz, DPP and notes are not published yet.' });
        if (!forLegacyImport && ['neet-one-shot','neet-fast-track','neet-most-expected'].includes(course.id)) {
          const tid=data.topics[data.topics.length-1].id;
          chapterQuiz(entry.title).forEach((q,i)=>data.questions.push({...q,id:tid+'-practice-'+(i+1),classId:'neet',subjectId:sid,chapterId:cid,topicId:tid,status:'published',demo:true,set:'practice',type:'mcq'}));
        }
        if (course.id === 'neet-most-expected' && !forLegacyImport) {
          const original = data.topics[data.topics.length - 1];
          const count = mostExpectedPartCount(entry.title);
          if (count > 1) {
            original.title = entry.title + ' - Part 1';
            original.description = 'Expected Questions Part 1. Teacher resources not yet published.';
            for (let part = 2; part <= count; part++) {
              data.topics.push({ ...original, id: original.id + '-part-' + part, title: entry.title + ' - Part ' + part, order: part, description: 'Expected Questions Part ' + part + '. Teacher resources not yet published.' });
            }
          }
        }
      });
    }
    for (const subject of chapterSeries ? [] : course.subjects) {
      const sid = `${id}-${subject.slug}`;
      subjectIds.push(sid);
      data.subjects.push({ id: sid, classId: course.categoryId, name: subject.name, order: subjectIds.length, status: 'published' });
      const cellFirst = course.categoryId === 'neet' && subject.name === 'Biology';
      const chapters = cellFirst ? NEET_BIOLOGY.map((entry) => {
        const number = NEET_BIOLOGY.filter(e => e.grade === entry.grade).findIndex(e => e.title === entry.title) + 1;
        const existing = subject.chapters.find(ch => ch.title.toLowerCase() === entry.title.toLowerCase());
        return { ...entry, index: existing?.index || `ncert-${entry.grade}-${number}`, number, topics: entry.topics || CELL_TOPICS };
      }) : subject.chapters;
      for (const [chapterOffset, chapter] of chapters.entries()) {
        const cid = `${sid}-chapter-${chapter.index}`;
        data.chapters.push({ id: cid, classId: course.categoryId, subjectId: sid, number: chapter.number || chapterOffset + 1, title: chapter.title, ...(chapter.grade ? { grade: chapter.grade } : {}), order: chapterOffset + 1, status: 'published' });
        if (cellFirst && chapter.topics) {
          chapter.topics.forEach(([title, difficulty, questionType], index) => {
            const tid = index === 0 ? cid + '-topic' : cid + '-cell-topic-' + (index + 1);
            data.topics.push({ id: tid, classId: course.categoryId, subjectId: sid, chapterId: cid, title, difficulty, questionType, order: index + 1, status: 'published', description: 'NEET Biology syllabus preview. Teacher videos, DPPs and PDF notes are not yet published.' });
            if (!forLegacyImport && course.id === 'neet-topic-wise' && chapter.title === 'The Living World' && index === 0) {
              const sampleQuestions = [
                ['Which characteristic is present in all living organisms?', ['Movement from place to place', 'Reproduction in every individual', 'Metabolism', 'Increase in body size throughout life'], 2, 'Metabolism is the sum of chemical reactions in a living organism. It occurs in all living organisms; individual reproduction and locomotion are not universal.'],
                ['What distinguishes growth in living organisms from growth of non-living objects such as crystals?', ['Living organisms grow from within through cellular processes', 'Crystals can never increase in size', 'Living organisms grow only by adding material to their outer surfaces', 'Both grow exclusively by cell division'], 0, 'Living growth is intrinsic: cells increase in size or number. Non-living objects may grow by accumulation of material on their surface.'],
                ['A sterile mule cannot reproduce. What does this illustrate?', ['A mule is not a living organism', 'All living organisms must reproduce individually', 'Reproduction is the only defining feature of life', 'Reproduction is not a universal defining property of individual living organisms'], 3, 'Sterile organisms are alive even though they cannot reproduce. Therefore, reproduction alone cannot define living organisms.'],
                ['Which example demonstrates response to an environmental stimulus?', ['A crystal increasing in size', 'A Mimosa plant folding its leaves when touched', 'A stone rolling downhill', 'Water freezing in a freezer'], 1, 'Mimosa responds to touch by folding its leaves. The ability to sense and respond to surroundings is a key characteristic of living organisms.'],
                ['What is metabolism?', ['Only the breakdown of food', 'Only the synthesis of proteins', 'The sum of all chemical reactions taking place in an organism', 'Movement of an organism from one place to another'], 2, 'Metabolism includes both anabolic reactions that build molecules and catabolic reactions that break molecules down.']
              ];
              sampleQuestions.forEach(([question,options,correctIndex,explanation], i) => data.questions.push({ id: tid + '-living-quiz-' + (i+1), classId: 'neet', subjectId: sid, chapterId: cid, topicId: tid, status: 'published', demo: true, set: 'practice', type: 'mcq', difficulty: 'Easy', question, options, correctIndex, explanation, order: i+1 }));
            }
            if (course.id === 'neet-topic-wise' && chapter.title === 'Cell: The Unit of Life' && title === 'Prokaryotic and eukaryotic cells') {
              data.lectures.push({ id: tid + '-video', classId: 'neet', subjectId: sid, chapterId: cid, topicId: tid, status: 'published', title: 'Prokaryotic cell | Cell | NEET One Shot', teacherName: 'Prem', youtubeVideoId: 'Hh_hNQIMCp0', order: 1, description: 'Teacher-supplied YouTube lecture, local preview only.' });
            }
            if (!course.newSeries && chapter.title === 'Cell: The Unit of Life' && index === 0) data.questions.push({ id: tid + '-demo-q1', classId: course.categoryId, subjectId: sid, chapterId: cid, topicId: tid, status: 'published', demo: true, set: 'practice', type: 'mcq', difficulty: 'Easy', question: 'Demo practice: which principle is part of modern cell theory?', options: ['All new cells arise from existing cells', 'Only animals contain cells', 'Cells have no genetic information', 'All cells contain a nucleus'], correctIndex: 0, explanation: 'New cells arise from existing cells. Prokaryotes lack membrane-bound nuclei.', order: 1 });
            if (!course.newSeries && chapter.title === 'Cell: The Unit of Life' && index === 9) data.questions.push({ id: tid + '-demo-q1', classId: course.categoryId, subjectId: sid, chapterId: cid, topicId: tid, status: 'published', demo: true, set: 'practice', type: 'mcq', difficulty: 'Hard', question: 'Demo practice: an animal cell placed in a concentrated salt solution loses volume. What best explains this?', options: ['Water enters by active transport', 'Water leaves by osmosis', 'Salt is pumped out without energy', 'Water moves into the cell by osmosis'], correctIndex: 1, explanation: 'The hypertonic solution draws water out by osmosis.', order: 1 });
          });
          continue;
        }
        const mode = course.id === 'neet-pyq-series' ? 'PYQ practice' : course.id === 'neet-practice' ? 'Chapter practice' : 'Topic overview';
        data.topics.push({ id: `${cid}-topic`, classId: course.categoryId, subjectId: sid, chapterId: cid,
          title: `${chapter.title} — ${mode}`, description: 'Local structure preview only. Teachers have not published real resources in this test environment.', difficulty: 'Easy', order: 1, status: 'published' });
      }
    }
    data.batches.push({ id, classId: course.categoryId, name: forLegacyImport && course.id === 'neet-topic-wise' ? 'NEET Topic-wise' : course.title, description: course.description, duration: course.duration,
      subjectIds, teacherIds: [], order: data.batches.length + 1, status: 'published', demo: true, catalogKey: course.id, ...(!forLegacyImport && course.coverUrl ? { coverUrl: course.coverUrl } : {}), ...(!forLegacyImport && course.access ? { catalogType: course.access } : {}), ...(!forLegacyImport && course.newSeries ? { newSeries: true } : {}) });
  }
  if (!forLegacyImport) {
    const pyqSubject = 'preview-neet-pyq-series-biology';
    PYQ_EXAM_SESSIONS.forEach((session,index)=>{
      const id = pyqSubject + '-exam-' + session.id;
      data.chapters.push({id, classId:'neet',subjectId:pyqSubject,title:session.title,number:index+1,order:index+1,status:'published',demo:true});
      data.topics.push({id:id+'-paper',classId:'neet',subjectId:pyqSubject,chapterId:id,title:session.title+' - Biology paper',difficulty:'Easy',order:1,status:'published',demo:true,description:'Verified PYQ questions and paper awaiting publication.'});
    });
    const testSubject = 'preview-neet-chapter-tests-biology';
    const first11 = data.chapters.find(c=>c.subjectId===testSubject && c.grade===11 && c.number===1);
    const first12 = data.chapters.find(c=>c.subjectId===testSubject && c.grade===12 && c.number===1);
    if(first11) {
      const t = data.topics.find(t=>t.chapterId===first11.id);
      const questions = data.questions.filter(q=>q.id.includes('living-quiz') && q.subjectId==='preview-neet-topic-wise-biology');
      questions.forEach((q,i)=>data.questions.push({...q,id:t.id+'-test-'+(i+1),subjectId:testSubject,chapterId:first11.id,topicId:t.id}));
    }
    if(first12) {
      const t = data.topics.find(t=>t.chapterId===first12.id);
      const questions = [
        ['Where are pollen grains formed?', ['Stigma','Ovary','Anther','Ovule'], 2, 'Pollen grains develop inside the microsporangia of the anther.'],
        ['What is double fertilisation?', ['Fusion of two egg cells','Syngamy and triple fusion','Pollination twice in one flower','Two pollen grains forming a zygote'], 1, 'One male gamete fuses with the egg and the other fuses with the two polar nuclei.'],
        ['Which structure develops into the seed?', ['Ovary','Stigma','Anther','Ovule'], 3, 'After fertilisation the ovule becomes the seed and the ovary develops into the fruit.'],
        ['Which tissue nourishes the developing embryo?', ['Endosperm','Exine','Stigma','Sepal'], 0, 'The endosperm stores nutrients that support the developing embryo.'],
        ['What is the transfer of pollen to the stigma called?', ['Germination','Pollination','Fertilisation','Sporulation'], 1, 'Pollination is the movement of pollen from anther to stigma.']
      ];
      questions.forEach(([question,options,correctIndex,explanation],i)=>data.questions.push({id:t.id+'-test-'+(i+1),classId:'neet',subjectId:testSubject,chapterId:first12.id,topicId:t.id,status:'published',demo:true,set:'practice',type:'mcq',difficulty:'Easy',question,options,correctIndex,explanation,order:i+1}));
    }
  }
  if (!forLegacyImport) schoolImportGroups().flat().forEach(entry => data[entry.collection].push({ id: entry.id, ...entry.data }));
  return data;
}

const DATA = buildLocalPreview();
const KEY = 'arya-local-preview-v1';
const EVENT = 'arya-local-preview-changed';
const empty = () => ({ progress: {}, enrolled: [], notes: {}, lectureProgress: {}, profile: {} });
function read() {
  try { return { ...empty(), ...JSON.parse(window.localStorage.getItem(KEY) || '{}') }; }
  catch (e) { return empty(); }
}
function edit(fn) {
  const next = fn(read());
  window.localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT));
}
export function recordLocalLectureProgress(lecture, duration, coverage) {
  if (!canUseLocalPreview(false, window.location.hostname) || !Number.isFinite(duration) || duration <= 0 || !coverage.length) return;
  edit(s => {
    const before = s.lectureProgress[lecture.id]?.coverage || [];
    const combined = [...before, ...coverage].filter(r => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0])
      .map(([a,b]) => [Math.max(0, Math.min(a,duration)), Math.max(0, Math.min(b,duration))]).sort((a,b) => a[0]-b[0]);
    const merged = [];
    combined.forEach(([a,b]) => { const last = merged[merged.length-1]; if (last && a <= last[1]) last[1] = Math.max(last[1],b); else merged.push([a,b]); });
    if (merged.length > 250) return s;
    const watched = merged.reduce((n,[a,b]) => n + b-a, 0);
    return { ...s, lectureProgress: { ...s.lectureProgress, [lecture.id]: { lectureId: lecture.id, lectureTitle: lecture.title, topicId: lecture.topicId, duration, watchedSeconds: Math.floor(watched), percent: Math.min(100, Math.floor(100*watched/duration)), coverage: merged } } };
  });
}
export function useLocalPreview(enabled) {
  const [state, setState] = useState(empty);
  useEffect(() => {
    if (!enabled) return undefined;
    const sync = () => setState(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', sync); };
  }, [enabled]);
  const progress = useMemo(() => Object.fromEntries(Object.entries(state.progress).map(([id, p]) => [id, { ...p, lastStudiedAt: { toMillis: () => p.at || 0 } }])), [state.progress]);
  const actions = useMemo(() => {
    const change = async (id, fn) => edit((s) => ({ ...s, progress: { ...s.progress, [id]: { ...fn(s.progress[id] || {}), at: Date.now() } } }));
    return {
      setCompleted: (id, completed) => change(id, (p) => ({ ...p, completed })),
      setBookmarked: (id, bookmarked) => change(id, (p) => ({ ...p, bookmarked })),
      visit: (id, title) => change(id, (p) => ({ ...p, title })),
      recordAttempt: (id, score, total, set) => change(id, (p) => ['dpp','pyq','quiz'].includes(set)
        ? { ...p, [`${set}Attempts`]: (p[`${set}Attempts`] || 0) + 1, [`${set}LastScore`]: score, [`${set}LastTotal`]: total }
        : { ...p, attempts: (p.attempts || 0) + 1, lastScore: score, lastTotal: total }),
    };
  }, []);
  return enabled ? {
    data: DATA, user: null, isAdmin: false, localPreview: true, progress, progressActions: actions,
    enrolled: state.enrolled, notes: state.notes, lectureProgress: state.lectureProgress, profile: state.profile, savePreviewProfile: async (profile) => edit(s => ({ ...s, profile })),
    enroll: async (id) => edit((s) => ({ ...s, enrolled: [...new Set([...s.enrolled, id])] })),
    leave: async (id) => edit((s) => ({ ...s, enrolled: s.enrolled.filter((x) => x !== id) })),
    savePreviewNote: async (id, text) => edit((s) => ({ ...s, notes: { ...s.notes, [id]: text } })),
  } : null;
}
