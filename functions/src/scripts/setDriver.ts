import { initializeApp, applicationDefault, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

/**
 * Onboard a driver: grant the `driver` claim and create their fleet record.
 *
 *   npm run build
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json \
 *     node lib/scripts/setDriver.js driver@example.com \
 *       --name "Emeka Obi" --vehicle "Green Bajaj" --plate "LND 482 JK" \
 *       --type tricycle --phone "+2348012345678"
 *
 *   ... --revoke to take them off the fleet.
 *
 * Drivers cannot enrol themselves — dispatch assigns real jobs and money,
 * so the fleet is operator-controlled. Until at least one driver is
 * onboarded and available, rides honestly report that none are nearby.
 */
function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const revoke = args.includes("--revoke");
  const email = args.find((a) => !a.startsWith("--") && a.includes("@"));

  if (!email) {
    console.error('Usage: node lib/scripts/setDriver.js <email> --name "..." --type bike|tricycle|van [--vehicle ...] [--plate ...] [--phone ...] [--revoke]');
    process.exit(1);
  }

  if (!getApps().length) initializeApp({ credential: applicationDefault() });

  const auth = getAuth();
  const db = getFirestore();
  const user = await auth.getUserByEmail(email);

  // Merge claims — replacing would strip any other role the account holds.
  const claims = { ...(user.customClaims ?? {}) };
  if (revoke) delete claims.driver;
  else claims.driver = true;
  await auth.setCustomUserClaims(user.uid, claims);

  const driverRef = db.collection("drivers").doc(user.uid);

  if (revoke) {
    // Keep the record for trip history; just take them out of matching.
    await driverRef.set({ available: false, onRide: false }, { merge: true });
    console.log(`Revoked driver for ${email} (${user.uid}); fleet record retained.`);
    return;
  }

  const vehicleType = arg("--type");
  if (!vehicleType || !["bike", "tricycle", "van"].includes(vehicleType)) {
    console.error("--type must be one of bike, tricycle, van");
    process.exit(1);
  }

  const existing = await driverRef.get();
  await driverRef.set(
    {
      name: arg("--name") ?? user.displayName ?? email,
      phone: arg("--phone") ?? user.phoneNumber ?? "",
      vehicle: arg("--vehicle") ?? vehicleType,
      vehicleType,
      plate: arg("--plate") ?? "",
      // Don't reset a working driver's stats when editing their details.
      rating: existing.data()?.rating ?? 5,
      trips: existing.data()?.trips ?? 0,
      available: existing.data()?.available ?? false,
      onRide: false,
    },
    { merge: true },
  );

  console.log(`Onboarded ${email} (${user.uid}) as a ${vehicleType} driver.`);
  console.log("They go live once their app calls setDriverAvailability({ available: true }).");
  console.log("Claim takes effect on their next token refresh (≤1h, or re-sign-in).");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
