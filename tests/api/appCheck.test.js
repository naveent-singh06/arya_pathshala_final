const test = require('node:test');
const assert = require('node:assert');
const { createAppCheckGuard, getAppCheckMode } = require('../../api/_lib/appCheck');
const { ConfigError } = require('../../api/_lib/errors');
const { createLectureSessionHandler } = require('../../api/_lib/lectureSession');

const req = (token) => ({ method: 'POST', headers: token ? { 'x-firebase-appcheck': token } : {} });
const guard = (mode, verifyToken, logs = []) =>
  createAppCheckGuard({ verifyToken, env: { APP_CHECK_MODE: mode }, log: (m) => logs.push(m) });

test('mode defaults to off and unknown values are off', () => {
  assert.equal(getAppCheckMode({}), 'off');
  assert.equal(getAppCheckMode({ APP_CHECK_MODE: 'banana' }), 'off');
  assert.equal(getAppCheckMode({ APP_CHECK_MODE: ' Enforce ' }), 'enforce');
});

test('off: never verifies, never rejects', async () => {
  let called = false;
  const r = await guard('off', async () => { called = true; })(req(null), 't');
  assert.equal(r.result, 'skipped');
  assert.equal(called, false);
});

test('monitor: allows missing and invalid tokens but logs without the token', async () => {
  const logs = [];
  const bad = async () => { throw new Error('bad'); };
  assert.equal((await guard('monitor', bad, logs)(req(null), 't')).result, 'missing');
  assert.equal((await guard('monitor', bad, logs)(req('SECRET-TOKEN'), 't')).result, 'invalid');
  assert.equal(logs.length, 2);
  assert.ok(!logs.join(' ').includes('SECRET-TOKEN'));
  assert.equal((await guard('monitor', async () => ({}), logs)(req('ok'), 't')).result, 'valid');
});

test('enforce: valid passes; missing/invalid -> 401 app_check_failed; admin not configured -> 503', async () => {
  assert.equal((await guard('enforce', async () => ({}))(req('ok'), 't')).result, 'valid');
  await assert.rejects(guard('enforce', async () => ({}))(req(null), 't'), (e) => e.status === 401 && e.code === 'app_check_failed');
  await assert.rejects(guard('enforce', async () => { throw new Error('x'); })(req('t'), 't'), (e) => e.status === 401);
  await assert.rejects(guard('enforce', async () => { throw new ConfigError('x'); })(req('t'), 't'), (e) => e.status === 503);
});

test('lecture-session: enforce rejects before authentication; Authorization is still required when App Check passes', async () => {
  const mk = (verify) => createLectureSessionHandler({
    verifyIdToken: async () => { throw new Error('should not matter'); },
    db: {},
    appCheck: guard('enforce', verify),
  });
  const run = async (h, headers) => {
    const out = {};
    const res = { setHeader() {}, end(b) { out.body = JSON.parse(b); } };
    await h({ method: 'POST', headers, body: {} }, res);
    return { status: res.statusCode, ...out };
  };
  const noToken = await run(mk(async () => ({})), {});
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.code, 'app_check_failed');
  const withToken = await run(mk(async () => ({})), { 'x-firebase-appcheck': 'ok' });
  assert.equal(withToken.status, 401);
  assert.equal(withToken.body.code, 'unauthenticated'); // App Check is not a login
});
