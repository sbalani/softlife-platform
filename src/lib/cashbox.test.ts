import assert from "node:assert/strict";
import test from "node:test";
import { cashDenominationTotalCents, cashDiscrepancyCents, parseCashDenominationCounts, parseEuroCents } from "./cashbox.ts";

test("parses euro amounts without floating point rounding", () => {
  assert.equal(parseEuroCents("12.34"), 1234);
  assert.equal(parseEuroCents("12,3"), 1230);
  assert.equal(parseEuroCents("0"), 0);
  assert.equal(parseEuroCents("1.234"), null);
  assert.equal(parseEuroCents("-1"), null);
});

test("calculates discrepancy after a partial withdrawal", () => {
  assert.equal(cashDiscrepancyCents(20_00, 12_00, 8_00), 0);
  assert.equal(cashDiscrepancyCents(20_00, 12_00, 7_50), -50);
});

test("validates denomination counts and calculates their total", () => {
  const counts = parseCashDenominationCounts({ "200": 3, "100": 2, "50": 1, "20": 2, "10": 1, "5": 2 });
  assert.deepEqual(counts, { "200": 3, "100": 2, "50": 1, "20": 2, "10": 1, "5": 2 });
  assert.equal(cashDenominationTotalCents(counts!), 910);
  assert.equal(parseCashDenominationCounts({ "200": -1, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0 }), null);
  assert.equal(parseCashDenominationCounts({ "200": 1 }), null);
});
