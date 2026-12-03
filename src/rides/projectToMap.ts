import type { LatLng } from "./useRide";

/**
 * Project a GPS position onto the illustrated map, as left/top percentages.
 *
 * The map behind the marker is a decorative SVG, not a tile layer, so there
 * is no true projection to do. This keeps the marker honest in the way that
 * matters: it moves because the driver moved, and it stops when their pings
 * stop. Previously the icon looped between two fixed points on a timer, so
 * it animated convincingly whether or not anyone was driving.
 *
 * Swap this for real map tiles (react-native-maps) when the driver app
 * exists and the marker deserves a true position.
 */

/** Degrees of lat/lng spanned by the visible map area. ~5.5km at Lagos. */
const SPAN_DEG = 0.05;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export type MapPosition = { leftPct: number; topPct: number };

/**
 * @param driver Driver's current position.
 * @param center Point the view is centred on, normally the pickup.
 * @returns Percentages for absolute positioning, or null when either point
 *          is unknown — callers should hide the marker rather than guess.
 */
export function projectToMap(driver: LatLng | null, center: LatLng | null): MapPosition | null {
  if (!driver) return null;

  // Without a centre we cannot place anything meaningfully.
  if (!center) return null;

  const dLng = driver.lng - center.lng;
  const dLat = driver.lat - center.lat;

  // Longitude degrees shrink with latitude; without this correction the
  // marker drifts east-west faster than it should away from the equator.
  const lngScale = Math.cos((center.lat * Math.PI) / 180) || 1;

  const leftPct = 50 + ((dLng * lngScale) / SPAN_DEG) * 100;
  const topPct = 50 - (dLat / SPAN_DEG) * 100;

  // Pin to the edges rather than letting the marker leave the map.
  return {
    leftPct: clamp(leftPct, 4, 92),
    topPct: clamp(topPct, 4, 92),
  };
}

/** A driver who stopped pinging this long ago is shown as stale. */
export const STALE_AFTER_MS = 90_000;
