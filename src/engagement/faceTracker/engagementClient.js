import { getAppCheckHeaders } from '../../components/Login/appCheck';

// Talks to /api/engagement. Never throws. A failure is { ok: false } and the caller treats it as "tracking OFF".

export const ENGAGEMENT_ENDPOINT = '/api/engagement';
const TOKEN_FRESH_MS = 50 * 60 * 1000; // sign-in tokens last an hour; a cached one is used only while younger than this

export function createEngagementClient({ getToken, fetchImpl, endpoint = ENGAGEMENT_ENDPOINT, now = Date.now }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  let cache = null; // { token, headers, atMs } - kept in memory only, never stored

  const request = (payload, token, headers, keepalive) => doFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify(payload),
    keepalive,
  });

  async function settle(promise) {
    try {
      const res = await promise;
      let body = {};
      try { body = await res.json(); } catch (e) { body = {}; }
      return { ok: res.ok, status: res.status, body };
    } catch (e) {
      return { ok: false, status: 0, body: {} };
    }
  }

  /** Keeps a fresh token and App Check header ready, so a page-leave request can be sent immediately. */
  async function prime() {
    try {
      const token = await getToken();
      if (token) cache = { token, headers: await getAppCheckHeaders(), atMs: now() };
    } catch (e) {
      /* the next normal call will try again */
    }
  }

  function post(payload, { keepalive = false } = {}) {
    // Leaving the page: there is no time to wait for a token, so use the ready one and send in the same tick.
    if (keepalive && cache && now() - cache.atMs < TOKEN_FRESH_MS) {
      try {
        return settle(request(payload, cache.token, cache.headers, true));
      } catch (e) {
        return Promise.resolve({ ok: false, status: 0, body: {} });
      }
    }
    return (async () => {
      try {
        const token = await getToken();
        if (!token) return { ok: false, status: 401, body: {} };
        return await settle(request(payload, token, await getAppCheckHeaders(), keepalive));
      } catch (e) {
        return { ok: false, status: 0, body: {} };
      }
    })();
  }

  return {
    prime,
    start: (lectureId) => post({ action: 'start', lectureId }),
    save: (sessionId, snapshot) => post({ action: 'save', sessionId, engagement: snapshot }),
    end: (sessionId, snapshot, reason, opts) => post({ action: 'end', sessionId, reason, engagement: snapshot }, opts),
    report: (sessionId) => post({ action: 'report', sessionId }),
    myReports: () => post({ action: 'my_reports' }),
    /** Deletes the student's camera-tracking data only (not consent records, watch time or the account). */
    deleteMyReports: () => post({ action: 'delete_my_reports' }),
    adminWindow: (lectureId) => post({ action: 'admin_window', lectureId }),
    adminSetWindow: (lectureId, closesAtMs, reason) => post({ action: 'admin_set_window', lectureId, closesAtMs, reason }),
    adminCloseWindow: (lectureId, reason) => post({ action: 'admin_close_window', lectureId, reason }),
    adminReports: (lectureId, reason) => post({ action: 'admin_reports', lectureId, reason }),
  };
}
