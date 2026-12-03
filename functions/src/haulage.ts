import { HttpsError, onCall } from "firebase-functions/v2/https";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { sendPushToUser } from "./push";

export type TruckType = "flatbed" | "tipper" | "container" | "lowbed";

const TRUCK_TYPES: TruckType[] = ["flatbed", "tipper", "container", "lowbed"];

type SubmitHaulageInput = {
  truckType: TruckType;
  pickup: string;
  dropoff: string;
  description: string;
  weightRange: string;
  preferredDate: string;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Alert every operator that a haulage quote is waiting.
 *
 * The app tells the customer a consultant will call within two hours.
 * Previously nothing was notified, so that promise depended on somebody
 * remembering to watch a Firestore collection. Operators now get the same
 * push and in-app notification customers do.
 *
 * Never throws: a notification failure must not lose the request itself.
 */
async function notifyOperators(summary: string, requestId: string): Promise<void> {
  try {
    // listUsers is paged; one page is ample for an ops team and avoids
    // walking every user on the project.
    const { users } = await getAuth().listUsers(1000);
    const operators = users.filter(
      (u) => u.customClaims?.operator === true || u.customClaims?.admin === true,
    );

    if (!operators.length) {
      console.warn(
        `Haulage request ${requestId} has no operators to notify. ` +
          "Grant the role with: npm run set:operator -- <email>",
      );
      return;
    }

    await Promise.all(
      operators.map((op) =>
        sendPushToUser(op.uid, {
          title: "New haulage request",
          body: summary,
          data: { type: "haulage", requestId },
        }),
      ),
    );
  } catch (error) {
    console.warn("Could not notify operators of haulage request:", error);
  }
}

/**
 * Pure quote request — no pricing. Writes a 'requested' haulageRequests doc
 * and alerts operators so the "calls within 2 hours" promise has something
 * behind it.
 */
export const submitHaulage = onCall<SubmitHaulageInput>(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

  const data = request.data ?? ({} as SubmitHaulageInput);
  if (!TRUCK_TYPES.includes(data.truckType)) {
    throw new HttpsError("invalid-argument", "truckType must be one of flatbed, tipper, container, lowbed.");
  }
  if (!isNonEmptyString(data.pickup)) throw new HttpsError("invalid-argument", "pickup is required.");
  if (!isNonEmptyString(data.dropoff)) throw new HttpsError("invalid-argument", "dropoff is required.");
  if (!isNonEmptyString(data.description)) throw new HttpsError("invalid-argument", "description is required.");
  if (!isNonEmptyString(data.weightRange)) throw new HttpsError("invalid-argument", "weightRange is required.");

  const db = getFirestore();
  const ref = db.collection("haulageRequests").doc();

  await ref.set({
    ownerUid: request.auth.uid,
    truckType: data.truckType,
    pickup: data.pickup,
    dropoff: data.dropoff,
    description: data.description,
    weightRange: data.weightRange,
    preferredDate: isNonEmptyString(data.preferredDate) ? data.preferredDate : null,
    status: "requested",
    createdAt: FieldValue.serverTimestamp(),
  });

  await notifyOperators(
    `${data.truckType} · ${data.pickup} → ${data.dropoff} · ${data.weightRange}`,
    ref.id,
  );

  return { id: ref.id };
});
