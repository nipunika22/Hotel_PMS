const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { wallClockToUtc, intervalsOverlap } = require("../services/reservationScheduling");
const { assertSameFulfillment } = require("../services/foodFulfillmentService");
const { canTransition } = require("../services/kitchenTicketService");

describe("reservation scheduling intervals", () => {
  const policy = { timezone: "Asia/Colombo", turnaroundMinutes: 15 };
  const row = (time, durationMinutes = 90, status = "CONFIRMED") => ({ date: "2026-06-20", time, durationMinutes, status, schedulingTimezone: "Asia/Colombo" });
  it("uses the configured property timezone when persisting a wall-clock reservation", () => {
    assert.equal(new Date(wallClockToUtc("2026-06-20", "10:00", "Asia/Colombo")).toISOString(), "2026-06-20T04:30:00.000Z");
  });
  it("allows same-table reservations separated by the configured duration and buffer", () => {
    assert.equal(intervalsOverlap(row("10:00"), row("11:50"), policy), false);
    assert.equal(intervalsOverlap(row("10:00"), row("11:44"), policy), true);
  });
  it("does not treat cancelled reservations as conflicts", () => {
    const active = row("10:00"); active.status = "CANCELLED";
    assert.equal(intervalsOverlap(active, row("10:30"), policy), false);
  });
  it("makes fulfillment idempotent only for the same complete operation and property", () => {
    const prior = { property: "p1", order: "o1", lineId: "l1", preparedQuantity: 2, location: "s1" };
    assert.equal(assertSameFulfillment(prior, { property: "p1", orderId: "o1", lineId: "l1", preparedQuantity: 2, locationId: "s1" }), prior);
    for (const changed of [
      { orderId: "o2" }, { lineId: "l2" }, { preparedQuantity: 3 }, { locationId: "s2" }, { property: "p2" }
    ]) assert.throws(() => assertSameFulfillment(prior, { property: "p1", orderId: "o1", lineId: "l1", preparedQuantity: 2, locationId: "s1", ...changed }), { statusCode: 409 });
  });
  it("enforces the ordered kitchen ticket lifecycle", () => {
    assert.equal(canTransition("NEW", "ACCEPTED"), true);
    assert.equal(canTransition("ACCEPTED", "PREPARING"), true);
    assert.equal(canTransition("PREPARING", "READY"), true);
    assert.equal(canTransition("READY", "SERVED"), true);
    assert.equal(canTransition("NEW", "SERVED"), false);
    assert.equal(canTransition("SERVED", "PREPARING"), false);
  });
});
