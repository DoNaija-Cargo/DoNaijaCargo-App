import { HttpsError, onCall } from "firebase-functions/v2/https";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

/**
 * Mark the caller's phone number as verified.
 *
 * The client never tells us the number. It completes a Firebase Phone Auth
 * challenge (which links a phone credential to their account), and we then
 * read the number back off the Auth record — the one place the client
 * cannot forge. `users/{uid}` is client-writable, so a `phoneVerified` flag
 * the app set itself would mean nothing; the rules block that field and
 * this callable is the only way it gets set.
 */
export const syncPhoneVerification = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

  const uid = request.auth.uid;

  // Read from the Auth record rather than the token: a token minted before
  // the phone was linked won't carry the claim yet, and forcing a refresh
  // round-trip on the client is a worse failure mode than one lookup here.
  const authUser = await getAuth().getUser(uid);
  const phoneNumber = authUser.phoneNumber;

  if (!phoneNumber) {
    throw new HttpsError(
      "failed-precondition",
      "No verified phone number is linked to this account.",
    );
  }

  await getFirestore().collection("users").doc(uid).set(
    {
      phone: phoneNumber,
      phoneVerified: true,
      phoneVerifiedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { phone: phoneNumber, phoneVerified: true };
});
