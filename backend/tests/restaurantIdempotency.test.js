const test = require("node:test");
const assert = require("node:assert/strict");
const { orderInputFingerprint, orderMatchesRequest } = require("../services/restaurantOrderService");

test("order request retries are stable across line ordering and whitespace", () => {
  const first = [
    { menuItem: "item-b", quantity: 2, specialInstructions: "  no salt " },
    { menuItem: "item-a", quantity: 1 }
  ];
  const retry = [
    { menuItem: "item-a", quantity: 1, specialInstructions: "" },
    { menuItem: "item-b", quantity: 2, specialInstructions: "no salt" }
  ];
  assert.equal(orderInputFingerprint(first), orderInputFingerprint(retry));
});

test("order idempotency detects changed quantity, line, or instructions", () => {
  const original = [{ menuItem: "item-a", quantity: 1, specialInstructions: "mild" }];
  const order = { items: original.map(row => ({ ...row })), idempotencyFingerprint: orderInputFingerprint(original) };
  for (const changed of [
    [{ menuItem: "item-a", quantity: 2, specialInstructions: "mild" }],
    [{ menuItem: "item-b", quantity: 1, specialInstructions: "mild" }],
    [{ menuItem: "item-a", quantity: 1, specialInstructions: "spicy" }]
  ]) assert.equal(orderMatchesRequest(order, orderInputFingerprint(changed)), false);
  assert.equal(orderMatchesRequest(order, orderInputFingerprint(original)), true);
});

test("legacy orders without a stored fingerprint compare their persisted lines", () => {
  const items = [{ menuItem: "item-a", quantity: 1, specialInstructions: "" }];
  assert.equal(orderMatchesRequest({ items }, orderInputFingerprint(items)), true);
  assert.equal(orderMatchesRequest({ items }, orderInputFingerprint([{ menuItem: "item-a", quantity: 2 }])), false);
});
