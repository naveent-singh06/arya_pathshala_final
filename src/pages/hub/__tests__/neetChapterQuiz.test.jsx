import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import QuizCards, { chapterQuizRating } from '../QuizCards';
import { quizPerformance } from '../../../components/learn/QuizPerformanceBoard';
import { chapterQuiz, chapterQuizTitles, buildChapterTestBank } from '../../../data/neetChapterQuizBank';
import curriculum from '../../../data/neetBiologyCurriculum.json';
import { buildLocalPreview } from '../../../cms/localPreview';

jest.mock('lucide-react', () => new Proxy({}, {get:()=>()=>null}));

test('each of 32 NCERT chapters has exactly 25 four-option original questions and eight special types', ()=>{
  expect(chapterQuizTitles).toHaveLength(32);
  for(const c of curriculum){
    const questions=chapterQuiz(c.title);
    expect(questions).toHaveLength(25);
    expect(questions.filter(q=>q.pattern==='diagram-based')).toHaveLength(2);
    expect(questions.filter(q=>q.pattern==='statement-based')).toHaveLength(3);
    expect(questions.filter(q=>q.pattern==='assertion-reason')).toHaveLength(3);
    questions.forEach(q=>{
      expect(new Set(q.options).size).toBe(4);
      expect(q.correctIndex).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex).toBeLessThan(4);
      expect(q.explanation).toBeTruthy();
      expect(q.origin).toBe('original-neet-style');
    });
  }
});
test('all 96 local chapter question banks have 25 questions; legacy import does not include them', ()=>{
  const data=buildLocalPreview();
  const keys=['neet-one-shot','neet-fast-track','neet-most-expected'];
  for(const key of keys){
    const subject='preview-'+key+'-biology';
    const topics=data.topics.filter(t=>t.subjectId===subject);
    expect(topics).toHaveLength(key === 'neet-most-expected' ? 98 : 32);
    data.chapters.filter(c=>c.subjectId===subject).forEach(c=>expect(data.questions.filter(q=>q.chapterId===c.id)).toHaveLength(25));
  }
  expect(buildLocalPreview({forLegacyImport:true}).questions.some(q=>q.origin==='original-neet-style')).toBe(false);
});
test('all requested score boundaries', ()=>{
  expect([0,9,10,18,19,24,25].map(s=>chapterQuizRating(s,25))).toEqual([
    'Poor Performance','Poor Performance','Average Performance','Average Performance','Very Good Performance','Very Good Performance','Excellent Performance']);
});
test('chapter quiz reveals explanation immediately on selecting and keeps legacy quiz behavior separate', ()=>{
  const q={id:'a',question:'Cell organelle?',options:['A','B','C','D'],correctIndex:2,explanation:'Detailed reason',origin:'original-neet-style'};
  const finish=jest.fn();
  render(<QuizCards questions={[q]} chapterMode onFinish={finish}/>);
  expect(screen.queryByText('Detailed reason')).toBeNull();
  fireEvent.click(screen.getAllByRole('radio')[0]);
  expect(screen.getByText('Detailed reason')).toBeTruthy();
  expect(screen.queryByText('Need Improvement')).toBeNull();
  expect(finish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Submit quiz'}));
  expect(screen.getByText('Need Improvement')).toBeTruthy();
  expect(screen.getByText(/study the basic concepts/i)).toBeTruthy();
  expect(finish).toHaveBeenCalledWith(0,1);
});
test('Most Expected splits every chapter into separately addressable parts except the two specified chapters', ()=>{
  const data = buildLocalPreview();
  const subject = 'preview-neet-most-expected-biology';
  const chapters = data.chapters.filter(c=>c.subjectId===subject);
  expect(chapters).toHaveLength(32);
  for (const c of chapters) {
    const topics = data.topics.filter(t=>t.chapterId===c.id);
    const count = ['The Living World','Structural Organisation in Animals'].includes(c.title) ? 1 : ['Biomolecules','Principles of Inheritance and Variation','Molecular Basis of Inheritance','Biological Classification','Plant Kingdom','Animal Kingdom'].includes(c.title) ? 4 : 3;
    expect(topics).toHaveLength(count);
    expect(new Set(topics.map(t=>t.id)).size).toBe(count);
    expect(topics.map(t=>t.title)).toEqual(count===1 ? [c.title] : Array.from({length:count},(_,i)=>c.title+' - Part '+(i+1)));
  }
});
test('quiz supports early submission, separates skipped answers, and resets on retry', ()=>{
  const questions = ['a','b','c'].map(id=>({id,question:'Question '+id,options:['A','B','C','D'],correctIndex:0,explanation:'Reason'}));
  const finish=jest.fn();
  render(<QuizCards questions={questions} chapterMode onFinish={finish}/>);
  fireEvent.click(screen.getAllByRole('radio')[0]);
  expect(screen.queryByText('Your result: 1 out of 3')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Submit now'}));
  expect(screen.getByText('Your result: 1 out of 3')).toBeTruthy();
  expect(screen.getByText(/1 correct.*0 incorrect.*2 unanswered/)).toBeTruthy();
  expect(finish).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(1,3);
  expect(screen.getAllByRole('radio').every(r=>r.disabled)).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:/retry quiz/i}));
  expect(screen.queryByText('Your result: 1 out of 3')).toBeNull();
  expect(screen.getByRole('button',{name:'Submit quiz'})).toBeTruthy();
});

test('year-wise PYQ has 40 seconds per question, expires automatically and restarts timer', ()=>{
  jest.useFakeTimers();
  try {
    const questions = ['a','b'].map(id=>({id,question:'Question '+id,options:['A','B','C','D'],correctIndex:0,explanation:'Reason'}));
    const finish=jest.fn();
    render(<QuizCards questions={questions} chapterMode localUploadedPaper="2017 NEET" onFinish={finish}/>);
    expect(screen.getByRole('timer').textContent).toContain('01:20');
    fireEvent.click(screen.getAllByRole('radio')[0]);
    act(()=>jest.advanceTimersByTime(79000));
    expect(screen.getByRole('timer').textContent).toContain('00:01');
    expect(finish).not.toHaveBeenCalled();
    act(()=>jest.advanceTimersByTime(1000));
    expect(screen.getByText(/automatically submitted/)).toBeTruthy();
    expect(screen.getByText('Your result: 1 out of 2')).toBeTruthy();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(1,2);
    act(()=>jest.advanceTimersByTime(10000));
    expect(finish).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:/retry quiz/i}));
    expect(screen.getByRole('timer').textContent).toContain('01:20');
  } finally { jest.useRealTimers(); }
});
test('regular chapter quiz has no countdown', ()=>{
  render(<QuizCards questions={[{id:'q',question:'Question',options:['A','B','C','D'],correctIndex:0,explanation:'Reason'}]} chapterMode/>);
  expect(screen.queryByRole('timer')).toBeNull();
});

test('every original chapter exam has 45 unique questions in required 20/15/10 tiers', ()=>{
  for (const chapter of curriculum) {
    const qs=buildChapterTestBank(chapter.title);
    expect(qs).toHaveLength(45);
    expect(qs.filter(q=>q.tier==='Easy')).toHaveLength(20);
    expect(qs.filter(q=>q.tier==='Moderate')).toHaveLength(15);
    expect(qs.filter(q=>q.tier==='Advanced')).toHaveLength(10);
    expect(qs.slice(35,40).every(q=>q.pattern==='diagram-based' && q.diagram.kind==='label-sequence')).toBe(true);
    expect(qs.slice(40).every(q=>q.pattern==='assertion-reason')).toBe(true);
    expect(new Set(qs.map(q=>q.question)).size).toBe(45);
    for (const q of qs) {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
      expect(q.correctIndex).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex).toBeLessThan(4);
      expect(q.explanation).toBeTruthy();
    }
  }
});
test('Chapter Tests prefer recent supplied questions without calling generated questions PYQs', ()=>{
  const demo={id:'source-1',year:2026,sourceQuestionNumber:1,pattern:'single-answer',origin:'user-uploaded-exam',question:'User-provided source fixture?',options:['A','B','C','D'],correctIndex:1,explanation:'Fixture only'};
  const rows=buildChapterTestBank('Cell: The Unit of Life',[demo,{...demo,year:2023}]);
  expect(rows).toHaveLength(45);
  expect(rows[0].year).toBe(2026);
  expect(rows.filter(q=>q.question===demo.question)).toHaveLength(1);
});
if(process.env.VERIFY_LOCAL_CHAPTER_BANKS==='true') test('local 32 actual mixed chapter exams contain 1440 questions with exact pattern quotas', ()=>{
  const fs=require('fs'), path=require('path');
  let total=0, supplied=0;
  for(const [i,c] of curriculum.entries()){
    const candidates=JSON.parse(fs.readFileSync(path.resolve('.git','arya-local-2026-chapter-bank-'+String(i).padStart(2,'0')+'.json'),'utf8'));
    const rows=buildChapterTestBank(c.title,candidates);
    expect(rows).toHaveLength(45);
    expect(rows.filter(q=>q.tier==='Easy')).toHaveLength(20);
    expect(rows.filter(q=>q.tier==='Moderate')).toHaveLength(15);
    expect(rows.filter(q=>q.tier==='Advanced')).toHaveLength(10);
    expect(rows.slice(35,40).every(q=>q.pattern==='diagram-based')).toBe(true);
    expect(rows.slice(40).every(q=>q.pattern==='assertion-reason')).toBe(true);
    expect(new Set(rows.map(q=>q.question)).size).toBe(45);
    total+=rows.length;
    supplied+=rows.filter(q=>q.origin==='user-uploaded-exam').length;
  }
  console.info('Local chapter tests: '+total+' questions; '+supplied+' user-supplied questions');
  expect(total).toBe(1440);
  expect(supplied).toBeGreaterThan(0);
});

test('shared quiz analysis covers every score band with exact non-overlapping boundaries', () => {
  expect([0,49,50,59,60,79,80,89,90,100].map(n=>quizPerformance(n,100).rating)).toEqual([
    'Need Improvement','Need Improvement','Average','Average','Good','Good','Very Good','Very Good','Excellent','Excellent'
  ]);
  expect(quizPerformance(89,99).rating).toBe('Very Good');
  expect(quizPerformance(0,0).percent).toBe(0);
  expect(quizPerformance(9,10).feedback).toMatch(/consistently/);
});
test.each([false,true])('every QuizCards mode displays analysis after submit (chapterMode=%s)', (chapterMode) => {
  const questions=Array.from({length:10},(_,i)=>({id:'q'+i,question:'Question '+i,options:['A','B','C','D'],correctIndex:0,explanation:'Reason'}));
  render(<QuizCards questions={questions} chapterMode={chapterMode}/>);
  expect(screen.queryByLabelText('Performance analysis')).toBeNull();
  for(let i=0;i<9;i++) fireEvent.click(screen.getAllByRole('radio')[i*4]);
  fireEvent.click(screen.getByRole('button',{name:'Submit quiz'}));
  expect(screen.getByLabelText('Performance analysis')).toBeTruthy();
  expect(screen.getByText('90% score')).toBeTruthy();
  expect(screen.getByText('Excellent')).toBeTruthy();
  expect(screen.getByText(/9 correct.*0 incorrect.*1 unanswered/)).toBeTruthy();
});