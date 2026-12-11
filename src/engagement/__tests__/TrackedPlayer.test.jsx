import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import TrackedPlayer from '../TrackedPlayer';
import { createWatchTimer } from '../watchTimer';

const lecture = { id: 'l1', title: 'Lecture One', youtubeVideoId: 'dQw4w9WgXcQ' };

function harness() {
  const clock = { t: 0, pos: 0 };
  const made = { players: [], controllers: [], timers: [] };
  class FakePlayer {
    constructor(target, opts) {
      this.target = target;
      this.opts = opts;
      this.destroyed = false;
      made.players.push(this);
    }
    getCurrentTime() { return clock.pos; }
    destroy() { this.destroyed = true; }
  }
  const loadApi = jest.fn(() => Promise.resolve({ Player: FakePlayer }));
  const makeController = jest.fn((args) => {
    const c = { args, start: jest.fn(() => Promise.resolve('active')), save: jest.fn(() => Promise.resolve(true)), end: jest.fn(() => Promise.resolve(true)) };
    made.controllers.push(c);
    return c;
  });
  const makeTimer = () => {
    const t = createWatchTimer();
    made.timers.push(t);
    return t;
  };
  const props = { getToken: () => Promise.resolve('tok'), loadApi, makeController, makeTimer, now: () => clock.t };
  return { clock, made, loadApi, makeController, props };
}

test('creates a YouTube player for the lecture and starts a session when it is ready', async () => {
  const h = harness();
  render(<TrackedPlayer lecture={lecture} {...h.props} />);
  await waitFor(() => expect(h.made.players).toHaveLength(1));
  expect(h.made.players[0].opts).toMatchObject({ videoId: 'dQw4w9WgXcQ', host: 'https://www.youtube-nocookie.com' });
  expect(h.made.controllers[0].args.lectureId).toBe('l1');
  expect(h.made.controllers[0].start).not.toHaveBeenCalled();
  act(() => { h.made.players[0].opts.events.onReady(); });
  expect(h.made.controllers[0].start).toHaveBeenCalledTimes(1);
});

test('play, pause, buffering and ended drive the watch timer; time away is not counted', async () => {
  const h = harness();
  render(<TrackedPlayer lecture={lecture} {...h.props} />);
  await waitFor(() => expect(h.made.players).toHaveLength(1));
  const { onStateChange } = h.made.players[0].opts.events;
  const timer = h.made.timers[0];
  act(() => onStateChange({ data: 1 })); // playing at 0
  h.clock.t = 4000;
  h.clock.pos = 4;
  act(() => onStateChange({ data: 2 })); // paused after 4s
  expect(timer.seconds()).toBe(4);
  h.clock.t = 100000; // a long pause
  h.clock.pos = 4;
  act(() => onStateChange({ data: 1 }));
  act(() => onStateChange({ data: 1 })); // duplicate
  h.clock.t = 102000;
  h.clock.pos = 6;
  act(() => onStateChange({ data: 3 })); // buffering stops the clock
  expect(timer.seconds()).toBe(6);
  h.clock.t = 120000;
  act(() => onStateChange({ data: 1 }));
  h.clock.t = 123000;
  h.clock.pos = 9;
  act(() => onStateChange({ data: 0 })); // ended
  expect(timer.seconds()).toBe(9);
  expect(timer.isPlaying()).toBe(false);
  expect(h.made.controllers[0].save).toHaveBeenCalled();
});

test('leaving the lecture ends the session once and removes the player', async () => {
  const h = harness();
  const { unmount } = render(<TrackedPlayer lecture={lecture} {...h.props} />);
  await waitFor(() => expect(h.made.players).toHaveLength(1));
  unmount();
  expect(h.made.controllers[0].end).toHaveBeenCalledTimes(1);
  expect(h.made.controllers[0].end).toHaveBeenCalledWith('left');
  expect(h.made.players[0].destroyed).toBe(true);
});

test('switching to another lecture ends the first session and starts a new one', async () => {
  const h = harness();
  const { rerender } = render(<TrackedPlayer lecture={lecture} {...h.props} />);
  await waitFor(() => expect(h.made.players).toHaveLength(1));
  rerender(<TrackedPlayer lecture={{ id: 'l2', title: 'Two', youtubeVideoId: 'abcdefghijk' }} {...h.props} />);
  await waitFor(() => expect(h.made.players).toHaveLength(2));
  expect(h.made.controllers[0].end).toHaveBeenCalledTimes(1);
  expect(h.made.controllers[1].args.lectureId).toBe('l2');
  expect(h.made.players[1].opts.videoId).toBe('abcdefghijk');
});

test('pagehide ends the session with keepalive', async () => {
  const h = harness();
  render(<TrackedPlayer lecture={lecture} {...h.props} />);
  await waitFor(() => expect(h.made.players).toHaveLength(1));
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  expect(h.made.controllers[0].end).toHaveBeenCalledWith('left', { keepalive: true });
});

test('if the YouTube API cannot load, the ordinary embed plays instead', async () => {
  const h = harness();
  h.props.loadApi = jest.fn(() => Promise.reject(new Error('blocked')));
  render(<TrackedPlayer lecture={lecture} {...h.props} />);
  const frame = await screen.findByTitle('Lecture One');
  expect(frame.getAttribute('src')).toContain('/embed/dQw4w9WgXcQ');
  expect(h.made.players).toHaveLength(0);
});

describe('resume watching', () => {
  const resumeHarness = (progress) => {
    const h = harness();
    h.props.makeController = jest.fn((args) => {
      const c = { args, start: jest.fn(() => Promise.resolve('active')), save: jest.fn(), end: jest.fn(), progress: () => progress };
      h.made.controllers.push(c);
      return c;
    });
    return h;
  };
  const ready = async (h) => {
    render(<TrackedPlayer lecture={lecture} {...h.props} />);
    await waitFor(() => expect(h.made.players).toHaveLength(1));
    h.made.players[0].seekTo = jest.fn();
    await act(async () => { h.made.players[0].opts.events.onReady(); });
    return h.made.players[0];
  };

  test('seeks to the saved position and says so', async () => {
    const p = await ready(resumeHarness({ resumePositionSeconds: 125, completed: false }));
    await waitFor(() => expect(p.seekTo).toHaveBeenCalledWith(125, true));
    expect(screen.getByRole('status')).toHaveTextContent('Resumed from 2:05');
  });

  test('does not seek for a new lecture, a tiny position or a completed lecture', async () => {
    for (const progress of [null, { resumePositionSeconds: 0, completed: false }, { resumePositionSeconds: 3, completed: false }, { resumePositionSeconds: 300, completed: true }]) {
      const { unmount } = render(<div />);
      const h = resumeHarness(progress);
      const p = await ready(h);
      await Promise.resolve();
      expect(p.seekTo).not.toHaveBeenCalled();
      unmount();
      document.body.innerHTML = '';
    }
  });

  test('never hands the session controller a way to report the lecture length', async () => {
    const h = resumeHarness(null);
    h.made.players.length = 0;
    await ready(h);
    expect(Object.keys(h.made.controllers[0].args).sort()).toEqual(['getToken', 'lectureId', 'timer']);
  });
});

describe('visibility and the attendance note', () => {
  const setHidden = (hidden) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  afterEach(() => setHidden(false));

  test('a hidden page keeps playing but its time is not eligible; the video is never paused for it', async () => {
    const h = harness();
    render(<TrackedPlayer lecture={lecture} {...h.props} />);
    await waitFor(() => expect(h.made.players).toHaveLength(1));
    const timer = h.made.timers[0];
    const { onStateChange } = h.made.players[0].opts.events;
    act(() => onStateChange({ data: 1 }));
    h.clock.t = 3000; h.clock.pos = 3;
    act(() => setHidden(true));
    expect(timer.isVisible()).toBe(false);
    expect(timer.isPlaying()).toBe(true);
    h.clock.t = 7000; h.clock.pos = 7;
    act(() => setHidden(false));
    h.clock.t = 9000; h.clock.pos = 9;
    act(() => onStateChange({ data: 2 }));
    expect(timer.seconds()).toBe(9);
    expect(timer.eligibleSeconds()).toBe(5);
    expect(timer.hiddenSeconds(9000)).toBe(4);
  });

  test('the visibility listener is removed on unmount', async () => {
    const h = harness();
    const { unmount } = render(<TrackedPlayer lecture={lecture} {...h.props} />);
    await waitFor(() => expect(h.made.players).toHaveLength(1));
    const timer = h.made.timers[0];
    unmount();
    act(() => setHidden(true));
    expect(timer.isVisible()).toBe(true);
  });

  test('the note appears only when the server says attendance applies', async () => {
    const h = harness();
    h.props.makeController = jest.fn((args) => ({ args, start: jest.fn(() => Promise.resolve('active')), save: jest.fn(), end: jest.fn(), attendance: () => ({ state: 'pending' }) }));
    render(<TrackedPlayer lecture={lecture} {...h.props} />);
    await waitFor(() => expect(h.made.players).toHaveLength(1));
    expect(screen.queryByRole('note')).toBeNull();
    await act(async () => { h.made.players[0].opts.events.onReady(); });
    await waitFor(() => expect(screen.getByRole('note')).toHaveTextContent(/only the time this tab is in front/i));
  });

  test('no note when attendance is off or unavailable', async () => {
    const h = harness();
    h.props.makeController = jest.fn((args) => ({ args, start: jest.fn(() => Promise.resolve('active')), save: jest.fn(), end: jest.fn(), attendance: () => ({ state: 'unavailable', reason: 'client_not_supported' }) }));
    render(<TrackedPlayer lecture={lecture} {...h.props} />);
    await waitFor(() => expect(h.made.players).toHaveLength(1));
    await act(async () => { h.made.players[0].opts.events.onReady(); });
    expect(screen.queryByRole('note')).toBeNull();
  });
});
