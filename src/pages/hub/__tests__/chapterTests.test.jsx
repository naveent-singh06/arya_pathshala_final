import { buildRankBoosterBank } from '../../../data/neetChapterQuizBank';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import ChapterTests, { ChapterExam, testResult, buildUnitTests, chapterQuestions } from '../ChapterTests';
import curriculum from '../../../data/neetBiologyCurriculum.json';

jest.mock('lucide-react', () => new Proxy({}, {get:()=>()=>null}));

const q = (id, correctIndex) => ({ id, correctIndex, question: 'Question '+id, options:['A','B','C','D'], topicTitle:'Concept', explanation:'Review this concept.' });
const questions = [q('1',0),q('2',2),q('3',1)];
const chapter = {id:'ch1',title:'The Living World',number:1,topics:[{id:'t1',title:'Concept',questions,resources:[]}]};

test('NEET marking, unanswered and feedback rating', () => {
  expect(testResult(questions, {'1':0,'2':1})).toEqual({correct:1,wrong:1,unanswered:1,percent:33,marks:3,maxMarks:12,rating:'Poor'});
});
test('three columns, PDF preview without download control', () => {
  render(<ChapterTests chapters={[chapter]} localPreview />);
  expect(screen.getAllByRole('columnheader').map(x=>x.textContent)).toEqual(['Chapter','Test','Test PDF']);
  expect(screen.getByRole('rowheader',{name:'The Living World'})).toBeTruthy();
  expect(screen.queryByText('Chapter 1: The Living World')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Test PDF: The Living World'}));
  expect(screen.getByRole('region',{name:'Test PDF preview'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:/download/i})).toBeNull();
  expect(screen.queryByRole('link',{name:/download/i})).toBeNull();
});
test('answers remain hidden until confirmed submission', async () => {
  const finish=jest.fn();
  render(<ChapterExam chapter={chapter} questions={questions} onFinish={finish}/>);
  expect(screen.queryByText(/Review this concept/)).toBeNull();
  fireEvent.click(screen.getAllByRole('radio')[0]);
  fireEvent.click(screen.getByRole('button',{name:'Submit test'}));
  expect(finish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Confirm submission'}));
  await waitFor(()=>expect(screen.getByRole('region',{name:'Test result'})).toBeTruthy());
  expect(finish).toHaveBeenCalledWith(expect.objectContaining({correct:1,wrong:0,unanswered:2,marks:4}));
  expect(screen.getByText(/Rank: unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Correct (1)'}));
  expect(screen.getByText('Review this concept.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Unanswered (2)'}));
  expect(screen.getAllByText('Review this concept.')).toHaveLength(2);
});


test('unit test syllabus covers all 32 chapters once, max three per base test, four correct review merges', () => {
  const chapters = curriculum.map((entry,index)=>({...entry,id:'chapter-'+index,number:curriculum.slice(0,index+1).filter(item=>item.grade===entry.grade).length}));
  const groups=buildUnitTests(chapters);
  const basic=groups.filter(g=>!g.review && !g.full), reviews=groups.filter(g=>g.review);
  expect(basic).toHaveLength(12);
  expect(basic.every(g=>g.chapters.length>=2 && g.chapters.length<=3)).toBe(true);
  expect(new Set(basic.flatMap(g=>g.chapters.map(c=>c.id))).size).toBe(32);
  expect(basic.flatMap(g=>g.chapters)).toHaveLength(32);
  expect(reviews).toHaveLength(4);
  expect(groups.find(g=>g.id==='full-11').chapters).toHaveLength(19);
  expect(groups.find(g=>g.id==='full-12').chapters).toHaveLength(13);
  expect(groups).toHaveLength(26);
  const mocks=groups.filter(g=>g.mock);
  expect(mocks).toHaveLength(8);
  expect(mocks.every(g=>g.chapters.length===32)).toBe(true);
  expect(groups.slice(-8)).toEqual(mocks);
  reviews.forEach((r,i)=>expect(r.chapters.map(c=>c.id)).toEqual(basic.slice(i*3,i*3+3).flatMap(g=>g.chapters.map(c=>c.id))));
});


test('year-wise PYQ accepts only authorized Biology questions from the exact sitting and retained reviewed syllabus, with answers and explanations only after submission', async () => {
  const session = {id:'2017-main',title:'2017 NEET',year:2017};
  const eligible = {id:'review-fixture',classId:'neet',set:'pyq',year:2017,examSession:session.id,syllabusVersion:'NEET-UG-2026',syllabusReview:'included',syllabusChapter:'Biomolecules',syllabusTopic:'Proteins',reuseAuthorized:true,source:'Test fixture only, not real PYQ',question:'Test fixture only?',options:['A','B','C','D'],correctIndex:1,explanation:'Fixture explanation.'};
  const chapter = {...session,topics:[{id:'t1',title:'2017 Biology',resources:[],questions:[eligible,{...eligible,id:'deleted',syllabusChapter:'Digestion and Absorption'},{...eligible,id:'excluded',syllabusReview:'excluded'},{...eligible,id:'wrong-paper',examSession:'2017-warangal'},{...eligible,id:'wrong-year',year:2018},{...eligible,id:'unknown-rights',reuseAuthorized:false},{...eligible,id:'unreviewed',syllabusReview:'pending'},{...eligible,id:'original',set:'practice'},{...eligible,id:'wrong-subject',classId:'class-10'}]}]};
  expect(chapterQuestions(chapter,true).map(q=>q.id)).toEqual(['review-fixture']);
  render(<ChapterTests chapters={[chapter]} localPreview pyq />);
  fireEvent.click(screen.getByRole('button',{name:'Test: 2017 NEET'}));
  expect(screen.getAllByRole('radio')).toHaveLength(4);
  fireEvent.click(screen.getAllByRole('radio')[0]);
  expect(screen.queryByText('Fixture explanation.')).toBeNull();
  expect(screen.queryByText('Poor Performance')).toBeNull();
  expect(screen.queryByText(/Incorrect answer/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Submit test'}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm submission'}));
  await waitFor(()=>expect(screen.getByRole('region',{name:'Test result'})).toBeTruthy());
  expect(screen.getByText('Poor Performance')).toBeTruthy();
  expect(screen.getByText('Topics to improve')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Incorrect (1)'}));
  expect(screen.getByText('Fixture explanation.')).toBeTruthy();
  expect(screen.getByText('Correct answer:')).toBeTruthy();
});
test('focused chapter exam omits numbered grid and offers Quit next to Submit', ()=>{
  const quit=jest.fn();
  render(<ChapterExam chapter={chapter} questions={questions} onQuitRequest={quit}/>);
  expect(screen.getByRole('region',{name:'Test instructions'})).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Start Test'}));
  expect(screen.queryByRole('region',{name:'Test instructions'})).toBeNull();
  expect(screen.queryByText(/4 correct, -1 incorrect/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Go to question 1'})).toBeNull();
  expect(screen.getByRole('button',{name:'Submit test'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Quit test'}));
  expect(quit).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Next'}));
  expect(screen.getByText(/Question 2 of 3/)).toBeTruthy();
});

test('shared exam expires at 40 seconds per question and auto-submits once', async ()=>{
  jest.useFakeTimers();
  try {
    const finish=jest.fn();
    render(<ChapterExam chapter={chapter} questions={questions} onFinish={finish} secondsPerQuestion={40} onQuitRequest={()=>{}}/>);
    expect(screen.queryByRole('timer')).toBeNull();
    await act(async()=>{jest.advanceTimersByTime(180000);});
    expect(finish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Start Test'}));
    expect(screen.getByRole('timer').textContent).toContain('02:00');
    fireEvent.click(screen.getAllByRole('radio')[0]);
    await act(async()=>{jest.advanceTimersByTime(120000);});
    expect(screen.getByText(/automatically submitted/)).toBeTruthy();
    expect(screen.getByText('Your result: 1 out of 3')).toBeTruthy();
    expect(finish).toHaveBeenCalledTimes(1);
  } finally {jest.useRealTimers();}
});

test('45-second countdown uses total question count and starts after instructions', async ()=>{
  jest.useFakeTimers();
  try {
    const finish=jest.fn();
    render(<ChapterExam chapter={chapter} questions={questions} onFinish={finish} secondsPerQuestion={45} onQuitRequest={()=>{}}/>);
    expect(screen.getByText(/0 hr 2 min 15 sec/)).toBeTruthy();
    await act(async()=>{jest.advanceTimersByTime(180000);});
    expect(finish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Start Test'}));
    expect(screen.getByRole('timer').textContent).toContain('00:02:15');
    await act(async()=>{jest.advanceTimersByTime(135000);});
    expect(finish).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('region',{name:'Test result'})).toBeTruthy();
  } finally {jest.useRealTimers();}
});
test('Chapter-wise timer is fixed to exactly 35 minutes', async ()=>{
  jest.useFakeTimers();
  try {
    const finish=jest.fn();
    render(<ChapterExam chapter={chapter} questions={questions} durationSeconds={2100} onFinish={finish} onQuitRequest={()=>{}}/>);
    expect(screen.getByText(/0 hr 35 min 0 sec/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Start Test'}));
    expect(screen.getByRole('timer').textContent).toContain('00:35:00');
    await act(async()=>{jest.advanceTimersByTime(2100000);});
    expect(finish).toHaveBeenCalledTimes(1);
  } finally {jest.useRealTimers();}
});
test('all 26 Rank Booster tests have 90 balanced syllabus questions and distinct papers', ()=>{
  const fs=require('fs'), path=require('path');
  const local=process.env.BUILD_LOCAL_RANK_BANKS==='true';
  const chapters=curriculum.map((entry,index)=>({...entry,id:'chapter-'+index,number:curriculum.slice(0,index+1).filter(item=>item.grade===entry.grade).length}));
  const groups=buildUnitTests(chapters), byChapter={};
  if(local) curriculum.forEach((c,i)=>{byChapter[c.title]=JSON.parse(fs.readFileSync(path.resolve('.git','arya-local-2026-chapter-bank-'+String(i).padStart(2,'0')+'.json'),'utf8'));});
  const exams=groups.map(group=>({group,questions:buildRankBoosterBank(group,byChapter)}));
  const signatures=new Set();
  let source=0;
  for(const {group,questions} of exams){
    expect(questions).toHaveLength(90);
    expect(questions.map(q=>q.rankCategory).reduce((acc,x)=>(acc[x]=(acc[x]||0)+1,acc),{})).toEqual({single:40,matching:10,statement:20,diagram:10,assertion:10});
    expect(new Set(questions.map(q=>q.question+'|'+q.options.slice().sort().join('|'))).size).toBe(90);
    expect(new Set(questions.map(q=>q.topicTitle)).size).toBe(group.chapters.length);
    expect(questions.every(q=>q.options.length===4 && new Set(q.options).size===4 && Number.isInteger(q.correctIndex) && q.correctIndex>=0 && q.correctIndex<4 && q.explanation)).toBe(true);
    expect(questions.filter(q=>q.rankCategory==='diagram').every(q=>q.diagram)).toBe(true);
    expect(questions.filter(q=>q.origin==='user-uploaded-exam').every(q=>q.year>=2022 && q.year<=2026)).toBe(true);
    signatures.add(questions.map(q=>q.question+'|'+q.options.slice().sort().join('|')).sort().join('\n'));
    source+=questions.filter(q=>q.origin==='user-uploaded-exam').length;
  }
  expect(signatures.size).toBe(26);
  if(local){
    expect(source).toBeGreaterThan(0);
    for(const {group,questions} of exams) fs.writeFileSync(path.resolve('.git','arya-local-2026-rank-'+group.id+'.json'),JSON.stringify(questions),'utf8');
    console.info('Local Rank Booster: '+exams.length+' papers, '+exams.length*90+' questions, '+source+' uploaded-source placements.');
  }
});

test.each([11,12])('class %s complete test reuses its full Rank Booster paper at the end', async grade=>{
  const first={...chapter,grade};
  const id='full-'+grade;
  const originalFetch=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({questions:Array.from({length:90},(_,i)=>({...q('full-'+i,0),order:i+1,rankGroup:id,topicTitle:first.title}))})}));
  try{
    render(<ChapterTests chapters={[first]} fullSyllabusGrade={grade} fullSyllabusChapters={[first]} localPreview onQuitRequest={()=>{}}/>);
    expect(screen.getAllByRole('rowheader').map(e=>e.textContent)).toEqual([first.title,'Complete Class '+grade]);
    fireEvent.click(screen.getByRole('button',{name:'Test: Complete Class '+grade}));
    await waitFor(()=>expect(screen.getByRole('region',{name:'Test instructions'})).toBeTruthy());
    expect(global.fetch).toHaveBeenCalledWith('/api/local-preview/pyq/2026-rank-'+id,{cache:'no-store'});
    fireEvent.click(screen.getByRole('button',{name:'Start Test'}));
    expect(screen.getByRole('timer').textContent).toContain('01:07:30');
  }finally{global.fetch=originalFetch;}
});
test('chapter quiz mode has just Chapter and Quiz, immediate explanation and no timer',()=>{
  render(<ChapterTests chapters={[chapter]} quizMode/>);
  expect(screen.getAllByRole('columnheader').map(x=>x.textContent)).toEqual(['Chapter','Quiz']);
  expect(screen.queryByRole('button',{name:/Test PDF/})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Quiz: The Living World'}));
  expect(screen.queryByRole('timer')).toBeNull();
  fireEvent.click(screen.getAllByRole('radio')[0]);
  expect(screen.getByText('Correct answer!')).toBeTruthy();
  expect(screen.getByText('Review this concept.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Submit quiz'}));
  expect(screen.getByLabelText('Quiz result')).toBeTruthy();
});

test('yearwise quiz mode retains reviewed PYQs but no PDF column and no timer',()=>{
  const session={id:'2017-main',title:'2017 NEET',year:2017};
  const eligible={...q('year',1),classId:'neet',set:'pyq',year:2017,examSession:session.id,syllabusVersion:'NEET-UG-2026',syllabusReview:'included',syllabusChapter:'Biomolecules',syllabusTopic:'Proteins',reuseAuthorized:true,source:'Fixture only'};
  const paper={...session,topics:[{id:'t1',title:'Biology',resources:[],questions:[eligible]}]};
  render(<ChapterTests chapters={[paper]} pyq quizMode/>);
  expect(screen.getAllByRole('columnheader').map(x=>x.textContent)).toEqual(['Years','Quiz']);
  fireEvent.click(screen.getByRole('button',{name:'Quiz: 2017 NEET'}));
  expect(screen.queryByRole('timer')).toBeNull();
  fireEvent.click(screen.getAllByRole('radio')[1]);
  expect(screen.getByText('Review this concept.')).toBeTruthy();
});

test('complete class quiz reuses the full paper with immediate feedback and no timer',async()=>{
 const first={...chapter,grade:11};
 const original=global.fetch;
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({questions:Array.from({length:90},(_,i)=>({...q('full-'+i,0),order:i+1,rankGroup:'full-11',topicTitle:first.title}))})}));
 try{
   render(<ChapterTests chapters={[first]} fullSyllabusGrade={11} fullSyllabusChapters={[first]} localPreview quizMode/>);
   fireEvent.click(screen.getByRole('button',{name:'Quiz: Complete Class 11'}));
   await waitFor(()=>expect(screen.getAllByRole('radio')).toHaveLength(360));
   expect(screen.queryByRole('timer')).toBeNull();
   fireEvent.click(screen.getAllByRole('radio')[0]);
   expect(screen.getByText('Correct answer!')).toBeTruthy();
 }finally{global.fetch=original;}
});
test('published chapter-wise quiz uses the checked-in original bank when teacher questions are absent', () => {
  const first={...chapter,grade:11,topics:[{...chapter.topics[0],questions:[]}]};
  render(<ChapterTests chapters={[first]} quizMode originalPractice/>);
  fireEvent.click(screen.getByRole('button',{name:'Quiz: The Living World'}));
  expect(screen.getAllByRole('radio')).toHaveLength(45*4);
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.queryByText('Quiz coming soon')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Submit quiz'}));
  expect(screen.getByText('Need Improvement')).toBeTruthy();
});
test.each([11,12])('published complete class %s quiz builds 90 original questions', grade=>{
  const chapters=curriculum.filter(c=>c.grade===grade).map((c,i)=>({...c,id:'original-chapter-'+i,topics:[{id:'original-topic-'+i,questions:[]}]}));
  render(<ChapterTests chapters={chapters} fullSyllabusGrade={grade} fullSyllabusChapters={chapters} quizMode originalPractice/>);
  fireEvent.click(screen.getByRole('button',{name:'Quiz: Complete Class '+grade}));
  expect(screen.getAllByRole('radio')).toHaveLength(90*4);
  expect(screen.queryByRole('timer')).toBeNull();
});
test('original fallback never fabricates a year-wise PYQ',()=>{
  const session={id:'2017-main',title:'2017 NEET',year:2017,topics:[{id:'empty',questions:[]}]};
  render(<ChapterTests chapters={[session]} quizMode originalPractice pyq/>);
  fireEvent.click(screen.getByRole('button',{name:'Quiz: 2017 NEET'}));
  expect(screen.getByText('Quiz coming soon')).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
});
