import { initializeApp, applicationDefault, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

/**
 * Grant or revoke the `operator` custom claim.
 *
 *   npm run build
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json \
 *     node lib/scripts/setOperator.js ops@donaijacargo.com
 *
 *   ... --revoke to take it away.
 *
 * Operators are the only accounts that may call advanceTracking (see
 * functions/src/tracking.ts). Before this existed there was no role concept
 * at all, so that function could not be gated to anyone.
 *
 * The claim lands in the user's ID token on their NEXT token refresh — up
 * to an hour, or immediately if they sign out and back in.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const revoke = args.includes("--revoke");
  const email = args.find((a) => !a.startsWith("--"));

  if (!email) {
    console.error("Usage: node lib/scripts/setOperator.js <email> [--revoke]");
    process.exit(1);
  }

  if (!getApps().length) initializeApp({ credential: applicationDefault() });

  const auth = getAuth();
  const user = await auth.getUserByEmail(email);

  // Merge rather than replace: blowing away existing claims would silently
  // strip any other role the account holds.
  const claims = { ...(user.customClaims ?? {}) };
  if (revoke) delete claims.operator;
  else claims.operator = true;

  await auth.setCustomUserClaims(user.uid, claims);

  console.log(
    `${revoke ? "Revoked" : "Granted"} operator for ${email} (${user.uid}).`,
  );
  console.log("Takes effect on their next token refresh (≤1h, or re-sign-in).");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
