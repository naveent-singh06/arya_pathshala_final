'use strict';

// Optional Firebase App Check verification for custom API routes.
//
// App Check proves the request comes from the real Arya Pathshala website. It is NOT a login:
// every route still requires the signed-in student's Firebase ID token (see auth.js). It runs in one of
// three modes, chosen by the server environment variable APP_CHECK_MODE:
//   off      (default, also used for any unknown value) - nothing is checked, nothing is logged.
//   monitor  - the X-Firebase-AppCheck header is verified and the outcome is logged, but every request is
//              still allowed. Use this to see how many real requests carry a valid token before enforcing.
//   enforce  - a missing or invalid token is refused with 401 `app_check_failed`.
// Tokens are never logged or returned.

const { HttpError, ConfigError } = require('./errors');

const MODES = ['off', 'monitor', 'enforce'];
const HEADER = 'x-firebase-appcheck';

function getAppCheckMode(env = process.env) {
  const v = String((env && env.APP_CHECK_MODE) || 'off').trim().toLowerCase();
  return MODES.includes(v) ? v : 'off';
}

function readHeader(req) {
  const h = req && req.headers ? req.headers[HEADER] : undefined;
  const v = Array.isArray(h) ? h[0] : h;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * Returns async check(req, routeName). `verifyToken(token)` is injected (Firebase Admin in production).
 * Resolves { mode, result } where result is 'skipped' | 'valid' | 'missing' | 'invalid' | 'unavailable';
 * rejects with HttpError only in enforce mode.
 */
function createAppCheckGuard({ verifyToken, env, log } = {}) {
  const logger = log || ((msg) => console.warn(msg));
  return async function checkAppCheck(req, routeName = 'api') {
    const mode = getAppCheckMode(env || process.env);
    if (mode === 'off') return { mode, result: 'skipped' };

    let result;
    const token = readHeader(req);
    if (!token) {
      result = 'missing';
    } else {
      try {
        await verifyToken(token);
        result = 'valid';
      } catch (err) {
        result = err instanceof ConfigError ? 'unavailable' : 'invalid';
      }
    }

    if (result === 'valid') return { mode, result };
    if (mode === 'monitor') {
      logger(`[app-check] monitor: ${routeName} request had ${result} App Check token (allowed)`);
      return { mode, result };
    }
    if (result === 'unavailable') {
      throw new HttpError(503, 'not_configured', 'This service is not configured on the server yet.');
    }
    throw new HttpError(401, 'app_check_failed', 'This request could not be verified. Please reload the page and try again.');
  };
}

module.exports = { getAppCheckMode, createAppCheckGuard, MODES, HEADER };
