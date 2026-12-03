import { HttpsError, onCall } from "firebase-functions/v2/https";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { sendPushToUser } from "./push";

/** Ordered milestone stages, and the shipment.status each one maps to. */
export const MILESTONE_STAGES = [
  { label: "Order Placed", status: "Pending Pickup" },
  { label: "Arrived at Sorting Center", status: "At Sorting Centre" },
  { label: "In Transit", status: "In Transit" },
  { label: "Out for Delivery", status: "Out for Delivery" },
  { label: "Delivered", status: "Delivered" },
] as const;

function locationForStage(label: string, shipment: FirebaseFirestore.DocumentData): string {
  switch (label) {
    case "Arrived at Sorting Center":
      return `${shipment.fromCity} Sorting Facility`;
    case "In Transit":
      return `En route to ${shipment.toCity}`;
    case "Out for Delivery":
      return `Near ${shipment.toCity}`;
    case "Delivered":
      return shipment.toCity;
    default:
      return shipment.fromCity;
  }
}

/**
 * Core tracking-advance logic: moves a shipment to its next milestone,
 * flips the previous "current" milestone to "done", stamps a
 * timestamp + location on the new one, and updates the shipment's
 * top-level status to match. Shared by every entry point allowed to move a
 * shipment forward: the carrier webhook (the real path) and the
 * admin-gated advanceTracking callable.
 *
 * @param locationOverride Carrier-supplied location, preferred over the
 *        city derived from the shipment when present.
 */
export async function applyNextMilestone(
  trackingRef: string,
  locationOverride?: string,
): Promise<{ id: string; label: string; status: string }> {
  const db = getFirestore();
  const shipmentQuery = await db.collection("shipments").where("trackingRef", "==", trackingRef).limit(1).get();
  if (shipmentQuery.empty) {
    throw new HttpsError("not-found", `No shipment found for trackingRef ${trackingRef}.`);
  }
  const shipmentRef = shipmentQuery.docs[0].ref;
  const milestonesRef = shipmentRef.collection("milestones");

  const result = await db.runTransaction(async (tx) => {
    const [shipmentSnap, currentSnap] = await Promise.all([
      tx.get(shipmentRef),
      tx.get(milestonesRef.where("state", "==", "current").limit(1)),
    ]);

    if (currentSnap.empty) {
      throw new HttpsError("failed-precondition", "This shipment has no active milestone to advance from.");
    }
    const currentDoc = currentSnap.docs[0];
    const currentLabel = currentDoc.data().label as string;
    const currentIndex = MILESTONE_STAGES.findIndex((s) => s.label === currentLabel);
    if (currentIndex === -1) {
      throw new HttpsError("internal", `Unrecognized milestone label "${currentLabel}".`);
    }
    if (currentIndex === MILESTONE_STAGES.length - 1) {
      throw new HttpsError("failed-precondition", "This shipment has already been delivered.");
    }

    const next = MILESTONE_STAGES[currentIndex + 1];
    const shipment = shipmentSnap.data() ?? {};

    tx.update(currentDoc.ref, { state: "done" });
    tx.set(milestonesRef.doc(), {
      label: next.label,
      timestamp: FieldValue.serverTimestamp(),
      location: locationOverride?.trim() || locationForStage(next.label, shipment),
      state: "current",
    });
    tx.update(shipmentRef, { status: next.status });

    return {
      id: shipmentRef.id,
      label: next.label,
      status: next.status,
      ownerUid: shipment.ownerUid as string | undefined,
    };
  });

  // Deliberately outside the transaction. Firestore retries a contended
  // transaction by re-running its body, which would fire a duplicate
  // notification for every retry. Awaited but non-throwing, so a push
  // failure never undoes a milestone that did advance.
  if (result.ownerUid) {
    await sendPushToUser(result.ownerUid, {
      title: pushTitleForStage(result.label),
      body: `${trackingRef} — ${result.status}.`,
      data: { type: "tracking", trackingRef, shipmentId: result.id },
    });
  }

  return { id: result.id, label: result.label, status: result.status };
}

/**
 * Advance a shipment to a named status, skipping intermediate stages.
 *
 * Carriers often report "Out for Delivery" without having sent the earlier
 * events, so this fast-forwards: every stage up to the target is marked
 * done and the target becomes current. It refuses to move a shipment
 * backwards, because a late-arriving earlier event must not undo progress.
 */
export async function applyMilestoneByStatus(
  trackingRef: string,
  status: string,
  locationOverride?: string,
): Promise<{ id: string; label: string; status: string }> {
  const targetIndex = MILESTONE_STAGES.findIndex(
    (s) => s.status.toLowerCase() === status.toLowerCase() || s.label.toLowerCase() === status.toLowerCase(),
  );
  if (targetIndex === -1) {
    throw new HttpsError("invalid-argument", `Unrecognized status "${status}".`);
  }

  const db = getFirestore();
  const shipmentQuery = await db.collection("shipments").where("trackingRef", "==", trackingRef).limit(1).get();
  if (shipmentQuery.empty) {
    throw new HttpsError("not-found", `No shipment found for trackingRef ${trackingRef}.`);
  }
  const shipmentRef = shipmentQuery.docs[0].ref;
  const milestonesRef = shipmentRef.collection("milestones");

  const result = await db.runTransaction(async (tx) => {
    const [shipmentSnap, allMilestones] = await Promise.all([
      tx.get(shipmentRef),
      tx.get(milestonesRef),
    ]);

    const seen = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const docSnap of allMilestones.docs) seen.set(docSnap.data().label as string, docSnap);

    const currentDoc = allMilestones.docs.find((d) => d.data().state === "current");
    const currentLabel = currentDoc?.data().label as string | undefined;
    const currentIndex = currentLabel
      ? MILESTONE_STAGES.findIndex((s) => s.label === currentLabel)
      : -1;

    if (targetIndex <= currentIndex) {
      // Out-of-order or replayed event. Not an error; just nothing to do.
      return {
        id: shipmentRef.id,
        label: currentLabel ?? MILESTONE_STAGES[0].label,
        status: (shipmentSnap.data()?.status as string) ?? MILESTONE_STAGES[0].status,
        ownerUid: shipmentSnap.data()?.ownerUid as string | undefined,
        advanced: false,
      };
    }

    const shipment = shipmentSnap.data() ?? {};
    const target = MILESTONE_STAGES[targetIndex];

    if (currentDoc) tx.update(currentDoc.ref, { state: "done" });

    // Backfill any stages the carrier skipped, so the timeline stays whole.
    for (let i = currentIndex + 1; i < targetIndex; i += 1) {
      const stage = MILESTONE_STAGES[i];
      if (seen.has(stage.label)) continue;
      tx.set(milestonesRef.doc(), {
        label: stage.label,
        timestamp: FieldValue.serverTimestamp(),
        location: locationForStage(stage.label, shipment),
        state: "done",
      });
    }

    tx.set(milestonesRef.doc(), {
      label: target.label,
      timestamp: FieldValue.serverTimestamp(),
      location: locationOverride?.trim() || locationForStage(target.label, shipment),
      state: "current",
    });
    tx.update(shipmentRef, { status: target.status });

    return {
      id: shipmentRef.id,
      label: target.label,
      status: target.status,
      ownerUid: shipment.ownerUid as string | undefined,
      advanced: true,
    };
  });

  if (result.advanced && result.ownerUid) {
    await sendPushToUser(result.ownerUid, {
      title: pushTitleForStage(result.label),
      body: `${trackingRef} — ${result.status}.`,
      data: { type: "tracking", trackingRef, shipmentId: result.id },
    });
  }

  return { id: result.id, label: result.label, status: result.status };
}

/** Human-facing notification title per milestone. */
function pushTitleForStage(label: string): string {
  switch (label) {
    case "Arrived at Sorting Center":
      return "Your parcel reached the sorting centre";
    case "In Transit":
      return "Your parcel is on its way";
    case "Out for Delivery":
      return "Out for delivery today";
    case "Delivered":
      return "Delivered";
    default:
      return "Shipment update";
  }
}

// ---------------------------------------------------------------------------
// MOCK: advanceTracking — dev-only manual trigger.
//
// There's no live GPS/carrier integration yet, so this callable is how we
// simulate a shipment progressing: a __DEV__-gated button in TrackScreen
// calls it against the emulator to watch the timeline move. It operates on
// the caller's real shipment doc (applyNextMilestone below looks it up by
// trackingRef) — only the "something moved" trigger is fake, not the data.
//
// It only checks that the caller is signed in — no ownership or role check —
// which is fine for a dev-only tool but MUST NOT ship like this.
//
// TODO(real tracking integration): when a real logistics webhook exists,
// give it its own entry point rather than loosening this one's auth, e.g.:
//
//   export const advanceTrackingWebhook = onRequest(async (req, res) => {
//     if (!verifyWebhookSignature(req)) { res.status(401).end(); return; }
//     const { trackingRef } = req.body;
//     await applyNextMilestone(trackingRef);
//     res.status(200).end();
//   });
//
// verifying an HMAC signature / shared secret from the webhook provider
// instead of Firebase Auth, but calling the same applyNextMilestone(trackingRef)
// used here. Keep the two entry points separate — a webhook has a different
// trust model than an end-user callable — and delete or admin-gate this one
// once the webhook exists.
// ---------------------------------------------------------------------------

type AdvanceTrackingInput = { trackingRef: string };

export const advanceTracking = onCall<AdvanceTrackingInput>(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

  // Previously this checked only that the caller was signed in, which let
  // ANY authenticated user advance ANYONE's shipment to "Delivered".
  // Ownership is not the right check either — a customer marking their own
  // parcel delivered is exactly the fraud this prevents. So: operators only,
  // with the emulator exempted so the dev-only TrackScreen button still works.
  const isEmulator = process.env.FUNCTIONS_EMULATOR === "true";
  const isOperator = request.auth.token.admin === true || request.auth.token.operator === true;

  if (!isEmulator && !isOperator) {
    throw new HttpsError(
      "permission-denied",
      "Only operators can advance a shipment. Real movement arrives via trackingWebhook.",
    );
  }

  const trackingRef = request.data?.trackingRef;
  if (typeof trackingRef !== "string" || !trackingRef.trim()) {
    throw new HttpsError("invalid-argument", "trackingRef is required.");
  }

  return applyNextMilestone(trackingRef.trim());
});
