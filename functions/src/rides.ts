import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { GOOGLE_MAPS_SERVER_KEY, resolvePlace } from "./places";
import { routeBetween } from "./distance";
import {
  cancellationFeeFor,
  computeRideFare,
  VEHICLE_TYPES,
  type VehicleType,
} from "./ridePricing";
import { findNearestDriver, type DriverLocation } from "./drivers";
import { sendPushToUser } from "./push";

export type { VehicleType };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Road distance between pickup and dropoff, plus the pickup coordinates
 * used to rank nearby drivers.
 *
 * Place ids are optional: a ride entered as free text still works, it just
 * quotes the base fare and matches without proximity ranking.
 */
async function resolveRoute(
  pickupPlaceId: string | undefined,
  dropoffPlaceId: string | undefined,
): Promise<{ distanceKm: number; pickupLocation: DriverLocation | null }> {
  const apiKey = GOOGLE_MAPS_SERVER_KEY.value();
  if (!apiKey || !pickupPlaceId || !dropoffPlaceId) {
    return { distanceKm: 0, pickupLocation: null };
  }

  try {
    const [origin, destination] = await Promise.all([
      resolvePlace(pickupPlaceId, apiKey),
      resolvePlace(dropoffPlaceId, apiKey),
    ]);
    const route = await routeBetween(origin, destination, apiKey);
    return {
      distanceKm: route.distanceKm,
      pickupLocation: { lat: origin.lat, lng: origin.lng },
    };
  } catch (error) {
    // A quote at base fare beats refusing the ride outright.
    console.warn("[rides] route lookup failed:", error);
    return { distanceKm: 0, pickupLocation: null };
  }
}

// ---------------------------------------------------------------------------
// requestRide
// ---------------------------------------------------------------------------

type RequestRideInput = {
  pickup: string;
  dropoff: string;
  vehicleType: VehicleType;
  pickupPlaceId?: string;
  dropoffPlaceId?: string;
};

export const requestRide = onCall<RequestRideInput>(
  { secrets: [GOOGLE_MAPS_SERVER_KEY] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

    const data = request.data ?? ({} as RequestRideInput);
    if (!isNonEmptyString(data.pickup)) throw new HttpsError("invalid-argument", "pickup is required.");
    if (!isNonEmptyString(data.dropoff)) throw new HttpsError("invalid-argument", "dropoff is required.");
    if (!VEHICLE_TYPES.includes(data.vehicleType)) {
      throw new HttpsError("invalid-argument", "vehicleType must be one of bike, tricycle, van.");
    }

    const { distanceKm, pickupLocation } = await resolveRoute(data.pickupPlaceId, data.dropoffPlaceId);
    const fare = computeRideFare(data.vehicleType, distanceKm);

    const db = getFirestore();
    const rideRef = db.collection("rides").doc();

    await rideRef.set({
      ownerUid: request.auth.uid,
      pickup: data.pickup,
      dropoff: data.dropoff,
      pickupLocation,
      vehicleType: data.vehicleType,
      // Server-computed. Never trusts a client-supplied fare.
      fare,
      priceEstimate: fare.total,
      etaMin: fare.etaMin,
      distanceKm: fare.distanceKm,
      rider: null,
      driverUid: null,
      riderLocation: null,
      status: "searching",
      createdAt: FieldValue.serverTimestamp(),
    });

    return { id: rideRef.id, priceEstimate: fare.total, etaMin: fare.etaMin, distanceKm: fare.distanceKm };
  },
);

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Assign the nearest available driver when a ride is requested.
 *
 * Replaces the previous simulation, which slept 2.5s and assigned the same
 * hardcoded person to every ride. This matches against the real `drivers`
 * collection, and when nobody is available it says so: the ride moves to
 * `no_drivers` instead of pretending someone is coming.
 *
 * Claiming the driver is transactional so two simultaneous requests cannot
 * both take the same person.
 */
export const onRideRequested = onDocumentCreated("rides/{rideId}", async (event) => {
  const snap = event.data;
  if (!snap || snap.data().status !== "searching") return;

  const ride = snap.data();
  const db = getFirestore();

  const driver = await findNearestDriver(
    ride.vehicleType as VehicleType,
    (ride.pickupLocation as DriverLocation | null) ?? null,
  );

  if (!driver) {
    await snap.ref.update({
      status: "no_drivers",
      noDriversAt: FieldValue.serverTimestamp(),
    });
    if (ride.ownerUid) {
      await sendPushToUser(ride.ownerUid as string, {
        title: "No riders available",
        body: "We couldn't find a rider nearby. Please try again shortly.",
        data: { type: "ride", rideId: snap.id },
      });
    }
    return;
  }

  const driverRef = db.collection("drivers").doc(driver.driverUid);

  const claimed = await db.runTransaction(async (tx) => {
    const [driverSnap, rideSnap] = await Promise.all([tx.get(driverRef), tx.get(snap.ref)]);

    // Someone else may have taken this driver, or the rider may have
    // cancelled, in the time it took to rank candidates.
    if (!driverSnap.exists || driverSnap.data()?.onRide === true || driverSnap.data()?.available !== true) {
      return false;
    }
    if (rideSnap.data()?.status !== "searching") return false;

    tx.update(driverRef, { onRide: true, currentRideId: snap.id });
    tx.update(snap.ref, {
      driverUid: driver.driverUid,
      rider: {
        name: driver.name,
        rating: driver.rating,
        trips: driver.trips,
        vehicle: driver.vehicle,
        plate: driver.plate,
        phone: driver.phone,
      },
      riderLocation: driver.location,
      status: "matched",
      matchedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });

  if (!claimed) {
    // Lost the race or the ride went away. Leave it searching so a retry
    // or a second pass can pick it up, rather than falsely reporting none.
    return;
  }

  if (ride.ownerUid) {
    await sendPushToUser(ride.ownerUid as string, {
      title: "Rider on the way",
      body: `${driver.name} is heading to your pickup point.`,
      data: { type: "ride", rideId: snap.id },
    });
  }
});

// ---------------------------------------------------------------------------
// cancelRide
// ---------------------------------------------------------------------------

type CancelRideInput = { rideId: string };

export const cancelRide = onCall<CancelRideInput>(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

  const rideId = request.data?.rideId;
  if (!isNonEmptyString(rideId)) throw new HttpsError("invalid-argument", "rideId is required.");

  const uid = request.auth.uid;
  const db = getFirestore();
  const rideRef = db.collection("rides").doc(rideId);
  const walletRef = db.collection("users").doc(uid).collection("wallet").doc("current");

  const result = await db.runTransaction(async (tx) => {
    const rideSnap = await tx.get(rideRef);
    if (!rideSnap.exists) throw new HttpsError("not-found", "Ride not found.");

    const ride = rideSnap.data()!;
    if (ride.ownerUid !== uid) throw new HttpsError("permission-denied", "This isn't your ride.");
    if (ride.status === "cancelled" || ride.status === "completed") {
      throw new HttpsError("failed-precondition", `Ride is already ${ride.status}.`);
    }

    // Free before a driver was assigned; charged once one is en route.
    const fee = cancellationFeeFor(ride.status as string);
    let charged = 0;

    if (fee > 0) {
      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists) throw new HttpsError("failed-precondition", "Wallet not found.");

      const balance = walletSnap.data()!.balance as number;
      // Never push a wallet negative. An unpayable fee becomes a debt
      // recorded on the ride rather than a balance that cannot be spent.
      charged = Math.min(fee, balance);
      if (charged > 0) tx.update(walletRef, { balance: balance - charged });
    }

    tx.update(rideRef, {
      status: "cancelled",
      cancellationFee: fee,
      cancellationFeeCharged: charged,
      cancellationFeeOutstanding: fee - charged,
      cancelledAt: FieldValue.serverTimestamp(),
    });

    // Release the driver so they can take other work immediately.
    if (ride.driverUid) {
      tx.set(
        db.collection("drivers").doc(ride.driverUid as string),
        { onRide: false, currentRideId: null },
        { merge: true },
      );
    }

    return { fee, charged, driverUid: ride.driverUid as string | undefined };
  });

  if (result.driverUid) {
    await sendPushToUser(result.driverUid, {
      title: "Ride cancelled",
      body: "The customer cancelled this trip.",
      data: { type: "ride", rideId },
    });
  }

  return {
    id: rideId,
    status: "cancelled" as const,
    cancellationFee: result.fee,
    cancellationFeeCharged: result.charged,
  };
});
