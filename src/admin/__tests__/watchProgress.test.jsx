import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import WatchProgress from '../WatchProgress';

const body = {
  items: [
    { studentName: 'Alice Sharma', courseName: 'Class 10', batchNames: ['Morning batch'], lectureId: 'L1', lectureTitle: 'Algebra 1', percent: 93.3, completed: true, watchedSeconds: 560, lastWatchedAtMs: Date.UTC(2026, 10, 20) },
    { studentName: 'bob@example.com', courseName: 'Class 10', batchNames: [], lectureId: 'L1', lectureTitle: 'Algebra 1', percent: 16.7, completed: false, watchedSeconds: 100, lastWatchedAtMs: Date.UTC(2026, 10, 19) },
  ],
  aggregates: [{ lectureId: 'L1', lectureTitle: 'Algebra 1', courseName: 'Class 10', students: 2, completed: 1, averagePercent: 55, watchedSeconds: 660 }],
  truncated: false,
};

test('shows student-level details and the aggregate per lecture', async () => {
  const adminProgress = jest.fn(() => Promise.resolve({ ok: true, body }));
  render(<WatchProgress makeClient={() => ({ adminProgress })} />);
  fireEvent.change(screen.getByLabelText(/Course id/), { target: { value: ' class-10 ' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: '  Weekly review  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await waitFor(() => expect(screen.getByRole('table', { name: 'Progress by student' })).toBeInTheDocument());
  expect(adminProgress).toHaveBeenCalledWith({ courseId: 'class-10', lectureId: '', reason: 'Weekly review' });
  const students = screen.getByRole('table', { name: 'Progress by student' });
  expect(students).toHaveTextContent('Alice Sharma');
  expect(students).toHaveTextContent('Morning batch');
  expect(students).toHaveTextContent('93.3%');
  expect(students).toHaveTextContent('Completed');
  expect(students).toHaveTextContent('In progress');
  expect(screen.getByRole('table', { name: 'Progress by lecture' })).toHaveTextContent('55%');
});

test('a non-admin gets a clear message and no data', async () => {
  render(<WatchProgress makeClient={() => ({ adminProgress: () => Promise.resolve({ ok: false, status: 403, body: {} }) })} />);
  fireEvent.change(screen.getByLabelText(/Course id/), { target: { value: 'class-10' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: 'Weekly review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Administrator access is required.'));
  expect(screen.queryByRole('table', { name: 'Progress by student' })).toBeNull();
});

test('an empty selection says so', async () => {
  render(<WatchProgress makeClient={() => ({ adminProgress: () => Promise.resolve({ ok: true, body: { items: [], aggregates: [] } }) })} />);
  fireEvent.change(screen.getByLabelText(/Lecture id/), { target: { value: 'L1' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: 'Weekly review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No watch progress recorded'));
});

test('individual records need a course or a lecture: nothing is requested without one', async () => {
  const adminProgress = jest.fn(() => Promise.resolve({ ok: true, body }));
  render(<WatchProgress makeClient={() => ({ adminProgress })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Enter a course id or a lecture id.'));
  expect(adminProgress).not.toHaveBeenCalled();
  expect(screen.getByText(/recorded in the audit log/)).toBeInTheDocument();
});

test('lectures without a duration are labelled, and have no percentage', async () => {
  const noDuration = {
    items: [{ studentName: 'Student …bob', courseName: 'Class 10', batchNames: [], lectureId: 'L9', lectureTitle: 'Geometry', percent: null, completed: false, completionStatus: 'duration_not_configured', watchedSeconds: 300, lastWatchedAtMs: Date.UTC(2026, 10, 20) }],
    aggregates: [{ lectureId: 'L9', lectureTitle: 'Geometry', courseName: 'Class 10', students: 1, completed: 0, averagePercent: null, withoutDuration: 1, watchedSeconds: 300 }],
    truncated: false,
  };
  render(<WatchProgress makeClient={() => ({ adminProgress: () => Promise.resolve({ ok: true, body: noDuration }) })} />);
  fireEvent.change(screen.getByLabelText(/Lecture id/), { target: { value: 'L9' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: 'Weekly review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await waitFor(() => expect(screen.getByRole('table', { name: 'Progress by student' })).toBeInTheDocument());
  expect(screen.getByRole('table', { name: 'Progress by student' })).toHaveTextContent('Duration not set (cannot complete)');
  expect(screen.getByRole('table', { name: 'Progress by lecture' })).toHaveTextContent('1 without a duration');
  expect(document.body.textContent).not.toMatch(/null|NaN/);
});

test('a reason of 3 to 200 characters is required before anything is requested', async () => {
  const adminProgress = jest.fn(() => Promise.resolve({ ok: true, body }));
  render(<WatchProgress makeClient={() => ({ adminProgress })} />);
  fireEvent.change(screen.getByLabelText(/Lecture id/), { target: { value: 'L1' } });
  for (const bad of ['', '  ', 'ab', 'x'.repeat(201)]) {
    fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: bad } });
    fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/reason of 3 to 200 characters/i));
  }
  expect(adminProgress).not.toHaveBeenCalled();
  expect(screen.queryByRole('table', { name: 'Progress by student' })).toBeNull();
});

test('a server refusal of the reason shows no data', async () => {
  render(<WatchProgress makeClient={() => ({ adminProgress: () => Promise.resolve({ ok: false, status: 400, body: {} }) })} />);
  fireEvent.change(screen.getByLabelText(/Lecture id/), { target: { value: 'L1' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: 'Weekly review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/reason/));
  expect(screen.queryByRole('table', { name: 'Progress by student' })).toBeNull();
});
