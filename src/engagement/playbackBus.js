// A tiny signal from the video player to whatever sits beside it: 'playing' | 'paused' | 'ended'.
// It carries no video data; it only lets the tracking panel know when the lecture is really playing.
export function createPlaybackBus() {
  const listeners = new Set();
  let last = 'paused';
  return {
    emit(state) { last = state; listeners.forEach((fn) => fn(state)); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    last: () => last,
  };
}
