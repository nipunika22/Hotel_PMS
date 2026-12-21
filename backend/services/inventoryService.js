const mongoose = require("mongoose");
const Ingredient = require("../models/Ingredient");
const StockLocation = require("../models/StockLocation");
const StockBalance = require("../models/StockBalance");
const StockMovement = require("../models/StockMovement");
const InventoryBatch = require("../models/InventoryBatch");
const { movingWeightedAverage, movementValue } = require("./inventoryCostingService");
const money = n => Math.round(((Number(n) || 0) + Math.sign(Number(n) || 0) * Number.EPSILON) * 100) / 100;
const quantity = n => Math.round((n + Math.sign(n) * Number.EPSILON) * 1e6) / 1e6;
const unitCostPrecision = n => Math.round((n + Math.sign(n) * Number.EPSILON) * 1e6) / 1e6;
const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };

async function scopedRefs(property, ingredientId, locationId, session) {
  const [ingredient, location] = await Promise.all([
    Ingredient.findOne({ _id: ingredientId, property, active: true }).session(session),
    StockLocation.findOne({ _id: locationId, property, active: true }).session(session)
  ]);
  if (!ingredient) fail(404, "Ingredient not found in this property");
  if (!location) fail(404, "Active stock location not found in this property");
  return { ingredient, location };
}

async function applyMovement({ property, restaurant, ingredient: ingredientId, location: locationId, type, direction, quantity: rawQuantity, unitCost, sourceType, sourceId, idempotencyKey, reason = "", performedBy, effectiveAt, batchInfo, session }) {
  if (!session) fail(500, "Inventory movement must run inside a database transaction");
  if (!idempotencyKey || typeof idempotencyKey !== "string" || idempotencyKey.length > 200) fail(400, "A valid idempotency key is required");
  const prior = await StockMovement.findOne({ property, idempotencyKey }).session(session);
  if (prior) {
    if (prior.ingredient.toString() !== String(ingredientId) || prior.location.toString() !== String(locationId) || prior.type !== type || prior.direction !== direction || prior.sourceType !== sourceType || String(prior.sourceId || "") !== String(sourceId || "") || Math.abs(prior.quantity - rawQuantity) > 1e-6 || (direction === "IN" && Math.abs(prior.unitCost - unitCost) > 1e-6)) fail(409, "Idempotency key was already used for a different inventory movement");
    return prior;
  }
  if (!Number.isFinite(rawQuantity) || rawQuantity <= 0 || !["IN", "OUT"].includes(direction)) fail(400, "Invalid inventory movement quantity or direction");
  if (!Number.isFinite(unitCost) || unitCost < 0) fail(400, "Invalid unit cost");
  const { ingredient } = await scopedRefs(property, ingredientId, locationId, session);
  let balance = await StockBalance.findOne({ property, ingredient: ingredientId, location: locationId }).session(session);
  if (!balance) {
    [balance] = await StockBalance.create([{ property, ingredient: ingredientId, location: locationId }], { session });
  }
  const qty = quantity(rawQuantity);
  const before = quantity(balance.quantityOnHand);
  if (direction === "OUT" && qty > before - balance.reservedQuantity + 1e-9) fail(409, `Insufficient stock for ${ingredient.name}`);
  const effectiveCost = direction === "OUT" ? balance.averageUnitCost : unitCost;
  const after = quantity(before + (direction === "IN" ? qty : -qty));
  if (after < -1e-9) fail(409, "Inventory cannot become negative");
  let nextAverage = balance.averageUnitCost;
  if (direction === "IN") nextAverage = movingWeightedAverage({ onHand: before, averageCost: balance.averageUnitCost, receiptQuantity: qty, receiptUnitCost: unitCost });
  if (after === 0) nextAverage = 0;
  let batchAllocations = [];
  if (ingredient.trackExpiry && direction === "OUT") {
    const lots = await InventoryBatch.find({ property, ingredient: ingredientId, location: locationId, status: "AVAILABLE", quantityRemaining: { $gt: 0 } }).session(session);
    lots.sort((a, b) => (a.expiryDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.expiryDate?.getTime() ?? Number.MAX_SAFE_INTEGER));
    const today = new Date();
    let remaining = qty;
    for (const lot of lots) {
      if (lot.expiryDate && lot.expiryDate < today) continue;
      const take = Math.min(remaining, lot.quantityRemaining);
      if (take <= 0) continue;
      const result = await InventoryBatch.updateOne({ _id: lot._id, quantityRemaining: lot.quantityRemaining, status: "AVAILABLE" }, {
        $inc: { quantityRemaining: -take }, $set: { status: lot.quantityRemaining - take <= 1e-9 ? "DEPLETED" : "AVAILABLE" }
      }, { session });
      if (result.modifiedCount !== 1) fail(409, "Inventory batch changed concurrently; retry the operation");
      batchAllocations.push({ batch: lot._id, quantity: take, unitCost: unitCostPrecision(effectiveCost) });
      remaining = quantity(remaining - take);
      if (remaining <= 1e-9) break;
    }
    if (remaining > 1e-9) fail(409, "Usable unexpired batch stock is insufficient");
  }
  const update = await StockBalance.updateOne({ _id: balance._id, version: balance.version, quantityOnHand: balance.quantityOnHand }, {
    $set: { quantityOnHand: Math.max(0, after), averageUnitCost: nextAverage, lastMovementAt: effectiveAt || new Date() }, $inc: { version: 1 }
  }, { session });
  if (update.modifiedCount !== 1) fail(409, "Stock balance changed concurrently; retry the operation");
  let inboundBatchAllocations = [];
  if (direction === "IN" && (ingredient.trackExpiry || batchInfo)) {
    const allocations = batchInfo?.allocations?.length ? batchInfo.allocations : [{
      batchNumber: batchInfo?.batchNumber || `OPEN-${idempotencyKey.slice(-32)}`,
      quantity: qty, unitCost: unitCostPrecision(unitCost), manufactureDate: batchInfo?.manufactureDate,
      expiryDate: batchInfo?.expiryDate, sourceReceipt: batchInfo?.sourceReceipt
    }];
    const total = allocations.reduce((sum, row) => sum + row.quantity, 0);
    if (Math.abs(total - qty) > 1e-6) fail(400, "Batch allocations must equal the inbound movement quantity");
    for (const row of allocations) {
      const [batch] = await InventoryBatch.create([{
        property, ingredient: ingredientId, location: locationId,
        batchNumber: `${row.batchNumber || "TRANSFER"}-${idempotencyKey.slice(-8)}-${inboundBatchAllocations.length + 1}`,
        receivedQuantity: row.quantity, quantityRemaining: row.quantity, unitCost: unitCostPrecision(row.unitCost ?? unitCost),
        manufactureDate: row.manufactureDate, expiryDate: row.expiryDate, sourceReceipt: row.sourceReceipt
      }], { session });
      inboundBatchAllocations.push({ batch: batch._id, quantity: row.quantity, unitCost: unitCostPrecision(row.unitCost ?? unitCost) });
    }
  }
  const [movement] = await StockMovement.create([{
    property, restaurant, ingredient: ingredientId, location: locationId, type, direction, quantity: qty,
    unitCost: unitCostPrecision(effectiveCost), totalValue: movementValue(qty, effectiveCost), balanceBefore: before, balanceAfter: Math.max(0, after),
    sourceType, sourceId, idempotencyKey, reason, performedBy, effectiveAt: effectiveAt || new Date(), batchAllocations: direction === "IN" ? inboundBatchAllocations : batchAllocations
  }], { session });
  return movement;
}

async function transact(work) { return mongoose.connection.transaction(session => work(session)); }

module.exports = { money, quantity, unitCostPrecision, fail, scopedRefs, applyMovement, transact };
