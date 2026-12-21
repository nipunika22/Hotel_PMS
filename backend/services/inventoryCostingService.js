const money = n => Math.round(((Number(n) || 0) + Math.sign(Number(n) || 0) * Number.EPSILON) * 100) / 100;
const unitCostPrecision = n => Math.round((n + Math.sign(n) * Number.EPSILON) * 1e6) / 1e6;

function movingWeightedAverage({ onHand, averageCost, receiptQuantity, receiptUnitCost }) {
  for (const value of [onHand, averageCost, receiptQuantity, receiptUnitCost]) {
    if (!Number.isFinite(value) || value < 0) throw Object.assign(new Error("Inventory costing inputs must be finite and nonnegative"), { statusCode: 400 });
  }
  const quantity = onHand + receiptQuantity;
  if (quantity === 0) return 0;
  return unitCostPrecision((onHand * averageCost + receiptQuantity * receiptUnitCost) / quantity);
}

function movementValue(quantity, unitCost) {
  if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(unitCost) || unitCost < 0) throw Object.assign(new Error("Movement quantity and unit cost must be nonnegative"), { statusCode: 400 });
  return money(quantity * unitCost);
}

module.exports = { movingWeightedAverage, movementValue };
