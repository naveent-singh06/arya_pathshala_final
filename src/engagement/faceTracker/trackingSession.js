import { classifySample, createSmoother, STATE } from './attention';
import { createAggregator } from './aggregator';

// Runs ONE tracked lecture: server start -> model -> camera permission -> sampling loop -> periodic save -> end.
// The order matters for privacy: the camera is requested only AFTER the server said tracking is eligible and the
// model is ready, so an ineligible or unlicensed setup never shows a camera prompt.
// Every dependency is injected so the whole thing is testable without a camera, a model, a network or real timers.

export const SAMPLE_MS = 400; // about 2.5 readings a second: enough for coarse states, gentle on CPU and battery
export const SAVE_EVERY_MS = 15000;
// The camera is NEVER reopened by the code itself: after Stop, a hidden tab, or a lost camera it only reopens when the
// student presses Resume / Restart camera. There is no automatic reconnect.
export const TAB_CHANNEL = 'arya-face-tracker'; // same-browser message so a second tab of the SAME lecture stops the first at once

const ZERO_COUNTERS = Object.freeze({ facingMs: 0, awayMs: 0, noFaceMs: 0, lowConfidenceMs: 0, multiFaceMs: 0, pausedMs: 0, interruptedMs: 0, interruptions: 0 });

export const LIVE_LABEL = {
  [STATE.FACING]: 'Facing the screen (estimate)',
  [STATE.AWAY]: 'Looking away (estimate)',
  [STATE.NO_FACE]: 'Face not detected',
  [STATE.LOW]: 'Not enough confidence to tell',
  [STATE.MULTI]: 'More than one face in view (not analysed)',
};

const START_REFUSAL = {
  tracking_not_available: 'not_available',
  engagement_disabled: 'workflow_unavailable',
  not_eligible: 'workflow_unavailable',
  tracking_revoked: 'consent_revoked',
};

export function createTrackingSession({ lectureId, client, camera, vision, now = Date.now, scheduler, doc, win, makeChannel }) {
  const sched = scheduler || { setInterval: (f, ms) => setInterval(f, ms), clearInterval: (id) => clearInterval(id), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id) };
  const d = doc || (typeof document !== 'undefined' ? document : null);
  const w = win || (typeof window !== 'undefined' ? window : null);

  let phase = 'idle'; // idle | starting | active | paused | interrupted | stopped | unavailable | off
  let reason = null;
  let live = STATE.LOW;
  let sessionId = null;
  let agg = null;
  let smoother = null;
  let playing = false;
  let sampleId = null;
  let saveId = null;
  let report = null;
  let ending = false;
  let gen = 0; // bumped by every event that must win over a camera permission still being awaited (stop, pause)
  let startInFlight = false; // a start() flow that has not finished yet (it may be waiting on the server or a camera prompt)
  let hiddenSeen = false; // the tab was hidden at some point while a camera request was pending
  const tabId = Math.random().toString(36).slice(2);
  let channel = null;
  const listeners = new Set();
  const emit = () => { const s = api.status(); listeners.forEach((fn) => fn(s)); };
  const set = (p, r = null) => { phase = p; reason = r; emit(); };

  function sampleOnce() {
    if (phase !== 'active' || !agg) return;
    const t = now();
    if (!agg.isSampling()) { agg.sample(agg.state(), t); return; } // video paused or tab hidden: skip the work
    let st = STATE.LOW;
    try {
      st = classifySample(vision.detect(camera.video(), t));
    } catch (e) {
      st = STATE.LOW;
    }
    live = smoother.push(st, t);
    agg.sample(live, t);
    emit();
  }

  async function save() {
    if (!sessionId || !agg || (phase !== 'active' && phase !== 'paused' && phase !== 'interrupted')) return;
    const r = await client.save(sessionId, agg.snapshot(now()));
    if (r.ok) { if (client.prime) client.prime(); return; }
    // The server decides. If tracking is no longer allowed (consent withdrawn, expired, course now free...), stop at once.
    if (r.status === 403) stop(r.body && r.body.code === 'tracking_revoked' ? 'eligibility_failed' : 'eligibility_failed');
    else if (r.status === 404 || r.status === 409) stop('session_closed', { skipEnd: true });
  }

  function clearLoops() {
    if (sampleId !== null) sched.clearInterval(sampleId);
    if (saveId !== null) sched.clearInterval(saveId);
    sampleId = saveId = null;
  }

  // Hidden tab: the camera is released at once and tracking stays PAUSED. Coming back never reopens the camera by itself;
  // the student must press Resume.
  function onVisibility() {
    if (!d || d.visibilityState !== 'hidden') return;
    hiddenSeen = true; // also noted while a camera request is still pending, before any session exists
    if (agg) api.pause('tab_hidden');
  }
  // Another tab started tracking THIS lecture: the server has already ended this tab's session, so release the camera now.
  function onTabMessage(ev) {
    const m = ev && ev.data;
    if (!m || m.lectureId !== lectureId || m.tabId === tabId) return;
    if (phase === 'idle' || phase === 'stopped' || phase === 'off' || phase === 'unavailable') return;
    stop('superseded', { skipEnd: true });
  }
  const onPageHide = () => { stop('page_left', { keepalive: true }); };
  function listen(on) {
    if (d) d[on ? 'addEventListener' : 'removeEventListener']('visibilitychange', onVisibility);
    if (w) w[on ? 'addEventListener' : 'removeEventListener']('pagehide', onPageHide);
    if (on) {
      if (!channel) {
        try { channel = makeChannel ? makeChannel(TAB_CHANNEL) : typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(TAB_CHANNEL) : null; } catch (e) { channel = null; }
        if (channel) channel.onmessage = onTabMessage;
      }
    } else if (channel) {
      try { channel.close(); } catch (e) { /* ignore */ }
      channel = null;
    }
  }

  function onCameraInterrupted() {
    if (phase !== 'active' || !agg) return;
    agg.setCameraOk(false, now());
    camera.stop();
    set('interrupted', 'camera_interrupted'); // stays here until the student presses Restart camera; nothing reopens it
  }

  // Only ONE start flow can exist at a time. Stop followed by Start while the first flow is still waiting (server call or camera
  // permission prompt) must not create a second flow that shares session id, timers and camera with the first: the second
  // Start is refused until the first flow has finished (and, if it was cancelled, closed everything it opened).
  async function start() {
    if (startInFlight) return false;
    startInFlight = true;
    try {
      return await runStart();
    } finally {
      startInFlight = false;
    }
  }

  async function runStart() {
    if (phase !== 'idle' && phase !== 'stopped' && phase !== 'off' && phase !== 'unavailable') return false;
    set('starting');
    // 1. The server decides. Nothing about the camera has been touched yet.
    const r = await client.start(lectureId);
    if (!r.ok || !r.body || !r.body.sessionId) {
      const code = r.body && r.body.code;
      const first = r.body && Array.isArray(r.body.reasons) && r.body.reasons[0];
      if (phase === 'starting') set('off', first || START_REFUSAL[code] || 'unavailable'); // not if Stop was pressed meanwhile
      return false;
    }
    sessionId = r.body.sessionId;
    ending = false;
    // The student can press Stop (or leave the page) while we are still loading. stop() has already set the phase, so
    // after every wait we look again: if this start was cancelled, the camera is never opened (or is closed again),
    // and the server record is closed.
    const cancelled = () => phase !== 'starting';
    if (cancelled()) { await closeServer('left', false); return false; }
    hiddenSeen = false;
    listen(true); // BEFORE any camera permission request, so a hidden tab during the prompt is noticed
    if (channel) { try { channel.postMessage({ lectureId, tabId }); } catch (e) { /* ignore */ } } // older tabs of this lecture stop now
    const abort = async (code, closeVision = true) => {
      listen(false);
      if (closeVision) vision.close();
      await closeServer('left', false);
      if (!cancelled()) set(code === 'tab_hidden' ? 'off' : 'unavailable', code);
    };
    // 2. The model must be ready BEFORE any camera permission prompt.
    try {
      await vision.init();
    } catch (e) {
      await abort((e && e.message) || 'model_unavailable', false);
      return false;
    }
    if (cancelled()) { listen(false); vision.close(); await closeServer('left', false); return false; }
    // 3. Only now ask for the camera, explicitly. Never while the tab is hidden.
    if (hiddenSeen || (d && d.visibilityState === 'hidden')) { await abort('tab_hidden'); return false; }
    try {
      await camera.start();
    } catch (e) {
      await abort((e && e.message) || 'camera_error');
      return false;
    }
    // Stop, withdrawal, leaving the page or a hidden tab may have happened while the permission prompt was open.
    // Whatever was just opened is closed again at once.
    if (cancelled()) { camera.stop(); listen(false); vision.close(); await closeServer('left', false); return false; }
    if (hiddenSeen || (d && d.visibilityState === 'hidden')) { camera.stop(); await abort('tab_hidden'); return false; }
    camera.onInterrupted(onCameraInterrupted);
    agg = createAggregator({ startMs: now() });
    smoother = createSmoother();
    live = STATE.LOW;
    agg.setPlaying(playing, now());
    sampleId = sched.setInterval(sampleOnce, SAMPLE_MS);
    saveId = sched.setInterval(save, SAVE_EVERY_MS);
    set('active');
    if (client.prime) client.prime(); // keep a fresh sign-in token ready so leaving the page can still end the session
    return true;
  }

  async function closeServer(why, keepalive) {
    if (!sessionId || ending) return;
    ending = true;
    // Closing before tracking began still sends valid (all zero) counters, so the server can close its record.
    const snap = agg ? agg.snapshot(now()) : { counters: { ...ZERO_COUNTERS }, intervals: [] };
    const r = await client.end(sessionId, snap, why === 'left' ? 'left' : why, { keepalive });
    if (r.ok && r.body && r.body.report) { report = r.body.report; emit(); }
  }

  /** Idempotent. Releases the camera FIRST, synchronously, before any network call. */
  function stop(why = 'student_stopped', { keepalive = false, skipEnd = false, final = 'stopped' } = {}) {
    if (phase === 'stopped' || phase === 'idle') return Promise.resolve();
    gen += 1; // any camera request still pending is now void and will be closed when it returns
    camera.stop(); // the camera is off before anything else happens
    clearLoops();
    listen(false);
    try { vision.close(); } catch (e) { /* ignore */ }
    const wasStarting = phase === 'starting';
    set(final, why);
    if (wasStarting || skipEnd) return Promise.resolve();
    return closeServer(why, keepalive);
  }

  const api = {
    start,
    stop,
    sampleOnce, // exposed so tests can drive the loop
    save,
    /** The YouTube player tells us when the video plays or pauses; time is only tracked while it plays. */
    setPlaying(v) {
      playing = !!v;
      if (agg) agg.setPlaying(playing, now());
    },
    pause(why = 'student_paused') {
      if ((phase !== 'active' && phase !== 'interrupted') || !agg) return;
      gen += 1; // voids a camera request that may still be pending
      agg.setStudentPaused(true, now());
      camera.stop(); // a paused tracker does not keep the camera on
      set('paused', why);
    },
    /** The ONLY way the camera comes back after a pause, a hidden tab or a lost camera: the student presses a button. */
    async resume() {
      if ((phase !== 'paused' && phase !== 'interrupted') || !agg) return false;
      if (d && d.visibilityState === 'hidden') return false;
      const g = (gen += 1);
      hiddenSeen = false;
      try {
        await camera.start();
      } catch (e) {
        camera.stop();
        if (g !== gen || (phase !== 'paused' && phase !== 'interrupted')) return false; // Stop / pause won meanwhile
        if (phase === 'paused') { agg.setStudentPaused(false, now()); agg.setCameraOk(false, now()); }
        set('interrupted', (e && e.message) || 'camera_interrupted');
        return false;
      }
      if (g !== gen || (phase !== 'paused' && phase !== 'interrupted')) { camera.stop(); return false; } // Stop, withdrawal or route exit won
      if (hiddenSeen || (d && d.visibilityState === 'hidden')) { // the tab was hidden during the permission prompt
        camera.stop();
        if (phase === 'interrupted') api.pause('tab_hidden'); else set('paused', 'tab_hidden');
        return false;
      }
      agg.setStudentPaused(false, now());
      agg.setCameraOk(true, now());
      set('active');
      return true;
    },
    status: () => ({ phase, reason, live: phase === 'active' ? live : null, liveLabel: phase === 'active' ? LIVE_LABEL[live] : null, sessionId, report, cameraActive: phase === 'active' && camera.isActive() }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return api;
}
