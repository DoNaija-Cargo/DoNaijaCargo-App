import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  InitializeResult,
  PaymentProvider,
  SavedAuthorization,
  VerifyResult,
} from "./PaymentProvider";

const PAYSTACK_API = "https://api.paystack.co";

/** Paystack works in kobo. 1 naira = 100 kobo. */
const KOBO = 100;

type PaystackInitializeResponse = {
  status: boolean;
  message: string;
  data?: { authorization_url: string; access_code: string; reference: string };
};

type PaystackVerifyResponse = {
  status: boolean;
  message: string;
  data?: {
    status: "success" | "failed" | "abandoned" | "ongoing" | "pending";
    reference: string;
    amount: number; // kobo
    currency: string;
    gateway_response?: string;
    authorization?: {
      authorization_code?: string;
      last4?: string;
      card_type?: string;
      exp_month?: string;
      exp_year?: string;
      bank?: string;
      reusable?: boolean;
    };
  };
};

/**
 * Paystack implementation of the gateway seam.
 *
 * The secret key is read lazily (not at module load) so that deploying or
 * running tests without it configured doesn't crash the whole functions
 * bundle — only the code paths that actually charge will fail.
 */
export class PaystackProvider implements PaymentProvider {
  constructor(
    private readonly secretKey: string,
    /** Where Paystack sends the browser after payment. */
    private readonly callbackUrl: string,
  ) {}

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${PAYSTACK_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });

    // Paystack returns structured errors with non-2xx codes; surface the
    // message rather than a bare status number.
    const body = (await response.json().catch(() => null)) as
      | (T & { message?: string })
      | null;

    if (!response.ok || !body) {
      const message =
        body?.message ?? `Paystack ${path} failed with HTTP ${response.status}`;
      throw new Error(message);
    }

    return body;
  }

  async initialize(args: {
    uid: string;
    email: string;
    amountNgn: number;
    reference: string;
  }): Promise<InitializeResult> {
    const body = await this.call<PaystackInitializeResponse>(
      "/transaction/initialize",
      {
        method: "POST",
        body: JSON.stringify({
          email: args.email,
          amount: Math.round(args.amountNgn * KOBO),
          currency: "NGN",
          reference: args.reference,
          callback_url: this.callbackUrl,
          // Echoed back on verify and webhook — lets us tie a reference to a
          // user without trusting the client to tell us whose wallet it is.
          metadata: { uid: args.uid },
        }),
      },
    );

    if (!body.status || !body.data) {
      throw new Error(body.message || "Paystack declined to initialize.");
    }

    return {
      reference: body.data.reference,
      authorizationUrl: body.data.authorization_url,
    };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const body = await this.call<PaystackVerifyResponse>(
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );

    if (!body.status || !body.data) {
      return { status: "failed", reference, reason: body.message || "Unknown transaction." };
    }

    const { status, amount, currency, gateway_response } = body.data;

    if (status !== "success") {
      return {
        status: status === "ongoing" || status === "pending" ? "pending" : "failed",
        reference,
        reason: gateway_response ?? `Transaction status: ${status}`,
      };
    }

    if (currency !== "NGN") {
      return { status: "failed", reference, reason: `Unexpected currency ${currency}.` };
    }

    const auth = body.data.authorization;
    const authorization: SavedAuthorization | undefined =
      auth?.authorization_code && auth.last4
        ? {
            authorizationCode: auth.authorization_code,
            last4: auth.last4,
            brand: auth.card_type ?? "card",
            expMonth: auth.exp_month ?? "",
            expYear: auth.exp_year ?? "",
            ...(auth.bank ? { bank: auth.bank } : {}),
            reusable: auth.reusable === true,
          }
        : undefined;

    return { status: "success", reference, amountNgn: amount / KOBO, authorization };
  }

  parseWebhook(rawBody: Buffer, signature: string | undefined): string | null {
    if (!signature) return null;

    const expected = createHmac("sha512", this.secretKey).update(rawBody).digest("hex");

    // Constant-time compare. Lengths must match before timingSafeEqual, or it
    // throws rather than returning false.
    const given = Buffer.from(signature, "utf8");
    const mine = Buffer.from(expected, "utf8");
    if (given.length !== mine.length || !timingSafeEqual(given, mine)) return null;

    let event: { event?: string; data?: { reference?: string } };
    try {
      event = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return null;
    }

    if (event.event !== "charge.success") return null;
    return event.data?.reference ?? null;
  }
}
