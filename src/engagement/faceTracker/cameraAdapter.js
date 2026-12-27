// The ONLY place in the browser code that asks for the camera. The student tracking adapter runs only if:
//   1. the build flag REACT_APP_FACE_TRACKER_CAMERA is exactly "true" (it is not set in any shipped build), AND
//   2. the session controller asked for it AFTER the server said tracking is eligible (see trackingSession.js).
// It asks for video only (never audio), at a small size and low frame rate, and stop() releases every track.
// Frames are never drawn into anything that is stored or sent.

export const cameraFeatureEnabled = (env = process.env) => String(env.REACT_APP_FACE_TRACKER_CAMERA || '') === 'true';

const CONSTRAINTS = { video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 15 }, facingMode: 'user' }, audio: false };

export function mapCameraError(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'permission_denied';
  if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') return 'no_camera';
  if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'camera_busy';
  return 'camera_error';
}

export function createCameraAdapter({ mediaDevices, enabled = cameraFeatureEnabled(), doc } = {}) {
  const md = mediaDevices !== undefined ? mediaDevices : typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  const d = doc || (typeof document !== 'undefined' ? document : null);
  let stream = null;
  let video = null;
  let onInterrupted = null;

  const supported = !!(md && typeof md.getUserMedia === 'function');
  const stopTracks = () => {
    if (stream) stream.getTracks().forEach((t) => { try { t.onended = null; t.stop(); } catch (e) { /* already stopped */ } });
    stream = null;
    if (video) { try { video.pause(); video.srcObject = null; } catch (e) { /* ignore */ } }
  };

  return {
    available: enabled && supported,
    supported,
    /** Asks the browser for permission and opens the camera. Throws an Error whose message is a reason code. */
    async start() {
      if (!enabled) throw new Error('feature_disabled');
      if (!supported) throw new Error('camera_unsupported');
      stopTracks();
      let s;
      try {
        s = await md.getUserMedia(CONSTRAINTS);
      } catch (e) {
        throw new Error(mapCameraError(e));
      }
      stream = s;
      s.getTracks().forEach((t) => { t.onended = () => { if (onInterrupted && stream === s) onInterrupted(); }; });
      if (!video && d) { video = d.createElement('video'); video.muted = true; video.playsInline = true; }
      if (video) {
        video.srcObject = s;
        try { await video.play(); } catch (e) { /* autoplay of a muted, hidden stream is allowed; detection just waits */ }
      }
      return s;
    },
    /** Releases the camera. Always safe, can be called twice. */
    stop: stopTracks,
    stream: () => stream,
    video: () => video,
    isActive: () => !!stream && stream.getTracks().some((t) => t.readyState !== 'ended'),
    onInterrupted(fn) { onInterrupted = fn; },
  };
}

// Independent, development-only adult self-preview. Cannot start in any shipped build.
export const ownCameraCheckAllowed = (hostname = typeof window !== 'undefined' ? window.location.hostname : '', mode = process.env.NODE_ENV) =>
  mode === 'development' && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);

export async function requestPrivatePreview({ consent, deviceId } = {}) {
  if (!ownCameraCheckAllowed() || consent !== true) throw new Error('Private preview unavailable');
  return navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 10, max: 15 }, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }) }, audio: false });
}

export async function listPrivatePreviewDevices(stream) {
  if (!ownCameraCheckAllowed() || !stream?.getVideoTracks().some(track => track.readyState === 'live')) return [];
  return navigator.mediaDevices.enumerateDevices();
}
// Presentation-only self-view: a signed administrator on the exact HTTPS live
// site may manually opt in to view their own camera. No frames are analysed,
// transmitted, recorded or written to account records. The student adapter and
// the development-only private gaze laboratory remain unchanged.
export const presenterPreviewAllowed = (origin = typeof window !== 'undefined' ? window.location.origin : '', secure = typeof window !== 'undefined' && window.isSecureContext) =>
  secure === true && origin === 'https://arya-pathshala-final.vercel.app';

export const presenterConsentAuthorized = (consent, claims) => consent === true && claims?.admin === true;

async function presenterAuthorized(user, consent) {
  if (!presenterPreviewAllowed() || consent !== true || !user) return false;
  const token = await user.getIdTokenResult();
  return presenterConsentAuthorized(consent, token?.claims);
}

export async function requestPresenterPreview({ user, consent, deviceId } = {}) {
  if (!await presenterAuthorized(user, consent) || document.hidden) throw new Error('Presenter self-view unavailable');
  return navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 10, max: 15 }, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }) }, audio: false });
}

export async function listPresenterPreviewDevices({ user, consent, stream } = {}) {
  if (!await presenterAuthorized(user, consent) || !stream?.getVideoTracks().some(track => track.readyState === 'live')) return [];
  return navigator.mediaDevices.enumerateDevices();
}
