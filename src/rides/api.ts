import { httpsCallable } from "firebase/functions";
import { functions } from "../lib/firebase";

export type VehicleType = "bike" | "tricycle" | "van";

/**
 * Indicative "from" prices for the vehicle picker, mirroring the base fares
 * in functions/src/ridePricing.ts.
 *
 * These are a starting point, not the fare: the real number depends on
 * distance and is computed server-side by requestRide. Labelled "from" in
 * the UI for exactly that reason.
 */
export const VEHICLE_RATE_PREVIEW: Record<VehicleType, { priceEstimate: number; etaMin: number }> = {
  bike: { priceEstimate: 3300, etaMin: 12 },
  tricycle: { priceEstimate: 4400, etaMin: 15 },
  van: { priceEstimate: 7500, etaMin: 20 },
};

export type RequestRideInput = {
  pickup: string;
  dropoff: string;
  vehicleType: VehicleType;
  /** Place ids let the backend price by real road distance. */
  pickupPlaceId?: string;
  dropoffPlaceId?: string;
};

export type RequestRideOutput = {
  id: string;
  priceEstimate: number;
  etaMin: number;
  distanceKm: number;
};

const requestRideCallable = httpsCallable<RequestRideInput, RequestRideOutput>(functions, "requestRide");

export async function requestRide(input: RequestRideInput): Promise<RequestRideOutput> {
  const { data } = await requestRideCallable(input);
  return data;
}

export type CancelRideInput = { rideId: string };
export type CancelRideOutput = {
  id: string;
  status: "cancelled";
  /** Fee due. Zero when cancelling before a driver was assigned. */
  cancellationFee: number;
  /** Actually debited; less than the fee if the wallet couldn't cover it. */
  cancellationFeeCharged: number;
};

const cancelRideCallable = httpsCallable<CancelRideInput, CancelRideOutput>(functions, "cancelRide");

export async function cancelRide(input: CancelRideInput): Promise<CancelRideOutput> {
  const { data } = await cancelRideCallable(input);
  return data;
}
