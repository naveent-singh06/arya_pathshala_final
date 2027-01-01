import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import QuizCards, { chapterQuizRating } from '../QuizCards';
import { chapterQuiz, chapterQuizTitles } from '../../../data/neetChapterQuizBank';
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
  expect(screen.getByText('Poor Performance')).toBeTruthy();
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