// The Face Tracker's state machine. THIS PHASE HAS NO CAMERA: the default adapter can never start, and
// nothing in this folder calls getUserMedia or loads a face model. A real adapter would only be written
// after legal review and separate approval, and even then `start()` runs only when the SERVER said eligible.
//
// States: 'off' (default) | 'active' | 'stopped'.

/** The only adapter that exists today. It cannot open a camera. */
export const nullCameraAdapter = {
  available: false,
  async start() {
    throw new Error('camera_not_available');
  },
  stop() {},
};

export function createTracker({ adapter = nullCameraAdapter } = {}) {
  let state = 'off';
  let reason = 'workflow_unavailable';
  const listeners = new Set();
  const set = (s, r) => {
    state = s;
    reason = r;
    listeners.forEach((fn) => fn({ state, reason }));
  };
  return {
    get: () => ({ state, reason }),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Starts only when the server's answer says eligible === true AND an adapter can really run. Otherwise stays off. */
    async start(eligibility) {
      if (!eligibility || eligibility.eligible !== true) {
        set('off', (eligibility && eligibility.reasons && eligibility.reasons[0]) || 'unavailable');
        return false;
      }
      if (!adapter || adapter.available !== true) {
        set('off', 'workflow_unavailable');
        return false;
      }
      try {
        await adapter.start();
        set('active', null);
        return true;
      } catch (e) {
        set('off', 'unavailable');
        return false;
      }
    },
    /** Always safe to call. Releases anything the adapter holds. */
    stop() {
      try {
        adapter.stop();
      } catch (e) {
        // nothing is left running either way
      }
      set('stopped', 'stopped_by_student');
    },
  };
}
