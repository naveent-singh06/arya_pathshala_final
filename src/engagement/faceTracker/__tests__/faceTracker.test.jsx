import React from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import FaceTrackerPanel from '../FaceTrackerPanel';
import { createTracker, nullCameraAdapter } from '../trackerController';
import { createConsentClient } from '../consentClient';
import { POLICY_VERSION } from '../consentText';

const lecture = { id: 'L1', title: 'Lecture' };
const clientWith = (answers) => () => ({
  eligibility: jest.fn(() => Promise.resolve(answers.eligibility)),
  record: jest.fn(() => Promise.resolve(answers.record || { ok: true, body: {} })),
  revoke: jest.fn(() => Promise.resolve(answers.revoke || { ok: true, body: {} })),
});
const ok = (body) => ({ ok: true, status: 200, body });
const offAnswer = (over = {}) => ok({ ok: true, eligible: false, reasons: ['workflow_unavailable', 'age_not_verified'], monitoring: { allowed: true }, consent: { status: 'none' }, courseId: 'c1', ...over });

test('privacy by construction: the camera API only in cameraAdapter.js, the face library only in visionEngine.js, and no way to export a frame', () => {
  const dir = path.join(__dirname, '..');
  const files = fs.readdirSync(dir).filter((f) => /\.(js|jsx)$/.test(f));
  expect(files.length).toBeGreaterThan(8);
  const strip = (f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const f of files) {
    const code = strip(f);
    if (f !== 'cameraAdapter.js') expect(`${f}: ${code}`).not.toMatch(/getUserMedia|mediaDevices\.|navigator\.permissions/i);
    if (f !== 'visionEngine.js') expect(`${f}: ${code}`).not.toMatch(/FaceLandmarker|FilesetResolver|face-api|FaceDetector/i);
    // nothing can turn a frame into data that could be saved or sent
    expect(`${f}: ${code}`).not.toMatch(/toDataURL|toBlob|MediaRecorder|ImageCapture|captureStream|createImageBitmap|sendBeacon|XMLHttpRequest|WebSocket|indexedDB|localStorage|sessionStorage/);
    // only the three client files talk to the network, and only to our own API
    if (!['engagementClient.js', 'consentClient.js', 'visionEngine.js'].includes(f)) expect(`${f}: ${code}`).not.toMatch(/\bfetch\(/);
  }
  expect(strip('cameraAdapter.js')).toMatch(/getUserMedia/);
  expect(strip('cameraAdapter.js')).toMatch(/audio: false/); // never the microphone
});

test('the default adapter can never start, and the tracker stays off for anything but eligible === true', async () => {
  await expect(nullCameraAdapter.start()).rejects.toThrow();
  const t = createTracker();
  expect(await t.start(undefined)).toBe(false);
  expect(await t.start({ eligible: 'yes' })).toBe(false);
  expect(await t.start({ eligible: false, reasons: ['no_consent'] })).toBe(false);
  expect(t.get()).toEqual({ state: 'off', reason: 'no_consent' });
  // even a (wrong) "eligible" answer cannot start anything without a real adapter
  expect(await t.start({ eligible: true })).toBe(false);
  expect(t.get().state).toBe('off');
});

test('a working adapter starts only when eligible, and stop() releases it', async () => {
  const adapter = { available: true, start: jest.fn(() => Promise.resolve()), stop: jest.fn() };
  const t = createTracker({ adapter });
  await t.start({ eligible: false, reasons: ['consent_revoked'] });
  expect(adapter.start).not.toHaveBeenCalled();
  await t.start({ eligible: true });
  expect(t.get().state).toBe('active');
  t.stop();
  expect(adapter.stop).toHaveBeenCalled();
  expect(t.get().state).toBe('stopped');
  const failing = createTracker({ adapter: { available: true, start: () => Promise.reject(new Error('x')), stop() {} } });
  expect(await failing.start({ eligible: true })).toBe(false);
  expect(failing.get().state).toBe('off');
});

test('panel shows honest status: camera not in use, permission not requested, tracking off with the reason', async () => {
  render(<FaceTrackerPanel cameraEnabled lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={clientWith({ eligibility: offAnswer() })} />);
  await waitFor(() => expect(screen.getByText(/safeguards needed for camera tracking are not ready/i)).toBeInTheDocument());
  expect(screen.getByText('Not in use')).toBeInTheDocument();
  expect(screen.getByText('Not requested')).toBeInTheDocument();
  expect(screen.getByTestId('ft-draft-label')).toHaveTextContent(/DRAFT – PENDING LEGAL REVIEW/);
  expect(screen.getByText(/does NOT use your camera/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /stop tracking/i })).toBeInTheDocument();
  expect(screen.queryByText(/save my choice/i)).toBeNull(); // consent form hidden by default
});

test('Stop tracking confirms that nothing is using the camera', async () => {
  render(<FaceTrackerPanel lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={clientWith({ eligibility: offAnswer() })} />);
  await waitFor(() => screen.getByRole('button', { name: /stop tracking/i }));
  fireEvent.click(screen.getByRole('button', { name: /stop tracking/i }));
  expect(screen.getByText(/nothing is using your camera/i)).toBeInTheDocument();
  expect(screen.getByText(/Stopped by you/)).toBeInTheDocument();
});

test('server failure or unreachable server means tracking OFF with a clear message', async () => {
  render(<FaceTrackerPanel cameraEnabled lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={clientWith({ eligibility: { ok: false, status: 0, body: {} } })} />);
  await waitFor(() => expect(screen.getByText(/could not be checked, so tracking stays off/i)).toBeInTheDocument());
});

test('a free / not-available lecture shows only a quiet line (no controls, no consent form)', async () => {
  render(<FaceTrackerPanel showConsentForm lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={clientWith({ eligibility: ok({ ok: true, eligible: false, reasons: ['not_available'], consent: { status: 'none' } }) })} />);
  await waitFor(() => expect(screen.getByTestId('ft-unavailable')).toBeInTheDocument());
  expect(screen.queryByRole('button')).toBeNull();
});

test('consent form (when enabled): needs an age band and the tick; minors are told the tick is not enough; withdraw works', async () => {
  const makeClient = clientWith({ eligibility: offAnswer() });
  let made;
  const spy = (a) => (made = makeClient(a));
  render(<FaceTrackerPanel showConsentForm lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={spy} />);
  await waitFor(() => screen.getByText(/save my choice/i));
  expect(screen.getAllByText(/parent or guardian must also agree/i).length).toBeGreaterThan(0);
  const save = screen.getByRole('button', { name: /save my choice/i });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/your age/i), { target: { value: '13to17' } });
  fireEvent.click(screen.getByLabelText(/i have read/i));
  expect(save).not.toBeDisabled();
  fireEvent.click(save);
  await waitFor(() => expect(made.record).toHaveBeenCalledWith({ lectureId: 'L1', ageBand: '13to17', policyVersion: POLICY_VERSION }));
});

test('withdraw button appears only when consent exists and calls revoke with the course id', async () => {
  let made;
  const mk = clientWith({ eligibility: offAnswer({ consent: { status: 'pending_guardian' }, reasons: ['guardian_not_verified'] }) });
  render(<FaceTrackerPanel lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={(a) => (made = mk(a))} />);
  fireEvent.click(await screen.findByRole('button', { name: /withdraw my consent/i }));
  await waitFor(() => expect(made.revoke).toHaveBeenCalledWith('c1'));
});

test('consent client: sends the token, never a uid, and never throws', async () => {
  const calls = [];
  const fetchImpl = jest.fn((url, init) => { calls.push({ url, init }); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) }); });
  const c = createConsentClient({ getToken: () => Promise.resolve('tok'), fetchImpl });
  await c.eligibility('L1');
  await c.record({ lectureId: 'L1', ageBand: '18plus', policyVersion: POLICY_VERSION });
  await c.revoke('c1');
  expect(calls.map((x) => JSON.parse(x.init.body).action)).toEqual(['eligibility', 'record', 'revoke']);
  expect(calls[0].init.headers.Authorization).toBe('Bearer tok');
  expect(calls.every((x) => JSON.parse(x.init.body).uid === undefined)).toBe(true);
  const none = createConsentClient({ getToken: () => Promise.resolve(null), fetchImpl });
  expect((await none.eligibility('L1')).ok).toBe(false);
  const boom = createConsentClient({ getToken: () => Promise.resolve('t'), fetchImpl: () => Promise.reject(new Error('net')) });
  expect((await boom.eligibility('L1')).ok).toBe(false);
});

test('panel shows age and guardian verification honestly, and never as verified unless the server says so', async () => {
  render(<FaceTrackerPanel cameraEnabled lecture={lecture} getToken={() => Promise.resolve('t')} makeClient={clientWith({ eligibility: offAnswer({ reasons: ['guardian_not_verified', 'minor_tracking_not_permitted'], consent: { status: 'pending_guardian', ageBand: '13to17', ageVerified: false, guardianStatus: 'pending' } }) })} />);
  expect(await screen.findByText('Stated by you, not verified')).toBeInTheDocument();
  expect(screen.getByText('Waiting for verification')).toBeInTheDocument();
  expect(screen.getByText(/A parent or guardian has not agreed/i)).toBeInTheDocument(); // every applicable reason is shown (see panelReasons.test.jsx)
  expect(screen.queryByText('Verified')).toBeNull();
});
