import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { registerForPush, unregisterPush } from "../notifications/registerForPush";
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as AppleAuthentication from "expo-apple-authentication";
import { GoogleSignin, statusCodes } from "@react-native-google-signin/google-signin";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  OAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/**
 * Starting balance a wallet is created with at sign-up. Real accounts start
 * empty — must match the hardcoded check in the `wallet/current` create rule
 * in firestore.rules.
 */
const INITIAL_WALLET_BALANCE_NGN = 0;

/**
 * Social sign-in is always the real provider flow now.
 *
 * The previous EXPO_PUBLIC_AUTH_SOCIAL_REAL flag defaulted to OFF, which
 * signed everyone into one shared demo account using a password written in
 * this file. That is removed: a credential in source is a credential in
 * every build, and "it's only the demo path" stops being true the moment a
 * build ships with the flag unset.
 *
 * Google/Apple now either run the real native flow or report honestly that
 * they are unavailable on this platform. Requires the GOOGLE_SIGNIN_* env
 * vars (see .env.example) and a rebuilt dev client — these are native
 * modules and do not work in Expo Go.
 */

/** Apple only offers a native sign-in surface on iOS — no Android equivalent. */
export const APPLE_SIGN_IN_SUPPORTED = Platform.OS === "ios";

/**
 * @react-native-google-signin/google-signin has no free web implementation
 * (its web build is a sponsor-only feature — see GoogleSignin.web.js, which
 * throws "not-implemented" for every method).
 */
export const GOOGLE_SIGN_IN_SUPPORTED = Platform.OS !== "web";


const googleSignInConfig = Constants.expoConfig?.extra?.googleSignIn as
  | { webClientId?: string; iosClientId?: string }
  | undefined;

if (GOOGLE_SIGN_IN_SUPPORTED && googleSignInConfig?.webClientId) {
  GoogleSignin.configure({
    webClientId: googleSignInConfig.webClientId,
    iosClientId: googleSignInConfig.iosClientId,
    // Firebase's GoogleAuthProvider needs an ID token, which Google only
    // issues alongside offline access when a webClientId is configured.
    offlineAccess: false,
  });
}

/** True for the "user dismissed the picker" case — not a real error. */
function isSocialSignInCancellation(error: unknown): boolean {
  const code = errorCode(error);
  return code === statusCodes.SIGN_IN_CANCELLED || code === "ERR_REQUEST_CANCELED";
}

/** Random string for Apple's OpenID `nonce` replay-protection dance. */
function randomNonce(length = 32): string {
  const charset = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-._";
  return Array.from(Crypto.getRandomBytes(length), (byte) => charset[byte % charset.length]).join("");
}

// ---------------------------------------------------------------------------
// Firebase error → inline message
// ---------------------------------------------------------------------------

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  "auth/email-already-in-use": "An account with this email already exists.",
  "auth/invalid-email": "That email address looks invalid.",
  "auth/weak-password": "Password is too weak. Use at least 8 characters.",
  "auth/wrong-password": "Incorrect password. Please try again.",
  "auth/user-not-found": "No account found for that email.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
  "auth/network-request-failed": "Network error. Check your connection and try again.",
  "auth/user-disabled": "This account has been disabled.",
};

function errorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
}

function friendlyAuthError(error: unknown): string {
  return AUTH_ERROR_MESSAGES[errorCode(error)] ?? "Something went wrong. Please try again.";
}

// ---------------------------------------------------------------------------
// Firestore writes
// ---------------------------------------------------------------------------

function generateWalletId() {
  return `WLT-${Math.floor(1000 + Math.random() * 8999)}`;
}

async function createUserDocs(user: User, fullName: string, email: string, phone: string, photoURL?: string) {
  await setDoc(doc(db, "users", user.uid), {
    fullName,
    email,
    phone,
    ...(photoURL ? { photoURL } : {}),
    createdAt: serverTimestamp(),
  });
  await setDoc(doc(db, "users", user.uid, "wallet", "current"), {
    balance: INITIAL_WALLET_BALANCE_NGN,
    walletId: generateWalletId(),
    currency: "NGN",
  });
}

/**
 * True when this signed-in user has no users/{uid} profile doc yet — the
 * authoritative "is this actually a first-time account" check. More robust
 * than Firebase Auth's own getAdditionalUserInfo(...).isNewUser: if a prior
 * sign-up's createUserDocs call ever failed after the Auth account was
 * created (e.g. a dropped network request), isNewUser would wrongly read
 * false forever after, permanently skipping profile creation. Checking
 * Firestore directly self-heals that case instead.
 */
async function hasNoProfileDoc(uid: string): Promise<boolean> {
  const snap = await getDoc(doc(db, "users", uid));
  return !snap.exists();
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export type SignUpInput = { fullName: string; email: string; phone: string; password: string };

type AuthContextValue = {
  isAuthenticated: boolean;
  /** True until the initial onAuthStateChanged callback fires (session restore in flight). */
  isInitializing: boolean;
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: SignUpInput) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);

  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setIsInitializing(false);

      // Fire-and-forget: registerForPush never throws and never blocks
      // sign-in. A user who declines notifications, or is on a simulator,
      // gets a fully working app regardless.
      if (nextUser) void registerForPush(nextUser.uid);
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated: user !== null,
      isInitializing,
      user,

      signIn: async (email, password) => {
        try {
          await signInWithEmailAndPassword(auth, email, password);
        } catch (error) {
          throw new Error(friendlyAuthError(error));
        }
      },

      signUp: async ({ fullName, email, phone, password }) => {
        try {
          const { user: newUser } = await createUserWithEmailAndPassword(auth, email, password);
          await updateProfile(newUser, { displayName: fullName });
          await createUserDocs(newUser, fullName, email, phone);
        } catch (error) {
          throw new Error(friendlyAuthError(error));
        }
      },

      signInWithGoogle: async () => {
        if (!GOOGLE_SIGN_IN_SUPPORTED) {
          throw new Error("Google sign-in isn't available on this platform. Use email and password.");
        }
        if (!googleSignInConfig?.webClientId) {
          throw new Error("Google sign-in isn't configured. Set GOOGLE_SIGNIN_WEB_CLIENT_ID and rebuild.");
        }
        try {
          await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
          const response = await GoogleSignin.signIn();
          if (response.type === "cancelled") return;

          const { idToken, user: googleUser } = response.data;
          if (!idToken) throw new Error("Google didn't return an ID token.");

          const credential = GoogleAuthProvider.credential(idToken);
          const result = await signInWithCredential(auth, credential);

          // One flow for sign-in and sign-up: Firebase creates the account
          // automatically if it's new. Check Firestore directly (not just
          // getAdditionalUserInfo(...).isNewUser — see hasNoProfileDoc)
          // for whether THIS user still needs a profile+wallet; an existing
          // user is signed in as-is, never overwritten.
          if (await hasNoProfileDoc(result.user.uid)) {
            await createUserDocs(
              result.user,
              googleUser.name ?? result.user.displayName ?? "",
              googleUser.email,
              "",
              googleUser.photo ?? undefined
            );
          }
        } catch (error) {
          if (isSocialSignInCancellation(error)) return;
          console.error("[auth] Google sign-in failed:", error);
          const reason = errorCode(error) ? friendlyAuthError(error) : error instanceof Error ? error.message : String(error);
          throw new Error(`Google sign-in failed: ${reason}`);
        }
      },

      signInWithApple: async () => {
        try {
          if (Platform.OS !== "ios" || !(await AppleAuthentication.isAvailableAsync())) {
            throw new Error("Apple sign-in isn't available on this device.");
          }

          const rawNonce = randomNonce();
          const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
          const appleCredential = await AppleAuthentication.signInAsync({
            requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
            nonce: hashedNonce,
          });
          if (!appleCredential.identityToken) throw new Error("Apple didn't return an identity token.");

          const provider = new OAuthProvider("apple.com");
          const credential = provider.credential({ idToken: appleCredential.identityToken, rawNonce });
          const result = await signInWithCredential(auth, credential);

          if (await hasNoProfileDoc(result.user.uid)) {
            // Apple only shares the name/email on the first-ever authorization for this app.
            const fullName = [appleCredential.fullName?.givenName, appleCredential.fullName?.familyName]
              .filter(Boolean)
              .join(" ")
              .trim();
            const email = appleCredential.email ?? result.user.email ?? "";
            if (fullName) await updateProfile(result.user, { displayName: fullName });
            await createUserDocs(result.user, fullName || result.user.displayName || "", email, "");
          }
        } catch (error) {
          if (isSocialSignInCancellation(error)) return;
          console.error("[auth] Apple sign-in failed:", error);
          const reason = errorCode(error) ? friendlyAuthError(error) : error instanceof Error ? error.message : String(error);
          throw new Error(`Apple sign-in failed: ${reason}`);
        }
      },

      signOut: async () => {
        // Deactivate this device's push token BEFORE dropping the session —
        // afterwards the Firestore write would fail the security rules, and
        // a shared device would keep buzzing with the old user's shipments.
        if (user) await unregisterPush(user.uid);
        await firebaseSignOut(auth);
      },
    }),
    [user, isInitializing]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
