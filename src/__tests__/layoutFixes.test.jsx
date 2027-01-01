import fs from 'fs';
import path from 'path';
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));

const Home = require('../pages/Home').default;

// Regressions found while auditing the deployed site: a React DOM warning on the home page hero image, and the
// Testimonials section being 40px wider than the screen (width 100% plus padding without border-box).

test('Home renders without React "Invalid DOM property" errors (fetchPriority, not fetchpriority)', () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  const { container } = render(<MemoryRouter><Home /></MemoryRouter>);
  const msgs = spy.mock.calls.map((c) => c.map(String).join(' '));
  spy.mockRestore();
  expect(msgs.filter((m) => /Invalid DOM property|fetchpriority/i.test(m))).toEqual([]);
  expect(container.querySelector('img[fetchpriority="high"]')).not.toBeNull(); // the hint is still applied to the hero image
});

test('Testimonials section uses border-box so it cannot overflow the viewport', () => {
  const css = fs.readFileSync(path.join(__dirname, '../components/Testimonials/Testimonials.module.css'), 'utf8');
  const block = css.match(/\.testimonialSection\s*\{[^}]*\}/)[0];
  expect(block).toMatch(/box-sizing:\s*border-box/);
});


test('public homepage shows the seven NEET series with matching covers without demo batch routes', () => {
  const { container } = render(<MemoryRouter><Home /></MemoryRouter>);
  const cards = [...container.querySelectorAll('.ap-home-batch-card')];
  expect(cards).toHaveLength(7);
  expect(cards.map(card => card.querySelector('h3').textContent)).toEqual([
    '360/360 Course (Topic-wise)', 'ONE SHOT SERIES', 'Fasttrack Revision Course',
    'Most Expected Questions (Chapter-wise)', 'Chapter-wise Test Series', 'Rank Booster Test Series', 'Last 10 Years PYQ Series',
  ]);
  expect(cards.every(card => card.querySelector('img.ap-home-batch-cover'))).toBe(true);
  expect(cards.every(card => card.querySelector('a').getAttribute('href').startsWith('/hub/neet?track='))).toBe(true);
  expect(cards.filter(card => card.querySelector('.ap-badge').textContent === 'Free')).toHaveLength(3);
  expect(cards.filter(card => card.querySelector('.ap-badge').textContent === 'Paid')).toHaveLength(4);
});

test('NEET course listing reuses the approved home catalogue and does not crash on empty subjects', () => {
  const CourseListing = require('../pages/CourseListing').default;
  const { container } = render(<MemoryRouter initialEntries={['/courses/neet']}><Routes><Route path="/courses/:categoryId" element={<CourseListing />} /></Routes></MemoryRouter>);
  const cards = [...container.querySelectorAll('.ap-home-batch-card')];
  expect(cards).toHaveLength(7);
  expect(cards.every(card => card.querySelector('img.ap-home-batch-cover'))).toBe(true);
  expect(cards.map(card => card.querySelector('h3').textContent)).toContain('Rank Booster Test Series');
  expect(cards.every(card => card.querySelector('a').getAttribute('href').startsWith('/hub/neet?track='))).toBe(true);
});
test.each(['class-9','class-10'])('%s route shows four One Shot cards', (classId) => {
  const CourseListing = require('../pages/CourseListing').default;
  const { container } = render(<MemoryRouter initialEntries={[`/courses/${classId}`]}><Routes><Route path="/courses/:categoryId" element={<CourseListing />} /></Routes></MemoryRouter>);
  expect([...container.querySelectorAll('.ap-home-batch-card h3')].map(h => h.textContent)).toEqual(['One Shot Maths','One Shot Science','One Shot English','One Shot Social Science']);
  expect([...container.querySelectorAll('.ap-home-batch-card a')].every(a => a.getAttribute('href').endsWith('-subject'))).toBe(true);
});

test('Both classes show their four matching approved teacher covers', () => {
  const { SCHOOL_SERIES, schoolBatch } = require('../cms/schoolCurriculum');
  const class9 = SCHOOL_SERIES.filter(s => s.grade === 9).map(s => schoolBatch(s, 1));
  expect(class9.map(b => b.coverUrl)).toEqual([
    '/assets/Class_9_One_Shot_Maths_Navneet.png',
    '/assets/Class_9_One_Shot_Science_Prem.png',
    '/assets/Class_9_One_Shot_English_Pavan.png',
    '/assets/Class_9_One_Shot_Social_Science_Soni.png',
  ]);
  expect(class9.every(b => fs.existsSync(path.join(process.cwd(), 'public', b.coverUrl)))).toBe(true);
  const class10 = SCHOOL_SERIES.filter(s => s.grade === 10).map(s => schoolBatch(s, 1));
  expect(class10.map(b => b.coverUrl)).toEqual([
    '/assets/Class_10_One_Shot_Maths_Board_Mission.png',
    '/assets/Class_10_One_Shot_Science_Prem_Board_Mission.png',
    '/assets/Class_10_One_Shot_English_Pavan_Board_Mission.png',
    '/assets/Class_10_One_Shot_Social_Science_Soni_Board_Mission.png',
  ]);
  expect(class10.every(b => fs.existsSync(path.join(process.cwd(), 'public', b.coverUrl)))).toBe(true);
});
