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


test('public homepage shows the six approved NEET covers without demo batch routes', () => {
  const { container } = render(<MemoryRouter><Home /></MemoryRouter>);
  const cards = [...container.querySelectorAll('.ap-home-batch-card')];
  expect(cards).toHaveLength(6);
  expect(cards.map(card => card.querySelector('h3').textContent)).toEqual([
    '360/360 Course (Topic-wise)', 'ONE SHOT SERIES', 'Fasttrack Revision Course',
    'Most Expected Questions (Chapter-wise)', 'Chapter-wise Test Series', 'Rank Booster Test Series',
  ]);
  expect(cards.every(card => card.querySelector('img.ap-home-batch-cover'))).toBe(true);
  expect(cards.every(card => card.querySelector('a').getAttribute('href').startsWith('/hub/neet?track='))).toBe(true);
  expect(cards.filter(card => card.querySelector('.ap-badge').textContent === 'Free')).toHaveLength(3);
  expect(cards.filter(card => card.querySelector('.ap-badge').textContent === 'Paid')).toHaveLength(3);
});

test('NEET course listing reuses the approved home catalogue and does not crash on empty subjects', () => {
  const CourseListing = require('../pages/CourseListing').default;
  const { container } = render(<MemoryRouter initialEntries={['/courses/neet']}><Routes><Route path="/courses/:categoryId" element={<CourseListing />} /></Routes></MemoryRouter>);
  const cards = [...container.querySelectorAll('.ap-home-batch-card')];
  expect(cards).toHaveLength(6);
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
