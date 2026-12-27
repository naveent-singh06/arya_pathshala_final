import React from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import FaceTrackerPanel from '../FaceTrackerPanel';
import { createCameraAdapter, cameraFeatureEnabled } from '../cameraAdapter';
import { createTrackingSession, SAMPLE_MS } from '../trackingSession';
import { createEngagementClient } from '../engagementClient';
import { createVisionEngine, MODEL } from '../visionEngine';
import { createPlaybackBus } from '../../playbackBus';

jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({}) }));

// Phase 1 safety net. Everything below uses a MOCKED camera: a fake MediaStream, fake tracks and a fake
// navigator.mediaDevices. The real cameraAdapter, trackingSession and engagementClient run on top of it, so these tests show
// what the real code does with a camera. No real device is opened and no real picture ever exists in these tests.

const ROOT = path.resolve(__dirname, '../../../..');
const lecture = { id: 'L1', title: 'Lecture' };
const FACING = { faceCount: 1, yaw: 0, pitch: 0, faceSize: 0.4, brightness: 120, inFrame: true };
const eligible = { ok: true, status: 200, body: { ok: true, eligible: true, reasons: [], monitoring: { allowed: true }, consent: { status: 'current', ageVerified: true, guardianStatus: 'not_required' }, courseId: 'c1' } };
const notEligible = (reason) => ({ ok: true, status: 200, body: { ok: true, eligible: false, reasons: [reason], monitoring: { allowed: true }, consent: { status: 'none' }, courseId: 'c1' } });

function makeTrack() {
  const t = { kind: 'video', readyState: 'live', onended: null };
  t.stop = jest.fn(() => { t.readyState = 'ended'; });
  return t;
}
function makeStream() {
  const tracks = [makeTrack(), makeTrack()];
  return { tracks, getTracks: () => tracks, getVideoTracks: () => tracks };
}

const forbidden = {}; // browser APIs that could capture or keep pictures; none may ever be called
let mediaDevices;
let streams;
let fetchCalls;
let sessions;
let revokeOrder;
let originals;

function setup({ gumError } = {}) {
  streams = [];
  fetchCalls = [];
  sessions = [];
  mediaDevices = {
    getUserMedia: jest.fn(async () => {
      if (gumError) { const e = new Error('mock'); e.name = gumError; throw e; }
      const s = makeStream();
      streams.push(s);
      return s;
    }),
  };
  const fetchImpl = jest.fn(async (url, init) => {
    const body = JSON.parse(init.body);
    fetchCalls.push({ url, body, keepalive: !!init.keepalive });
    const out = body.action === 'start' ? { sessionId: 's'.repeat(32) } : body.action === 'end' ? { report: { lectureId: 'L1', disclaimer: 'Estimates only.', trackedSeconds: 10, interruptions: 0, interruptedSeconds: 0, pausedSeconds: 0, percentBasis: 'x', facePresent: { seconds: 10, percent: 100 }, faceAbsent: { seconds: 0, percent: 0 }, screenFacing: { seconds: 10, percent: 100 }, lookingAway: { seconds: 0, percent: 0 }, unknown: { seconds: 0, percent: 0 } } } : {};
    return { ok: true, status: 200, json: async () => out };
  });
  return fetchImpl;
}

function makeSessionFactory({ fetchImpl, vision, enabled = true }) {
  return (lectureId) => {
    const scheduler = { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} };
    const s = createTrackingSession({
      lectureId,
      client: createEngagementClient({ getToken: () => Promise.resolve('T'), fetchImpl }),
      camera: createCameraAdapter({ mediaDevices, enabled, doc: document }),
      vision: vision || { init: async () => {}, detect: () => FACING, close: () => {} },
      scheduler,
    });
    sessions.push(s);
    return s;
  };
}

function makePanelClient(answer) {
  return () => ({
    eligibility: jest.fn(async () => answer),
    record: jest.fn(),
    revoke: jest.fn(async () => { revokeOrder = { stopsBefore: streams.flatMap((s) => s.tracks).map((t) => t.stop.mock.calls.length) }; return { ok: true, body: {} }; }),
  });
}

function mount({ answer = eligible, fetchImpl, vision, cameraEnabled = true, playbackBus } = {}) {
  return render(
    <FaceTrackerPanel
      lecture={lecture}
      getToken={() => 'T'}
      makeClient={makePanelClient(answer)}
      cameraEnabled={cameraEnabled}
      playbackBus={playbackBus}
      makeSession={makeSessionFactory({ fetchImpl, vision })}
    />,
  );
}
// Lets the promises started by a click finish inside act(), so no state update happens outside it.
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const pressStart = async () => { const b = await screen.findByText('Start camera tracking'); fireEvent.click(b); await settle(); };
const allTracks = () => streams.flatMap((s) => s.tracks);

beforeEach(() => {
  originals = {
    mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
    play: HTMLMediaElement.prototype.play,
    pause: HTMLMediaElement.prototype.pause,
    toDataURL: HTMLCanvasElement.prototype.toDataURL,
    toBlob: HTMLCanvasElement.prototype.toBlob,
    MediaRecorder: global.MediaRecorder,
    ImageCapture: global.ImageCapture,
    sendBeacon: navigator.sendBeacon,
  };
  HTMLMediaElement.prototype.play = jest.fn(async () => {});
  HTMLMediaElement.prototype.pause = jest.fn();
  forbidden.toDataURL = jest.fn(() => 'data:image/png;base64,AAAA');
  forbidden.toBlob = jest.fn();
  forbidden.MediaRecorder = jest.fn();
  forbidden.ImageCapture = jest.fn();
  forbidden.sendBeacon = jest.fn(() => true);
  HTMLCanvasElement.prototype.toDataURL = forbidden.toDataURL;
  HTMLCanvasElement.prototype.toBlob = forbidden.toBlob;
  global.MediaRecorder = forbidden.MediaRecorder;
  global.ImageCapture = forbidden.ImageCapture;
  navigator.sendBeacon = forbidden.sendBeacon;
  revokeOrder = null;
});
afterEach(() => {
  if (originals.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', originals.mediaDevices); else delete navigator.mediaDevices;
  HTMLMediaElement.prototype.play = originals.play;
  HTMLMediaElement.prototype.pause = originals.pause;
  HTMLCanvasElement.prototype.toDataURL = originals.toDataURL;
  HTMLCanvasElement.prototype.toBlob = originals.toBlob;
  global.MediaRecorder = originals.MediaRecorder;
  global.ImageCapture = originals.ImageCapture;
  navigator.sendBeacon = originals.sendBeacon;
});

const noCaptureApiUsed = () => {
  expect(forbidden.toDataURL).not.toHaveBeenCalled();
  expect(forbidden.toBlob).not.toHaveBeenCalled();
  expect(forbidden.MediaRecorder).not.toHaveBeenCalled();
  expect(forbidden.ImageCapture).not.toHaveBeenCalled();
  expect(forbidden.sendBeacon).not.toHaveBeenCalled();
};

describe('camera is OFF by default and no real device is used', () => {
  test('the shipped configuration keeps every camera switch off', () => {
    expect(cameraFeatureEnabled({})).toBe(false);
    expect(cameraFeatureEnabled({ REACT_APP_FACE_TRACKER_CAMERA: '' })).toBe(false);
    expect(cameraFeatureEnabled({ REACT_APP_FACE_TRACKER_CAMERA: 'yes' })).toBe(false);
    expect(cameraFeatureEnabled(process.env)).toBe(false); // this test run itself has the flag unset
    const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    expect(example).toMatch(/^REACT_APP_FACE_TRACKER_CAMERA=\s*$/m);
    expect(example).not.toMatch(/^FACE_TRACKER_ENGAGEMENT_ENABLED=\s*\S/m);
    expect(MODEL.sha256).toBeNull(); // no vision model is approved
    expect(fs.readFileSync(path.join(ROOT, 'api/_lib/lectureSession.js'), 'utf8')).toMatch(/const CONSENT_WORKFLOW_VERIFIED = false;/);
    expect(fs.readFileSync(path.join(ROOT, 'api/_lib/consent.js'), 'utf8')).toMatch(/const MINORS_TRACKING_PERMITTED = false;/);
  });

  test('building the adapter, client and session never opens the camera, even with the flag on', () => {
    setup();
    Object.defineProperty(navigator, 'mediaDevices', { value: mediaDevices, configurable: true });
    const adapter = createCameraAdapter({ mediaDevices, enabled: true, doc: document });
    makeSessionFactory({ fetchImpl: setup() })('L1');
    expect(adapter.isActive()).toBe(false);
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(allTracks()).toHaveLength(0);
  });

  test('with the flag off the adapter refuses and the panel has no start button; the mocked device is never asked', async () => {
    const fetchImpl = setup();
    const adapter = createCameraAdapter({ mediaDevices, enabled: false, doc: document });
    expect(adapter.available).toBe(false);
    await expect(adapter.start()).rejects.toThrow('feature_disabled');
    mount({ fetchImpl, cameraEnabled: false });
    await screen.findByTestId('ft-panel');
    await waitFor(() => expect(screen.queryByText('Checking…')).toBeNull());
    expect(screen.queryByText('Start camera tracking')).toBeNull();
    expect(screen.getByTestId('ft-camera-off')).toBeInTheDocument();
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(fetchCalls).toHaveLength(0);
  });

  test('the mocked device is the only device in these tests: the jsdom page has no real camera API', () => {
    setup();
    expect(navigator.mediaDevices).toBeUndefined(); // jsdom has none, so a real prompt is impossible here
  });
});

describe('explicit user interaction is required', () => {
  test('an eligible, consenting student still gets no camera until the button is pressed, then video only', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl });
    const btn = await screen.findByText('Start camera tracking');
    await act(async () => { await Promise.resolve(); });
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(fetchCalls.filter((c) => c.body.action === 'start')).toHaveLength(0);
    fireEvent.click(btn);
    await settle();
    await waitFor(() => expect(screen.getByTestId('ft-camera-on')).toHaveTextContent('Camera is ON'));
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    const constraints = mediaDevices.getUserMedia.mock.calls[0][0];
    expect(constraints.audio).toBe(false);
    expect(constraints.video).toBeTruthy();
  });

  test('a paused or stopped session never reopens the camera by itself', async () => {
    const fetchImpl = setup();
    const bus = createPlaybackBus();
    mount({ fetchImpl, playbackBus: bus });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    fireEvent.click(screen.getByText('Stop tracking'));
    await settle();
    expect(screen.getByTestId('ft-camera-off')).toBeInTheDocument();
    await act(async () => { bus.emit('playing'); await new Promise((r) => setTimeout(r, 20)); });
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1); // only the one the student asked for
  });
});

describe('camera tracks stop correctly', () => {
  test('Stop tracking releases every track at once and the camera-ON sign goes away', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    expect(allTracks().length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Stop tracking'));
    await settle();
    allTracks().forEach((t) => expect(t.stop).toHaveBeenCalled());
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
    expect(screen.getByTestId('ft-camera-off')).toBeInTheDocument();
    expect(screen.getByText(/nothing is using your camera/i)).toBeInTheDocument();
  });

  test('leaving the lecture (unmount) releases every track', async () => {
    const fetchImpl = setup();
    const view = mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    view.unmount();
    allTracks().forEach((t) => expect(t.stop).toHaveBeenCalled());
  });

  test('closing the browser tab (pagehide) releases every track and sends the end request with keepalive', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    allTracks().forEach((t) => expect(t.stop).toHaveBeenCalled());
    const end = fetchCalls.find((c) => c.body.action === 'end');
    expect(end).toBeTruthy();
    expect(end.keepalive).toBe(true);
  });

  test('the lecture ending releases every track', async () => {
    const fetchImpl = setup();
    const bus = createPlaybackBus();
    mount({ fetchImpl, playbackBus: bus });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    await act(async () => { bus.emit('ended'); });
    allTracks().forEach((t) => expect(t.stop).toHaveBeenCalled());
  });
});

describe('consent withdrawal stops the camera', () => {
  test('Withdraw my consent turns the camera off BEFORE the withdrawal is recorded', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    fireEvent.click(screen.getByText('Withdraw my consent'));
    await settle();
    allTracks().forEach((t) => expect(t.stop).toHaveBeenCalled());
    expect(revokeOrder).not.toBeNull();
    revokeOrder.stopsBefore.forEach((n) => expect(n).toBeGreaterThan(0)); // every track was already stopped when revoke ran
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
  });

  test('the server refusing a save because consent was withdrawn (403) stops the camera, which is not reopened', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    fetchImpl.mockImplementationOnce(async (url, init) => {
      fetchCalls.push({ url, body: JSON.parse(init.body), keepalive: false });
      return { ok: false, status: 403, json: async () => ({ code: 'tracking_revoked' }) };
    });
    await act(async () => { await sessions[0].save(); });
    allTracks().forEach((t) => expect(t.stop).toHaveBeenCalled());
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe('camera errors are handled', () => {
  test.each([
    ['NotAllowedError', /blocked the camera/i],
    ['NotFoundError', /No camera was found/i],
    ['NotReadableError', /used by another app/i],
    ['SomethingOdd', /not available right now/i],
  ])('%s shows a plain message, leaves no open track and tracks nothing', async (name, message) => {
    const fetchImpl = setup({ gumError: name });
    mount({ fetchImpl });
    await pressStart();
    await waitFor(() => expect(screen.getByTestId('ft-camera-problem')).toHaveTextContent(message));
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
    expect(allTracks()).toHaveLength(0);
    expect(fetchCalls.some((c) => c.body.action === 'save')).toBe(false);
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1); // no automatic retry
  });

  test('a browser with no camera API (unsupported) says so and opens nothing', async () => {
    const fetchImpl = setup();
    mediaDevices = undefined;
    render(
      <FaceTrackerPanel
        lecture={lecture}
        getToken={() => 'T'}
        makeClient={makePanelClient(eligible)}
        cameraEnabled
        makeSession={() => createTrackingSession({
          lectureId: 'L1',
          client: createEngagementClient({ getToken: () => Promise.resolve('T'), fetchImpl }),
          camera: createCameraAdapter({ mediaDevices: undefined, enabled: true, doc: document }),
          vision: { init: async () => {}, detect: () => FACING, close: () => {} },
        })}
      />,
    );
    await pressStart();
    await waitFor(() => expect(screen.getByTestId('ft-camera-problem')).toHaveTextContent(/cannot give access to a camera/i));
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
  });

  test('the camera being unplugged mid-lecture shows "stopped", and it is NOT reopened until the student presses Restart camera', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    await act(async () => { streams[0].tracks.forEach((t) => { t.readyState = 'ended'; if (t.onended) t.onended(); }); });
    await screen.findByText('Restart camera');
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe('no raw images or video are uploaded or stored', () => {
  test('a whole session sends only numbers, and no capture, recording or storage API is used', async () => {
    const fetchImpl = setup();
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    const view = mount({ fetchImpl });
    await pressStart();
    await screen.findByTestId('ft-camera-on');
    sessions[0].setPlaying(true);
    await act(async () => { for (let i = 0; i < 20; i += 1) sessions[0].sampleOnce(); await sessions[0].save(); });
    const pageWhileOn = document.body.innerHTML; // looked at while the camera is ON, not only after everything is closed
    fireEvent.click(screen.getByText('Stop tracking'));
    await settle();
    view.unmount();

    noCaptureApiUsed();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
    expect(pageWhileOn).not.toMatch(/<(video|canvas|img)\b/i); // no video, canvas or picture element is ever put on the page
    expect(document.body.innerHTML).not.toMatch(/<(video|canvas|img)\b/i);

    expect(fetchCalls.length).toBeGreaterThan(0);
    const actions = new Set(fetchCalls.map((c) => c.body.action));
    expect([...actions].every((a) => ['start', 'save', 'end'].includes(a))).toBe(true);
    // An allow-list: any new field (an image, a landmark list, a template...) would have to be added here on purpose.
    const ALLOWED_KEYS = new Set(['action', 'lectureId', 'sessionId', 'reason', 'engagement', 'counters', 'intervals', 's', 'e', 'facingMs', 'awayMs', 'noFaceMs', 'lowConfidenceMs', 'multiFaceMs', 'pausedMs', 'interruptedMs', 'interruptions']);
    const problems = [];
    const walk = (v, where) => {
      if (v === null || typeof v === 'number' || typeof v === 'boolean') return;
      if (typeof v === 'string') {
        if (v.length > 64) problems.push(`${where}: string longer than 64 characters`);
        if (/^(data|blob):/i.test(v)) problems.push(`${where}: data/blob URL`);
        return;
      }
      if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${where}[${i}]`)); return; }
      Object.keys(v).forEach((k) => {
        if (!ALLOWED_KEYS.has(k)) problems.push(`${where}.${k}: field is not in the allow-list`);
        walk(v[k], `${where}.${k}`);
      });
    };
    fetchCalls.forEach((c) => walk(c.body, c.body.action));
    expect(problems).toEqual([]);
  });
});

describe('existing privacy and authorization gates still hold', () => {
  test.each([
    'not_entitled', 'no_consent', 'consent_revoked', 'consent_outdated', 'age_not_verified',
    'guardian_not_verified', 'minor_tracking_not_permitted', 'workflow_unavailable', 'monitoring_off', 'window_closed',
  ])('server says not eligible (%s): no start button, no server session, no camera prompt', async (reason) => {
    const fetchImpl = setup();
    mount({ fetchImpl, answer: notEligible(reason) });
    await screen.findByTestId('ft-panel');
    await waitFor(() => expect(screen.queryByText('Checking…')).toBeNull());
    expect(screen.queryByText('Start camera tracking')).toBeNull();
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(fetchCalls).toHaveLength(0);
  });

  test('a student under 18 without a verified guardian is shown the guardian reason and cannot start', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl, answer: notEligible('guardian_not_verified') });
    await waitFor(() => expect(screen.getAllByText(/parent or guardian has not agreed/i).length).toBeGreaterThan(0));
    expect(screen.queryByText('Start camera tracking')).toBeNull();
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  test('if the server refuses the session after the button, the camera is never requested', async () => {
    const fetchImpl = setup();
    fetchImpl.mockImplementation(async (url, init) => {
      fetchCalls.push({ url, body: JSON.parse(init.body), keepalive: false });
      return { ok: false, status: 403, json: async () => ({ code: 'not_eligible', reasons: ['not_entitled'] }) };
    });
    mount({ fetchImpl });
    await pressStart();
    await waitFor(() => expect(fetchCalls.some((c) => c.body.action === 'start')).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ft-camera-on')).toBeNull();
  });

  test('the real vision engine refuses while no model is approved, so the camera is never requested and the server session is closed', async () => {
    const fetchImpl = setup();
    mount({ fetchImpl, vision: createVisionEngine() });
    await pressStart();
    await waitFor(() => expect(screen.getByTestId('ft-camera-problem')).toHaveTextContent(/not available yet/i));
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(allTracks()).toHaveLength(0);
    expect(fetchCalls.map((c) => c.body.action)).toEqual(['start', 'end']);
    noCaptureApiUsed();
  });

  test('building a tracking session touches no capture, recording or beacon API (the real canvas brightness code of the vision engine is NOT exercised here)', () => {
    const fetchImpl = setup();
    const s = makeSessionFactory({ fetchImpl })('L1');
    expect(typeof s.sampleOnce).toBe('function');
    expect(SAMPLE_MS).toBeGreaterThan(0);
    noCaptureApiUsed();
  });
});
