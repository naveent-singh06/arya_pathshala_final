import React from 'react';
import { render, screen } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import StudyExtras, { ConceptDiagram } from './StudyExtras';
import { TOPICS, getStudyResources, parseTutorDiagram, isTrustedStudyUrl, isTutorDiagramLanguage } from './studyResources';

jest.mock('lucide-react', () => new Proxy({ __esModule: true }, { get: (t,k) => k === '__esModule' ? true : () => null }));

test.each([
 ['Photosynthesis ko simple Hinglish mein samjhao','photosynthesis'],
 ['prokaryotic cell kya hai','prokaryotic'],
 ['osmosis and diffusion','membrane'],
 ['DNA structure','dna'],
 ['Newton laws','newton'],
 ['2x² - 5x + 2 = 0','quadratic'],
 ['Build an atom','atom'],
])('matches %s to the right topic', (question,id) => expect(getStudyResources(question).topic.id).toBe(id));

test('photosynthesis displays a real local image and vetted links', () => {
 render(<StudyExtras question="Photosynthesis explained"/>);
 expect(screen.getByRole('img')).toHaveAttribute('src','/assets/tutor-visuals/photosynthesis.svg');
 expect(screen.getByRole('link',{name:/Photosynthesis animation/})).toHaveAttribute('href','https://www.biointeractive.org/classroom-resources/photosynthesis');
 expect(screen.getByRole('link',{name:/Photosynthesis overview/})).toHaveAttribute('rel','noopener noreferrer');
 expect(screen.getByRole('link',{name:/Search this topic on Google/})).toHaveAttribute('referrerpolicy','no-referrer');
});
test('NEET chapter and subtopic questions can find a fixed curriculum search', () => {
 const r=getStudyResources('Explain Taxonomy and systematics for NEET', 'biology');
 expect(r.topic.title).toBe('Taxonomy and systematics');
 expect(decodeURIComponent(r.googleUrl)).toContain('Taxonomy and systematics education');
});
test('unknown questions do not send their text to search or invent topic images', () => {
 const r=getStudyResources('My private contact is abc@example.com');
 expect(r.topic).toBeNull(); expect(r.googleUrl).toBeNull();
 expect(r.links.every(x=>isTrustedStudyUrl(x.url))).toBe(true);
});
test('known-topic search never includes personal text',()=>{
 const r=getStudyResources('Photosynthesis, my email is abc@example.com');
 expect(decodeURIComponent(r.googleUrl)).toContain('Photosynthesis education');
 expect(decodeURIComponent(r.googleUrl)).not.toContain('abc@example.com');
});
test('all illustration files exist and resources are exact trusted destinations',()=>{
 for (const t of TOPICS) {
   if(t.visual) expect(fs.existsSync(path.resolve('public/assets/tutor-visuals',t.visual+'.svg'))).toBe(true);
   for(const l of t.links) expect(isTrustedStudyUrl(l.url)).toBe(true);
 }
 expect(isTrustedStudyUrl('https://www.biointeractive.org.evil.test/classroom-resources/photosynthesis')).toBe(false);
 expect(isTrustedStudyUrl('javascript:alert(1)')).toBe(false);
});
test('valid generated concepts render as labelled nodes; invalid content cannot render',()=>{
 const raw=JSON.stringify({title:'Water cycle',type:'flow',nodes:[{label:'Evaporation',detail:'Water changes to vapour'},{label:'Condensation',detail:'Vapour forms droplets'}]});
 const d=parseTutorDiagram(raw);
 render(<ConceptDiagram diagram={d}/>);
 expect(screen.getByText('Evaporation')).toBeInTheDocument();
 expect(parseTutorDiagram(raw.replace('Evaporation','<script>'))).toBeNull();
 expect(parseTutorDiagram(raw.replace('Evaporation','https://evil.test'))).toBeNull();
 expect(parseTutorDiagram('{"title":')).toBeNull();
});

test('NCERT textbooks and Exemplar always come before optional sources',()=>{
 const r=getStudyResources('Explain prokaryotic cells','biology');
 expect(r.links[0].publisher).toBe('NCERT');
 expect(r.links[0].url).toContain('textbook.php');
 expect(r.links[1].url).toContain('exemplar-problems.php');
 expect(r.books.some(b=>b.label.includes('Fingertips'))).toBe(true);
 expect(r.books.some(b=>b.label.includes("Trueman"))).toBe(true);
});
test('optional references are subject-specific and official, not imported book data',()=>{
 const r=getStudyResources('Newton laws','general');
 expect(r.books.some(b=>b.label.includes('Verma'))).toBe(true);
 expect(r.books.every(b=>isTrustedStudyUrl(b.url))).toBe(true);
 expect(getStudyResources('quadratic equation','general').books.some(b=>b.label.includes('Tewani'))).toBe(true);
 expect(getStudyResources('organic chemistry','chemistry').books.some(b=>b.label.includes('Chouhan'))).toBe(true);
 expect(getStudyResources('my private question').books).toEqual([]);
});


test('diagram renderer accepts the provider’s compact fence name without treating ordinary code as a diagram', () => {
  for (const label of ['language-arya-diagram','language-aryadiagram','language-arya_diagram']) expect(isTutorDiagramLanguage(label)).toBe(true);
  for (const label of ['language-json','language-javascript','language-aryadiagram-unsafe',undefined]) expect(isTutorDiagramLanguage(label)).toBe(false);
});
