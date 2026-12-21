const test = require("node:test");
const assert = require("node:assert/strict");
const { orderBalances, allocatePayment, settledAllocations } = require("../services/restaurantBilling");

const orders = [{ _id: "a", total: 20 }, { _id: "b", total: 30 }];

test("split payment allocations reduce each order balance independently", () => {
  const payments = [{ paymentStatus: "completed", amount: 25, restaurantOrderAllocations: [{ restaurantOrder: "a", amount: 20 }, { restaurantOrder: "b", amount: 5 }] }];
  assert.deepEqual(orderBalances(orders, payments).map(row => [row.amountPaid, row.balanceDue]), [[2000, 0], [500, 2500]]);
});

test("mixed legacy and session allocations are consolidated without counting pending attempts", () => {
  const payments = [
    { paymentStatus: "posted_to_folio", amount: 7, restaurantOrder: "a" },
    { paymentStatus: "pending", amount: 10, restaurantOrder: "b" }
  ];
  assert.deepEqual(orderBalances(orders, payments).map(row => row.amountPaid), [700, 0]);
});

test("session payment is allocated to oldest outstanding orders and cannot overpay", () => {
  const payments = [{ paymentStatus: "completed", amount: 5, restaurantOrder: "a" }];
  assert.deepEqual(allocatePayment(orders, payments, 20), [
    { restaurantOrder: "a", amount: 15 }, { restaurantOrder: "b", amount: 5 }
  ]);
  assert.equal(allocatePayment(orders, payments, 46), null);
});

test("partial refund reduces the last original order allocation first", () => {
  const payment = { paymentStatus: "partially_refunded", amount: 50, refundAmount: 12, restaurantOrderAllocations: [
    { restaurantOrder: "a", amount: 20 }, { restaurantOrder: "b", amount: 30 }
  ] };
  assert.deepEqual(settledAllocations(payment), [{ restaurantOrder: "a", amount: 2000 }, { restaurantOrder: "b", amount: 1800 }]);
});
