import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ChapterTests, { ChapterExam, testResult, buildUnitTests } from '../ChapterTests';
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
