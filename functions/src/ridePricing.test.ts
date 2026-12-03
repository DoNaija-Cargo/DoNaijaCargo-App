import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cancellationFeeFor,
  computeRideFare,
  INCLUDED_KM,
  VEHICLE_TYPES,
} from "./ridePricing";

test("short hops stay near the flat rates the app shipped with", () => {
  // Not an exact match — the old rates were distance-blind — but a 3km ride
  // should not be wildly different from what users already expect.
  assert.equal(computeRideFare("bike", 3).total, 3300);
  assert.equal(computeRideFare("tricycle", 3).total, 4400);
  assert.equal(computeRideFare("van", 3).total, 7500);
});

test("distance inside the allowance costs nothing extra", () => {
  for (const vehicle of VEHICLE_TYPES) {
    assert.equal(computeRideFare(vehicle, INCLUDED_KM).distanceCharge, 0);
  }
});

test("only distance beyond the allowance is charged", () => {
  // 25km = 20km billable at ₦120/km for a bike.
  assert.equal(computeRideFare("bike", 25).distanceCharge, 2400);
});

test("a long ride costs more than a short one", () => {
  // The bug this replaces: every distance cost the same.
  for (const vehicle of VEHICLE_TYPES) {
    assert.ok(computeRideFare(vehicle, 40).total > computeRideFare(vehicle, 2).total);
  }
});

test("bigger vehicles cost more per km", () => {
  const bike = computeRideFare("bike", 30).distanceCharge;
  const tricycle = computeRideFare("tricycle", 30).distanceCharge;
  const van = computeRideFare("van", 30).distanceCharge;
  assert.ok(bike < tricycle && tricycle < van);
});

test("ETA grows with distance and is never implausibly small", () => {
  const short = computeRideFare("bike", 1).etaMin;
  const long = computeRideFare("bike", 40).etaMin;
  assert.ok(long > short);
  assert.ok(short >= 5);
});

test("an unknown or nonsensical distance quotes the base fare, never throws", () => {
  for (const distance of [0, NaN, Infinity, -12]) {
    const fare = computeRideFare("van", distance);
    assert.equal(fare.total, 7500);
    assert.equal(fare.distanceKm, 0);
  }
});

test("total always equals base plus distance charge", () => {
  for (const vehicle of VEHICLE_TYPES) {
    for (const distance of [0, 4, 18, 120]) {
      const fare = computeRideFare(vehicle, distance);
      assert.equal(fare.total, fare.base + fare.distanceCharge);
    }
  }
});

// --- cancellation ---

test("cancelling before a driver is assigned is free", () => {
  assert.equal(cancellationFeeFor("searching"), 0);
});

test("cancelling after a driver is on the way costs the flat fee", () => {
  for (const status of ["matched", "arriving", "in_progress"]) {
    assert.equal(cancellationFeeFor(status), 500);
  }
});
