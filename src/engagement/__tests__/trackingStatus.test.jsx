import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import TrackedPlayer, { trackingStatusText } from '../TrackedPlayer';
import { createSessionController } from '../sessionClient';
import { createWatchTimer } from '../watchTimer';

// Truthful tracking status for the student: never "saved" unless a save really succeeded. Fake server, fake player, no camera.

const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body || {}) });
const SID = 'c'.repeat(32);

function rig(responses) {
  const timer = createWatchTimer();
  let t = 1000;
  let pos = 0;
  const fetchImpl = jest.fn((url, init) => {
    const r = responses[JSON.parse(init.body).action];
    return typeof r === 'function' ? r() : r;
  });
  const controller = createSessionController({ lectureId: 'L1', getToken: () => Promise.resolve('tok'), timer, fetchImpl, now: () => t });
  const seen = [];
  controller.subscribe((s) => seen.push(s.state));
  // A save only goes out when there is something new, so play a moment before each save.
  // The real timer credits playing time one tick (about a second) at a time, as the player's interval does.
  const play = (secs) => { timer.play(t, pos); for (let i = 0; i < secs; i += 1) { t += 1000; pos += 1; timer.tick(t, pos); } timer.pause(t, pos); };
  return { controller, timer, seen, play, tick: (ms) => { t += ms; } };
}

describe('session controller status', () => {
  test('idle, then available while the session opens, then active once the server accepts it, and never "saved" before a save', async () => {
    const r = rig({ start: reply(200, { sessionId: SID }) });
    expect(r.controller.status()).toEqual({ state: 'idle' });
    const p = r.controller.start();
    expect(r.controller.status().state).toBe('available');
    await p;
    expect(r.controller.status().state).toBe('active');
    expect(r.seen).toEqual(['available', 'active']);
  });

  test.each([[403], [404]])('the server refusing the lecture (%i) is "unavailable", not a failure', async (code) => {
    const r = rig({ start: reply(code, { code: 'tracking_not_available' }) });
    await r.controller.start();
    expect(r.controller.status().state).toBe('unavailable');
  });

  test.each([[500], [401], [429], [400]])('a start that fails with %i is a session failure', async (code) => {
    const r = rig({ start: reply(code) });
    await r.controller.start();
    expect(r.controller.status()).toMatchObject({ state: 'failed', reason: 'start', httpStatus: code });
  });

  test('being offline is a session failure, and no token is a session failure', async () => {
    const down = rig({ start: Promise.reject(new Error('offline')) });
    await down.controller.start();
    expect(down.controller.status()).toMatchObject({ state: 'failed', reason: 'start', httpStatus: 0 });
    const noToken = createSessionController({ lectureId: 'L1', getToken: () => Promise.resolve(null), timer: createWatchTimer(), fetchImpl: jest.fn() });
    await noToken.start();
    expect(noToken.status()).toMatchObject({ state: 'failed', reason: 'start', httpStatus: 401 });
  });

  test('a successful save is "saved" with its time; a failed save is a problem, never "saved"; the next success recovers', async () => {
    let saveReply = reply(200);
    const r = rig({ start: reply(200, { sessionId: SID }), save: () => saveReply });
    await r.controller.start();
    r.play(10);
    expect(await r.controller.save()).toBe(true);
    expect(r.controller.status()).toEqual({ state: 'saved', savedAtMs: expect.any(Number) });
    saveReply = reply(500);
    r.play(10);
    expect(await r.controller.save()).toBe(false);
    expect(r.controller.status()).toMatchObject({ state: 'failed', reason: 'save', httpStatus: 500 });
    expect(r.controller.status().state).not.toBe('saved');
    saveReply = reply(200);
    r.play(10);
    expect(await r.controller.save()).toBe(true);
    expect(r.controller.status().state).toBe('saved');
  });

  test('a save before anything was watched does not claim "Progress saved"', async () => {
    const r = rig({ start: reply(200, { sessionId: SID }), save: reply(200) });
    await r.controller.start();
    await r.controller.save(); // nothing played yet: a zero-second save is recorded by the server, but there is no progress to announce
    expect(r.controller.status().state).toBe('active');
  });

  test('a rejected or lost session (404/409 on save) is reported as stopped, not as saved', async () => {
    const r = rig({ start: reply(200, { sessionId: SID }), save: reply(409, { code: 'session_closed' }) });
    await r.controller.start();
    r.play(10);
    await r.controller.save();
    expect(r.controller.status()).toMatchObject({ state: 'failed', reason: 'closed', httpStatus: 409 });
    expect(r.controller.status().state).not.toBe('saved');
  });

  test('leaving ends the session', async () => {
    const r = rig({ start: reply(200, { sessionId: SID }), end: reply(200) });
    await r.controller.start();
    await r.controller.end('left');
    expect(r.controller.status().state).toBe('ended');
  });

  test('a throwing listener never breaks tracking', async () => {
    const r = rig({ start: reply(200, { sessionId: SID }) });
    r.controller.subscribe(() => { throw new Error('boom'); });
    await expect(r.controller.start()).resolves.toBe('active');
  });
});

describe('status line text', () => {
  test('each state has plain wording; "saved" is only said for a saved state; every problem says the video still plays', () => {
    expect(trackingStatusText({ state: 'available' })).toMatch(/available/i);
    expect(trackingStatusText({ state: 'active' })).toMatch(/active.*Nothing has been saved yet/i);
    expect(trackingStatusText({ state: 'saved', savedAtMs: Date.UTC(2026, 11, 18, 10, 0) })).toMatch(/Progress saved at/);
    ['unavailable', 'failed'].forEach((state) => {
      ['start', 'save', 'closed', 'player'].forEach((reason) => {
        const text = trackingStatusText({ state, reason });
        expect(text).not.toMatch(/Progress saved/);
        expect(text).toMatch(/video plays normally/i);
      });
    });
    expect(trackingStatusText({ state: 'idle' })).toBe('');
    expect(trackingStatusText({ state: 'ended' })).toBe('');
  });
});

describe('TrackedPlayer shows the status under the video', () => {
  const lecture = { id: 'l1', title: 'Lecture One', youtubeVideoId: 'dQw4w9WgXcQ' };
  function player(controller) {
    class FakePlayer { constructor(target, opts) { this.opts = opts; FakePlayer.last = this; } getCurrentTime() { return 0; } destroy() {} }
    const props = { getToken: () => Promise.resolve('t'), loadApi: () => Promise.resolve({ Player: FakePlayer }), makeController: () => controller, makeTimer: createWatchTimer, now: () => 0 };
    return { FakePlayer, props };
  }
  const fakeController = (initial) => {
    let fn = null;
    const c = {
      start: jest.fn(() => Promise.resolve('active')), save: jest.fn(() => Promise.resolve(true)), end: jest.fn(() => Promise.resolve(true)),
      subscribe: (f) => { fn = f; return () => { fn = null; }; },
      push: (s) => { if (fn) fn(s); },
      status: () => initial,
    };
    return c;
  };

  test('follows the controller: available, active, saved, then a problem that replaces "saved"', async () => {
    const c = fakeController({ state: 'idle' });
    const { props } = player(c);
    render(<TrackedPlayer lecture={lecture} {...props} />);
    await waitFor(() => expect(c.start).not.toBeUndefined());
    act(() => c.push({ state: 'available' }));
    expect(screen.getByTestId('tracking-status')).toHaveTextContent(/available/i);
    act(() => c.push({ state: 'active' }));
    expect(screen.getByTestId('tracking-status')).toHaveTextContent(/active/i);
    act(() => c.push({ state: 'saved', savedAtMs: Date.now() }));
    expect(screen.getByTestId('tracking-status')).toHaveTextContent(/Progress saved at/);
    act(() => c.push({ state: 'failed', reason: 'save', httpStatus: 500 }));
    const line = screen.getByTestId('tracking-status');
    expect(line).toHaveTextContent(/could not be saved/i);
    expect(line).not.toHaveTextContent(/Progress saved/);
    expect(line).toHaveAttribute('data-problem', 'true');
  });

  test('a failed start shows a session problem, and an unavailable lecture says it is not tracked', async () => {
    const c = fakeController({ state: 'idle' });
    const { props } = player(c);
    render(<TrackedPlayer lecture={lecture} {...props} />);
    await waitFor(() => expect(c.start).not.toBeUndefined());
    act(() => c.push({ state: 'failed', reason: 'start', httpStatus: 500 }));
    expect(screen.getByTestId('tracking-status')).toHaveTextContent(/could not start/i);
    act(() => c.push({ state: 'unavailable' }));
    expect(screen.getByTestId('tracking-status')).toHaveTextContent(/unavailable for this lecture/i);
  });

  test('when the YouTube API cannot load, the plain video shows and the line says tracking is unavailable (no silent fallback)', async () => {
    const c = fakeController({ state: 'idle' });
    const props = { getToken: () => Promise.resolve('t'), loadApi: () => Promise.reject(new Error('blocked')), makeController: () => c, makeTimer: createWatchTimer, now: () => 0 };
    render(<TrackedPlayer lecture={lecture} {...props} />);
    const line = await screen.findByTestId('tracking-status');
    expect(line).toHaveTextContent(/tracking player could not load/i);
    expect(line).not.toHaveTextContent(/Progress saved/);
    expect(screen.getByTitle('Lecture One')).toBeInTheDocument(); // the iframe still plays the video
  });

  test('a controller without status support (older fakes) shows no line and nothing breaks', async () => {
    const c = { start: jest.fn(() => Promise.resolve('active')), save: jest.fn(), end: jest.fn(() => Promise.resolve(true)) };
    const { props } = player(c);
    render(<TrackedPlayer lecture={lecture} {...props} />);
    await waitFor(() => expect(screen.queryByTestId('tracking-status')).toBeNull());
  });
});
