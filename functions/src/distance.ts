import type { ResolvedPlace } from "./places";

const ROUTES_API = "https://routes.googleapis.com/directions/v2:computeRoutes";

type ComputeRoutesResponse = {
  routes?: Array<{ distanceMeters?: number; duration?: string }>;
};

export type RouteResult = {
  distanceKm: number;
  /** Estimated driving time in minutes, when the API supplies one. */
  durationMinutes: number | null;
  /** True when the route came from a straight-line fallback, not Google. */
  estimated: boolean;
};

const EARTH_RADIUS_KM = 6371;

/**
 * Great-circle distance, inflated to approximate a road route.
 *
 * Used only when the Routes API can't answer (no key configured, no road
 * route between the points, API outage). Roads wander, so a straight line
 * understates real distance; the factor keeps the fallback from quoting
 * suspiciously cheap. It is an estimate and is flagged as one.
 */
const ROAD_WINDING_FACTOR = 1.25;

export function haversineKm(a: ResolvedPlace, b: ResolvedPlace): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/**
 * Road distance between two resolved places.
 *
 * Never throws: pricing must still produce a number when Maps is down, and
 * refusing to quote is worse than quoting from an estimate that says so.
 */
export async function routeBetween(
  origin: ResolvedPlace,
  destination: ResolvedPlace,
  apiKey: string | undefined,
): Promise<RouteResult> {
  const fallback = (): RouteResult => ({
    distanceKm: Math.round(haversineKm(origin, destination) * ROAD_WINDING_FACTOR * 10) / 10,
    durationMinutes: null,
    estimated: true,
  });

  if (!apiKey) return fallback();

  try {
    const response = await fetch(ROUTES_API, {
      method: "POST",
      headers: {
        "X-Goog-Api-Key": apiKey,
        "Content-Type": "application/json",
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
      body: JSON.stringify({
        origin: { placeId: origin.placeId },
        destination: { placeId: destination.placeId },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
      }),
    });

    if (!response.ok) {
      console.warn("Routes API failed", response.status, await response.text());
      return fallback();
    }

    const body = (await response.json()) as ComputeRoutesResponse;
    const route = body.routes?.[0];

    if (!route?.distanceMeters) return fallback();

    // duration comes back as a protobuf duration string, e.g. "4523s".
    const seconds = route.duration ? Number.parseInt(route.duration, 10) : NaN;

    return {
      distanceKm: Math.round((route.distanceMeters / 1000) * 10) / 10,
      durationMinutes: Number.isFinite(seconds) ? Math.round(seconds / 60) : null,
      estimated: false,
    };
  } catch (error) {
    console.warn("Routes API threw", error);
    return fallback();
  }
}
