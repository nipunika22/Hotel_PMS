const mongoose = require("mongoose");
const RestaurantOrder = require("../models/RestaurantOrder");
const RestaurantReservation = require("../models/RestaurantReservation");
const MenuRecipe = require("../models/MenuRecipe");
const StockBalance = require("../models/StockBalance");
const FoodFulfillment = require("../models/FoodFulfillment");
const StockLocation = require("../models/StockLocation");
const { applyMovement, money, fail } = require("./inventoryService");

function assertSameFulfillment(prior, requested) {
  if (String(prior.property) !== String(requested.property) || String(prior.order) !== String(requested.orderId) ||
      prior.lineId !== requested.lineId || prior.preparedQuantity !== requested.preparedQuantity ||
      String(prior.location) !== String(requested.locationId)) {
    fail(409, "This idempotency key was already used for a different fulfillment");
  }
  return prior;
}

async function stableOrder(property, orderId, session) {
  const raw = await RestaurantOrder.findOne({ property, _id: orderId }).session(session).lean();
  if (!raw) fail(404, "Restaurant order not found");
  if (raw.items.some(row => !row.lineId)) {
    const order = await RestaurantOrder.findOne({ property, _id: orderId }).session(session);
    for (let index = 0; index < order.items.length; index += 1) if (!raw.items[index].lineId) order.items[index].lineId = new mongoose.Types.ObjectId().toString();
    await order.save({ session });
    return order.toObject();
  }
  return raw;
}

async function requirements({ property, orderId, locationId }) {
  const order = await mongoose.connection.transaction(session => stableOrder(property, orderId, session));
  const location = await StockLocation.findOne({ property, _id: locationId, active: true }).lean();
  if (!location || (location.restaurant && String(location.restaurant) !== String(order.restaurant))) fail(404, "Active stock location is not available to this restaurant");
  const rows = [];
  for (const line of order.items) {
    const recipe = await MenuRecipe.findOne({ property, restaurant: order.restaurant, menuItem: line.menuItem, status: "APPROVED", active: true }).sort({ version: -1 }).lean();
    const prepared = await FoodFulfillment.aggregate([{ $match: { property: new mongoose.Types.ObjectId(String(property)), order: order._id, lineId: line.lineId, status: { $in: ["PREPARED", "SERVED"] } } }, { $group: { _id: null, quantity: { $sum: "$preparedQuantity" }, cost: { $sum: "$totalProductionCost" } } }]);
    if (!recipe) { rows.push({ lineId: line.lineId, menuItem: line.menuItem, name: line.name, ordered: line.quantity, prepared: prepared[0]?.quantity || 0, remaining: Math.max(0, line.quantity - (prepared[0]?.quantity || 0)), recipeMissing: true, ingredients: [] }); continue; }
    const ingredients = [];
    for (const item of recipe.lines) {
      const amount = item.quantity * item.conversionToBase / recipe.yieldPortions;
      const bal = await StockBalance.findOne({ property, ingredient: item.ingredient, location: locationId }).lean();
      ingredients.push({ ingredient: item.ingredient, quantityPerPortion: amount, requiredForRemaining: amount * Math.max(0, line.quantity - (prepared[0]?.quantity || 0)), available: bal?.quantityOnHand || 0, unitCost: bal?.averageUnitCost || 0, short: !bal || bal.quantityOnHand < amount * Math.max(0, line.quantity - (prepared[0]?.quantity || 0)) });
    }
    rows.push({ lineId: line.lineId, menuItem: line.menuItem, name: line.name, ordered: line.quantity, prepared: prepared[0]?.quantity || 0, remaining: Math.max(0, line.quantity - (prepared[0]?.quantity || 0)), recipeId: recipe._id, recipeVersion: recipe.version, recipeMissing: false, ingredients, estimatedCostRemaining: money(ingredients.reduce((sum, row) => sum + row.requiredForRemaining * row.unitCost, 0)) });
  }
  return { orderId, lines: rows, missingRecipes: rows.filter(row => row.recipeMissing).length, shortages: rows.reduce((sum, row) => sum + row.ingredients.filter(line => line.short).length, 0) };
}

async function fulfill({ property, orderId, lineId, preparedQuantity, locationId, idempotencyKey, userId }) {
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 120) fail(400, "A fulfillment idempotency key is required");
  return mongoose.connection.transaction(async session => {
    const prior = await FoodFulfillment.findOne({ property, idempotencyKey }).session(session);
    // Idempotency keys are property-scoped, so reusing one for a different
    // operation must conflict rather than silently returning an unrelated
    // fulfillment (or making the caller believe stock was consumed).
    if (prior) {
      return assertSameFulfillment(prior, { property, orderId, lineId, preparedQuantity, locationId });
    }
    await stableOrder(property, orderId, session);
    const order = await RestaurantOrder.findOneAndUpdate({ property, _id: orderId }, { $inc: { __v: 1 } }, { new: true, session });
    if (!order) fail(404, "Restaurant order not found");
    if (!Number.isFinite(preparedQuantity) || preparedQuantity <= 0) fail(400, "Prepared quantity must be positive");
    const line = order.items.find(row => row.lineId === lineId);
    if (!line) fail(404, "Order line not found; refresh the order before preparation");
    const reservation = await RestaurantReservation.findOne({ property, _id: order.reservation, restaurant: order.restaurant }).session(session);
    if (!reservation || reservation.status !== "SEATED") fail(409, "Only a seated dining reservation can be prepared");
    const stockLocation = await StockLocation.findOne({ property, _id: locationId, active: true }).session(session);
    if (!stockLocation || (stockLocation.restaurant && String(stockLocation.restaurant) !== String(order.restaurant))) fail(404, "Active stock location is not available to this restaurant");
    const priorFulfillment = await FoodFulfillment.aggregate([{ $match: { property: new mongoose.Types.ObjectId(String(property)), order: order._id, lineId, status: { $in: ["PREPARED", "SERVED"] } } }, { $group: { _id: null, quantity: { $sum: "$preparedQuantity" } } }]).session(session);
    if ((priorFulfillment[0]?.quantity || 0) + preparedQuantity > line.quantity + 1e-6) fail(409, "Prepared quantity exceeds the unfulfilled order quantity");
    const recipe = await MenuRecipe.findOne({ property, restaurant: order.restaurant, menuItem: line.menuItem, status: "APPROVED", active: true }).sort({ version: -1 }).session(session);
    if (!recipe) fail(409, `No approved recipe is configured for ${line.name}`);
    const [fulfillment] = await FoodFulfillment.create([{
      property, restaurant: order.restaurant, order: order._id, reservation: reservation._id, lineId, menuItem: line.menuItem,
      preparedQuantity, recipe: recipe._id, recipeVersion: recipe.version, totalProductionCost: 0,
      location: locationId, status: "PREPARED", idempotencyKey, preparedBy: userId, confirmedBy: userId, confirmedAt: new Date()
    }], { session });
    const snapshots = []; let totalCost = 0;
    for (const recipeLine of recipe.lines) {
      const needed = recipeLine.quantity * recipeLine.conversionToBase / recipe.yieldPortions * preparedQuantity;
      const balance = await StockBalance.findOne({ property, ingredient: recipeLine.ingredient, location: locationId }).session(session);
      if (!balance || balance.quantityOnHand - balance.reservedQuantity + 1e-9 < needed) fail(409, "Insufficient stock for food preparation");
      const cost = balance.averageUnitCost; const lineCost = money(needed * cost); totalCost += lineCost;
      await applyMovement({ property, restaurant: order.restaurant, ingredient: recipeLine.ingredient, location: locationId, type: "PRODUCTION_CONSUMPTION", direction: "OUT", quantity: needed, unitCost: cost, sourceType: "FoodFulfillment", sourceId: fulfillment._id, idempotencyKey: `${idempotencyKey}:${recipeLine.ingredient}`, reason: `Order ${order.orderNumber}`, performedBy: userId, session });
      snapshots.push({ ingredient: recipeLine.ingredient, quantity: needed, unitCost: cost, totalCost: lineCost });
    }
    fulfillment.ingredientSnapshots = snapshots; fulfillment.totalProductionCost = money(totalCost);
    await fulfillment.save({ session });
    return fulfillment;
  });
}

module.exports = { requirements, fulfill, assertSameFulfillment };
