/**
 * The gateway seam for wallet top-ups.
 *
 * This is deliberately a *two-phase* interface rather than a single
 * `topUp(uid, amount)` call. No real gateway can credit a wallet
 * synchronously: the user has to be sent somewhere to actually pay, and the
 * result arrives later — over a webhook, or when the app comes back and asks.
 * A one-shot interface can only ever be satisfied by a mock.
 *
 *   1. `initialize` — create a pending transaction at the gateway and return
 *      somewhere to send the user.
 *   2. `verify` — ask the gateway what actually happened to that reference.
 *
 * Crediting is NEVER driven by what the client reports. It is driven by
 * `verify`, whose answer comes from the gateway's own API.
 */

export type InitializeResult = {
  /** Gateway-side reference. Also our idempotency key. */
  reference: string;
  /** Where to send the user to pay. */
  authorizationUrl: string;
};

/**
 * A reusable card handle returned by the gateway after a successful charge.
 *
 * Note what this is NOT: a card number. The authorization code is a token
 * the gateway maps back to the card, and last4/brand/expiry are display
 * metadata. Storing these is safe; storing a PAN would drag the whole
 * system into PCI-DSS scope.
 */
export type SavedAuthorization = {
  authorizationCode: string;
  last4: string;
  brand: string;
  expMonth: string;
  expYear: string;
  bank?: string;
  /** Paystack's own flag for whether this card can be charged again. */
  reusable: boolean;
};

export type VerifiedPayment = {
  status: "success";
  reference: string;
  /** Amount the gateway confirms was actually paid, in naira. */
  amountNgn: number;
  /** Present when the charge was made with a reusable card. */
  authorization?: SavedAuthorization;
};

export type UnverifiedPayment = {
  status: "pending" | "failed";
  reference: string;
  reason: string;
};

export type VerifyResult = VerifiedPayment | UnverifiedPayment;

export interface PaymentProvider {
  /**
   * @param email Gateway receipt address. Paystack requires one.
   * @param amountNgn Amount in naira. Implementations convert to the
   *        gateway's minor unit (kobo) themselves.
   */
  initialize(args: {
    uid: string;
    email: string;
    amountNgn: number;
    reference: string;
  }): Promise<InitializeResult>;

  /** Ask the gateway what happened. The ONLY trustworthy source of truth. */
  verify(reference: string): Promise<VerifyResult>;

  /**
   * Authenticate a webhook payload. Returns the reference when the signature
   * is valid and the event is one we act on, otherwise null.
   *
   * Implementations MUST verify cryptographically — anyone can POST to a
   * public webhook URL.
   */
  parseWebhook(rawBody: Buffer, signature: string | undefined): string | null;
}
