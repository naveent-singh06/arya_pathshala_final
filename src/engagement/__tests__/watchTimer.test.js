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
  t.tick(2 * S, 600); // jumped ten minutes ahead: that interval counts for nothing
  t.tick(3 * S, 601);
  expect(t.seconds()).toBe(2);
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
  t.tick(3600 * S, 6); // an hour of wall clock, but the video only moved a few seconds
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

// ---- coverage: which parts of the video were really played (the server completes a lecture only from this) ----

test('coverage lists the played part and merges it as playback continues', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  for (let i = 1; i <= 10; i += 1) t.tick(i * S, i);
  expect(t.coverage()).toEqual([[0, 10]]);
});

test('a seek to the end records nothing for the skipped part, so jumping to the end covers almost nothing', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  t.tick(S, 1);
  t.tick(2 * S, 3590); // seek to the end of a one-hour lecture
  t.tick(3 * S, 3591);
  t.tick(4 * S, 3592);
  const total = t.coverage().reduce((sum, r) => sum + (r[1] - r[0]), 0);
  expect(total).toBeLessThan(5);
  expect(t.coverage()[0]).toEqual([0, 1]);
});

test('replaying the same part twice does not add coverage', () => {
  const t = createWatchTimer();
  t.play(0, 0);
  for (let i = 1; i <= 10; i += 1) t.tick(i * S, i);
  t.tick(11 * S, 0); // rewind: a jump back, nothing credited
  for (let i = 1; i <= 10; i += 1) t.tick((11 + i) * S, i);
  expect(t.coverage()).toEqual([[0, 10]]);
});

describe('visibility (attendance evidence)', () => {
  const S = 1000;
  test('visible playback is eligible; seconds() and coverage() are the same as before', () => {
    const t = createWatchTimer();
    t.play(0, 0);
    for (let i = 1; i <= 10; i += 1) t.tick(i * S, i);
    expect(t.seconds()).toBe(10);
    expect(t.eligibleSeconds()).toBe(10);
    expect(t.eligibleCoverage()).toEqual([[0, 10]]);
    expect(t.coverage()).toEqual([[0, 10]]);
    expect(t.hiddenSeconds(10 * S)).toBe(0);
  });
  test('playback while hidden counts for progress but never for eligible time, and is never back-credited', () => {
    const t = createWatchTimer();
    t.play(0, 0);
    for (let i = 1; i <= 4; i += 1) t.tick(i * S, i);
    t.setVisible(4 * S, 4, false);
    for (let i = 5; i <= 8; i += 1) t.tick(i * S, i);
    t.setVisible(8 * S, 8, true);
    for (let i = 9; i <= 10; i += 1) t.tick(i * S, i);
    expect(t.seconds()).toBe(10);
    expect(t.coverage()).toEqual([[0, 10]]);
    expect(t.eligibleSeconds()).toBe(6);
    expect(t.eligibleCoverage()).toEqual([[0, 4], [8, 10]]);
    expect(t.hiddenSeconds(10 * S)).toBe(4);
  });
  test('time up to the switch is credited under the state before the switch', () => {
    const t = createWatchTimer();
    t.play(0, 0);
    t.setVisible(3 * S, 3, false); // 3 s visible, then hidden
    t.tick(5 * S, 5);
    expect(t.eligibleSeconds()).toBe(3);
    expect(t.seconds()).toBe(5);
  });
  test('hidden time is counted while hidden, even when nothing is playing', () => {
    const t = createWatchTimer();
    t.setVisible(0, 0, false);
    expect(t.isVisible()).toBe(false);
    expect(t.hiddenSeconds(30 * S)).toBe(30);
    t.setVisible(30 * S, 0, true);
    expect(t.hiddenSeconds(60 * S)).toBe(30);
  });
  test('repeating the same visibility state changes nothing; eligible is always part of covered', () => {
    const t = createWatchTimer();
    t.play(0, 0);
    t.setVisible(0, 0, true);
    t.setVisible(S, 1, true);
    for (let i = 2; i <= 6; i += 1) t.tick(i * S, i);
    const inside = (a, b) => b.some((r) => a[0] >= r[0] && a[1] <= r[1]);
    t.eligibleCoverage().forEach((r) => expect(inside(r, t.coverage())).toBe(true));
    expect(t.eligibleSeconds()).toBeLessThanOrEqual(t.seconds());
  });
  test('a seek while visible credits no eligible time either', () => {
    const t = createWatchTimer();
    t.play(0, 0);
    t.tick(S, 1);
    t.tick(2 * S, 600);
    expect(t.eligibleSeconds()).toBe(1);
    expect(t.eligibleCoverage()).toEqual([[0, 1]]);
  });
});
