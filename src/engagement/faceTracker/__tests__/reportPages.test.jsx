import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AttentionReports from '../../../pages/AttentionReports';
import AttentionReportsAdmin from '../../../admin/AttentionReports';
import ReportView from '../ReportView';
const ReportViewForTest = () => <ReportView report={{ disclaimer: 'x', endReason: 'window_closed', trackedSeconds: 0, interruptions: 0, pausedSeconds: 0 }} heading="R" />;

jest.mock('../../../components/Login/firebase', () => ({ auth: { currentUser: null } }));
jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({}) }));

const bucket = (seconds, percent) => ({ seconds, percent });
const report = (over = {}) => ({
  id: 'r1', lectureTitle: 'Lecture A', disclaimer: 'Rough estimate.', trackedSeconds: 120, interruptions: 1, interruptedSeconds: 6, pausedSeconds: 0,
  trackingUptimePercent: 95, percentBasis: 'tracked time', facePresent: bucket(100, 83.3), faceAbsent: bucket(10, 8.3), screenFacing: bucket(80, 66.7),
  lookingAway: bucket(10, 8.3), unknown: bucket(10, 8.3), limitations: ['Webcam estimates are rough.'], ...over,
});

test('student page: shows only estimate-labelled figures, with no ranking or learning score', async () => {
  const makeClient = () => ({ myReports: async () => ({ ok: true, body: { reports: [report()] } }) });
  render(<MemoryRouter><AttentionReports makeClient={makeClient} /></MemoryRouter>);
  expect(await screen.findByText('Lecture A')).toBeInTheDocument();
  expect(screen.getAllByText(/estimate/i).length).toBeGreaterThan(0);
  expect(screen.getByText('Camera interruptions').nextSibling).toHaveTextContent('1');
  expect(document.body.textContent).not.toMatch(/leaderboard|distracted/i);
});

test('student page: empty and unavailable states are honest', async () => {
  const { unmount } = render(<MemoryRouter><AttentionReports makeClient={() => ({ myReports: async () => ({ ok: true, body: { reports: [] } }) })} /></MemoryRouter>);
  expect(await screen.findByText(/No reports yet/)).toBeInTheDocument();
  unmount();
  render(<MemoryRouter><AttentionReports makeClient={() => ({ myReports: async () => ({ ok: false, status: 403, body: {} }) })} /></MemoryRouter>);
  expect(await screen.findByText(/not available right now/)).toBeInTheDocument();
});

const snapshot = (over = {}) => ({ ...report(), distinctStudents: 6, participationNote: 'Participation means at least 60 tracked seconds.', ...over });
const adminFixture = (over = {}) => {
  const api = {
    adminWindow: jest.fn(async () => ({ ok: true, body: { state: 'closed', closesAtMs: 1, closedAtMs: 1 } })),
    adminSetWindow: jest.fn(async () => ({ ok: true, body: { state: 'open', closesAtMs: Date.now() + 86400000, closedAtMs: null } })),
    adminCloseWindow: jest.fn(async () => ({ ok: true, body: { state: 'closed', closesAtMs: 1, closedAtMs: 1 } })),
    adminReports: jest.fn(async () => ({ ok: true, body: { ok: true, available: true, lectureId: 'L1', snapshot: snapshot() } })),
    ...over,
  };
  render(<AttentionReportsAdmin makeClient={() => api} />);
  fireEvent.change(screen.getByLabelText('Lecture id'), { target: { value: ' L1 ' } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Lecture review' } });
  return api;
};

test('admin page: the report needs a closed window and a reason, and shows ONE combined summary only', async () => {
  const api = adminFixture();
  fireEvent.click(screen.getByText('Check window'));
  expect(api.adminWindow).toHaveBeenCalledWith('L1');
  fireEvent.click(await screen.findByText('Show combined report'));
  expect(await screen.findByText(/Combined summary for this lecture/)).toBeInTheDocument();
  expect(api.adminReports).toHaveBeenCalledWith('L1', 'Lecture review');
  expect(screen.getByText(/6 students/)).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/Session \d|uid|student id/i);
});

test('admin page: too few students shows no figures', async () => {
  adminFixture({ adminReports: jest.fn(async () => ({ ok: true, body: { ok: true, available: false, reason: 'too_few_students', minStudents: 5 } })) });
  fireEvent.click(screen.getByText('Check window'));
  fireEvent.click(await screen.findByText('Show combined report'));
  expect(await screen.findByText(/Not enough students took part/)).toBeInTheDocument();
  expect(screen.queryByText(/Combined summary for this lecture/)).toBeNull();
});

test('admin page: no window set offers to set a closing time (no default is filled in); an open window offers only shorten and close now', async () => {
  const api = adminFixture({ adminWindow: jest.fn(async () => ({ ok: true, body: { state: 'none', closesAtMs: null, closedAtMs: null } })) });
  fireEvent.click(screen.getByText('Check window'));
  expect(await screen.findByText(/No window is set/)).toBeInTheDocument();
  const input = screen.getByLabelText(/Closing time/);
  expect(input.value).toBe(''); // never pre-filled
  expect(screen.getByText('Set window')).toBeDisabled();
  fireEvent.change(input, { target: { value: '2030-01-01T10:00' } });
  fireEvent.click(screen.getByText('Set window'));
  await waitFor(() => expect(api.adminSetWindow).toHaveBeenCalledWith('L1', new Date('2030-01-01T10:00').getTime(), 'Lecture review'));
  expect(await screen.findByText(/It can only be shortened or closed, never extended/)).toBeInTheDocument();
  expect(screen.getByText('Shorten window')).toBeInTheDocument();
  expect(screen.getByText('Close now')).toBeInTheDocument();
});

test('admin page: Close now asks for confirmation first', async () => {
  const api = adminFixture({ adminWindow: jest.fn(async () => ({ ok: true, body: { state: 'open', closesAtMs: Date.now() + 1e6, closedAtMs: null } })) });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByText('Check window'));
  fireEvent.click(await screen.findByText('Close now'));
  expect(api.adminCloseWindow).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText('Close now'));
  await waitFor(() => expect(api.adminCloseWindow).toHaveBeenCalledWith('L1', 'Lecture review'));
  confirm.mockRestore();
});

test.each([[{ status: 409, body: { code: 'window_open' } }, /still open/], [{ status: 404, body: { code: 'window_not_set' } }, /No tracking window/], [{ status: 409, body: { code: 'report_unavailable' } }, /temporarily unavailable/], [{ status: 403, body: {} }, /Not allowed/], [{ status: 500, body: {} }, /did not work/]])('admin page error %j', async (res, text) => {
  adminFixture({ adminReports: async () => ({ ok: false, ...res }) });
  fireEvent.click(screen.getByText('Check window'));
  fireEvent.click(await screen.findByText('Show combined report'));
  expect(await screen.findByText(text)).toBeInTheDocument();
});

test('student page: "Delete camera-tracking data" states its scope, confirms, and distinguishes deleted from pending', async () => {
  const deleteMyReports = jest.fn(async () => ({ ok: true, body: { engagementData: 'deleted', scope: 'camera_tracking_data_only' } }));
  const makeClient = () => ({ myReports: async () => ({ ok: true, body: { reports: [report()] } }), deleteMyReports });
  render(<MemoryRouter><AttentionReports makeClient={makeClient} /></MemoryRouter>);
  expect(await screen.findByText('Lecture A')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Delete camera-tracking data' })).toHaveTextContent(/does not delete your consent records, any parent or guardian evidence, your lecture watch time, your account, or any other data/i);
  fireEvent.click(screen.getByRole('button', { name: 'Delete camera-tracking data' }));
  expect(deleteMyReports).not.toHaveBeenCalled(); // needs a confirmation
  fireEvent.click(screen.getByRole('button', { name: 'Yes, delete camera-tracking data' }));
  expect(await screen.findByText(/were not deleted/)).toBeInTheDocument();
  expect(screen.queryByText('Lecture A')).toBeNull();
});

test('student page: a pending or failed deletion is never shown as deleted', async () => {
  for (const [res, text] of [[{ ok: true, body: { engagementData: 'pending' } }, /not finished yet/], [{ ok: false, status: 500, body: {} }, /Nothing has been reported as deleted/]]) {
    const makeClient = () => ({ myReports: async () => ({ ok: true, body: { reports: [report()] } }), deleteMyReports: async () => res });
    const { unmount } = render(<MemoryRouter><AttentionReports makeClient={makeClient} /></MemoryRouter>);
    await screen.findByText('Lecture A');
    fireEvent.click(screen.getByRole('button', { name: 'Delete camera-tracking data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete camera-tracking data' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/was deleted\./)).toBeNull();
    unmount();
  }
});

test('report view explains why a session ended early', () => {
  render(<ReportViewForTest />);
  expect(screen.getByTestId('ft-end-reason')).toHaveTextContent(/tracking period for the lecture closed/);
});

test('student report shows saved watch percentage from the matching lecture, not camera time', async () => {
  const makeClient = () => ({ myReports: async () => ({ ok: true, body: { reports: [report({ lectureId: 'L1', estimableSharePercent: 75 })] } }) });
  const makeProgressClient = () => ({ myProgress: async () => ({ ok: true, body: { items: [{ lectureId: 'L2', percent: 99 }, { lectureId: 'L1', percent: 64, watchedSeconds: 120 }] } }) });
  render(<MemoryRouter><AttentionReports makeClient={makeClient} makeProgressClient={makeProgressClient} /></MemoryRouter>);
  expect(await screen.findByText('64% watched')).toBeInTheDocument();
  expect(screen.queryByText('99% watched')).toBeNull();
  expect(screen.getByText('75%')).toBeInTheDocument();
});