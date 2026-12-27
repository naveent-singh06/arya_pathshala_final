import { initFirebaseAppCheck, getAppCheckHeaders, _resetAppCheckForTests } from "../appCheck";

const fakeSdk = () => {
  const calls = [];
  return {
    calls,
    ReCaptchaEnterpriseProvider: function (key) { this.key = key; },
    initializeAppCheck: (app, opts) => { calls.push({ app, opts }); return { fake: true }; },
  };
};

beforeEach(() => { _resetAppCheckForTests(); jest.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => jest.restoreAllMocks());

test("missing site key: skipped safely, warns with the variable NAME only", () => {
  const sdk = fakeSdk();
  expect(initFirebaseAppCheck({}, {}, sdk)).toBeNull();
  expect(sdk.calls).toHaveLength(0);
  expect(console.warn.mock.calls[0][0]).toMatch(/REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY/);
});

test("with a site key: initialises once with auto-refresh and the enterprise provider", () => {
  const sdk = fakeSdk();
  const env = { REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY: "site-key-123", NODE_ENV: "production" };
  const a = initFirebaseAppCheck({}, env, sdk);
  const b = initFirebaseAppCheck({}, env, sdk);
  expect(a).toBe(b);
  expect(sdk.calls).toHaveLength(1);
  expect(sdk.calls[0].opts.isTokenAutoRefreshEnabled).toBe(true);
  expect(sdk.calls[0].opts.provider.key).toBe("site-key-123");
});

test("debug token flag is ignored in production builds", () => {
  delete self.FIREBASE_APPCHECK_DEBUG_TOKEN;
  initFirebaseAppCheck({}, { REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY: "k", REACT_APP_APPCHECK_DEBUG: "true", NODE_ENV: "production" }, fakeSdk());
  expect(self.FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
});

test("an SDK failure never throws into the page", () => {
  const sdk = fakeSdk();
  sdk.initializeAppCheck = () => { throw Object.assign(new Error("x"), { code: "appCheck/boom" }); };
  jest.spyOn(console, "error").mockImplementation(() => {});
  expect(initFirebaseAppCheck({}, { REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY: "k" }, sdk)).toBeNull();
});

test("headers: empty when off, token header when on, empty if token fetch fails", async () => {
  expect(await getAppCheckHeaders(async () => ({ token: "t" }))).toEqual({});
  initFirebaseAppCheck({}, { REACT_APP_RECAPTCHA_ENTERPRISE_SITE_KEY: "k" }, fakeSdk());
  expect(await getAppCheckHeaders(async () => ({ token: "abc" }))).toEqual({ "X-Firebase-AppCheck": "abc" });
  expect(await getAppCheckHeaders(async () => { throw new Error("no"); })).toEqual({});
});
