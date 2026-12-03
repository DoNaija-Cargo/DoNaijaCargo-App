import { createHmac, timingSafeEqual } from "node:crypto";
import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { applyNextMilestone, applyMilestoneByStatus } from "./tracking";

/**
 * Shared secret with the carrier / dispatch system.
 *
 *   firebase functions:secrets:set CARRIER_WEBHOOK_SECRET
 *
 * A webhook has a different trust model from an end-user callable: there is
 * no Firebase Auth session behind it, so authentication is the signature
 * and nothing else. That is why this lives apart from the advanceTracking
 * callable rather than loosening its auth.
 */
const CARRIER_WEBHOOK_SECRET = defineSecret("CARRIER_WEBHOOK_SECRET");

type CarrierEvent = {
  /**
   * Carrier's unique id for this event. Required, and the idempotency key:
   * carriers retry, and without it a retry would advance the shipment an
   * extra milestone each time.
   */
  eventId?: string;
  trackingRef?: string;
  /**
   * Optional explicit milestone status. When omitted the shipment simply
   * advances to its next stage, which suits carriers that only signal
   * "something happened".
   */
  status?: string;
  /** Optional free-text location to stamp on the milestone. */
  location?: string;
};

function signatureValid(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const given = Buffer.from(signature, "utf8");
  const mine = Buffer.from(expected, "utf8");
  // Lengths must match before timingSafeEqual or it throws.
  return given.length === mine.length && timingSafeEqual(given, mine);
}

/**
 * Carrier-driven tracking updates — the real automation path.
 *
 * Point the carrier/dispatch system at:
 *   https://<region>-<project>.cloudfunctions.net/trackingWebhook
 *
 * It must send header `x-dnc-signature`: hex HMAC-SHA256 of the raw request
 * body, keyed with CARRIER_WEBHOOK_SECRET.
 */
export const trackingWebhook = onRequest(
  { secrets: [CARRIER_WEBHOOK_SECRET], cors: false },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method Not Allowed");
      return;
    }

    const secret = CARRIER_WEBHOOK_SECRET.value();
    if (!secret) {
      console.error("trackingWebhook called but CARRIER_WEBHOOK_SECRET is unset.");
      res.status(503).send("not configured");
      return;
    }

    if (!signatureValid(req.rawBody, req.get("x-dnc-signature"), secret)) {
      res.status(401).send("bad signature");
      return;
    }

    let event: CarrierEvent;
    try {
      event = JSON.parse(req.rawBody.toString("utf8")) as CarrierEvent;
    } catch {
      res.status(400).send("malformed body");
      return;
    }

    const { eventId, trackingRef, status, location } = event;
    if (!eventId?.trim() || !trackingRef?.trim()) {
      res.status(400).send("eventId and trackingRef are required");
      return;
    }

    const db = getFirestore();
    const eventRef = db.collection("trackingEvents").doc(eventId.trim());

    // Claim the event id before doing the work. create() fails if the
    // document already exists, which makes the claim atomic — two
    // simultaneous retries cannot both proceed.
    try {
      await eventRef.create({
        trackingRef: trackingRef.trim(),
        status: status ?? null,
        receivedAt: FieldValue.serverTimestamp(),
      });
    } catch {
      // Already processed. 200 so the carrier stops retrying.
      res.status(200).send("duplicate");
      return;
    }

    try {
      const result = status?.trim()
        ? await applyMilestoneByStatus(trackingRef.trim(), status.trim(), location)
        : await applyNextMilestone(trackingRef.trim(), location);

      await eventRef.update({ processedAt: FieldValue.serverTimestamp(), result });
      res.status(200).send("ok");
    } catch (error) {
      // Release the claim so a legitimate retry can succeed.
      await eventRef.delete().catch(() => {});
      console.error(`trackingWebhook failed for ${trackingRef}`, error);
      res.status(500).send("error");
    }
  },
);
