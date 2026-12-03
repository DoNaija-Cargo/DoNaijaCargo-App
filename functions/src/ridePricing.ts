export type VehicleType = "bike" | "tricycle" | "van";

export const VEHICLE_TYPES: VehicleType[] = ["bike", "tricycle", "van"];

export type RideFare = {
  base: number;
  distanceCharge: number;
  total: number;
  distanceKm: number;
  etaMin: number;
};

/**
 * Base fare covers pickup plus the first INCLUDED_KM. Tuned so a short
 * intra-city hop still quotes close to the flat rates the app shipped with
 * (bike ₦3,900 / tricycle ₦5,200 / van ₦8,900), which keeps existing
 * expectations intact for the common case.
 */
const VEHICLE_BASE: Record<VehicleType, number> = {
  bike: 3300,
  tricycle: 4400,
  van: 7500,
};

const VEHICLE_PER_KM: Record<VehicleType, number> = {
  bike: 120,
  tricycle: 160,
  van: 280,
};

/** Average city speed per vehicle, for the ETA. Lagos traffic, not a motorway. */
const VEHICLE_KMH: Record<VehicleType, number> = {
  bike: 22,
  tricycle: 18,
  van: 16,
};

/** Minutes before the driver reaches pickup. */
const PICKUP_OVERHEAD_MIN: Record<VehicleType, number> = {
  bike: 6,
  tricycle: 8,
  van: 10,
};

export const INCLUDED_KM = 5;

/**
 * Fare for a ride.
 *
 * Previously a flat per-vehicle rate that ignored distance entirely, so a
 * 2km hop and a 40km cross-city run cost the same — the same bug the
 * shipment quote had.
 *
 * @param distanceKm Road distance. 0 or unknown is treated as the minimum
 *        fare rather than an error: refusing to quote is worse than
 *        quoting the base.
 */
export function computeRideFare(vehicleType: VehicleType, distanceKm: number): RideFare {
  const safeDistance = Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 0;
  const base = VEHICLE_BASE[vehicleType];
  const billableKm = Math.max(0, safeDistance - INCLUDED_KM);
  const distanceCharge = Math.round(billableKm * VEHICLE_PER_KM[vehicleType]);

  const travelMin = safeDistance > 0 ? (safeDistance / VEHICLE_KMH[vehicleType]) * 60 : 0;
  const etaMin = Math.max(5, Math.round(PICKUP_OVERHEAD_MIN[vehicleType] + travelMin));

  return {
    base,
    distanceCharge,
    total: base + distanceCharge,
    distanceKm: Math.round(safeDistance * 10) / 10,
    etaMin,
  };
}

/**
 * Cancellation fee.
 *
 * Free before a driver is assigned — nobody has been inconvenienced yet.
 * Once a driver is on the way they have burned fuel and turned down other
 * work, so a flat fee applies.
 */
export const CANCELLATION_FEE_NGN = 500;

export function cancellationFeeFor(status: string): number {
  return status === "matched" || status === "arriving" || status === "in_progress"
    ? CANCELLATION_FEE_NGN
    : 0;
}
