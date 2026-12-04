import { createWatchTimer, MAX_TICK_GAP_MS } from '../watchTimer';

const S = 1000;

test('counts only the time spent playing', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  for (let i = 1; i <= 10; i += 1) t.tick(i * S, i); // a tick every second, as the player does
  t.pause(10 * S, 10);
  t.tick(60 * S, 10); // paused: nothing counts
  t.play(60 * S, 10);
  for (let i = 1; i <= 5; i += 1) t.tick((60 + i) * S, 10 + i);
  t.pause(65 * S, 15);
  expect(t.seconds()).toBe(15);
  expect(t.plays()).toBe(2);
});

test('duplicate play and pause events are ignored', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  t.play(0, 0); // YouTube can report "playing" twice
  t.play(2 * S, 2);
  expect(t.plays()).toBe(1);
  t.pause(4 * S, 4);
  t.pause(4 * S, 4);
  t.pause(9 * S, 4);
  t.end(9 * S, 4);
  expect(t.seconds()).toBe(4);
});

test('ticks while paused or before play add nothing', () => {
  const t = createWatchTimer();
  t.tick(5 * S, 5);
  expect(t.seconds()).toBe(0);
  t.play(5 * S, 5);
  t.pause(6 * S, 6);
  t.tick(30 * S, 30);
  expect(t.seconds()).toBe(1);
});

test('seeking forward does not count the skipped part', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  t.tick(S, 1);
  t.tick(2 * S, 600); // jumped ten minutes ahead
  t.tick(3 * S, 601);
  expect(t.seconds()).toBe(3);
});

test('a stalled video (position not moving) earns nothing even without a buffering event', () => {
  const t = createWatchTimer();
  t.play(0, 10);
  t.tick(S, 10);
  t.tick(2 * S, 10);
  expect(t.seconds()).toBe(0);
});

test('rewinding does not subtract, and the rewatched part counts again', () => {
  const t = createWatchTimer();
  t.play(0, 100);
  t.tick(S, 101);
  t.tick(2 * S, 50); // rewind
  t.tick(3 * S, 51);
  expect(t.seconds()).toBe(2);
});

test('a long gap (sleeping laptop) is credited as at most one gap', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  t.tick(3600 * S, 3600);
  expect(t.seconds()).toBe(MAX_TICK_GAP_MS / 1000);
});

test('playback speed counts video seconds, never more than 2x', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  t.setRate(0, 0, 2);
  t.tick(3 * S, 6);
  expect(t.seconds()).toBe(6);
  t.setRate(3 * S, 6, 16); // clamped to 2
  t.tick(4 * S, 8);
  expect(t.seconds()).toBe(8);
  t.setRate(4 * S, 8, NaN);
  t.tick(5 * S, 9);
  expect(t.seconds()).toBe(9);
});

test('a clock that goes backwards adds nothing', () => {
  const t = createWatchTimer();
  t.play(10 * S, 0);
  t.tick(5 * S, 5);
  expect(t.seconds()).toBe(0);
  t.tick(6 * S, 6);
  expect(t.seconds()).toBe(1);
});
