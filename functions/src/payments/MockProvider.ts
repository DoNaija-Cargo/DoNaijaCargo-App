import type {
  InitializeResult,
  PaymentProvider,
  VerifyResult,
} from "./PaymentProvider";

/**
 * Keeps local/emulator development working without Paystack keys.
 *
 * `initialize` hands back a fake reference and a callback URL that the app
 * treats as "payment done", and `verify` always reports success for the
 * amount recorded against that reference. Real money is never involved.
 *
 * Selected only when PAYSTACK_SECRET_KEY is unset — see getPaymentProvider
 * in wallet.ts. It should never be reachable in production.
 */
export class MockProvider implements PaymentProvider {
  /** reference -> naira, so verify() can echo the right amount back. */
  private readonly pending = new Map<string, number>();

  async initialize(args: {
    uid: string;
    email: string;
    amountNgn: number;
    reference: string;
  }): Promise<InitializeResult> {
    this.pending.set(args.reference, args.amountNgn);
    return {
      reference: args.reference,
      authorizationUrl: `donaijacargo://payment/mock?reference=${encodeURIComponent(args.reference)}`,
    };
  }

  async verify(reference: string): Promise<VerifyResult> {
    // A cold start can lose the map, so fall back to treating the reference
    // as valid with an amount of 0 rather than erroring — verifyTopUp
    // cross-checks against the amount stored in Firestore anyway.
    const amountNgn = this.pending.get(reference) ?? 0;
    return { status: "success", reference, amountNgn };
  }

  parseWebhook(): string | null {
    // No webhooks in mock mode; the client calls verifyTopUp directly.
    return null;
  }
}
