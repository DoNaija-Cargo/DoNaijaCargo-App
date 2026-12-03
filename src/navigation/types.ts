import type { EstimateTiers } from "../shipments/api";
import type { Rider } from "../rides/useRide";

export type AuthStackParamList = {
  Splash: undefined;
  SignIn: undefined;
  SignUp: undefined;
};

export type MainTabParamList = {
  HomeTab: undefined;
  ShipTab: undefined;
  TrackingTab: undefined;
  RidingTab: undefined;
  AccountTab: undefined;
};

export type HomeStackParamList = {
  Home: undefined;
  MyShipments: undefined;
  Haulage: undefined;
  Shop: undefined;
};

export type ShipmentDetails = {
  senderName: string;
  pickupAddress: string;
  receiverName: string;
  deliveryAddress: string;
  cargoType: string;
  weightKg: number;
  dimensions: string;
  /**
   * Google place ids, carried through so bookShipment can re-resolve the
   * route server-side. Absent when the address was typed as free text.
   */
  pickupPlaceId?: string;
  deliveryPlaceId?: string;
  /** Road distance the quote was priced against, if Maps resolved one. */
  distanceKm?: number | null;
};

export type ShipStackParamList = {
  Ship: undefined;
  GetEstimate: ShipmentDetails & { tiers: EstimateTiers };
  Confirmed: { trackingRef: string };
};

export type RidingStackParamList = {
  Ride: undefined;
  RideActive: { rideId: string };
  Chat: { rider: Rider; rideId: string };
};

export type AccountStackParamList = {
  Account: undefined;
  PaymentMethods: undefined;
  Settings: undefined;
  OrderHistory: undefined;
};
