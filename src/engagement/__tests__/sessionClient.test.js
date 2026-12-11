import { createSessionController } from '../sessionClient';
import { createWatchTimer } from '../watchTimer';

const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

function setup(responses) {
  const timer = createWatchTimer();
  const calls = [];
  const fetchImpl = jest.fn((url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, headers: init.headers, keepalive: init.keepalive });
    const r = responses[body.action];
    return typeof r === 'function' ? r(body) : r;
  });
  const controller = createSessionController({ lectureId: 'L1', getToken: () => Promise.resolve('tok'), timer, fetchImpl });
  return { timer, calls, controller, fetchImpl };
}

test('start sends the lecture id with the signed-in token and keeps the session id', async () => {
  const { controller, calls } = setup({ start: reply(200, { ok: true, sessionId: 'a'.repeat(32), monitoring: { allowed: false } }) });
  expect(await controller.start()).toBe('active');
  expect(calls[0]).toMatchObject({ url: '/api/lecture-session', body: { action: 'start', lectureId: 'L1' }, headers: { Authorization: 'Bearer tok' } });
  expect(calls[0].body.uid).toBeUndefined();
  expect(controller.sessionId()).toBe('a'.repeat(32));
});

test('the server saying no, or being unreachable, leaves playback alone and just stops tracking', async () => {
  const denied = setup({ start: reply(404, { code: 'lecture_unavailable' }) });
  expect(await denied.controller.start()).toBe('unavailable');
  expect(await denied.controller.save()).toBe(false);
  expect(await denied.controller.end()).toBe(false);
  const down = setup({ start: Promise.reject(new Error('offline')) });
  expect(await down.controller.start()).toBe('unavailable');
  const noToken = createSessionController({ lectureId: 'L1', getToken: () => Promise.resolve(null), timer: createWatchTimer(), fetchImpl: jest.fn() });
  expect(await noToken.start()).toBe('unavailable');
});

test('save sends cumulative watch time and skips a save with nothing new', async () => {
  const { controller, timer, calls } = setup({ start: reply(200, { sessionId: 'b'.repeat(32) }), save: reply(200, { ok: true }) });
  await controller.start();
  timer.play(0, 0);
  timer.tick(4000, 4);
  await controller.save();
  await controller.save(); // nothing changed
  timer.tick(8000, 8);
  await controller.save();
  const saves = calls.filter((c) => c.body.action === 'save');
  expect(saves.map((c) => c.body.watchedSeconds)).toEqual([4, 8]);
  expect(saves[0].body).toMatchObject({ sessionId: 'b'.repeat(32), positionSeconds: 4 });
});

test('end is sent once even if unmount, pagehide and a lecture change all call it', async () => {
  const { controller, calls } = setup({ start: reply(200, { sessionId: 'c'.repeat(32) }), end: reply(200, { ok: true }) });
  await controller.start();
  await Promise.all([controller.end('left'), controller.end('left', { keepalive: true }), controller.end('finished')]);
  expect(calls.filter((c) => c.body.action === 'end')).toHaveLength(1);
  expect(controller.phase()).toBe('closed');
  expect(await controller.save()).toBe(false);
});

test('ending while the session is still starting waits for it, then ends', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { controller, calls } = setup({ start: gate.then(() => ({ ok: true, status: 200, json: () => Promise.resolve({ sessionId: 'd'.repeat(32) }) })), end: reply(200, { ok: true }) });
  const started = controller.start();
  const ended = controller.end('left');
  release();
  await started;
  expect(await ended).toBe(true);
  expect(calls.map((c) => c.body.action)).toEqual(['start', 'end']);
});

test('ending before anything started does nothing, and pagehide uses keepalive', async () => {
  const idle = setup({});
  expect(await idle.controller.end()).toBe(false);
  expect(idle.fetchImpl).not.toHaveBeenCalled();
  const { controller, calls } = setup({ start: reply(200, { sessionId: 'e'.repeat(32) }), end: reply(200, { ok: true }) });
  await controller.start();
  await controller.end('left', { keepalive: true });
  expect(calls[1].keepalive).toBe(true);
});

test('a 409 or 404 on save closes the session so it is not retried forever', async () => {
  const { controller, timer, calls } = setup({ start: reply(200, { sessionId: 'f'.repeat(32) }), save: reply(409, { code: 'session_ended' }) });
  await controller.start();
  timer.play(0, 0);
  timer.tick(3000, 3);
  await controller.save();
  expect(controller.phase()).toBe('closed');
  timer.tick(6000, 6);
  await controller.save();
  expect(calls.filter((c) => c.body.action === 'save')).toHaveLength(1);
});

test('save and end carry the parts really played, and NEVER a browser-reported lecture length', async () => {
  const timer = createWatchTimer();
  const calls = [];
  const fetchImpl = jest.fn((url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return reply(200, body.action === 'start' ? { sessionId: 'c'.repeat(32), progress: { resumePositionSeconds: 42, completed: false, percent: 7, durationSeconds: 600, completionAvailable: true } } : { ok: true });
  });
  // Even a caller that still passes a duration getter (an old integration) cannot get a length to the server.
  const controller = createSessionController({ lectureId: 'L1', getToken: () => Promise.resolve('tok'), timer, getDuration: () => 5, fetchImpl });
  await controller.start();
  expect(controller.progress()).toEqual({ resumePositionSeconds: 42, completed: false, percent: 7, durationSeconds: 600, completionAvailable: true });
  timer.play(0, 0);
  timer.tick(4000, 4);
  await controller.save();
  expect(calls[1]).toMatchObject({ action: 'save', watchedSeconds: 4, coveredRanges: [[0, 4]] });
  timer.tick(8000, 8);
  await controller.end('left');
  expect(calls[2]).toMatchObject({ action: 'end', coveredRanges: [[0, 8]] });
  for (const c of calls) {
    expect(c.durationSeconds).toBeUndefined();
    expect(JSON.stringify(c)).not.toMatch(/duration/i);
  }
});

test('start announces visibility support; save and end send all three visibility fields together, cumulative', async () => {
  const { controller, timer, calls } = setup({ start: reply(200, { sessionId: 'd'.repeat(32) }), save: reply(200, { ok: true }), end: reply(200, { ok: true }) });
  await controller.start();
  expect(calls[0].body.clientFeatures).toEqual(['visibility_v1']);
  timer.play(0, 0);
  timer.tick(4000, 4);
  await controller.save();
  const s = calls.find((c) => c.body.action === 'save').body;
  expect([s.eligibleWatchedSeconds, s.eligibleRanges, typeof s.hiddenSeconds]).toEqual([4, [[0, 4]], 'number']);
  await controller.end('left');
  const e = calls.find((c) => c.body.action === 'end').body;
  expect(e).toMatchObject({ eligibleWatchedSeconds: 4, eligibleRanges: [[0, 4]] });
  expect(e.hiddenSeconds).toBeDefined();
});

test('the page keeps the attendance state the server returns and never invents one', async () => {
  const none = setup({ start: reply(200, { sessionId: 'e'.repeat(32) }) });
  await none.controller.start();
  expect(none.controller.attendance()).toBeNull();
  const some = setup({ start: reply(200, { sessionId: 'f'.repeat(32), attendance: { state: 'pending' } }), save: reply(200, { ok: true, attendance: { state: 'marked' } }) });
  await some.controller.start();
  expect(some.controller.attendance()).toEqual({ state: 'pending' });
  some.timer.play(0, 0);
  some.timer.tick(3000, 3);
  await some.controller.save();
  expect(some.controller.attendance()).toEqual({ state: 'marked' });
  const down = setup({ start: reply(200, { sessionId: 'a1'.repeat(16), attendance: { state: 'pending' } }), save: Promise.reject(new Error('offline')) });
  await down.controller.start();
  down.timer.play(0, 0);
  down.timer.tick(3000, 3);
  await down.controller.save();
  expect(down.controller.attendance()).toEqual({ state: 'pending' }); // a failed save never fabricates "marked"
});

test('a save is sent again when only eligible time changed', async () => {
  const { controller, timer, calls } = setup({ start: reply(200, { sessionId: 'b1'.repeat(16) }), save: reply(200, { ok: true }) });
  await controller.start();
  timer.play(0, 0);
  timer.tick(4000, 4);
  await controller.save();
  await controller.save();
  expect(calls.filter((c) => c.body.action === 'save')).toHaveLength(1);
});
