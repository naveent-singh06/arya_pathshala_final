import { createProgressClient, formatDuration } from '../progressClient';

const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

test('my progress sends only the action with the signed-in token, never a uid', async () => {
  const fetchImpl = jest.fn(() => reply(200, { ok: true, items: [] }));
  const r = await createProgressClient({ getToken: () => Promise.resolve('tok'), fetchImpl }).myProgress();
  expect(r.ok).toBe(true);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe('/api/lecture-session');
  expect(JSON.parse(init.body)).toEqual({ action: 'my_progress' });
  expect(init.headers.Authorization).toBe('Bearer tok');
});

test('admin progress passes only the optional filters', async () => {
  const fetchImpl = jest.fn(() => reply(200, { ok: true, items: [], aggregates: [] }));
  const c = createProgressClient({ getToken: () => Promise.resolve('tok'), fetchImpl });
  await c.adminProgress({ courseId: 'class-10', reason: 'Weekly review' });
  await c.adminProgress({ lectureId: 'L1', reason: 'Weekly review' });
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: 'admin_progress', courseId: 'class-10', reason: 'Weekly review' });
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ action: 'admin_progress', lectureId: 'L1', reason: 'Weekly review' });
});

test('signed out, offline and server errors never throw', async () => {
  expect((await createProgressClient({ getToken: () => Promise.resolve(null), fetchImpl: jest.fn() }).myProgress()).status).toBe(401);
  expect((await createProgressClient({ getToken: () => Promise.resolve('t'), fetchImpl: () => Promise.reject(new Error('x')) }).myProgress()).ok).toBe(false);
  expect((await createProgressClient({ getToken: () => Promise.resolve('t'), fetchImpl: () => reply(403, { code: 'forbidden' }) }).adminProgress()).status).toBe(403);
});

test('formatDuration', () => {
  expect(formatDuration(65)).toBe('1m 05s');
  expect(formatDuration(3725)).toBe('1h 2m');
  expect(formatDuration(undefined)).toBe('0m 00s');
});
