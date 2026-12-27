export function localEmulatorMode(env = process.env, hostname = '') {
  if (env.REACT_APP_LOCAL_FIREBASE_EMULATOR !== 'true') return 'off';
  return env.NODE_ENV === 'development' && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname) ? 'enabled' : 'blocked';
}
export const LOCAL_PROJECT = 'demo-arya-local';
export const LOCAL_CONFIG = { apiKey: 'local-emulator-key', authDomain: 'localhost', projectId: LOCAL_PROJECT, appId: 'local-emulator-app' };
