import { getAppCheckHeaders } from '../components/Login/appCheck';
// Talks to /api/lecture-session. It never throws into the page and never blocks playback: if the
// server says no (or is unreachable) the lecture keeps playing and simply is not tracked.

export const SESSION_ENDPOINT = '/api/lecture-session';
export const SAVE_EVERY_MS = 15000;

export function createSessionController({ lectureId, getToken, timer, fetchImpl, endpoint = SESSION_ENDPOINT }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  let sessionId = null;
  let phase = 'idle'; // idle | starting | active | closed | unavailable
  let startPromise = null;
  let lastSaved = -1;
  let monitoring = null;
  let progress = null; // { resumePositionSeconds, completed, percent, durationSeconds, completionAvailable } from the server

  /** The evidence sent with every save: the parts of the video really played. The lecture length is NOT sent: the server only believes the admin-entered Duration. */
  function evidence() {
    return { coveredRanges: typeof timer.coverage === 'function' ? timer.coverage() : [] };
  }

  async function post(payload, { keepalive = false } = {}) {
    try {
      const token = await getToken();
      if (!token) return { ok: false, status: 401, body: {} };
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(await getAppCheckHeaders()) },
        body: JSON.stringify(payload),
        keepalive,
      });
      let body = {};
      try {
        body = await res.json();
      } catch (e) {
        body = {};
      }
      return { ok: res.ok, status: res.status, body };
    } catch (e) {
      return { ok: false, status: 0, body: {} };
    }
  }

  function start() {
    if (startPromise) return startPromise;
    phase = 'starting';
    startPromise = post({ action: 'start', lectureId }).then((r) => {
      if (phase === 'closed') return phase; // the student already left
      if (r.ok && r.body && r.body.sessionId) {
        sessionId = r.body.sessionId;
        monitoring = r.body.monitoring || null;
        progress = r.body.progress || null;
        phase = 'active';
      } else {
        phase = 'unavailable';
      }
      return phase;
    });
    return startPromise;
  }

  async function save() {
    if (phase !== 'active' || !sessionId) return false;
    const watched = timer.seconds();
    if (watched === lastSaved) return true; // nothing new
    const r = await post({ action: 'save', sessionId, watchedSeconds: watched, positionSeconds: timer.position(), ...evidence() });
    if (r.ok) lastSaved = watched;
    else if ([404, 409].includes(r.status)) phase = 'closed';
    return r.ok;
  }

  /** Ends the session once. Safe to call from unmount, pagehide and lecture change together. */
  async function end(reason = 'left', { keepalive = false } = {}) {
    if (phase === 'closed' || phase === 'idle') return false;
    if (phase === 'starting') await startPromise;
    if (phase !== 'active' || !sessionId) {
      phase = 'closed';
      return false;
    }
    phase = 'closed';
    const r = await post({ action: 'end', sessionId, reason, watchedSeconds: timer.seconds(), positionSeconds: timer.position(), ...evidence() }, { keepalive });
    return r.ok;
  }

  return { start, save, end, phase: () => phase, sessionId: () => sessionId, monitoring: () => monitoring, progress: () => progress };
}
