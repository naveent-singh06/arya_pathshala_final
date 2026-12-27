import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ownCameraCheckAllowed, requestPrivatePreview, listPrivatePreviewDevices, presenterPreviewAllowed, requestPresenterPreview, listPresenterPreviewDevices } from './cameraAdapter';

// Developer-only hardware preview, not the student tracking or consent system.
// Never records, measures faces, transmits, or stores frames. No microphone.


export default function LocalCameraCheck({ presenterUser = null }) {
  const [agreed, setAgreed] = useState(false);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const panel = useRef(null);
  const dragging = useRef(null);
  function clamp(x, y) {
    const rect = panel.current?.getBoundingClientRect();
    return { left: Math.max(8, Math.min(x, window.innerWidth - (rect?.width || 180) - 8)), top: Math.max(8, Math.min(y, window.innerHeight - (rect?.height || 180) - 8)) };
  }
  function beginDrag(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = panel.current.getBoundingClientRect();
    dragging.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function moveDrag(e) {
    if (!dragging.current) return;
    setPosition(clamp(e.clientX - dragging.current.x, e.clientY - dragging.current.y));
  }
  function stopDrag() { dragging.current = null; }
  function moveKey(e) {
    const offsets = { ArrowLeft: [-24,0], ArrowRight: [24,0], ArrowUp: [0,-24], ArrowDown: [0,24] };
    if (e.key === 'Home') { e.preventDefault(); setPosition(null); return; }
    if (!offsets[e.key]) return;
    e.preventDefault();
    const rect = panel.current.getBoundingClientRect();
    setPosition(clamp(rect.left + offsets[e.key][0], rect.top + offsets[e.key][1]));
  }
  const [status, setStatus] = useState('off');
  const [frameReady, setFrameReady] = useState(false);
  const [failure, setFailure] = useState('');
  const [devices, setDevices] = useState([]);
  const [chosenDevice, setChosenDevice] = useState('');
  const [activeDevice, setActiveDevice] = useState('');
  const stream = useRef(null);
  const video = useRef(null);
  const generation = useRef(0);
  const timeout = useRef(null);
  const presenter = !!presenterUser && presenterPreviewAllowed();
  const allowed = ownCameraCheckAllowed() || presenter;
  const release = useCallback(() => {
    generation.current += 1;
    clearTimeout(timeout.current);
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);
  const stop = useCallback(() => { release(); setFrameReady(false); setStatus('off'); setAgreed(false); }, [release]);
  useEffect(() => {
    if (!allowed) return undefined;
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', stop);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', stop); release(); };
  }, [allowed, release, stop]);
  async function start() {
    if (!allowed || !agreed || status !== 'off') return;
    const id = ++generation.current;
    setFailure(''); setFrameReady(false); setActiveDevice(''); setStatus('requesting');
    try {
      const media = await (presenter ? requestPresenterPreview({ user: presenterUser, consent: agreed, deviceId: chosenDevice }) : requestPrivatePreview({ consent: agreed, deviceId: chosenDevice }));
      if (generation.current !== id || document.hidden) { media.getTracks().forEach(t => t.stop()); if (generation.current === id) stop(); return; }
      stream.current = media;
      const track = media.getVideoTracks()[0];
      setActiveDevice(track?.label || 'Selected camera');
      (presenter ? listPresenterPreviewDevices({ user: presenterUser, consent: agreed, stream: media }) : listPrivatePreviewDevices(media)).then(list => { if (generation.current === id) setDevices(list.filter(item => item.kind === 'videoinput')); }).catch(() => {});
      if (video.current) { video.current.srcObject = media; video.current.play().catch(() => {}); }
      media.getTracks().forEach(t => { t.onended = stop; });
      setStatus('on');
      timeout.current = setTimeout(stop, 90000);
    } catch (e) { if (generation.current === id) { release(); setFailure(e.name === 'NotAllowedError' ? 'Camera permission blocked.' : e.name === 'NotReadableError' ? 'Camera busy or unavailable in Windows.' : e.name === 'NotFoundError' ? 'No camera found.' : 'Camera unavailable.'); setStatus('failed'); setAgreed(false); } }
  }
  useEffect(() => {
    if (!position) return undefined;
    const fit = () => setPosition(p => p ? clamp(p.left, p.top) : null);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [position]);
  if (!allowed) return null;
  const active = status === 'on' || status === 'requesting';
  const floatingStyle = position ? {...position, right:'auto', bottom:'auto'} : undefined;
  return (
        <aside ref={panel} style={floatingStyle} className={'ap-card ap-panel hub-camera-side hub-camera-floating ' + (open ? (active ? 'hub-camera-floating--active' : 'hub-camera-floating--open') : 'hub-camera-floating--closed')} aria-label={presenter ? "Private presenter camera check" : "Private local camera check"}>
      {!open ? <button type="button" className="ap-btn ap-btn--primary" onClick={() => {setPosition(null); setOpen(true);}}>Camera preview</button> : <>
      <div className="hub-camera-floating-header"><button type="button" className="hub-camera-move" aria-label="Move camera preview; use arrow keys or drag, Home resets" onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag} onKeyDown={moveKey}>⠿ Move</button><button type="button" className="hub-camera-close" aria-label="Close camera preview" onClick={() => {stop();setOpen(false);setPosition(null);}}>×</button></div>
      {!active && <h3>Camera</h3>}
      <p className={status === "on" && frameReady ? "hub-camera-signal hub-camera-signal--facing" : "hub-camera-signal hub-camera-signal--unknown"} role="status"><span aria-hidden="true" />{status === 'on' ? (frameReady ? 'Camera ON · local preview only' : 'Camera connecting…') : status === 'requesting' ? 'Waiting for camera permission…' : status === 'failed' ? failure : 'Camera OFF · self-test only'}</p>
            <div className={'hub-camera-circle ' + (status === 'on' && frameReady ? 'hub-camera-circle--active' : '')}>
        <video ref={video} muted playsInline autoPlay onPlaying={() => setFrameReady(true)} onLoadedData={() => setFrameReady(true)} aria-label="Private camera preview" style={{ display: status === 'on' ? 'block' : 'none' }} />
        {status !== 'on' && <span aria-hidden="true">Camera<br />OFF</span>}
      </div>
      {status !== 'on' && status !== 'requesting' && <label><small>Adults only · local device check</small><br /><input type="checkbox" checked={agreed} onChange={e => { setAgreed(e.target.checked); if (status === 'failed') setStatus('off'); }} /> {presenter ? "I am 18 or older. I want to test only my own camera. No other person is in my view." : "I want to test only my own camera. No other person is in my view."}</label>}
      {status === 'on' && activeDevice && <p className="ap-muted" style={{fontSize: '.75rem', overflowWrap: 'anywhere'}}>{activeDevice}</p>}
      {devices.length > 1 && status !== 'on' && status !== 'requesting' && <label>Camera device<select value={chosenDevice} onChange={e => {setChosenDevice(e.target.value); if (status === 'failed') setStatus('off');}}><option value="">Default camera</option>{devices.filter(d => d.deviceId).map((d,i) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Camera ' + (i+1)}</option>)}</select></label>}
      {status === 'on' || status === 'requesting'
        ? <button className="ap-btn ap-btn--primary" type="button" onClick={stop}>Stop camera</button>
        : <button className="ap-btn ap-btn--accent" type="button" disabled={!agreed} onClick={start}>Start camera</button>}
      {!active && !presenter && <a className="ap-btn ap-btn--primary" href="http://localhost:3001/" target="_blank" rel="noopener noreferrer" onClick={stop}>Private eye-gaze test</a>}
      {!active && <details><summary>Privacy &amp; test info</summary><p>{presenter ? "Presenter self-view only. No gaze measurement, microphone, recording, upload or account tracking. The simulation report below is independent of this camera." : "The separate adult-only gaze test starts only with consent. No microphone or recording."} The camera preview stops after 90 seconds or when you leave. Student AI tracking remains disabled.</p></details>}
      </>}
    </aside>
  );
}