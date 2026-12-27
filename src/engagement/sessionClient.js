import { getAppCheckHeaders } from '../components/Login/appCheck';
// Talks to /api/lecture-session. It never throws into the page and never blocks playback: if the
// server says no (or is unreachable) the lecture keeps playing and simply is not tracked.

export const SESSION_ENDPOINT = '/api/lecture-session';
export const SAVE_EVERY_MS = 15000;

export function createSessionController({ lectureId, getToken, timer, fetchImpl, endpoint = SESSION_ENDPOINT, now = Date.now }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  let sessionId = null;
  let phase = 'idle'; // idle | starting | active | closed | unavailable
  let startPromise = null;
  let lastSaved = '';
  let monitoring = null;
  let progress = null; // { resumePositionSeconds, completed, percent, durationSeconds, completionAvailable } from the server
  let failure = null; // { kind: 'start' | 'save' | 'closed', status } for the last failure; cleared by the next success
  let lastSave = null; // { ok, atMs } for the LATEST save attempt that went to the server
  const listeners = new Set();
  let attendance = null; // the server's attendance state for this lecture ({ state, ... }); null when attendance is not switched on. The page never works it out itself.

  /**
   * What the student can truthfully be told. Never 'saved' unless the latest save really succeeded.
   * available = the session is being opened; active = the server accepted the session; saved = active AND the latest save succeeded;
   * unavailable = the server said this lecture is not tracked (403/404); failed = something went wrong (network, sign-in, server, a
   * rejected or lost session); ended = the student left. The video itself plays in every one of these states.
   */
  function status() {
    if (phase === 'idle') return { state: 'idle' };
    if (phase === 'starting') return { state: 'available' };
    if (phase === 'unavailable') return failure && [403, 404].includes(failure.status) ? { state: 'unavailable' } : { state: 'failed', reason: 'start', httpStatus: failure ? failure.status : 0 };
    if (failure && failure.kind === 'closed') return { state: 'failed', reason: 'closed', httpStatus: failure.status };
    if (phase === 'closed') return { state: 'ended' };
    if (failure && failure.kind === 'save') return { state: 'failed', reason: 'save', httpStatus: failure.status };
    if (lastSave && lastSave.ok && lastSave.watched > 0) return { state: 'saved', savedAtMs: lastSave.atMs }; // a zero-second save has no progress to announce
    return { state: 'active' };
  }
  const emit = () => { const s = status(); listeners.forEach((fn) => { try { fn(s); } catch (e) { /* a listener must never break tracking */ } }); };
  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  /** The evidence sent with every save: the parts of the video really played. The lecture length is NOT sent: the server only believes the admin-entered Duration. */
  function evidence() {
    const out = { coveredRanges: typeof timer.coverage === 'function' ? timer.coverage() : [] };
    // Visibility evidence (cumulative for the session; all three together). The server only reads it for a session it started as visibility-aware,
    // and only while attendance is switched on; otherwise it is ignored.
    if (typeof timer.eligibleSeconds === 'function' && typeof timer.eligibleCoverage === 'function' && typeof timer.hiddenSeconds === 'function') {
      out.eligibleWatchedSeconds = timer.eligibleSeconds();
      out.eligibleRanges = timer.eligibleCoverage();
      out.hiddenSeconds = timer.hiddenSeconds(now());
    }
    return out;
  }

  function keepAttendance(body) {
    if (body && typeof body === 'object' && body.attendance && typeof body.attendance === 'object') attendance = body.attendance;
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
    emit();
    startPromise = post({ action: 'start', lectureId, clientFeatures: ['visibility_v1'] }).then((r) => {
      if (phase === 'closed') return phase; // the student already left
      if (r.ok && r.body && r.body.sessionId) {
        sessionId = r.body.sessionId;
        monitoring = r.body.monitoring || null;
        progress = r.body.progress || null;
        keepAttendance(r.body);
        phase = 'active';
        failure = null;
      } else {
        phase = 'unavailable';
        failure = { kind: 'start', status: r.status };
      }
      emit();
      return phase;
    });
    return startPromise;
  }

  async function save() {
    if (phase !== 'active' || !sessionId) return false;
    const watched = timer.seconds();
    const eligibleNow = typeof timer.eligibleSeconds === 'function' ? timer.eligibleSeconds() : 0;
    const key = `${watched}|${eligibleNow}`;
    if (key === lastSaved) return true; // nothing new
    const r = await post({ action: 'save', sessionId, watchedSeconds: watched, positionSeconds: timer.position(), ...evidence() });
    if (r.ok) { lastSaved = key; lastSave = { ok: true, atMs: now(), watched }; failure = null; keepAttendance(r.body); }
    else if ([404, 409].includes(r.status)) { phase = 'closed'; failure = { kind: 'closed', status: r.status }; lastSave = { ok: false, atMs: now() }; }
    else { failure = { kind: 'save', status: r.status }; lastSave = { ok: false, atMs: now() }; }
    emit();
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
    if (r.ok) keepAttendance(r.body);
    return r.ok;
  }

  return { start, save, end, status, subscribe, phase: () => phase, sessionId: () => sessionId, monitoring: () => monitoring, progress: () => progress, attendance: () => attendance };
}
