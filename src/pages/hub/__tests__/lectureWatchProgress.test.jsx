import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LectureWatchProgress from '../LectureWatchProgress';

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));

const items = [
  { lectureId: 'L1', lectureTitle: 'Algebra 1', courseName: 'Class 10', percent: 55.5, completed: false, watchedSeconds: 400, lastWatchedAtMs: Date.UTC(2026, 10, 20) },
  { lectureId: 'L2', lectureTitle: 'Algebra 2', courseName: 'Class 10', percent: 93, completed: true, watchedSeconds: 900, lastWatchedAtMs: Date.UTC(2026, 10, 21) },
];
const show = (r) => render(<MemoryRouter><LectureWatchProgress makeClient={() => ({ myProgress: () => Promise.resolve(r) })} /></MemoryRouter>);

test('shows the student their own verified progress and completed lectures', async () => {
  show({ ok: true, body: { items } });
  await waitFor(() => expect(screen.getByText('Algebra 1')).toBeInTheDocument());
  expect(screen.getByText('55.5% watched')).toBeInTheDocument();
  expect(screen.getByText('Completed')).toBeInTheDocument();
  expect(screen.getByText(/1 of 2 lectures completed/)).toBeInTheDocument();
  expect(screen.getByText(/skipping ahead does not count/i)).toBeInTheDocument();
  expect(screen.getAllByRole('progressbar')).toHaveLength(2);
});

test('an honest empty state, and nothing at all when progress is unavailable', async () => {
  const { unmount } = show({ ok: true, body: { items: [] } });
  await waitFor(() => expect(screen.getByText(/No tracked lectures yet/)).toBeInTheDocument());
  unmount();
  const { container } = show({ ok: false, status: 401, body: {} });
  await waitFor(() => expect(container.querySelector('section')).toBeNull());
});

test('no camera wording or data on the student progress card', async () => {
  const { container } = show({ ok: true, body: { items } });
  await waitFor(() => screen.getByText('Algebra 1'));
  expect(container.textContent.toLowerCase()).not.toMatch(/camera|face|attention/);
});

test('a lecture without a set length shows saved progress but no percentage and no completion', async () => {
  const noDuration = [{ lectureId: 'L3', lectureTitle: 'Geometry', courseName: 'Class 10', percent: null, completed: false, completionStatus: 'duration_not_configured', watchedSeconds: 300, lastWatchedAtMs: Date.UTC(2026, 10, 22) }];
  const { container } = show({ ok: true, body: { items: noDuration } });
  await waitFor(() => expect(screen.getByText('Geometry')).toBeInTheDocument());
  expect(screen.getByText('Progress saved')).toBeInTheDocument();
  expect(screen.getByText(/cannot be marked completed yet/)).toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(container.textContent).not.toMatch(/null|NaN|% watched/);
});

test('shows the attendance state exactly as the server returned it, and nothing when there is none', async () => {
  const withAtt = [
    { ...items[0], attendance: { state: 'pending' } },
    { ...items[1], attendance: { state: 'marked' } },
    { lectureId: 'L3', lectureTitle: 'Algebra 3', courseName: 'Class 10', percent: 95, completed: true, watchedSeconds: 900, attendance: { state: 'eligible', reason: 'not_enrolled' } },
    { lectureId: 'L4', lectureTitle: 'Algebra 4', courseName: 'Class 10', percent: 10, completed: false, watchedSeconds: 60, attendance: { state: 'unavailable', reason: 'client_not_supported' } },
  ];
  show({ ok: true, body: { items: withAtt } });
  await waitFor(() => expect(screen.getByText('Algebra 1')).toBeInTheDocument());
  const lines = screen.getAllByTestId('attendance-line').map((n) => n.textContent);
  expect(lines).toHaveLength(3); // unavailable says nothing
  expect(lines[0]).toMatch(/counts while this tab is in front/);
  expect(lines[1]).toMatch(/marked/);
  expect(lines[2]).toMatch(/not marked \(you were not enrolled/);
});

test('with no attendance key (feature off) no attendance line is drawn, even for a completed lecture', async () => {
  show({ ok: true, body: { items } });
  await waitFor(() => expect(screen.getByText('Algebra 2')).toBeInTheDocument());
  expect(screen.queryByTestId('attendance-line')).toBeNull();
  expect(screen.queryByText(/Attendance/)).toBeNull();
});
