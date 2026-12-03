export type ServiceTier = "standard" | "express" | "priority";

export type PriceBreakdown = {
  base: number;
  weightCharge: number;
  distanceCharge: number;
  fuel: number;
  insurance: number;
  total: number;
};

export const SERVICE_TIERS: ServiceTier[] = ["standard", "express", "priority"];

/**
 * Per-tier base rate. Chosen so that at the app's reference shipment
 * (12.5kg, uninsured, local — the fallback ShipScreen uses when weight is
 * left blank) each tier's total matches its Figma-designed headline price
 * exactly: Standard ₦15,938, Express ₦24,704, Priority ₦35,064.
 * (base + 12.5kg * WEIGHT_RATE_PER_KG + FUEL_SURCHARGE = headline price)
 */
const TIER_BASE: Record<ServiceTier, number> = {
  standard: 12122,
  express: 20888,
  priority: 31248,
};

const WEIGHT_RATE_PER_KG = 220;
const FUEL_SURCHARGE = 1066;
export const INSURANCE_FEE = 500;

/**
 * Distance included in the base rate, in km.
 *
 * Set to cover an ordinary intra-city run (Lagos Island to Ikeja is ~20km),
 * which is what the Figma headline prices were drawn against. Keeping those
 * prices exact for a local shipment is why distance is charged as an
 * *excess* over an included allowance rather than from the first kilometre.
 */
export const INCLUDED_KM = 25;

/**
 * Charged per km beyond INCLUDED_KM. Faster tiers cost more per km because
 * they buy scarcer capacity (air freight / dedicated vehicle) rather than
 * riding along with a consolidated load.
 */
const DISTANCE_RATE_PER_KM: Record<ServiceTier, number> = {
  standard: 38,
  express: 55,
  priority: 72,
};

export function computeDistanceCharge(tier: ServiceTier, distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= INCLUDED_KM) return 0;
  return Math.round((distanceKm - INCLUDED_KM) * DISTANCE_RATE_PER_KM[tier]);
}

/**
 * @param distanceKm Road distance between pickup and delivery. Defaults to 0
 *        (treated as local) so callers that genuinely have no route — an
 *        indicative quote before addresses are entered — still work.
 */
export function computeBreakdown(
  tier: ServiceTier,
  weightKg: number,
  insured: boolean,
  distanceKm = 0,
): PriceBreakdown {
  const base = TIER_BASE[tier];
  const weightCharge = Math.round(weightKg * WEIGHT_RATE_PER_KG);
  const distanceCharge = computeDistanceCharge(tier, distanceKm);
  const fuel = FUEL_SURCHARGE;
  const insurance = insured ? INSURANCE_FEE : 0;
  return {
    base,
    weightCharge,
    distanceCharge,
    fuel,
    insurance,
    total: base + weightCharge + distanceCharge + fuel + insurance,
  };
}

export function computeAllTiers(
  weightKg: number,
  insured: boolean,
  distanceKm = 0,
): Record<ServiceTier, PriceBreakdown> {
  return {
    standard: computeBreakdown("standard", weightKg, insured, distanceKm),
    express: computeBreakdown("express", weightKg, insured, distanceKm),
    priority: computeBreakdown("priority", weightKg, insured, distanceKm),
  };
}
