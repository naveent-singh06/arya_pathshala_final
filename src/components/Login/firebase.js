import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getFirestore, initializeFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getMissingFirebaseVars } from "./firebaseConfig";
import { initFirebaseAppCheck } from "./appCheck";
import { localEmulatorMode, LOCAL_CONFIG } from "./localEmulator";
const emulatorMode = localEmulatorMode(process.env, typeof window !== 'undefined' ? window.location.hostname : '');

// Values come from the REACT_APP_FIREBASE_* environment variables (unchanged).
const firebaseConfig = emulatorMode === 'enabled' ? LOCAL_CONFIG : emulatorMode === 'blocked' ? {} : {
  apiKey: process.env.REACT_APP_FIREBASE_API_KEY,
  authDomain: process.env.REACT_APP_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID,
  storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.REACT_APP_FIREBASE_APP_ID,
  measurementId: process.env.REACT_APP_FIREBASE_MEASUREMENT_ID,
};

// If the settings are missing (for example a deployment built without its environment
// variables), Firebase must not crash the whole website at start-up. Instead `auth` and `db`
// are null and `firebaseConfigError` says what is wrong, so public pages still open and the
// pages that need sign-in can show a clear message.
let auth = null;
let db = null;
let firebaseConfigError = null;

const missing = getMissingFirebaseVars(firebaseConfig);

if (missing.length > 0) {
  firebaseConfigError = {
    missing,
    message: "Sign-in is not available because this website's Firebase settings are missing.",
  };
  // Names only - never values.
  console.warn(`[ARYA PATHSHALA] Firebase is not configured. Missing environment variables: ${missing.join(", ")}`);
} else {
  try {
    const app = initializeApp(firebaseConfig);
    // App Check starts right after the app and before Auth/Firestore are created, so their requests can carry
    // a token. It is optional: without its site key the website behaves as before. (No enforcement is set here.)
    if (emulatorMode !== 'enabled') initFirebaseAppCheck(app);
    auth = getAuth(app);
    if (emulatorMode === 'enabled') connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: false });
    try {
      // Auto-detect long polling so Firestore also works behind proxies / school networks that block WebChannel streaming.
      db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
    } catch (e) {
      db = getFirestore(app);
    }
    if (emulatorMode === 'enabled') connectFirestoreEmulator(db, '127.0.0.1', 8080);
  } catch (error) {
    auth = null;
    db = null;
    firebaseConfigError = {
      missing: [],
      message: "Sign-in is not available because Firebase could not start with this website's settings.",
    };
    console.error("[ARYA PATHSHALA] Firebase failed to start:", (error && error.code) || (error && error.message));
  }
}

export { auth, db, firebaseConfigError };
