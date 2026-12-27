import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import SignedInRedirect from '../components/Login/SignedInRedirect';
import Header from '../components/Header/Header';
import Tutor from '../components/Tutor/Tutor';

jest.mock('lucide-react', () => new Proxy({ __esModule: true }, { get: (t, k) => (k === '__esModule' ? true : () => null) }));

jest.mock('../components/Login/firebase', () => ({ auth: null }));
jest.mock('../components/Tutor/useTutor', () => () => ({
  messages: [], generating: false, chats: [], totalChats: 0,
  settings: { subject: 'general', classLevel: 'auto', language: 'auto' },
}));
jest.mock('../components/Tutor/ChatSidebar', () => () => null);
jest.mock('../components/Tutor/MessageBubble', () => () => null);
jest.mock('../components/Tutor/Composer', () => () => null);

const at = (adminChecked, isAdmin, path = '/login') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/login" element={<SignedInRedirect adminChecked={adminChecked} isAdmin={isAdmin} />} />
      <Route path="/register" element={<SignedInRedirect adminChecked={adminChecked} isAdmin={isAdmin} />} />
      <Route path="/" element={<p>MODERN HOME</p>} />
    </Routes>
  </MemoryRouter>,
);

test('waits for the claim check', () => {
  at(false, false);
  expect(screen.queryByText('MODERN HOME')).toBeNull();
});
test.each([true, false])('sign-in goes to the modern homepage for isAdmin=%s', (isAdmin) => {
  at(true, isAdmin);
  expect(screen.getByText('MODERN HOME')).toBeInTheDocument();
});
test.each([true, false])('signed-in registration goes home for isAdmin=%s', (isAdmin) => {
  at(true, isAdmin, '/register');
  expect(screen.getByText('MODERN HOME')).toBeInTheDocument();
});
test.each([true, false])('Tutor back returns home for isAdmin=%s', (isAdmin) => {
  render(<MemoryRouter initialEntries={['/tutor']}><Routes>
    <Route path="/tutor" element={<Tutor user={{ uid: 'a', displayName: 'Test' }} isAdmin={isAdmin} />} />
    <Route path="/" element={<p>MODERN HOME</p>} />
  </Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Back to homepage' }));
  expect(screen.getByText('MODERN HOME')).toBeInTheDocument();
});
test('only a verified admin gets the separate Content Manager link', () => {
  const user = { uid: 'a', displayName: 'Test' };
  const { rerender } = render(<MemoryRouter><Header user={user} isAdmin={false} /></MemoryRouter>);
  expect(screen.queryByRole('link', { name: 'Content Manager' })).toBeNull();
  rerender(<MemoryRouter><Header user={user} isAdmin={true} /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Content Manager' })).toHaveAttribute('href', '/admin/content');
});
