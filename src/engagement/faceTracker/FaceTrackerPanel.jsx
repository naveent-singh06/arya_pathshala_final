import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createConsentClient } from './consentClient';
import { createTracker } from './trackerController';
import { cameraFeatureEnabled, createCameraAdapter } from './cameraAdapter';
import { createVisionEngine } from './visionEngine';
import { createEngagementClient } from './engagementClient';
import { createTrackingSession } from './trackingSession';
import ReportView from './ReportView';
import { AGE_BANDS, CONSENT_DRAFT, DRAFT_LABEL, GUARDIAN_TEXT, LANGUAGES, POLICY_VERSION, REASON_TEXT, visibleReasons } from './consentText';

// Shown BELOW the lecture video, never over it. Only Study Hub lectures that are monitored use it.
// The camera part exists only when the build flag REACT_APP_FACE_TRACKER_CAMERA="true" AND the server says this student
// may be tracked for this lecture. Otherwise every status here says the camera is not in use. The consent form stays hidden
// until REACT_APP_SHOW_CONSENT_FORM=true (it should wait for legal review).

const SHOW_CONSENT_FORM = process.env.REACT_APP_SHOW_CONSENT_FORM === 'true';

const CAMERA_PROBLEM = {
  permission_denied: 'Your browser blocked the camera, so nothing was tracked. You can allow it in your browser settings and try again, or just watch without it.',
  no_camera: 'No camera was found, so nothing was tracked.',
  camera_busy: 'The camera is being used by another app, so nothing was tracked.',
  camera_unsupported: 'This browser cannot give access to a camera, so nothing was tracked.',
  camera_lost: 'The camera stopped and could not be reconnected, so tracking ended.',
  model_not_approved: 'Camera tracking is not available yet.',
  model_unavailable: 'Camera tracking could not load, so nothing was tracked.',
  default: 'Camera tracking is not available right now, and nothing was tracked.',
};

function Row({ label, value }) {
  return (
    <div className="ft-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export default function FaceTrackerPanel({ lecture, getToken, makeClient = createConsentClient, makeTrackerFn = createTracker, showConsentForm = SHOW_CONSENT_FORM, cameraEnabled = cameraFeatureEnabled(), playbackBus, makeSession }) {
  const client = useMemo(() => makeClient({ getToken }), [getToken, makeClient]);
  // A fresh tracker per lecture, so nothing carries over from the previous one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tracker = useMemo(() => makeTrackerFn(), [makeTrackerFn, lecture.id]);
  const [answer, setAnswer] = useState({ loading: true });
  const [trackerState, setTrackerState] = useState(tracker.get());
  const [message, setMessage] = useState('');
  const [ageBand, setAgeBand] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [lang, setLang] = useState('en');
  const alive = useRef(true);
  const sessionRef = useRef(null);
  const [live, setLive] = useState(null);

  const buildSession = () => (makeSession
    ? makeSession(lecture.id)
    : createTrackingSession({ lectureId: lecture.id, client: createEngagementClient({ getToken }), camera: createCameraAdapter(), vision: createVisionEngine() }));
  const stopCamera = (why = 'student_stopped') => {
    const s = sessionRef.current;
    if (s) s.stop(why);
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      tracker.stop(); // leaving the lecture always releases everything
      stopCamera('left');
    };
  }, [tracker]);
  useEffect(() => tracker.subscribe(setTrackerState), [tracker]);
  useEffect(() => {
    if (!playbackBus) return undefined;
    return playbackBus.subscribe((state) => {
      const s = sessionRef.current;
      if (!s) return;
      if (state === 'ended') s.stop('lecture_ended');
      else s.setPlaying(state === 'playing');
    });
  }, [playbackBus]);
  // A different lecture, or eligibility turning false, shuts the camera at once.
  useEffect(() => () => stopCamera('left'), [lecture.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onStartCamera() {
    if (sessionRef.current) sessionRef.current.stop('left');
    const s = buildSession();
    sessionRef.current = s;
    s.subscribe((st) => { if (alive.current) setLive(st); });
    setLive(s.status());
    const ok = await s.start();
    if (ok && playbackBus) s.setPlaying(playbackBus.last() === 'playing');
  }

  async function refresh() {
    const r = await client.eligibility(lecture.id);
    if (!alive.current) return;
    if (r.ok && r.body && typeof r.body.eligible === 'boolean') {
      setAnswer({ loading: false, ...r.body });
      await tracker.start(r.body); // stays off unless the server said eligible and a real adapter exists
    } else {
      setAnswer({ loading: false, eligible: false, reasons: ['unavailable'], consent: { status: 'none' } });
    }
  }
  useEffect(() => {
    setAnswer({ loading: true });
    setMessage('');
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture.id]);

  const reasons = answer.reasons || [];
  const notAvailable = !answer.loading && reasons.length === 1 && reasons[0] === 'not_available';
  const consentStatus = (answer.consent && answer.consent.status) || 'none';

  const onStop = () => {
    tracker.stop();
    stopCamera('student_stopped');
    setMessage('Tracking is stopped and nothing is using your camera.');
  };
  async function onWithdraw() {
    stopCamera('student_stopped'); // the camera goes off first; the withdrawal is then recorded
    const r = await client.revoke(answer.courseId);
    setMessage(r.ok ? 'Your consent was withdrawn.' : 'Could not withdraw right now. Tracking stays off.');
    if (r.ok) refresh();
  }
  async function onSave(e) {
    e.preventDefault();
    const r = await client.record({ lectureId: lecture.id, ageBand, policyVersion: POLICY_VERSION });
    setMessage(r.ok ? 'Your choice was saved. Camera tracking is still not available.' : 'Could not save right now. Tracking stays off.');
    if (r.ok) refresh();
  }

  if (notAvailable) return <p className="ap-muted" data-testid="ft-unavailable">{REASON_TEXT.not_available}</p>;

  const phase = live && live.phase;
  const cameraOn = !!(live && live.cameraActive);
  const cameraTracking = phase === 'starting' || phase === 'active' || phase === 'paused' || phase === 'interrupted';
  const canOfferCamera = cameraEnabled && !answer.loading && answer.eligible === true && !cameraTracking;
  const permissionText = phase === 'unavailable' && live && live.reason === 'permission_denied' ? 'Blocked in your browser' : cameraOn || phase === 'paused' ? 'Allowed' : 'Not requested';
  const liveText = phase === 'starting' ? 'Starting…' : phase === 'paused' ? (live && live.reason === 'tab_hidden' ? 'Paused because this tab was hidden. Press Resume to continue.' : 'Paused by you') : phase === 'interrupted' ? 'The camera stopped. Press Restart camera to continue; it will not turn on by itself.' : (live && live.liveLabel) || '';
  const trackingText = trackerState.state === 'active' ? 'On' : trackerState.state === 'stopped' ? 'Stopped by you' : 'Off';
  // WHY tracking is off, most specific first: the build switch itself, then what the server said when the student pressed Start, then every
  // eligibility reason (not just the first), then "ready". Display only: nothing here decides eligibility.
  const reasonLines = (() => {
    if (answer.loading) return { kind: 'checking', lines: ['Checking…'] };
    if (!cameraEnabled) return { kind: 'disabled', lines: [REASON_TEXT.camera_disabled] };
    if (phase === 'off' && live && live.reason) return { kind: 'refusal', lines: [REASON_TEXT[live.reason] || REASON_TEXT.unavailable] };
    if (answer.eligible !== true) {
      const shown = visibleReasons(reasons).map((r) => REASON_TEXT[r]).filter(Boolean);
      return { kind: 'blockers', lines: shown.length ? [...new Set(shown)] : [REASON_TEXT.unavailable] };
    }
    return { kind: 'ready', lines: [REASON_TEXT.ready] };
  })();

  return (
    <section className="ft-panel" aria-label="Camera and tracking status" data-testid="ft-panel">
      <h3>Camera and tracking</h3>
      <dl className="ft-status">
        <Row label="Camera" value={cameraOn ? <span className="ft-camera-on" data-testid="ft-camera-on">Camera is ON</span> : <span className="ft-camera-off" data-testid="ft-camera-off">Not in use</span>} />
        <Row label="Camera permission" value={permissionText} />
        <Row label="Tracking" value={cameraTracking ? liveText : (
          <>
            <span>{trackingText}</span>
            {trackerState.state !== 'active' && (
              <ul data-testid="ft-reasons" data-kind={reasonLines.kind}>
                {reasonLines.lines.map((line) => <li key={line}>{line}</li>)}
              </ul>
            )}
          </>
        )} />
        <Row label="Your consent" value={consentStatus === 'none' ? 'None given' : consentStatus.replace(/_/g, ' ')} />
        {consentStatus !== 'none' && (
          <>
            <Row label="Your age" value={answer.consent && answer.consent.ageVerified ? 'Verified' : 'Stated by you, not verified'} />
            <Row label="Parent or guardian" value={GUARDIAN_TEXT[(answer.consent && answer.consent.guardianStatus) || 'not_started'] || GUARDIAN_TEXT.not_started} />
          </>
        )}
      </dl>
      <p className="ap-muted" data-testid="ft-draft-label"><strong>{DRAFT_LABEL}.</strong> This privacy notice has not been checked by a lawyer.</p>
      <details>
        <summary>Privacy information</summary>
        <div role="group" aria-label="Language">
          {LANGUAGES.map((l) => (
            <button key={l.code} type="button" className="ap-btn ap-btn--sm ap-btn--ghost" aria-pressed={lang === l.code} onClick={() => setLang(l.code)}>{l.label}</button>
          ))}
        </div>
        <div lang={lang} data-testid="ft-notice">
          <h4>{CONSENT_DRAFT[lang].title}</h4>
          <p className="ap-muted">{CONSENT_DRAFT[lang].status}</p>
          {CONSENT_DRAFT[lang].sections.map((sec) => (
            <section key={sec.id}>
              <h5>{sec.heading}</h5>
              <ul>{sec.points.map((p) => <li key={p}>{p}</li>)}</ul>
            </section>
          ))}
        </div>
      </details>
      {cameraTracking && (
        <div data-testid="ft-live">
          <p className="ft-live" role="status" aria-live="polite">{liveText}</p>
          <p className="ap-muted"><strong>Approximate attention estimate.</strong> This is a rough guess from your camera, worked out on your device. Looking at the screen does not prove that you are paying attention or learning. It is not a grade, a rank, a discipline mark or attendance. If the light is poor or your face is partly hidden it says it is not sure, and that is never counted against you.</p>
        </div>
      )}
      {phase === 'unavailable' && <p role="alert" data-testid="ft-camera-problem">{CAMERA_PROBLEM[live.reason] || CAMERA_PROBLEM.default}</p>}
      {phase === 'stopped' && live.reason === 'superseded' && <p role="status" data-testid="ft-superseded">Tracking was stopped here because it was started in another tab for this lecture. The camera is off.</p>}
      {phase === 'stopped' && live.report && <ReportView report={live.report} heading="Report for this lecture" />}
      <div className="ft-actions">
        {canOfferCamera && (
          <button type="button" className="ap-btn ap-btn--sm ap-btn--accent" onClick={onStartCamera}>Start camera tracking</button>
        )}
        {phase === 'active' && <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => sessionRef.current.pause()}>Pause tracking</button>}
        {phase === 'paused' && <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => sessionRef.current.resume()}>Resume tracking</button>}
        {phase === 'interrupted' && <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => sessionRef.current.resume()}>Restart camera</button>}
        <button type="button" className="ap-btn ap-btn--sm ap-btn--primary" onClick={onStop}>Stop tracking</button>
        {consentStatus !== 'none' && consentStatus !== 'revoked' && (
          <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={onWithdraw}>Withdraw my consent</button>
        )}
      </div>
      {showConsentForm && !answer.loading && (consentStatus === 'none' || consentStatus === 'revoked') && (
        <form onSubmit={onSave} className="ft-form">
          <label>
            Your age
            <select value={ageBand} onChange={(e) => setAgeBand(e.target.value)} required>
              <option value="">Choose…</option>
              {AGE_BANDS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read the privacy information above (it is a draft and has not been legally reviewed).
          </label>
          <p className="ap-muted">If you are under 18, this is not enough: a parent or guardian must also agree, and that step is not available yet.</p>
          <button type="submit" className="ap-btn ap-btn--sm ap-btn--ghost" disabled={!ageBand || !agreed}>Save my choice</button>
        </form>
      )}
      <p role="status" aria-live="polite">{message}</p>
    </section>
  );
}
