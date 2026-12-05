import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken } from "firebase/app-check";

// Firebase App Check (reCAPTCHA Enterprise / Fraud Defense). The site key is PUBLIC by design and comes
// from REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY so staging and production can use different keys.
// This file never throws into the page: if App Check cannot start, the website works exactly as before.

let appCheckInstance = null;
let started = false;

/**
 * Starts App Check once for the given Firebase app. Browser only. Returns the instance or null.
 * `env` and `sdk` are injectable for tests.
 */
export function initFirebaseAppCheck(app, env = process.env, sdk = { initializeAppCheck, ReCaptchaEnterpriseProvider }) {
  if (started) return appCheckInstance; // exactly once
  if (typeof window === "undefined" || !app) return null; // never during server-side rendering / tests without a browser
  const siteKey = String(env.REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY || "").trim();
  if (!siteKey) {
    started = true;
    // Name only - never a value.
    console.warn("[ARYA PATHSHALA] App Check is off: REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY is not set.");
    return null;
  }
  started = true;
  try {
    // Local development only: a debug token lets App Check work on localhost. It is never set in a
    // production build (NODE_ENV is "production" there), and it must be registered in the Firebase
    // Console by the project owner before it has any effect.
    if (env.NODE_ENV !== "production" && env.REACT_APP_APPCHECK_DEBUG === "true") {
      // eslint-disable-next-line no-restricted-globals
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    appCheckInstance = sdk.initializeAppCheck(app, {
      provider: new sdk.ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (error) {
    appCheckInstance = null;
    console.error("[ARYA PATHSHALA] App Check failed to start:", (error && error.code) || (error && error.message));
  }
  return appCheckInstance;
}

/** Test helper. */
export function _resetAppCheckForTests() {
  appCheckInstance = null;
  started = false;
}

/**
 * Returns { "X-Firebase-AppCheck": token } for custom API calls, or {} when App Check is off or no token
 * could be obtained. It never throws and never blocks a request for long failures: the request is simply
 * sent without the header (the server decides, see api/_lib/appCheck.js).
 */
export async function getAppCheckHeaders(sdkGetToken = getToken) {
  if (!appCheckInstance) return {};
  try {
    const result = await sdkGetToken(appCheckInstance, false);
    return result && result.token ? { "X-Firebase-AppCheck": result.token } : {};
  } catch (e) {
    return {};
  }
}
