import fs from 'fs';
import path from 'path';
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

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
