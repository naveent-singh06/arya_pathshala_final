import React from 'react';
import { render, screen, waitFor, within, fireEvent, act } from '@testing-library/react';
import FaceTrackerPanel from '../FaceTrackerPanel';
import { createTrackingSession } from '../trackingSession';
import { REASON_TEXT, visibleReasons } from '../consentText';

// Display-only tests: the panel tells the truth about WHY tracking is off. Eligibility itself is decided by the server and is not touched here.
// Fake client, fake camera, fake model, no network, no real camera.

jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({}) }));

const lecture = { id: 'L1', title: 'Lecture' };
const answer = (over = {}) => ({ ok: true, status: 200, body: { ok: true, eligible: false, reasons: [], monitoring: { allowed: true }, consent: { status: 'none' }, courseId: 'c1', ...over } });
const makeClient = (a) => () => ({ eligibility: jest.fn(async () => a), record: jest.fn(), revoke: jest.fn(async () => ({ ok: true, body: {} })) });
const GENERIC = /could not be checked, so tracking stays off/i;

function fakes(startResult) {
  const server = {
    start: jest.fn(async () => startResult),
    save: jest.fn(async () => ({ ok: true, status: 200, body: {} })),
    end: jest.fn(async () => ({ ok: true, status: 200, body: {} })),
  };
  const camera = { start: jest.fn(async () => {}), stop: jest.fn(), video: () => ({}), isActive: () => false, onInterrupted() {} };
  const vision = { init: jest.fn(async () => {}), detect: () => ({}), close: jest.fn() };
  return { server, camera, vision, make: () => createTrackingSession({ lectureId: 'L1', client: server, camera, vision }) };
}
const mount = (a, f, props = {}) => render(<FaceTrackerPanel lecture={lecture} getToken={() => 'T'} makeClient={makeClient(a)} makeSession={f ? f.make : undefined} {...props} />);
const settled = async () => { await screen.findByTestId('ft-panel'); await waitFor(() => expect(screen.queryByText('Checking…')).toBeNull()); };

// The click starts an async session whose state updates land after the click returns, so it is awaited inside act.
const press = async () => {
  const b = await screen.findByText('Start camera tracking');
  // eslint-disable-next-line testing-library/no-unnecessary-act
  await act(async () => { fireEvent.click(b); });
};

describe('1. build flag off', () => {
  test('says plainly that it is disabled by the administrator, and shows no entitlement or consent reason as the cause', async () => {
    const f = fakes({ ok: true, status: 200, body: { sessionId: 's'.repeat(32) } });
    mount(answer({ reasons: ['not_entitled', 'no_consent', 'workflow_unavailable'] }), f, { cameraEnabled: false });
    await settled();
    const list = screen.getByTestId('ft-reasons');
    expect(list).toHaveAttribute('data-kind', 'disabled');
    expect(list).toHaveTextContent('Camera tracking is currently disabled by the administrator.');
    expect(screen.queryByText(REASON_TEXT.not_entitled)).toBeNull();
    expect(screen.queryByText(REASON_TEXT.no_consent)).toBeNull();
    expect(screen.queryByText('Start camera tracking')).toBeNull();
    expect(f.camera.start).not.toHaveBeenCalled();
    expect(f.server.start).not.toHaveBeenCalled();
  });
  test('the same message appears even when the server says eligible (the flag is still the first blocker)', async () => {
    mount(answer({ eligible: true }), fakes({ ok: true }), { cameraEnabled: false });
    await settled();
    expect(screen.getByTestId('ft-reasons')).toHaveTextContent(/disabled by the administrator/);
    expect(screen.queryByText('Start camera tracking')).toBeNull();
  });
});

describe('2. every applicable eligibility reason is shown', () => {
  test('several blockers are all listed, once each, in plain words', async () => {
    mount(answer({ reasons: ['not_entitled', 'guardian_not_verified', 'minor_tracking_not_permitted', 'workflow_unavailable'] }), null, { cameraEnabled: true });
    await settled();
    const list = screen.getByTestId('ft-reasons');
    expect(list).toHaveAttribute('data-kind', 'blockers');
    [REASON_TEXT.not_entitled, REASON_TEXT.guardian_not_verified, REASON_TEXT.minor_tracking_not_permitted, REASON_TEXT.workflow_unavailable].forEach((t) => expect(list).toHaveTextContent(t));
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByText(GENERIC)).toBeNull();
    expect(screen.queryByText('Start camera tracking')).toBeNull();
  });
  test('duplicate codes show once, and a reason implied by a stronger one is not shown beside it', () => {
    expect(visibleReasons(['no_consent', 'no_consent', 'workflow_unavailable'])).toEqual(['no_consent', 'workflow_unavailable']);
    expect(visibleReasons(['consent_revoked', 'no_consent', 'consent_expired', 'consent_outdated', 'not_entitled'])).toEqual(['consent_revoked', 'not_entitled']);
    expect(visibleReasons(['consent_outdated', 'consent_expired'])).toEqual(['consent_outdated']);
    expect(visibleReasons(['guardian_expired', 'minor_tracking_not_permitted'])).toEqual(['guardian_expired', 'minor_tracking_not_permitted']);
    expect(visibleReasons(undefined)).toEqual([]);
    expect(visibleReasons([1, null, 'x'])).toEqual(['x']);
  });
  test('an unknown code never shows raw, and no known reason falls back to the "could not be checked" line', async () => {
    mount(answer({ reasons: ['some_future_code'] }), null, { cameraEnabled: true });
    await settled();
    expect(screen.getByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText(/some_future_code/)).toBeNull();
  });
  test('the reason list does not change what the server decided: still no button, no camera', async () => {
    const f = fakes({ ok: true });
    mount(answer({ reasons: ['no_consent'] }), f, { cameraEnabled: true });
    await settled();
    expect(screen.queryByText('Start camera tracking')).toBeNull();
    expect(f.camera.start).not.toHaveBeenCalled();
  });
});

describe('3. what the server (or the tab) said when the student pressed Start', () => {
  const eligible = answer({ eligible: true });

  test.each([
    ['engagement switched off on the server', { code: 'engagement_disabled', reasons: ['workflow_unavailable'] }, 'workflow_unavailable'],
    ['engagement_disabled with no reasons list', { code: 'engagement_disabled' }, 'workflow_unavailable'],
    ['window not set', { code: 'window_not_open', reasons: ['window_not_set'] }, 'window_not_set'],
    ['window closed', { code: 'window_not_open', reasons: ['window_closed'] }, 'window_closed'],
    ['not eligible, with the server reasons', { code: 'not_eligible', reasons: ['guardian_not_verified'] }, 'guardian_not_verified'],
    ['not eligible, no reasons list', { code: 'not_eligible' }, 'workflow_unavailable'],
    ['tracking revoked, with reasons', { code: 'tracking_revoked', reasons: ['consent_revoked'] }, 'consent_revoked'],
    ['tracking revoked, no reasons list', { code: 'tracking_revoked' }, 'consent_revoked'],
    ['tracking not available', { code: 'tracking_not_available', reasons: ['not_available'] }, 'not_available'],
  ])('%s: the specific text is shown, not the generic line, and the camera is never asked', async (_n, body, expectedKey) => {
    const f = fakes({ ok: false, status: 403, body });
    mount(eligible, f, { cameraEnabled: true });
    await press();
    const list = await screen.findByTestId('ft-reasons');
    await waitFor(() => expect(list).toHaveAttribute('data-kind', 'refusal'));
    expect(list).toHaveTextContent(REASON_TEXT[expectedKey]);
    expect(screen.queryByText(GENERIC)).toBeNull();
    expect(f.server.start).toHaveBeenCalledTimes(1);
    expect(f.camera.start).not.toHaveBeenCalled(); // refused before any camera prompt
  });

  test.each(['engagement_disabled', 'not_eligible', 'tracking_revoked', 'camera_disabled', 'tab_hidden', 'window_not_set', 'workflow_unavailable'])('a session that reports "%s" shows its own text', async (reason) => {
    const status = { phase: 'off', reason, live: null, liveLabel: null, sessionId: null, report: null, cameraActive: false };
    const session = { status: () => status, subscribe: () => () => {}, start: jest.fn(async () => false), stop: jest.fn(), setPlaying: jest.fn() };
    mount(eligible, { make: () => session }, { cameraEnabled: true });
    await press();
    await waitFor(() => expect(screen.getByTestId('ft-reasons')).toHaveAttribute('data-kind', 'refusal'));
    expect(screen.getByTestId('ft-reasons')).toHaveTextContent(REASON_TEXT[reason]);
    expect(REASON_TEXT[reason]).toBeTruthy();
    expect(screen.queryByText(GENERIC)).toBeNull();
  });

  test('an unknown refusal reason falls back to the generic line rather than showing a raw code', async () => {
    const status = { phase: 'off', reason: 'brand_new_code', live: null, liveLabel: null, sessionId: null, report: null, cameraActive: false };
    const session = { status: () => status, subscribe: () => () => {}, start: jest.fn(async () => false), stop: jest.fn(), setPlaying: jest.fn() };
    mount(eligible, { make: () => session }, { cameraEnabled: true });
    await press();
    expect(await screen.findByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText(/brand_new_code/)).toBeNull();
  });
});

describe('4. camera permission needs an explicit student action', () => {
  test('flag on and server eligible: mounting, waiting and re-rendering never start a session or ask for the camera', async () => {
    const f = fakes({ ok: true, status: 200, body: { sessionId: 's'.repeat(32) } });
    const { rerender } = mount(answer({ eligible: true }), f, { cameraEnabled: true });
    await settled();
    expect(screen.getByTestId('ft-reasons')).toHaveAttribute('data-kind', 'ready');
    expect(screen.getByTestId('ft-reasons')).toHaveTextContent(/only then/);
    rerender(<FaceTrackerPanel lecture={lecture} getToken={() => 'T'} makeClient={makeClient(answer({ eligible: true }))} makeSession={f.make} cameraEnabled />);
    await settled();
    expect(f.server.start).not.toHaveBeenCalled();
    expect(f.camera.start).not.toHaveBeenCalled();
  });
  test('after a server refusal nothing retries by itself: the server was asked once and the camera never', async () => {
    const f = fakes({ ok: false, status: 403, body: { code: 'engagement_disabled', reasons: ['workflow_unavailable'] } });
    mount(answer({ eligible: true }), f, { cameraEnabled: true });
    await press();
    await waitFor(() => expect(screen.getByTestId('ft-reasons')).toHaveAttribute('data-kind', 'refusal'));
    await new Promise((r) => setTimeout(r, 50));
    expect(f.server.start).toHaveBeenCalledTimes(1);
    expect(f.camera.start).not.toHaveBeenCalled();
  });
});
