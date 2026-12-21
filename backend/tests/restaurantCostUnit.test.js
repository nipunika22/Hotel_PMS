const test = require("node:test");
const assert = require("node:assert/strict");
const { conversionFactor, toBase } = require("../services/unitConversionService");
const { money, quantity, applyMovement } = require("../services/inventoryService");
const { movingWeightedAverage, movementValue } = require("../services/inventoryCostingService");
const { localDayBoundary } = require("../controllers/restaurantCostController");

test("unit conversion accepts compatible standards and configured purchase packs", () => {
  const rice = { baseUnit: "g", purchaseUnit: "bag", purchaseToBase: 25000 };
  assert.equal(toBase(25, "kg", rice), 25000);
  assert.equal(toBase(1, "bag", rice), 25000);
  assert.equal(toBase(250, "g", rice), 250);
  assert.throws(() => conversionFactor("l", rice), /incompatible/);
  assert.throws(() => toBase(-1, "kg", rice), /positive/);
});

test("inventory precision policy is deterministic at quantity and currency boundaries", () => {
  assert.equal(quantity(0.12345678), 0.123457);
  assert.equal(money(1.005), 1.01);
  assert.equal(money(2.675), 2.68);
});

test("inventory postings require an active transaction session", async () => {
  await assert.rejects(() => applyMovement({ property: "p", ingredient: "i", location: "l", type: "OPENING_BALANCE", direction: "IN", quantity: 1, unitCost: 2, sourceType: "test", idempotencyKey: "x", performedBy: "u" }), /database transaction/);
});

test("moving weighted average valuation matches the configured receipt formula", () => {
  assert.equal(movingWeightedAverage({ onHand: 10000, averageCost: 0.4, receiptQuantity: 5000, receiptUnitCost: 0.46 }), 0.42);
  assert.equal(movingWeightedAverage({ onHand: 0, averageCost: 0, receiptQuantity: 0, receiptUnitCost: 4 }), 0);
  assert.equal(movementValue(15000, 0.42), 6300);
  assert.throws(() => movingWeightedAverage({ onHand: 1, averageCost: 1, receiptQuantity: -1, receiptUnitCost: 1 }), /nonnegative/);
});

test("dashboard date ranges use property-local inclusive day boundaries", () => {
  assert.equal(localDayBoundary("2026-12-14", "Asia/Colombo").toISOString(), "2026-12-13T18:30:00.000Z");
  assert.equal(localDayBoundary("2026-12-14", "Asia/Colombo", true).toISOString(), "2026-12-14T18:29:59.999Z");
  assert.throws(() => localDayBoundary("2026-02-31", "Asia/Colombo"), /invalid/);
});
