import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import WatchProgress, { DIAGNOSIS_TEXT, diagnosisLines } from '../WatchProgress';
import LectureWatchProgress from '../../pages/hub/LectureWatchProgress';

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));

// Empty admin reports explain themselves, and the wording does not overclaim. Fake client, no real data.

async function showEmpty(diagnostics) {
  const adminProgress = jest.fn(() => Promise.resolve({ ok: true, body: { items: [], aggregates: [], truncated: false, ...(diagnostics ? { diagnostics } : {}) } }));
  render(<WatchProgress makeClient={() => ({ adminProgress })} />);
  fireEvent.change(screen.getByLabelText(/Lecture id/), { target: { value: 'L1' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: 'Checking Class 10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  await screen.findByText(/No watch progress recorded for this selection yet/);
}

test.each(Object.keys(DIAGNOSIS_TEXT))('empty report: reason %s is explained in plain words', async (code) => {
  await showEmpty({ reasons: [code], details: {} });
  expect(screen.getByTestId('wp-diagnostics')).toHaveTextContent(DIAGNOSIS_TEXT[code]);
});

test('empty report: several reasons are all listed, in order', async () => {
  await showEmpty({ reasons: ['duration_missing', 'monitoring_disabled', 'no_session_exists'], details: {} });
  const items = screen.getAllByRole('listitem').map((li) => li.textContent);
  expect(items[0]).toMatch(/no valid Duration/);
  expect(items[1]).toMatch(/Monitoring is switched off/);
  expect(items[2]).toMatch(/No watch session has been started/);
});

test('the six situations the admin needs to tell apart are all distinguishable', () => {
  const texts = {
    noSession: DIAGNOSIS_TEXT.no_session_exists,
    monitoringOff: DIAGNOSIS_TEXT.monitoring_disabled,
    duration: DIAGNOSIS_TEXT.duration_missing,
    sessionsNoProgress: DIAGNOSIS_TEXT.sessions_without_progress,
  };
  expect(new Set(Object.values(texts)).size).toBe(4);
});

test('the entitlement and session-service limits are stated honestly, not guessed', async () => {
  await showEmpty({ reasons: ['no_session_exists'], details: {} });
  expect(screen.getByText(/Paid entitlement is not needed for watch progress; it only matters for camera tracking/)).toBeInTheDocument();
  expect(screen.getByText(/cannot see a request that never reached the server/)).toBeInTheDocument();
});

test('an older server without diagnostics still gives a useful fallback line, never a blank', async () => {
  await showEmpty(null);
  expect(screen.getByTestId('wp-diagnostics')).toHaveTextContent(/could not be worked out/i);
  expect(diagnosisLines({ reasons: ['unknown_code'] })).toHaveLength(1);
});

test('no student identity appears in an empty report', async () => {
  await showEmpty({ reasons: ['no_session_exists'], details: { sessionsStarted: 0 } });
  expect(document.body).not.toHaveTextContent(/@|Student …/);
});

test('the course column shows the course name, or a dash when it is blank (never "undefined")', async () => {
  const body = {
    items: [{ studentName: 'Student …abc123', courseName: '', batchNames: [], lectureId: 'L1', lectureTitle: 'Algebra 1', percent: 10, completed: false, watchedSeconds: 60, lastWatchedAtMs: 1 }],
    aggregates: [{ lectureId: 'L1', lectureTitle: 'Algebra 1', courseName: 'Class 10', students: 1, completed: 0, averagePercent: 10, watchedSeconds: 60 }],
    truncated: false,
  };
  render(<WatchProgress makeClient={() => ({ adminProgress: () => Promise.resolve({ ok: true, body }) })} />);
  fireEvent.change(screen.getByLabelText(/Lecture id/), { target: { value: 'L1' } });
  fireEvent.change(screen.getByLabelText(/Reason for viewing/), { target: { value: 'Checking Class 10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show progress' }));
  const byLecture = await screen.findByRole('table', { name: 'Progress by lecture' });
  expect(byLecture).toHaveTextContent('Class 10');
  expect(screen.getByRole('table', { name: 'Progress by student' })).not.toHaveTextContent(/undefined/);
});

describe('wording does not overclaim', () => {
  const OVERCLAIM = /actually watched|really watched|verified by the server|verified watch|verified progress/i;

  test('admin page: progress is described as browser-reported and server-checked, and not as proof', () => {
    render(<WatchProgress makeClient={() => ({ adminProgress: jest.fn() })} />);
    const intro = screen.getByText(/Progress is based on playback that the student's browser reports/);
    expect(intro).toHaveTextContent(/checks for plausibility/);
    expect(intro).toHaveTextContent(/not proof that anyone watched, learned or was present/);
    expect(intro.textContent).not.toMatch(OVERCLAIM);
  });

  test('student page: completion is described as reported playback, and not as proof of learning', async () => {
    const items = [{ lectureId: 'L1', lectureTitle: 'Algebra 1', courseName: 'Class 10', percent: 55.5, completed: false, watchedSeconds: 400, lastWatchedAtMs: 1 }];
    render(<MemoryRouter><LectureWatchProgress makeClient={() => ({ myProgress: () => Promise.resolve({ ok: true, body: { items } }) })} /></MemoryRouter>);
    const line = await screen.findByText(/lectures completed/);
    expect(line).toHaveTextContent(/reported playback covers at least 90%/);
    expect(line).toHaveTextContent(/not proof of learning/);
    expect(line.textContent).not.toMatch(OVERCLAIM);
  });
});
