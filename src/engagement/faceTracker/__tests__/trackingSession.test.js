import { createTrackingSession, SAMPLE_MS } from '../trackingSession';

// The whole tracked-lecture flow with a fake server, camera, model, clock and timers. No real camera is ever touched.

const FACING = { faceCount: 1, yaw: 0, pitch: 0, faceSize: 0.4, brightness: 120, inFrame: true };
const SID = 'a'.repeat(32);
const STATE_KEYS = ['facingMs', 'awayMs', 'noFaceMs', 'lowConfidenceMs', 'multiFaceMs'];

function rig(over = {}) {
  const log = [];
  const clock = { t: 1000000 };
  let id = 0;
  const intervals = new Map();
  const timeouts = new Map();
  const scheduler = {
    setInterval: (f, ms) => { id += 1; intervals.set(id, { f, ms }); return id; },
    clearInterval: (i) => intervals.delete(i),
    setTimeout: (f, ms) => { id += 1; timeouts.set(id, { f, ms }); return id; },
    clearTimeout: (i) => timeouts.delete(i),
  };
  const handlers = {};
  const doc = { visibilityState: 'visible', addEventListener: (t, f) => { handlers[`doc:${t}`] = f; }, removeEventListener: (t) => { delete handlers[`doc:${t}`]; } };
  const win = { addEventListener: (t, f) => { handlers[`win:${t}`] = f; }, removeEventListener: (t) => { delete handlers[`win:${t}`]; } };
  const reading = { current: FACING };
  let cameraOn = false;
  let onInterrupted = null;
  const client = {
    start: jest.fn(async () => { log.push('server.start'); return over.start || { ok: true, status: 200, body: { sessionId: SID } }; }),
    save: jest.fn(async () => { log.push('server.save'); return over.save || { ok: true, status: 200, body: {} }; }),
    end: jest.fn(async (sid, snap, reason) => { log.push(`server.end:${reason}`); return { ok: true, status: 200, body: { report: { lectureId: 'L1', endReason: reason } } }; }),
  };
  const camera = {
    start: jest.fn(async () => { log.push('camera.start'); if (over.cameraErrors && over.cameraErrors.length) throw new Error(over.cameraErrors.shift()); if (over.cameraError) throw new Error(over.cameraError); cameraOn = true; }),
    stop: jest.fn(() => { log.push('camera.stop'); cameraOn = false; }),
    video: () => ({}),
    isActive: () => cameraOn,
    onInterrupted: (fn) => { onInterrupted = fn; },
  };
  const vision = {
    init: jest.fn(async () => { log.push('vision.init'); if (over.modelError) throw new Error(over.modelError); }),
    detect: jest.fn(() => { if (over.detectThrows) throw new Error('boom'); return reading.current; }),
    close: jest.fn(() => log.push('vision.close')),
  };
  const session = createTrackingSession({ lectureId: 'L1', client, camera, vision, now: () => clock.t, scheduler, doc, win });
  const run = (ms) => { for (let i = 0; i < ms / SAMPLE_MS; i += 1) { clock.t += SAMPLE_MS; session.sampleOnce(); } };
  const snap = () => session.__snap();
  return { session, client, camera, vision, clock, log, reading, doc, handlers, timeouts, intervals, run, interrupt: () => onInterrupted(), cameraOn: () => cameraOn };
}
const counters = (r) => client_snapshot(r);
function client_snapshot(r) {
  // the aggregator is private; the last snapshot sent to the server is the public view, so ask for a save and read it
  return r.client.save.mock.calls.length ? r.client.save.mock.calls[r.client.save.mock.calls.length - 1][1] : null;
}
async function saved(r) {
  await r.session.save();
  return counters(r);
}
const total = (c, keys = STATE_KEYS) => keys.reduce((a, k) => a + c[k], 0);
async function active(over) {
  const r = rig(over);
  expect(await r.session.start()).toBe(true);
  r.session.setPlaying(true);
  return r;
}

describe('start: the server decides first, the model second, the camera last', () => {
  test('a refusal means no model load and no camera prompt, with the reason shown', async () => {
    const r = rig({ start: { ok: false, status: 403, body: { code: 'not_eligible', reasons: ['guardian_not_verified', 'minor_tracking_not_permitted'] } } });
    expect(await r.session.start()).toBe(false);
    expect(r.log).toEqual(['server.start']);
    expect(r.session.status()).toMatchObject({ phase: 'off', reason: 'guardian_not_verified', cameraActive: false });
  });

  test.each([
    [{ ok: false, status: 403, body: { code: 'tracking_not_available' } }, 'not_available'],
    [{ ok: false, status: 403, body: { code: 'engagement_disabled' } }, 'workflow_unavailable'],
    [{ ok: false, status: 401, body: {} }, 'unavailable'],
    [{ ok: false, status: 0, body: {} }, 'unavailable'],
    [{ ok: true, status: 200, body: {} }, 'unavailable'], // an "ok" with no session id is not an approval
  ])('server answer %j -> off (%s) and the camera is never requested', async (start, reason) => {
    const r = rig({ start });
    expect(await r.session.start()).toBe(false);
    expect(r.session.status().reason).toBe(reason);
    expect(r.camera.start).not.toHaveBeenCalled();
    expect(r.vision.init).not.toHaveBeenCalled();
  });

  test('model not approved or missing: the camera is never requested and the server record is closed', async () => {
    const r = rig({ modelError: 'model_not_approved' });
    expect(await r.session.start()).toBe(false);
    expect(r.camera.start).not.toHaveBeenCalled();
    expect(r.log).toEqual(['server.start', 'vision.init', 'server.end:left']);
    expect(r.session.status()).toMatchObject({ phase: 'unavailable', reason: 'model_not_approved', cameraActive: false });
    expect(r.client.end.mock.calls[0][1].counters).toEqual({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0 }); // valid zero counters
  });

  test.each(['permission_denied', 'no_camera', 'camera_busy', 'camera_unsupported', 'camera_error'])('camera error %s: handled, nothing left open', async (code) => {
    const r = rig({ cameraError: code });
    expect(await r.session.start()).toBe(false);
    expect(r.log).toEqual(['server.start', 'vision.init', 'camera.start', 'vision.close', 'server.end:left']);
    expect(r.session.status()).toMatchObject({ phase: 'unavailable', reason: code, cameraActive: false });
    expect(r.intervals.size).toBe(0);
  });

  test('granted: the order is server, model, camera; the camera is active and sampling starts gently', async () => {
    const r = rig();
    expect(await r.session.start()).toBe(true);
    expect(r.log).toEqual(['server.start', 'vision.init', 'camera.start']);
    expect(r.session.status()).toMatchObject({ phase: 'active', cameraActive: true, sessionId: SID });
    expect([...r.intervals.values()].map((x) => x.ms).sort((a, b) => a - b)).toEqual([SAMPLE_MS, 15000]);
    expect(Object.keys(r.handlers).sort()).toEqual(['doc:visibilitychange', 'win:pagehide']);
  });

  test.each([['the model is loading', 'vision'], ['the camera prompt is open', 'camera'], ['the server is answering', 'server']])('Stop pressed while %s: the camera is never left on and the server record is closed', async (_, where) => {
    const r = rig();
    let release;
    const gate = new Promise((res) => { release = res; });
    if (where === 'vision') r.vision.init.mockImplementation(async () => { r.log.push('vision.init'); await gate; });
    if (where === 'camera') r.camera.start.mockImplementation(async () => { r.log.push('camera.start'); await gate; });
    if (where === 'server') r.client.start.mockImplementation(async () => { r.log.push('server.start'); await gate; return { ok: true, status: 200, body: { sessionId: SID } }; });
    const starting = r.session.start();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    r.session.stop('student_stopped');
    release();
    expect(await starting).toBe(false);
    expect(r.cameraOn()).toBe(false);
    expect(r.session.status().phase).toBe('stopped');
    expect(r.intervals.size).toBe(0);
    expect(r.log).toContain('server.end:left');
    if (where !== 'camera') expect(r.log).not.toContain('camera.start');
    if (where === 'camera') expect(r.log.lastIndexOf('camera.stop')).toBeGreaterThan(r.log.indexOf('camera.start'));
  });
});

describe('what is measured, and when', () => {
  test('nothing is analysed or counted while the video is not playing', async () => {
    const r = await active();
    r.session.setPlaying(false);
    r.run(4000);
    expect(r.vision.detect).not.toHaveBeenCalled();
    const c = (await saved(r)).counters;
    expect(total(c)).toBe(0);
    r.session.setPlaying(true);
    r.run(2000);
    expect(r.vision.detect).toHaveBeenCalled();
  });

  test('face present, then absent: exact accounting, counted time equals playing time, intervals recorded', async () => {
    const r = await active();
    r.run(6000);
    r.reading.current = { faceCount: 0, brightness: 120 };
    r.run(6000);
    const s = await saved(r) && r.client.save.mock.calls.at(-1)[1];
    const c = s.counters;
    expect(total(c)).toBe(12000); // every playing millisecond is in exactly one bucket
    expect(c.facingMs).toBeGreaterThanOrEqual(5600); // facing is believed after 1 s, and stays until "no face" has held for 2 s
    expect(c.noFaceMs).toBeGreaterThanOrEqual(3600);
    expect(c.awayMs).toBe(0);
    expect(c.lowConfidenceMs).toBeLessThanOrEqual(1600); // only the first second, before anything was believed
    expect(s.intervals.map((x) => x.k)).toEqual(['p', 'a']);
    r.reading.current = FACING;
    r.run(6000);
    const s2 = (await saved(r)) && r.client.save.mock.calls.at(-1)[1];
    expect(s2.intervals.map((x) => x.k)).toEqual(['p', 'a', 'p']); // and back again
    expect(total(s2.counters)).toBe(18000);
  });

  test('looking away needs to last (3 s); a glance is never recorded as away', async () => {
    const r = await active();
    r.run(4000);
    r.reading.current = { ...FACING, yaw: 70 };
    r.run(2000);
    r.reading.current = FACING;
    r.run(4000);
    expect((await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters.awayMs).toBe(0);
    r.reading.current = { ...FACING, yaw: 70 };
    r.run(8000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.awayMs).toBeGreaterThanOrEqual(4000);
    expect(total(c)).toBe(18000);
  });

  test('doubtful readings are never "away": dark frame, tiny face, face off the edge, detector error all count as low confidence', async () => {
    for (const reading of [{ ...FACING, brightness: 5 }, { ...FACING, faceSize: 0.03 }, { ...FACING, inFrame: false }, { ...FACING, yaw: 60, brightness: 5 }, { faceCount: -1 }, { ...FACING, yaw: undefined }]) {
      const r = await active();
      r.reading.current = reading;
      r.run(8000);
      const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
      expect(c.awayMs).toBe(0);
      expect(c.noFaceMs).toBe(0);
      expect(c.facingMs).toBe(0);
      expect(c.lowConfidenceMs).toBe(8000);
    }
    const r = await active({ detectThrows: true });
    r.run(4000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.lowConfidenceMs).toBe(4000);
  });

  test('a dark camera with no face is "not enough confidence", never "face absent"', async () => {
    const r = await active();
    r.reading.current = { faceCount: 0, brightness: 4 };
    r.run(8000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.noFaceMs).toBe(0);
    expect(c.lowConfidenceMs).toBe(8000);
  });

  test('more than one face is only counted: never "away", never "absent", and no extra data is kept about anyone', async () => {
    const r = await active();
    r.reading.current = { faceCount: 3, yaw: 80, pitch: 0, faceSize: 0.4, brightness: 120, inFrame: true };
    r.run(8000);
    const s = (await saved(r)) && r.client.save.mock.calls.at(-1)[1];
    expect(s.counters.multiFaceMs).toBeGreaterThanOrEqual(5600);
    expect(s.counters.awayMs).toBe(0);
    expect(s.counters.noFaceMs).toBe(0);
    expect(Object.keys(s).sort()).toEqual(['counters', 'intervals']); // counters and presence intervals only
    expect(JSON.stringify(s)).not.toMatch(/landmark|embedding|image|yaw|pitch|face\b/i);
  });

  test('a hidden tab stops the camera at once, is paused time, and stays paused until the student presses Resume', async () => {
    const r = await active();
    r.run(2000);
    r.doc.visibilityState = 'hidden';
    r.handlers['doc:visibilitychange']();
    expect(r.cameraOn()).toBe(false); // the camera is released immediately
    expect(r.session.status().phase).toBe('paused');
    expect(r.session.status().reason).toBe('tab_hidden');
    const calls = r.vision.detect.mock.calls.length;
    r.run(4000);
    expect(r.vision.detect.mock.calls.length).toBe(calls);
    r.doc.visibilityState = 'visible';
    r.handlers['doc:visibilitychange']();
    expect(r.cameraOn()).toBe(false); // coming back does NOT turn the camera on again by itself
    expect(r.session.status().phase).toBe('paused');
    r.run(2000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.pausedMs).toBe(6000);
    expect(total(c)).toBe(2000);
  });

  test('after a hidden tab, Resume (a click) turns the camera on again and tracking continues', async () => {
    const r = await active();
    r.run(2000);
    r.doc.visibilityState = 'hidden';
    r.handlers['doc:visibilitychange']();
    r.doc.visibilityState = 'visible';
    r.handlers['doc:visibilitychange']();
    expect(await r.session.resume()).toBe(true);
    expect(r.cameraOn()).toBe(true);
    expect(r.session.status().phase).toBe('active');
    r.run(2000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(total(c)).toBe(4000);
  });

  test('the camera is never opened by a Resume that was not pressed, even if the page becomes visible repeatedly', async () => {
    const r = await active();
    r.doc.visibilityState = 'hidden';
    r.handlers['doc:visibilitychange']();
    const starts = r.camera.start.mock.calls.length;
    for (let i = 0; i < 3; i += 1) {
      r.doc.visibilityState = 'visible';
      r.handlers['doc:visibilitychange']();
      r.doc.visibilityState = 'hidden';
      r.handlers['doc:visibilitychange']();
    }
    expect(r.camera.start.mock.calls.length).toBe(starts);
    expect(r.cameraOn()).toBe(false);
  });

  test('a stalled sampler (a long gap) is an interruption, not a state', async () => {
    const r = await active();
    r.run(2000);
    r.clock.t += 10000;
    r.session.sampleOnce();
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.interruptedMs).toBeGreaterThanOrEqual(8000);
    expect(total(c)).toBeLessThanOrEqual(4000);
  });
});

describe('Pause, Resume, Stop', () => {
  test('Pause releases the camera and stops analysing; Resume asks for it again and tracking continues', async () => {
    const r = await active();
    r.run(2000);
    r.session.pause();
    expect(r.session.status()).toMatchObject({ phase: 'paused', cameraActive: false });
    expect(r.cameraOn()).toBe(false);
    const calls = r.vision.detect.mock.calls.length;
    r.clock.t += 5000;
    r.session.sampleOnce();
    expect(r.vision.detect.mock.calls.length).toBe(calls);
    expect(await r.session.resume()).toBe(true);
    expect(r.session.status()).toMatchObject({ phase: 'active', cameraActive: true });
    r.run(2000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.pausedMs).toBe(5000);
  });

  test('Resume with the camera gone becomes an interruption that waits for another click (no automatic retry)', async () => {
    const r = await active();
    r.session.pause();
    r.camera.start.mockImplementationOnce(async () => { throw new Error('camera_busy'); });
    expect(await r.session.resume()).toBe(false);
    expect(r.session.status().phase).toBe('interrupted');
    expect(r.timeouts.size).toBe(0);
    expect(r.cameraOn()).toBe(false);
  });

  test('Stop: the camera is released FIRST, then the server is told; the report arrives; stopping twice is harmless', async () => {
    const r = await active();
    r.run(4000);
    const done = r.session.stop('student_stopped');
    expect(r.cameraOn()).toBe(false); // synchronously, before any network call completes
    expect(r.log.indexOf('camera.stop')).toBeLessThan(r.log.indexOf('server.end:student_stopped') === -1 ? Infinity : r.log.indexOf('server.end:student_stopped'));
    await done;
    expect(r.session.status()).toMatchObject({ phase: 'stopped', cameraActive: false, report: { lectureId: 'L1' } });
    expect(r.intervals.size).toBe(0);
    expect(Object.keys(r.handlers)).toEqual([]);
    await r.session.stop('student_stopped');
    expect(r.client.end).toHaveBeenCalledTimes(1);
    expect(r.vision.close).toHaveBeenCalled();
  });

  test('leaving the page (pagehide) stops the camera and ends the session with keepalive', async () => {
    const r = await active();
    r.handlers['win:pagehide']();
    expect(r.cameraOn()).toBe(false);
    expect(r.client.end).toHaveBeenCalledTimes(1);
    expect(r.client.end.mock.calls[0][2]).toBe('page_left');
    expect(r.client.end.mock.calls[0][3]).toEqual({ keepalive: true });
  });

  test('unmount / lecture end / consent withdrawn all go through stop(): camera off at once, session ended with the reason', async () => {
    for (const why of ['left', 'lecture_ended', 'eligibility_failed']) {
      const r = await active();
      await r.session.stop(why);
      expect(r.cameraOn()).toBe(false);
      expect(r.client.end.mock.calls[0][2]).toBe(why);
    }
  });
});

describe('the server stays in charge', () => {
  test.each([403])('a refused save (%i) ends tracking at once: camera off, loops cleared, server told', async (status) => {
    const r = await active({ save: { ok: false, status, body: { code: 'tracking_revoked' } } });
    r.run(2000);
    await r.session.save();
    expect(r.cameraOn()).toBe(false);
    expect(r.session.status().phase).toBe('stopped');
    expect(r.session.status().reason).toBe('eligibility_failed');
    expect(r.intervals.size).toBe(0);
    expect(r.client.end).toHaveBeenCalledTimes(1);
  });

  test.each([404, 409])('a save the server says is gone or finished (%i): stop the camera and do not send an end', async (status) => {
    const r = await active({ save: { ok: false, status, body: {} } });
    await r.session.save();
    expect(r.cameraOn()).toBe(false);
    expect(r.session.status().reason).toBe('session_closed');
    expect(r.client.end).not.toHaveBeenCalled();
  });

  test.each([0, 500, 429])('a failure that is not a refusal (%i) keeps tracking going; the next save sends the cumulative totals again', async (status) => {
    const r = await active({ save: { ok: false, status, body: {} } });
    r.run(2000);
    await r.session.save();
    expect(r.session.status().phase).toBe('active');
    r.run(2000);
    await r.session.save();
    const [a, b] = r.client.save.mock.calls.map((x) => total(x[1].counters));
    expect(b).toBeGreaterThan(a); // cumulative, so nothing is lost and nothing is counted twice
  });

  test('what is sent is only counters and intervals: no percentages, no ids, no images', async () => {
    const r = await active();
    r.run(4000);
    await r.session.save();
    const [sid, payload] = r.client.save.mock.calls[0];
    expect(sid).toBe(SID);
    expect(Object.keys(payload).sort()).toEqual(['counters', 'intervals']);
    expect(Object.keys(payload.counters).sort()).toEqual(['awayMs', 'facingMs', 'interruptedMs', 'interruptions', 'lowConfidenceMs', 'multiFaceMs', 'noFaceMs', 'pausedMs']);
  });
});

describe('camera interruption: never reopened automatically', () => {
  test('a lost camera is an interruption; nothing reopens it until the student presses Restart camera, then tracking continues', async () => {
    const r = await active();
    r.run(2000);
    r.interrupt();
    expect(r.session.status().phase).toBe('interrupted');
    expect(r.timeouts.size).toBe(0); // no reconnect timer exists
    const starts = r.camera.start.mock.calls.length;
    r.clock.t += 60000;
    r.run(4000);
    expect(r.camera.start.mock.calls.length).toBe(starts); // a minute and more passed: still not reopened
    expect(r.cameraOn()).toBe(false);
    expect(await r.session.resume()).toBe(true); // an explicit click
    expect(r.session.status()).toMatchObject({ phase: 'active', cameraActive: true });
    r.run(2000);
    const c = (await saved(r)) && r.client.save.mock.calls.at(-1)[1].counters;
    expect(c.interruptions).toBe(1);
    expect(c.interruptedMs).toBeGreaterThanOrEqual(60000);
  });

  test('a failed restart stays interrupted and does not retry by itself', async () => {
    const r = await active();
    r.interrupt();
    r.camera.start.mockImplementation(async () => { throw new Error('camera_busy'); });
    expect(await r.session.resume()).toBe(false);
    expect(r.session.status().phase).toBe('interrupted');
    expect(r.timeouts.size).toBe(0);
    const starts = r.camera.start.mock.calls.length;
    r.run(4000);
    expect(r.camera.start.mock.calls.length).toBe(starts);
  });

  test('an interruption while the student has paused is ignored (the camera is already off)', async () => {
    const r = await active();
    r.session.pause();
    r.interrupt();
    expect(r.session.status().phase).toBe('paused');
    expect(r.timeouts.size).toBe(0);
  });
});

// Deferred camera: getUserMedia can sit on a permission prompt for a long time. Whatever happens meanwhile must win.
function deferredCamera(r) {
  let release;
  const pending = new Promise((res) => { release = res; });
  r.camera.start.mockImplementation(async () => { await pending; r.log.push('camera.start'); r.__on(); });
  return release;
}
async function rigWithDeferrable(over) {
  const r = await active(over);
  // expose a way for the deferred start to switch the (fake) camera on
  r.__on = () => { r.camera.isActive = () => true; r.__open = true; };
  r.camera.stop.mockImplementation(() => { r.log.push('camera.stop'); r.__open = false; r.camera.isActive = () => false; });
  return r;
}

describe('camera permission races (deferred mock)', () => {
  test('Stop pressed while the Resume permission prompt is open: the stream that opens afterwards is closed at once', async () => {
    const r = await rigWithDeferrable();
    r.session.pause();
    const release = deferredCamera(r);
    const p = r.session.resume();
    await r.session.stop('student_stopped');
    release();
    expect(await p).toBe(false);
    expect(r.__open).toBe(false); // closed again
    expect(r.session.status()).toMatchObject({ phase: 'stopped', cameraActive: false });
    r.run(4000);
    expect(r.session.status().phase).toBe('stopped'); // never flips back to active
  });

  test('tab hidden while the Resume permission prompt is open: the camera is closed and tracking stays paused', async () => {
    const r = await rigWithDeferrable();
    r.session.pause();
    const release = deferredCamera(r);
    const p = r.session.resume();
    r.doc.visibilityState = 'hidden';
    r.handlers['doc:visibilitychange']();
    release();
    expect(await p).toBe(false);
    expect(r.__open).toBe(false);
    expect(r.session.status()).toMatchObject({ phase: 'paused', reason: 'tab_hidden' });
  });

  test('Resume is refused while the tab is hidden', async () => {
    const r = await active();
    r.session.pause();
    r.doc.visibilityState = 'hidden';
    const starts = r.camera.start.mock.calls.length;
    expect(await r.session.resume()).toBe(false);
    expect(r.camera.start.mock.calls.length).toBe(starts);
  });

  test('route exit (stop) during the Restart camera prompt after a lost camera closes the new stream', async () => {
    const r = await rigWithDeferrable();
    r.interrupt();
    const release = deferredCamera(r);
    const p = r.session.resume();
    await r.session.stop('left');
    release();
    await p;
    expect(r.__open).toBe(false);
    expect(r.session.status().phase).toBe('stopped');
  });

  test('Stop during the FIRST permission prompt: the stream that opens afterwards is closed and the server record is closed', async () => {
    const r = rig();
    let release;
    const pending = new Promise((res) => { release = res; });
    let open = false;
    r.camera.start.mockImplementation(async () => { await pending; open = true; });
    r.camera.stop.mockImplementation(() => { open = false; });
    const p = r.session.start();
    for (let i = 0; i < 6; i += 1) await Promise.resolve(); // reach the open prompt
    const stopped = r.session.stop('student_stopped');
    release();
    expect(await p).toBe(false);
    await stopped;
    expect(open).toBe(false);
    expect(r.client.end).toHaveBeenCalled();
    expect(r.session.status().phase).toBe('stopped');
  });

  test('tab hidden during the FIRST permission prompt: the visibility listener already exists, the camera is closed, nothing is tracked', async () => {
    const r = rig();
    let release;
    const pending = new Promise((res) => { release = res; });
    let open = false;
    r.camera.start.mockImplementation(async () => { await pending; open = true; });
    r.camera.stop.mockImplementation(() => { open = false; });
    const p = r.session.start();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(r.handlers['doc:visibilitychange']).toBeDefined(); // registered BEFORE the prompt resolves
    r.doc.visibilityState = 'hidden';
    r.handlers['doc:visibilitychange']();
    release();
    expect(await p).toBe(false);
    expect(open).toBe(false);
    expect(r.session.status()).toMatchObject({ phase: 'off', reason: 'tab_hidden', cameraActive: false });
    expect(r.intervals.size).toBe(0);
    expect(r.client.end).toHaveBeenCalled();
  });

  test('N1: Stop then Start while the first permission prompt is still open: no second flow; the first closes everything; a later Start works', async () => {
    const r = rig();
    let release;
    const pending = new Promise((res) => { release = res; });
    let open = false;
    r.camera.start.mockImplementationOnce(async () => { await pending; open = true; });
    r.camera.stop.mockImplementation(() => { open = false; });
    const p = r.session.start();
    for (let i = 0; i < 6; i += 1) await Promise.resolve(); // the first prompt is open
    expect(r.client.start).toHaveBeenCalledTimes(1);
    const stopped = r.session.stop('student_stopped');
    expect(r.session.status().phase).toBe('stopped');
    expect(await r.session.start()).toBe(false); // refused: the first flow is still unfinished
    expect(r.client.start).toHaveBeenCalledTimes(1); // no second server session, no second camera request
    expect(r.camera.start).toHaveBeenCalledTimes(1);
    release();
    expect(await p).toBe(false);
    await stopped;
    expect(open).toBe(false); // the stream the first prompt opened was closed
    expect(r.session.status().phase).toBe('stopped');
    expect(r.intervals.size).toBe(0); // no timer leaked
    expect(r.client.end).toHaveBeenCalledTimes(1); // the first server record was closed exactly once
    expect(await r.session.start()).toBe(true); // the first flow is over: a new Start works normally
    expect(r.client.start).toHaveBeenCalledTimes(2);
    expect(r.session.status().phase).toBe('active');
    expect(r.intervals.size).toBe(2); // exactly one sampling and one save timer
  });

  test('N1: Stop then Start while the SERVER start call is still pending is also refused until it finishes', async () => {
    const r = rig();
    let release;
    r.client.start.mockImplementationOnce(() => new Promise((res) => { release = res; }));
    const p = r.session.start();
    await Promise.resolve();
    await r.session.stop('student_stopped');
    expect(await r.session.start()).toBe(false);
    expect(r.client.start).toHaveBeenCalledTimes(1);
    release({ ok: true, status: 200, body: { sessionId: 'sess-late' } });
    expect(await p).toBe(false);
    expect(r.camera.start).not.toHaveBeenCalled(); // the cancelled flow never touched the camera
    expect(r.client.end).toHaveBeenCalled(); // but the server record it created was closed
    expect(r.session.status().phase).toBe('stopped');
  });

  test('after Stop, nothing ever reopens the camera by itself', async () => {
    const r = await active();
    await r.session.stop('student_stopped');
    const starts = r.camera.start.mock.calls.length;
    r.interrupt();
    r.doc.visibilityState = 'visible';
    if (r.handlers['doc:visibilitychange']) r.handlers['doc:visibilitychange']();
    r.clock.t += 120000;
    expect(r.camera.start.mock.calls.length).toBe(starts);
    expect(r.cameraOn()).toBe(false);
    expect(r.timeouts.size).toBe(0);
  });
});

describe('duplicate tabs', () => {
  function channelPair() {
    const members = [];
    const make = () => {
      const m = { onmessage: null, closed: false, postMessage: (d) => members.filter((x) => x !== m && !x.closed).forEach((x) => x.onmessage && x.onmessage({ data: JSON.parse(JSON.stringify(d)) })), close: () => { m.closed = true; } };
      members.push(m);
      return m;
    };
    return make;
  }
  test('a second tab starting the same lecture stops the first tab\'s camera at once, without waiting for a save', async () => {
    const make = channelPair();
    const mk = async (over = {}) => {
      const r = rig();
      // rebuild the session with the shared channel factory
      const { createTrackingSession } = require('../trackingSession');
      r.session = createTrackingSession({ lectureId: 'L1', client: r.client, camera: r.camera, vision: r.vision, now: () => r.clock.t, scheduler: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} }, doc: r.doc, win: { addEventListener() {}, removeEventListener() {} }, makeChannel: make });
      await r.session.start();
      return r;
    };
    const a = await mk();
    expect(a.cameraOn()).toBe(true);
    const b = await mk();
    expect(b.cameraOn()).toBe(true);
    expect(a.cameraOn()).toBe(false); // the old tab's camera is off immediately
    expect(a.session.status()).toMatchObject({ phase: 'stopped', reason: 'superseded' });
    expect(b.session.status().phase).toBe('active'); // the new tab is untouched
  });

  test('a tab for a DIFFERENT lecture is not affected', async () => {
    const make = channelPair();
    const { createTrackingSession } = require('../trackingSession');
    const build = async (lectureId) => {
      const r = rig();
      r.session = createTrackingSession({ lectureId, client: r.client, camera: r.camera, vision: r.vision, now: () => r.clock.t, scheduler: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} }, doc: r.doc, win: { addEventListener() {}, removeEventListener() {} }, makeChannel: make });
      await r.session.start();
      return r;
    };
    const a = await build('L1');
    await build('L2');
    expect(a.session.status().phase).toBe('active');
  });

  test('without a channel the old tab still stops at its next save (the server answers 409)', async () => {
    const r = await active({ save: { ok: false, status: 409, body: { code: 'session_ended' } } });
    await r.session.save();
    expect(r.session.status().phase).toBe('stopped');
    expect(r.cameraOn()).toBe(false);
  });
});
