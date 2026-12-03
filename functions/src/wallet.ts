import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { randomUUID } from "node:crypto";
import type { PaymentProvider } from "./payments/PaymentProvider";
import { MockProvider } from "./payments/MockProvider";
import { PaystackProvider } from "./payments/PaystackProvider";

/**
 * Set with:  firebase functions:secrets:set PAYSTACK_SECRET_KEY
 * Leave unset for local/emulator work — MockProvider takes over.
 */
const PAYSTACK_SECRET_KEY = defineSecret("PAYSTACK_SECRET_KEY");

/** Where Paystack returns the browser after checkout. */
const PAYSTACK_CALLBACK_URL = defineString("PAYSTACK_CALLBACK_URL", {
  default: "https://donaijacargo.web.app/payment/complete",
});

const MIN_TOPUP_NGN = 100;
const MAX_TOPUP_NGN = 1_000_000;

let cachedProvider: PaymentProvider | null = null;

function getPaymentProvider(): PaymentProvider {
  if (cachedProvider) return cachedProvider;

  // .value() is only readable at call time, not module load.
  const secret = PAYSTACK_SECRET_KEY.value();
  cachedProvider = secret
    ? new PaystackProvider(secret, PAYSTACK_CALLBACK_URL.value())
    : new MockProvider();

  return cachedProvider;
}

// ---------------------------------------------------------------------------
// Crediting
// ---------------------------------------------------------------------------

/**
 * Credit a verified top-up exactly once.
 *
 * Idempotency is the whole point here. Paystack retries webhooks, the app
 * also calls verifyTopUp when the browser returns, and both can land at the
 * same time. The topup doc's `credited` flag is read and set inside the same
 * transaction as the balance update, so a double delivery can only ever
 * credit once.
 *
 * Returns the balance after crediting (or the current balance if this
 * reference was already applied).
 */
export async function creditVerifiedTopUp(reference: string): Promise<{ balance: number; alreadyCredited: boolean }> {
  const db = getFirestore();
  const topupRef = db.collection("walletTopups").doc(reference);

  return db.runTransaction(async (tx) => {
    const topupSnap = await tx.get(topupRef);
    if (!topupSnap.exists) {
      throw new HttpsError("not-found", `Unknown top-up reference ${reference}.`);
    }

    const topup = topupSnap.data()!;
    const uid = topup.uid as string;
    const walletRef = db.collection("users").doc(uid).collection("wallet").doc("current");
    const walletSnap = await tx.get(walletRef);

    if (!walletSnap.exists) {
      throw new HttpsError("failed-precondition", "Wallet not found.");
    }

    const balance = walletSnap.data()!.balance as number;

    if (topup.credited === true) {
      return { balance, alreadyCredited: true };
    }

    // Credit the amount the GATEWAY confirmed, not the amount requested.
    // They differ if the user edits the amount on the checkout page.
    const amount = topup.verifiedAmountNgn as number;
    const nextBalance = balance + amount;

    tx.update(walletRef, { balance: nextBalance });
    tx.update(topupRef, {
      credited: true,
      status: "success",
      creditedAt: FieldValue.serverTimestamp(),
    });

    return { balance: nextBalance, alreadyCredited: false };
  });
}

/** Verify with the gateway, record what it said, then credit. */
async function verifyAndCredit(reference: string): Promise<{ balance: number; alreadyCredited: boolean }> {
  const db = getFirestore();
  const topupRef = db.collection("walletTopups").doc(reference);
  const snap = await topupRef.get();

  if (!snap.exists) {
    throw new HttpsError("not-found", `Unknown top-up reference ${reference}.`);
  }

  // Short-circuit: already done, don't call the gateway again.
  if (snap.data()!.credited === true) {
    const uid = snap.data()!.uid as string;
    const wallet = await db.collection("users").doc(uid).collection("wallet").doc("current").get();
    return { balance: (wallet.data()?.balance as number) ?? 0, alreadyCredited: true };
  }

  const result = await getPaymentProvider().verify(reference);

  if (result.status !== "success") {
    await topupRef.update({
      status: result.status,
      failureReason: result.reason,
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError(
      result.status === "pending" ? "unavailable" : "aborted",
      result.reason,
    );
  }

  // MockProvider can't recall the amount after a cold start; fall back to
  // what was requested. Paystack always reports the real figure.
  const requested = snap.data()!.amountNgn as number;
  const verifiedAmountNgn = result.amountNgn > 0 ? result.amountNgn : requested;

  await topupRef.update({
    verifiedAmountNgn,
    verifiedAt: FieldValue.serverTimestamp(),
  });

  // Save the reusable card handle, if the gateway returned one. Keyed by
  // authorization code so paying twice with the same card updates one entry
  // instead of listing it twice. Only ever a token plus display metadata —
  // never a card number.
  if (result.authorization?.reusable) {
    const uid = snap.data()!.uid as string;
    const auth = result.authorization;
    await db
      .collection("users")
      .doc(uid)
      .collection("paymentMethods")
      .doc(auth.authorizationCode)
      .set(
        {
          ...auth,
          lastUsedAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      .catch((error) => console.warn("Could not save payment method", error));
  }

  return creditVerifiedTopUp(reference);
}

// ---------------------------------------------------------------------------
// initializeTopUp — step 1: start a transaction, get somewhere to send the user
// ---------------------------------------------------------------------------

type InitializeTopUpInput = { amount: number };

export const initializeTopUp = onCall<InitializeTopUpInput>(
  { secrets: [PAYSTACK_SECRET_KEY] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

    const amount = request.data?.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      throw new HttpsError("invalid-argument", "amount must be a positive number.");
    }
    if (amount < MIN_TOPUP_NGN || amount > MAX_TOPUP_NGN) {
      throw new HttpsError(
        "invalid-argument",
        `amount must be between ₦${MIN_TOPUP_NGN.toLocaleString()} and ₦${MAX_TOPUP_NGN.toLocaleString()}.`,
      );
    }

    const uid = request.auth.uid;
    const email = request.auth.token.email;
    if (!email) {
      throw new HttpsError("failed-precondition", "An email address is required to take payment.");
    }

    const db = getFirestore();
    const reference = `DNC-${Date.now()}-${randomUUID().slice(0, 8)}`;

    // Record intent BEFORE contacting the gateway, so a webhook that beats
    // our own response still finds a document to credit against.
    await db.collection("walletTopups").doc(reference).set({
      uid,
      amountNgn: amount,
      status: "initialized",
      credited: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    try {
      const init = await getPaymentProvider().initialize({ uid, email, amountNgn: amount, reference });
      return { reference: init.reference, authorizationUrl: init.authorizationUrl };
    } catch (error) {
      await db.collection("walletTopups").doc(reference).update({
        status: "failed",
        failureReason: error instanceof Error ? error.message : "Gateway error.",
      });
      throw new HttpsError("unavailable", "Could not reach the payment gateway. Please try again.");
    }
  },
);

// ---------------------------------------------------------------------------
// verifyTopUp — step 2: called when the app regains focus after checkout
// ---------------------------------------------------------------------------

type VerifyTopUpInput = { reference: string };

export const verifyTopUp = onCall<VerifyTopUpInput>(
  { secrets: [PAYSTACK_SECRET_KEY] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

    const reference = request.data?.reference;
    if (typeof reference !== "string" || !reference.trim()) {
      throw new HttpsError("invalid-argument", "reference is required.");
    }

    const db = getFirestore();
    const snap = await db.collection("walletTopups").doc(reference).get();
    if (!snap.exists) throw new HttpsError("not-found", "Unknown reference.");

    // A reference is not a capability: confirm it belongs to the caller.
    if (snap.data()!.uid !== request.auth.uid) {
      throw new HttpsError("permission-denied", "That top-up belongs to another account.");
    }

    const { balance } = await verifyAndCredit(reference);
    return { balance, reference };
  },
);

// ---------------------------------------------------------------------------
// paystackWebhook — the authoritative path
// ---------------------------------------------------------------------------

/**
 * Public endpoint. Set it in the Paystack dashboard under
 * Settings > API Keys & Webhooks > Webhook URL.
 *
 * Authentication is the HMAC signature alone, so the body MUST be the raw
 * bytes Paystack signed — req.rawBody, never the parsed JSON re-stringified.
 */
export const paystackWebhook = onRequest(
  { secrets: [PAYSTACK_SECRET_KEY], cors: false },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method Not Allowed");
      return;
    }

    const signature = req.get("x-paystack-signature");
    const reference = getPaymentProvider().parseWebhook(req.rawBody, signature);

    if (!reference) {
      // Either a bad signature or an event we don't act on. Don't tell a
      // caller which, and don't ask Paystack to retry.
      res.status(200).send("ignored");
      return;
    }

    try {
      await verifyAndCredit(reference);
      res.status(200).send("ok");
    } catch (error) {
      // 200 on "already credited" / "not found" so Paystack stops retrying
      // something that will never succeed; 500 only for transient faults,
      // which Paystack should retry.
      if (error instanceof HttpsError && ["not-found", "aborted"].includes(error.code)) {
        res.status(200).send("ignored");
        return;
      }
      console.error(`Webhook crediting failed for ${reference}`, error);
      res.status(500).send("error");
    }
  },
);
