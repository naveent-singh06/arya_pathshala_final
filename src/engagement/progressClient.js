import { getAppCheckHeaders } from '../components/Login/appCheck';

// Reads lecture progress (browser-reported playback, checked by the server for plausibility) from /api/lecture-session. Never throws: a failure is { ok: false }.
// The server decides who is asking from the signed-in token; nothing here can widen what comes back.

export const PROGRESS_ENDPOINT = '/api/lecture-session';

export function createProgressClient({ getToken, fetchImpl, endpoint = PROGRESS_ENDPOINT }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  async function post(payload) {
    try {
      const token = await getToken();
      if (!token) return { ok: false, status: 401, body: {} };
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(await getAppCheckHeaders()) },
        body: JSON.stringify(payload),
      });
      let body = {};
      try { body = await res.json(); } catch (e) { body = {}; }
      return { ok: res.ok, status: res.status, body };
    } catch (e) {
      return { ok: false, status: 0, body: {} };
    }
  }
  return {
    myProgress: () => post({ action: 'my_progress' }),
    adminProgress: ({ courseId, lectureId, reason } = {}) => post({ action: 'admin_progress', ...(courseId ? { courseId } : {}), ...(lectureId ? { lectureId } : {}), reason }),
  };
}

export const formatDuration = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
};
