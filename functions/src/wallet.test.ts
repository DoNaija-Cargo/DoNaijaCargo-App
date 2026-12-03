import { test } from "node:test";
import assert from "node:assert/strict";

// Must be set before the first getFirestore() call (in wallet.ts, imported
// below) — points the Admin SDK at the local emulator instead of prod.
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.GCLOUD_PROJECT ??= "demo-donaijacargo-test";

import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { creditVerifiedTopUp } from "./wallet";

if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = getFirestore();

let counter = 0;
function freshUid() {
  counter += 1;
  return `test-topup-user-${Date.now()}-${counter}`;
}

async function seedWallet(uid: string, balance: number) {
  await db
    .collection("users")
    .doc(uid)
    .collection("wallet")
    .doc("current")
    .set({ balance, walletId: `WLT-TEST-${uid}`, currency: "NGN" });
}

async function seedTopUp(reference: string, uid: string, amountNgn: number, verifiedAmountNgn = amountNgn) {
  await db.collection("walletTopups").doc(reference).set({
    uid,
    amountNgn,
    verifiedAmountNgn,
    status: "initialized",
    credited: false,
  });
}

async function balanceOf(uid: string): Promise<number> {
  const snap = await db.collection("users").doc(uid).collection("wallet").doc("current").get();
  return snap.data()!.balance as number;
}

test("credits a verified top-up to the wallet", async () => {
  const uid = freshUid();
  const reference = `REF-${uid}`;
  await seedWallet(uid, 5_000);
  await seedTopUp(reference, uid, 2_500);

  const result = await creditVerifiedTopUp(reference);

  assert.equal(result.alreadyCredited, false);
  assert.equal(result.balance, 7_500);
  assert.equal(await balanceOf(uid), 7_500);
});

test("crediting the same reference twice only moves the balance once", async () => {
  const uid = freshUid();
  const reference = `REF-${uid}`;
  await seedWallet(uid, 0);
  await seedTopUp(reference, uid, 10_000);

  const first = await creditVerifiedTopUp(reference);
  const second = await creditVerifiedTopUp(reference);

  assert.equal(first.alreadyCredited, false);
  assert.equal(second.alreadyCredited, true);
  assert.equal(second.balance, 10_000);
  assert.equal(await balanceOf(uid), 10_000);
});

test("concurrent deliveries of one reference credit exactly once", async () => {
  // The real hazard: Paystack's webhook and the app's own verifyTopUp call
  // landing at the same moment. Both run the transaction; Firestore must
  // serialise them so only one applies.
  const uid = freshUid();
  const reference = `REF-${uid}`;
  await seedWallet(uid, 1_000);
  await seedTopUp(reference, uid, 4_000);

  const results = await Promise.all([
    creditVerifiedTopUp(reference),
    creditVerifiedTopUp(reference),
    creditVerifiedTopUp(reference),
  ]);

  const credited = results.filter((r) => !r.alreadyCredited);
  assert.equal(credited.length, 1, "exactly one caller should have credited");
  assert.equal(await balanceOf(uid), 5_000);
});

test("credits the gateway-verified amount, not the requested amount", async () => {
  // If the user changes the amount on the checkout page, the gateway's
  // figure is the truth. Crediting `amountNgn` here would be a free-money bug.
  const uid = freshUid();
  const reference = `REF-${uid}`;
  await seedWallet(uid, 0);
  await seedTopUp(reference, uid, 50_000, 1_000);

  const result = await creditVerifiedTopUp(reference);

  assert.equal(result.balance, 1_000);
});

test("rejects an unknown reference", async () => {
  await assert.rejects(() => creditVerifiedTopUp("REF-does-not-exist"), /Unknown top-up reference/);
});
