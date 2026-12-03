import { HttpsError, onCall } from "firebase-functions/v2/https";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import type { VehicleType } from "./ridePricing";
import { sendPushToUser } from "./push";

/**
 * Driver-side API.
 *
 * `drivers/{uid}` is created by an operator when someone is onboarded; a
 * driver cannot enrol themselves. Everything here requires the `driver`
 * custom claim, granted with functions/src/scripts/setDriver.ts.
 *
 * Until drivers are onboarded this collection is empty, and rides honestly
 * report that none are available — rather than inventing one, which is
 * what the old hardcoded MOCK_RIDER did.
 */

export type DriverLocation = { lat: number; lng: number };

const EARTH_RADIUS_KM = 6371;

/** Don't offer a ride to a driver further away than this. */
export const MAX_MATCH_RADIUS_KM = 12;

/** A driver whose last ping is older than this is treated as offline. */
export const STALE_LOCATION_MS = 2 * 60 * 1000;

export function distanceKm(a: DriverLocation, b: DriverLocation): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

function requireDriver(request: { auth?: { uid: string; token: Record<string, unknown> } }): string {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");
  if (request.auth.token.driver !== true) {
    throw new HttpsError("permission-denied", "This account is not a registered driver.");
  }
  return request.auth.uid;
}

function isLatLng(value: unknown): value is DriverLocation {
  const loc = value as DriverLocation | undefined;
  return (
    !!loc &&
    typeof loc.lat === "number" &&
    typeof loc.lng === "number" &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng) &&
    Math.abs(loc.lat) <= 90 &&
    Math.abs(loc.lng) <= 180
  );
}

// ---------------------------------------------------------------------------
// setDriverAvailability
// ---------------------------------------------------------------------------

type AvailabilityInput = { available: boolean; location?: DriverLocation };

export const setDriverAvailability = onCall<AvailabilityInput>(async (request) => {
  const uid = requireDriver(request);
  const available = request.data?.available;
  if (typeof available !== "boolean") {
    throw new HttpsError("invalid-argument", "available must be a boolean.");
  }

  const update: Record<string, unknown> = {
    available,
    availabilityChangedAt: FieldValue.serverTimestamp(),
  };

  if (request.data?.location) {
    if (!isLatLng(request.data.location)) {
      throw new HttpsError("invalid-argument", "location must be {lat, lng}.");
    }
    update.location = request.data.location;
    update.locationUpdatedAt = FieldValue.serverTimestamp();
  }

  await getFirestore().collection("drivers").doc(uid).set(update, { merge: true });
  return { available };
});

// ---------------------------------------------------------------------------
// updateDriverLocation
// ---------------------------------------------------------------------------

type LocationInput = { location: DriverLocation; rideId?: string };

/**
 * A driver's GPS ping.
 *
 * Writes to the driver's own doc and, when they are on a ride, mirrors the
 * position onto the ride so the customer's map shows where their driver
 * actually is. The app previously animated an icon between two fixed
 * points, which looked identical but meant nothing.
 */
export const updateDriverLocation = onCall<LocationInput>(async (request) => {
  const uid = requireDriver(request);

  if (!isLatLng(request.data?.location)) {
    throw new HttpsError("invalid-argument", "location must be {lat, lng}.");
  }
  const location = request.data.location;

  const db = getFirestore();
  await db.collection("drivers").doc(uid).set(
    { location, locationUpdatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );

  const rideId = request.data?.rideId;
  if (rideId) {
    const rideRef = db.collection("rides").doc(rideId);
    const ride = await rideRef.get();
    // Only the assigned driver may move the marker on a ride.
    if (ride.exists && ride.data()?.driverUid === uid) {
      await rideRef.update({
        riderLocation: location,
        riderLocationUpdatedAt: FieldValue.serverTimestamp(),
      });
    }
  }

  return { ok: true };
});

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export type MatchedDriver = {
  driverUid: string;
  name: string;
  rating: number;
  trips: number;
  vehicle: string;
  plate: string;
  phone: string;
  location: DriverLocation | null;
  distanceKm: number;
};

/**
 * Nearest available driver with the right vehicle.
 *
 * Firestore cannot order by computed distance, so this filters on
 * availability and vehicle type in the query and ranks by distance in
 * memory. That is fine at the scale a single city starts at; past a few
 * hundred concurrent drivers this wants geohashing.
 *
 * Returns null when nobody is available — a real answer, not a fallback.
 */
export async function findNearestDriver(
  vehicleType: VehicleType,
  pickup: DriverLocation | null,
): Promise<MatchedDriver | null> {
  const snap = await getFirestore()
    .collection("drivers")
    .where("available", "==", true)
    .where("vehicleType", "==", vehicleType)
    .limit(50)
    .get();

  const now = Date.now();
  const candidates: MatchedDriver[] = [];

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    if (data.onRide === true) continue;

    const updatedAt = (data.locationUpdatedAt as FirebaseFirestore.Timestamp | undefined)?.toMillis();
    const location = isLatLng(data.location) ? (data.location as DriverLocation) : null;

    // A driver who stopped reporting is probably not driving. Without a
    // pickup point we cannot rank anyway, so staleness is all we can check.
    if (location && updatedAt !== undefined && now - updatedAt > STALE_LOCATION_MS) continue;

    const away = pickup && location ? distanceKm(pickup, location) : Number.POSITIVE_INFINITY;
    if (pickup && location && away > MAX_MATCH_RADIUS_KM) continue;

    candidates.push({
      driverUid: docSnap.id,
      name: (data.name as string) ?? "Driver",
      rating: (data.rating as number) ?? 5,
      trips: (data.trips as number) ?? 0,
      vehicle: (data.vehicle as string) ?? vehicleType,
      plate: (data.plate as string) ?? "",
      phone: (data.phone as string) ?? "",
      location,
      distanceKm: Number.isFinite(away) ? Math.round(away * 10) / 10 : 0,
    });
  }

  if (!candidates.length) return null;

  candidates.sort((a, b) => a.distanceKm - b.distanceKm);
  return candidates[0];
}

// ---------------------------------------------------------------------------
// completeRide — driver marks the job done
// ---------------------------------------------------------------------------

type CompleteRideInput = { rideId: string };

export const completeRide = onCall<CompleteRideInput>(async (request) => {
  const uid = requireDriver(request);
  const rideId = request.data?.rideId;
  if (typeof rideId !== "string" || !rideId.trim()) {
    throw new HttpsError("invalid-argument", "rideId is required.");
  }

  const db = getFirestore();
  const rideRef = db.collection("rides").doc(rideId.trim());

  const ownerUid = await db.runTransaction(async (tx) => {
    const snap = await tx.get(rideRef);
    if (!snap.exists) throw new HttpsError("not-found", "Ride not found.");

    const ride = snap.data()!;
    if (ride.driverUid !== uid) throw new HttpsError("permission-denied", "This isn't your ride.");
    if (ride.status === "completed" || ride.status === "cancelled") {
      throw new HttpsError("failed-precondition", `Ride is already ${ride.status}.`);
    }

    tx.update(rideRef, { status: "completed", completedAt: FieldValue.serverTimestamp() });
    tx.set(db.collection("drivers").doc(uid), { onRide: false }, { merge: true });

    return ride.ownerUid as string | undefined;
  });

  if (ownerUid) {
    await sendPushToUser(ownerUid, {
      title: "Delivery complete",
      body: "Your dispatch rider has completed the trip.",
      data: { type: "ride", rideId },
    });
  }

  return { id: rideId, status: "completed" as const };
});
