import React from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import FaceTrackerPanel from '../FaceTrackerPanel';
import { createTrackingSession } from '../trackingSession';
import { createPlaybackBus } from '../../playbackBus';

jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({}) }));

const lecture = { id: 'L1', title: 'Lecture' };
const eligible = { ok: true, status: 200, body: { ok: true, eligible: true, reasons: [], monitoring: { allowed: true }, consent: { status: 'current', ageVerified: true, guardianStatus: 'not_required' }, courseId: 'c1' } };
const blocked = { ok: true, status: 200, body: { ok: true, eligible: false, reasons: ['guardian_not_verified'], monitoring: { allowed: true }, consent: { status: 'none' }, courseId: 'c1' } };
const makeClient = (answer) => () => ({ eligibility: jest.fn(async () => answer), record: jest.fn(), revoke: jest.fn(async () => ({ ok: true, body: {} })) });

function fakes(over = {}) {
  let on = false;
  const server = {
    start: jest.fn(async () => ({ ok: true, status: 200, body: { sessionId: 's'.repeat(32) } })),
    save: jest.fn(async () => ({ ok: true, status: 200, body: {} })),
    end: jest.fn(async () => ({ ok: true, status: 200, body: { report: { lectureId: 'L1', disclaimer: 'Estimates only.', trackedSeconds: 60, interruptions: 0, interruptedSeconds: 0, pausedSeconds: 0, percentBasis: 'x', facePresent: { seconds: 60, percent: 100 }, faceAbsent: { seconds: 0, percent: 0 }, screenFacing: { seconds: 50, percent: 83.3 }, lookingAway: { seconds: 10, percent: 16.7 }, unknown: { seconds: 0, percent: 0 } } } })),
  };
  const camera = {
    start: jest.fn(async () => { if (over.cameraError) throw new Error(over.cameraError); on = true; }),
    stop: jest.fn(() => { on = false; }),
    video: () => ({}), isActive: () => on, onInterrupted() {},
  };
  const vision = { init: jest.fn(async () => {}), detect: () => ({ faceCount: 1, yaw: 0, pitch: 0, faceSize: 0.4, brightness: 120, inFrame: true }), close: jest.fn() };
  const bus = createPlaybackBus();
  const make = () => createTrackingSession({ lectureId: 'L1', client: server, camera, vision });
  return { server, camera, vision, bus, make, isOn: () => on };
}
async function start() { const b = await screen.findByText('Start camera tracking'); await act(async () => { fireEvent.click(b); }); }
const mount = (f, answer = eligible, extra = {}) => render(<FaceTrackerPanel lecture={lecture} getToken={() => 'T'} makeClient={makeClient(answer)} cameraEnabled makeSession={f.make} playbackBus={f.bus} {...extra} />);

test('flag off: no start button even when the server says eligible, and the camera is never touched', async () => {
  const f = fakes();
  mount(f, eligible, { cameraEnabled: false });
  await screen.findByTestId('ft-panel');
  await waitFor(() => expect(screen.queryByText('Checking…')).toBeNull());
  expect(screen.queryByText('Start camera tracking')).toBeNull();
  expect(screen.getByTestId('ft-camera-off')).toBeInTheDocument();
  expect(f.camera.start).not.toHaveBeenCalled();
});

test('server not eligible: no start button and no camera prompt', async () => {
  const f = fakes();
  mount(f, blocked);
  await waitFor(() => expect(screen.queryByText('Checking…')).toBeNull());
  expect(screen.queryByText('Start camera tracking')).toBeNull();
  expect(f.camera.start).not.toHaveBeenCalled();
  expect(f.server.start).not.toHaveBeenCalled();
});

test('nothing starts until the student presses the button; then the camera-on indicator and live status appear below the player', async () => {
  const f = fakes();
  mount(f);
  const btn = await screen.findByText('Start camera tracking');
  expect(f.camera.start).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(btn); });
  await waitFor(() => expect(screen.getByTestId('ft-camera-on')).toBeInTheDocument());
  expect(screen.getByTestId('ft-live')).toHaveTextContent(/Approximate attention estimate/);
  expect(screen.getByTestId('ft-live')).toHaveTextContent(/does not prove that you are paying attention or learning/i);
  expect(screen.getByText('Pause tracking')).toBeInTheDocument();
});

test('pause releases the camera; resume brings it back; stop shows the estimate report and the camera is off', async () => {
  const f = fakes();
  mount(f);
  await start();
  await screen.findByTestId('ft-camera-on');
  act(() => fireEvent.click(screen.getByText('Pause tracking')));
  expect(f.isOn()).toBe(false);
  expect(screen.getByTestId('ft-camera-off')).toBeInTheDocument();
  await act(async () => { fireEvent.click(screen.getByText('Resume tracking')); });
  expect(f.isOn()).toBe(true);
  await act(async () => { fireEvent.click(screen.getByText('Stop tracking')); });
  expect(f.isOn()).toBe(false);
  expect(await screen.findByText('Report for this lecture')).toBeInTheDocument();
  expect(screen.getAllByText(/Estimates only/).length).toBeGreaterThan(0);
  expect(f.server.end.mock.calls[0][2]).toBe('student_stopped');
});

test('the lecture ending stops the camera', async () => {
  const f = fakes();
  mount(f);
  await start();
  await screen.findByTestId('ft-camera-on');
  await act(async () => { f.bus.emit('ended'); });
  expect(f.isOn()).toBe(false);
  expect(f.server.end.mock.calls[0][2]).toBe('lecture_ended');
});

test('leaving the page (unmount) stops the camera', async () => {
  const f = fakes();
  const { unmount } = mount(f);
  await start();
  await screen.findByTestId('ft-camera-on');
  unmount();
  expect(f.isOn()).toBe(false);
  expect(f.server.end).toHaveBeenCalled();
});

test('withdrawing consent switches the camera off first', async () => {
  const f = fakes();
  const order = [];
  const realStop = f.camera.stop.getMockImplementation();
  f.camera.stop.mockImplementation(() => { order.push('camera.stop'); realStop(); });
  const client = () => ({ eligibility: jest.fn(async () => eligible), record: jest.fn(), revoke: jest.fn(async () => { order.push('revoke'); return { ok: true, body: {} }; }) });
  render(<FaceTrackerPanel lecture={lecture} getToken={() => 'T'} makeClient={client} cameraEnabled makeSession={f.make} playbackBus={f.bus} />);
  await start();
  await screen.findByTestId('ft-camera-on');
  await act(async () => { fireEvent.click(screen.getByText('Withdraw my consent')); });
  expect(order.indexOf('camera.stop')).toBeGreaterThanOrEqual(0);
  expect(order.indexOf('camera.stop')).toBeLessThan(order.indexOf('revoke'));
  expect(f.isOn()).toBe(false);
});

test.each([['permission_denied', /blocked the camera/], ['no_camera', /No camera was found/], ['camera_busy', /another app/]])('camera error %s is explained and nothing stays on', async (code, text) => {
  const f = fakes({ cameraError: code });
  mount(f);
  await start();
  expect(await screen.findByTestId('ft-camera-problem')).toHaveTextContent(text);
  expect(f.isOn()).toBe(false);
  expect(screen.getByTestId('ft-camera-off')).toBeInTheDocument();
});

test('video playing/paused is passed to the session', async () => {
  const f = fakes();
  mount(f);
  await start();
  await screen.findByTestId('ft-camera-on');
  await act(async () => { f.bus.emit('playing'); f.bus.emit('paused'); });
  expect(f.isOn()).toBe(true); // pausing the VIDEO does not switch the camera off; Pause tracking does
});
