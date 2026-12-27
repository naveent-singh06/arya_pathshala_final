import { createCameraAdapter, mapCameraError, cameraFeatureEnabled } from '../cameraAdapter';
import { createVisionEngine, defaultLoader, sampleFromResult, MODEL } from '../visionEngine';
import { createEngagementClient } from '../engagementClient';

jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({ 'X-Firebase-AppCheck': 'tok' }) }));

const track = () => { const t = { readyState: 'live', stop: jest.fn(() => { t.readyState = 'ended'; }), onended: null }; return t; };
const fakeStream = () => { const tr = track(); return { tr, getTracks: () => [tr] }; };
const fakeDoc = () => ({ createElement: () => ({ play: async () => {}, pause() {}, getContext: () => null }) });

describe('cameraAdapter', () => {
  test('feature flag is off unless exactly "true"', () => {
    expect(cameraFeatureEnabled({})).toBe(false);
    expect(cameraFeatureEnabled({ REACT_APP_FACE_TRACKER_CAMERA: '1' })).toBe(false);
    expect(cameraFeatureEnabled({ REACT_APP_FACE_TRACKER_CAMERA: 'true' })).toBe(true);
  });
  test('flag off: never calls getUserMedia', async () => {
    const md = { getUserMedia: jest.fn() };
    const cam = createCameraAdapter({ mediaDevices: md, enabled: false, doc: fakeDoc() });
    expect(cam.available).toBe(false);
    await expect(cam.start()).rejects.toThrow('feature_disabled');
    expect(md.getUserMedia).not.toHaveBeenCalled();
  });
  test('no mediaDevices: unsupported', async () => {
    const cam = createCameraAdapter({ mediaDevices: null, enabled: true, doc: fakeDoc() });
    await expect(cam.start()).rejects.toThrow('camera_unsupported');
  });
  test.each([['NotAllowedError', 'permission_denied'], ['SecurityError', 'permission_denied'], ['NotFoundError', 'no_camera'], ['NotReadableError', 'camera_busy'], ['Weird', 'camera_error']])('%s -> %s', async (name, code) => {
    expect(mapCameraError({ name })).toBe(code);
    const md = { getUserMedia: jest.fn(async () => { const e = new Error('x'); e.name = name; throw e; }) };
    const cam = createCameraAdapter({ mediaDevices: md, enabled: true, doc: fakeDoc() });
    await expect(cam.start()).rejects.toThrow(code);
    expect(cam.isActive()).toBe(false);
  });
  test('asks for video only, small and slow; stop releases every track; stop twice is safe; ended track = interruption', async () => {
    const s = fakeStream();
    const md = { getUserMedia: jest.fn(async () => s) };
    const cam = createCameraAdapter({ mediaDevices: md, enabled: true, doc: fakeDoc() });
    const lost = jest.fn();
    cam.onInterrupted(lost);
    await cam.start();
    const c = md.getUserMedia.mock.calls[0][0];
    expect(c.audio).toBe(false);
    expect(c.video.frameRate.max).toBeLessThanOrEqual(15);
    expect(c.video.width.ideal).toBeLessThanOrEqual(320);
    expect(cam.isActive()).toBe(true);
    s.tr.onended();
    expect(lost).toHaveBeenCalledTimes(1);
    cam.stop(); cam.stop();
    expect(s.tr.stop).toHaveBeenCalled();
    expect(cam.isActive()).toBe(false);
    s.tr.onended && s.tr.onended();
    expect(lost).toHaveBeenCalledTimes(1); // a deliberate stop is not an interruption
  });
});

describe('visionEngine', () => {
  const pts = (x0, x1, y0, y1) => [{ x: x0, y: y0 }, { x: x1, y: y1 }];
  test('sampleFromResult: no face, one face, two faces (two are only counted)', () => {
    expect(sampleFromResult({ faceLandmarks: [] }, { brightness: 100 })).toEqual({ faceCount: 0, brightness: 100 });
    expect(sampleFromResult({ faceLandmarks: [pts(0.3, 0.6, 0.2, 0.7), pts(0.1, 0.2, 0.1, 0.2)] }, { brightness: 100 })).toEqual({ faceCount: 2, brightness: 100 });
    const one = sampleFromResult({ faceLandmarks: [pts(0.3, 0.6, 0.2, 0.7)] }, { brightness: 100 });
    expect(one.faceCount).toBe(1);
    expect(one.faceSize).toBeCloseTo(0.5);
    expect(one.inFrame).toBe(true);
    expect(sampleFromResult({ faceLandmarks: [pts(0.0, 0.6, 0.2, 0.7)] }).inFrame).toBe(false);
  });
  test('the real loader refuses while the model is not approved, and fetches nothing', async () => {
    expect(MODEL.sha256).toBeNull();
    global.fetch = jest.fn();
    await expect(defaultLoader()).rejects.toThrow('model_not_approved');
    expect(global.fetch).not.toHaveBeenCalled();
  });
  test('missing model file -> model_unavailable', async () => {
    global.fetch = jest.fn(async () => ({ ok: false }));
    await expect(defaultLoader({ ...MODEL, sha256: 'a'.repeat(64) })).rejects.toThrow('model_unavailable');
  });
  test('detect never throws: before init, or when the model throws, it is "no usable reading"', async () => {
    const e = createVisionEngine({ loader: async () => ({ detectForVideo: () => { throw new Error('x'); }, close() {} }), doc: fakeDoc() });
    expect(e.detect({}, 1)).toEqual({ faceCount: -1 });
    await e.init();
    expect(e.detect({}, 1)).toEqual({ faceCount: -1 });
    e.close();
    expect(e.detect({}, 2)).toEqual({ faceCount: -1 });
  });
  test('close releases the model', async () => {
    const close = jest.fn();
    const e = createVisionEngine({ loader: async () => ({ detectForVideo: () => ({ faceLandmarks: [] }), close }), doc: fakeDoc() });
    await e.init(); e.close();
    expect(close).toHaveBeenCalled();
  });
});

describe('engagementClient', () => {
  const mk = (fetchImpl, token = 'T') => createEngagementClient({ getToken: async () => token, fetchImpl });
  test('sends the token, App Check header and only the named payload', async () => {
    const f = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ sessionId: 'x' }) }));
    const r = await mk(f).start('L1');
    expect(r).toEqual({ ok: true, status: 200, body: { sessionId: 'x' } });
    const [url, opt] = f.mock.calls[0];
    expect(url).toBe('/api/engagement');
    expect(opt.headers.Authorization).toBe('Bearer T');
    expect(opt.headers['X-Firebase-AppCheck']).toBe('tok');
    expect(JSON.parse(opt.body)).toEqual({ action: 'start', lectureId: 'L1' });
  });
  test('no token: no request at all', async () => {
    const f = jest.fn();
    expect((await mk(f, null).start('L1')).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  test('network failure and bad JSON never throw', async () => {
    expect(await mk(async () => { throw new Error('net'); }).myReports()).toEqual({ ok: false, status: 0, body: {} });
    expect(await mk(async () => ({ ok: false, status: 500, json: async () => { throw new Error('x'); } })).myReports()).toEqual({ ok: false, status: 500, body: {} });
  });
  test('end passes keepalive for page-leave', async () => {
    const f = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    await mk(f).end('s', { counters: {}, intervals: [] }, 'page_left', { keepalive: true });
    expect(f.mock.calls[0][1].keepalive).toBe(true);
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ action: 'end', reason: 'page_left' });
  });
});
