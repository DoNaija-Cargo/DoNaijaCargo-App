import { Platform } from "react-native";
import {
  PhoneAuthProvider,
  linkWithCredential,
  signInWithPhoneNumber,
  type ApplicationVerifier,
  type ConfirmationResult,
} from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "../lib/firebase";

export type SyncPhoneVerificationOutput = { phone: string; phoneVerified: boolean };

const syncPhoneVerificationCallable = httpsCallable<void, SyncPhoneVerificationOutput>(
  functions,
  "syncPhoneVerification",
);

/**
 * Promote a completed Phone Auth challenge into a trusted profile flag.
 *
 * Call this after the OTP is confirmed. It takes no arguments on purpose:
 * the backend reads the number off the Firebase Auth record, so there is
 * nothing here for a caller to spoof.
 */
export async function syncPhoneVerification(): Promise<SyncPhoneVerificationOutput> {
  const { data } = await syncPhoneVerificationCallable();
  return data;
}

/**
 * Nigerian numbers to E.164, which Firebase requires.
 *   0803 123 4567  ->  +2348031234567
 *   803 123 4567   ->  +2348031234567
 */
export function toE164(input: string, countryCode = "234"): string | null {
  const digits = input.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return /^\+\d{8,15}$/.test(digits) ? digits : null;

  const national = digits.replace(/^0+/, "");
  if (national.length < 7 || national.length > 12) return null;
  return `+${countryCode}${national}`;
}

export type StartVerificationResult =
  | { status: "sent"; confirmation: ConfirmationResult }
  | { status: "invalid-number" }
  | { status: "unsupported"; reason: string };

/**
 * Send an OTP.
 *
 * ⚠️ Platform limitation, stated plainly: the Firebase **JS** SDK's phone
 * auth needs an `ApplicationVerifier` (reCAPTCHA), which only exists on web.
 * On iOS/Android this needs either `@react-native-firebase/auth` (native
 * SDK, no reCAPTCHA) or a reCAPTCHA webview. Rather than appear to work and
 * fail on device, native returns "unsupported" until one of those is added.
 *
 * See the note in README / .env.example before enabling this in the app UI.
 */
export async function startPhoneVerification(
  rawNumber: string,
  verifier?: ApplicationVerifier,
): Promise<StartVerificationResult> {
  const e164 = toE164(rawNumber);
  if (!e164) return { status: "invalid-number" };

  if (Platform.OS !== "web" || !verifier) {
    return {
      status: "unsupported",
      reason:
        "Phone verification needs @react-native-firebase/auth on iOS/Android — the JS SDK's reCAPTCHA verifier is web-only.",
    };
  }

  const confirmation = await signInWithPhoneNumber(auth, e164, verifier);
  return { status: "sent", confirmation };
}

/**
 * Confirm the OTP and attach the phone to the *existing* account.
 *
 * linkWithCredential, not signIn: the user is already signed in with email
 * or a social provider, and signing in with the phone credential would
 * switch them into a different account rather than verifying this one.
 */
export async function confirmPhoneVerification(
  verificationId: string,
  code: string,
): Promise<SyncPhoneVerificationOutput> {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in before verifying a phone number.");

  const credential = PhoneAuthProvider.credential(verificationId, code);
  await linkWithCredential(user, credential);

  // The flag only becomes true server-side, after the link succeeds.
  return syncPhoneVerification();
}
