import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import TrackedPlayer from '../../TrackedPlayer';
import FaceTrackerPanel from '../FaceTrackerPanel';
import { createCameraAdapter } from '../cameraAdapter';
import { createTrackingSession } from '../trackingSession';
import { createWatchTimer } from '../../watchTimer';

jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({}) }));

// Requirement: ordinary lecture playback and watch-progress tracking never depend on camera consent or camera permission.
// The video player and the camera panel are separate; the camera being refused, blocked or withdrawn must not touch the player.
// Mocked camera and fake player only.

const lecture = { id: 'L1', title: 'Lecture One', youtubeVideoId: 'dQw4w9WgXcQ' };
const notConsented = { ok: true, status: 200, body: { ok: true, eligible: false, reasons: ['no_consent'], monitoring: { allowed: true }, consent: { status: 'none' }, courseId: 'c1' } };
const eligible = { ok: true, status: 200, body: { ok: true, eligible: true, reasons: [], monitoring: { allowed: true }, consent: { status: 'current', ageVerified: true, guardianStatus: 'not_required' }, courseId: 'c1' } };

function both({ answer, gumError }) {
  const getUserMedia = jest.fn(async () => { const e = new Error('mock'); e.name = gumError; throw e; });
  class FakePlayer { constructor(target, opts) { FakePlayer.last = this; this.opts = opts; } getCurrentTime() { return 0; } destroy() {} }
  const controller = { start: jest.fn(() => Promise.resolve('active')), save: jest.fn(() => Promise.resolve(true)), end: jest.fn(() => Promise.resolve(true)), subscribe: () => () => {} };
  const player = { getToken: () => Promise.resolve('t'), loadApi: () => Promise.resolve({ Player: FakePlayer }), makeController: () => controller, makeTimer: createWatchTimer, now: () => 0 };
  const makeSession = (lectureId) => createTrackingSession({
    lectureId,
    client: { start: async () => ({ ok: true, status: 200, body: { sessionId: 's'.repeat(32) } }), save: async () => ({ ok: true, status: 200, body: {} }), end: async () => ({ ok: true, status: 200, body: {} }) },
    camera: createCameraAdapter({ mediaDevices: { getUserMedia }, enabled: true, doc: document }),
    vision: { init: async () => {}, detect: () => ({ faceCount: 1, yaw: 0, pitch: 0, faceSize: 0.4, brightness: 120, inFrame: true }), close: () => {} },
    scheduler: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} },
  });
  const view = render(
    <>
      <TrackedPlayer lecture={lecture} {...player} />
      <FaceTrackerPanel lecture={lecture} getToken={() => 't'} makeClient={() => ({ eligibility: async () => answer, record: jest.fn(), revoke: jest.fn(async () => ({ ok: true, body: {} })) })} cameraEnabled makeSession={makeSession} />
    </>,
  );
  return { getUserMedia, controller, FakePlayer, view };
}

test('no camera consent: the lecture still plays and watch progress still starts; the camera is never asked', async () => {
  const h = both({ answer: notConsented, gumError: 'NotAllowedError' });
  await screen.findByTestId('ft-panel');
  await act(async () => { await Promise.resolve(); });
  expect(h.FakePlayer.last).toBeTruthy(); // the video player was created
  act(() => { h.FakePlayer.last.opts.events.onReady(); });
  expect(h.controller.start).toHaveBeenCalledTimes(1); // progress tracking does not wait for camera consent
  expect(screen.queryByText('Start camera tracking')).toBeNull();
  expect(h.getUserMedia).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Lecture One')).toBeInTheDocument();
});

test('camera permission denied: the panel reports it, and the video player and its session carry on untouched', async () => {
  const h = both({ answer: eligible, gumError: 'NotAllowedError' });
  await screen.findByText('Start camera tracking');
  await act(async () => { await Promise.resolve(); });
  act(() => { h.FakePlayer.last.opts.events.onReady(); });
  fireEvent.click(screen.getByText('Start camera tracking'));
  await screen.findByTestId('ft-camera-problem');
  expect(h.getUserMedia).toHaveBeenCalledTimes(1);
  expect(h.controller.start).toHaveBeenCalledTimes(1);
  expect(h.controller.end).not.toHaveBeenCalled(); // the lecture session was not ended by the camera failure
  expect(screen.getByLabelText('Lecture One')).toBeInTheDocument();
});

test('withdrawing camera consent does not end the lecture session', async () => {
  const h = both({ answer: eligible, gumError: 'NotAllowedError' });
  await screen.findByText('Withdraw my consent');
  await act(async () => { await Promise.resolve(); });
  act(() => { h.FakePlayer.last.opts.events.onReady(); });
  fireEvent.click(screen.getByText('Withdraw my consent'));
  await act(async () => { await Promise.resolve(); });
  expect(h.controller.end).not.toHaveBeenCalled();
  expect(h.controller.start).toHaveBeenCalledTimes(1);
});
