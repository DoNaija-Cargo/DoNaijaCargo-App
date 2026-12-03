import { httpsCallable } from "firebase/functions";
import * as WebBrowser from "expo-web-browser";
import { functions } from "../lib/firebase";

export type InitializeTopUpInput = { amount: number };
export type InitializeTopUpOutput = { reference: string; authorizationUrl: string };

export type VerifyTopUpInput = { reference: string };
export type VerifyTopUpOutput = { balance: number; reference: string };

const initializeTopUpCallable = httpsCallable<InitializeTopUpInput, InitializeTopUpOutput>(
  functions,
  "initializeTopUp",
);

const verifyTopUpCallable = httpsCallable<VerifyTopUpInput, VerifyTopUpOutput>(
  functions,
  "verifyTopUp",
);

/** Step 1: ask the backend to open a transaction with the gateway. */
export async function initializeTopUp(input: InitializeTopUpInput): Promise<InitializeTopUpOutput> {
  const { data } = await initializeTopUpCallable(input);
  return data;
}

/** Step 2: ask the backend what the gateway says happened, and credit if paid. */
export async function verifyTopUp(input: VerifyTopUpInput): Promise<VerifyTopUpOutput> {
  const { data } = await verifyTopUpCallable(input);
  return data;
}

export type TopUpOutcome =
  | { status: "credited"; balance: number }
  | { status: "cancelled" }
  | { status: "pending"; reference: string };

/**
 * The whole top-up journey: initialize, send the user to the gateway, then
 * verify when they come back.
 *
 * Note what this deliberately does NOT do: it never tells the backend the
 * payment succeeded. It passes a reference and lets the server ask Paystack.
 * The webhook may well have credited the wallet before we even get here —
 * crediting is idempotent, so that's fine.
 *
 * A "cancelled" result just means the user closed the browser. The payment
 * may still land later via webhook, which is why the wallet balance comes
 * from a live Firestore listener rather than from this return value.
 */
export async function runTopUpFlow(amountNgn: number): Promise<TopUpOutcome> {
  const { reference, authorizationUrl } = await initializeTopUp({ amount: amountNgn });

  const result = await WebBrowser.openAuthSessionAsync(authorizationUrl, null);

  if (result.type !== "success" && result.type !== "dismiss") {
    return { status: "cancelled" };
  }

  try {
    const { balance } = await verifyTopUp({ reference });
    return { status: "credited", balance };
  } catch (error) {
    // "unavailable" = gateway still processing. Not a failure: the webhook
    // will finish the job and the balance listener will pick it up.
    const code = (error as { code?: string })?.code ?? "";
    if (code.includes("unavailable")) return { status: "pending", reference };
    throw error;
  }
}
