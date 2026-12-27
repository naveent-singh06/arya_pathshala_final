// Loads the official YouTube IFrame Player API once. Resolves with window.YT, rejects if it cannot load
// (blocked network, ad blocker); callers then fall back to the ordinary embed so playback still works.

let pending = null;

export function loadYouTubeApi(timeoutMs = 10000) {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending = null;
      reject(new Error('YouTube player API timed out'));
    }, timeoutMs);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      if (typeof previous === 'function') previous();
      resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      clearTimeout(timer);
      pending = null;
      reject(new Error('YouTube player API failed to load'));
    };
    document.head.appendChild(script);
  });
  return pending;
}
