import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { getApp, getApps, initializeApp, type FirebaseOptions } from "firebase/app";
import {
  browserLocalPersistence,
  connectAuthEmulator,
  getAuth,
  getReactNativePersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, initializeFirestore, type Firestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";

/**
 * Firebase config, resolved from whichever source survives the build.
 *
 * On native, app.config.ts reads FIREBASE_* from the environment and embeds
 * them in the app manifest, where Constants.expoConfig.extra reaches them.
 * A STATIC WEB EXPORT has no manifest, so that path yields undefined and the
 * app throws before rendering anything — a blank white page.
 *
 * EXPO_PUBLIC_* vars are different: Metro substitutes them into the bundle
 * at build time, so they survive on every platform. They are the source of
 * truth here, with the manifest kept as a fallback so existing native
 * builds and .env files keep working unchanged.
 *
 * None of this leaks a secret. A Firebase web config is public by design —
 * it identifies the project, it does not authorize anything. Access is
 * controlled by Firestore rules and App Check, not by hiding these values.
 */
const manifestConfig = Constants.expoConfig?.extra?.firebase as FirebaseOptions | undefined;

const envConfig: FirebaseOptions = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
  ...(process.env.EXPO_PUBLIC_FIREBASE_MEASUREMENT_ID
    ? { measurementId: process.env.EXPO_PUBLIC_FIREBASE_MEASUREMENT_ID }
    : {}),
};

const firebaseConfig: FirebaseOptions | undefined = envConfig.apiKey ? envConfig : manifestConfig;

if (__DEV__) {
  console.log("[firebase] config loaded from Constants.expoConfig.extra.firebase:", {
    apiKey: !!firebaseConfig?.apiKey,
    authDomain: !!firebaseConfig?.authDomain,
    projectId: firebaseConfig?.projectId ?? "(missing)",
    appId: !!firebaseConfig?.appId,
  });
}

/**
 * Which required values are missing, if any.
 *
 * This used to `throw` here. A throw at module scope means React never
 * mounts, so the whole app is a blank white page and the only clue is a
 * console line most people never open — the single most confusing failure
 * this project had. Instead we record the problem and let App.tsx render a
 * readable setup screen.
 */
const REQUIRED = {
  EXPO_PUBLIC_FIREBASE_API_KEY: firebaseConfig?.apiKey,
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: firebaseConfig?.projectId,
  EXPO_PUBLIC_FIREBASE_APP_ID: firebaseConfig?.appId,
} as const;

export const missingFirebaseVars: string[] = Object.entries(REQUIRED)
  .filter(([, value]) => !value)
  .map(([name]) => name);

export const firebaseConfigValid = missingFirebaseVars.length === 0;

/**
 * Placeholder so initializeApp() succeeds when config is absent. Nothing
 * calls Firebase in that state — App.tsx shows the setup screen instead —
 * but the module graph still has to import cleanly.
 */
const effectiveConfig: FirebaseOptions = firebaseConfigValid
  ? (firebaseConfig as FirebaseOptions)
  : { apiKey: "missing", projectId: "missing", appId: "missing" };

export const app = getApps().length ? getApp() : initializeApp(effectiveConfig);

// initializeAuth throws "auth/already-initialized" if this module re-evaluates
// (e.g. Fast Refresh), so fall back to the existing instance when that happens.
//
// Persistence differs by platform. On native, sessions are kept in
// AsyncStorage. On web, getReactNativePersistence is the wrong mechanism:
// the browser has indexedDB, and Firebase's own browser persistence is what
// survives a reload and keeps multiple tabs in step. Picking it explicitly
// also stops a refresh silently signing the user out.
let authInstance: Auth;
try {
  authInstance = initializeAuth(
    app,
    Platform.OS === "web"
      ? { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }
      : { persistence: getReactNativePersistence(AsyncStorage) },
  );
} catch {
  authInstance = getAuth(app);
}
export const auth = authInstance;

// Opt-in, default OFF. GitHub Codespaces forwards each local port to its own
// private HTTPS subdomain, which the Firebase JS SDK can't reliably reach
// from a browser tab (auth interstitials, stale-singleton emulator locks,
// cross-origin quirks) — that's the persistent "Network error" on web. Real
// Firebase is the reliable default for web dev here. Set
// EXPO_PUBLIC_USE_EMULATOR=true (and run `firebase emulators:start`) to opt
// back in — e.g. for a physical device on the same LAN as the emulators.
const useEmulator = process.env.EXPO_PUBLIC_USE_EMULATOR === "true";

// Only relevant when useEmulator is on: GitHub Codespaces forwards each port
// to its own HTTPS subdomain (<codespace-name>-<port>.app.github.dev) instead
// of exposing it as localhost:<port>.
const codespaceHost =
  useEmulator && Platform.OS === "web" && typeof window !== "undefined"
    ? window.location.hostname.match(/^(.+)-\d+\.app\.github\.dev$/)?.[1]
    : undefined;

// initializeFirestore throws if a Firestore instance already exists for this
// app (e.g. Fast Refresh), so fall back to the existing instance then too.
let dbInstance: Firestore;
try {
  dbInstance = codespaceHost
    ? initializeFirestore(app, { host: `${codespaceHost}-8080.app.github.dev`, ssl: true })
    : getFirestore(app);
} catch {
  dbInstance = getFirestore(app);
}
export const db = dbInstance;

export const functions = getFunctions(app);

if (__DEV__ && useEmulator) {
  // Override with your machine's LAN IP (via EXPO_PUBLIC_FIREBASE_EMULATOR_HOST)
  // when running on a physical device, where "localhost" resolves to the device itself.
  const emulatorHost = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST ?? "localhost";

  const authEmulatorUrl = codespaceHost
    ? `https://${codespaceHost}-9099.app.github.dev`
    : `http://${emulatorHost}:9099`;

  console.log("[firebase] EXPO_PUBLIC_USE_EMULATOR=true — connecting Auth emulator at:", authEmulatorUrl);

  // Guard against reconnecting on Fast Refresh, which throws if a service was already used.
  try {
    connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });
    // Firestore is already pointed at the emulator above (via initializeFirestore)
    // when running behind Codespaces' forwarded HTTPS domain.
    if (!codespaceHost) connectFirestoreEmulator(db, emulatorHost, 8080);
    if (codespaceHost) {
      // connectFunctionsEmulator always builds `http(s)://host:port`, and only
      // adds the `s` for Google's own Cloud Workstations domain — it can't
      // produce a Codespaces forwarded-subdomain URL. `emulatorOrigin` is the
      // same field connectFunctionsEmulator sets internally (not part of the
      // public Functions type, but a plain, stable property); set it directly
      // to the forwarded HTTPS origin instead, no port suffix.
      (functions as unknown as { emulatorOrigin: string | null }).emulatorOrigin =
        `https://${codespaceHost}-5001.app.github.dev`;
    } else {
      connectFunctionsEmulator(functions, emulatorHost, 5001);
    }
    console.log("[firebase] emulators connected OK (auth, firestore, functions)");
  } catch (error) {
    console.error("[firebase] emulator connection FAILED — auth/db/functions may be pointed at the wrong host:", error);
  }
} else if (__DEV__) {
  console.log("[firebase] using real Firebase (no emulator)");
}
