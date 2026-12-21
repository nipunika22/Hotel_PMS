const mongoose = require("mongoose");
const Ingredient = require("../models/Ingredient");
const StockLocation = require("../models/StockLocation");
const StockBalance = require("../models/StockBalance");
const StockMovement = require("../models/StockMovement");
const Supplier = require("../models/Supplier");
const PurchaseOrder = require("../models/PurchaseOrder");
const GoodsReceipt = require("../models/GoodsReceipt");
const MenuRecipe = require("../models/MenuRecipe");
const FoodFulfillment = require("../models/FoodFulfillment");
const RestaurantWaste = require("../models/RestaurantWaste");
const StockAdjustment = require("../models/StockAdjustment");
const StockTransfer = require("../models/StockTransfer");
const InventoryBatch = require("../models/InventoryBatch");
const RestaurantBudget = require("../models/RestaurantBudget");
const Restaurant = require("../models/Restaurant");
const FinancialExpense = require("../models/FinancialExpense");
const RestaurantOrder = require("../models/RestaurantOrder");
const Payment = require("../models/Payment");
const inventory = require("../services/inventoryService");
const procurement = require("../services/procurementService");
const recipes = require("../services/recipeCostService");
const fulfillment = require("../services/foodFulfillmentService");
const { orderBalances } = require("../services/restaurantBilling");

const handler = fn => async (req, res) => {
  try {
    if (!req.propertyId) return res.status(400).json({ error: "Select a property" });
    const data = await fn(req);
    return res.json({ success: true, data });
  } catch (error) {
    if (!error.statusCode && error.code !== 11000) console.error("Restaurant cost management:", error);
    return res.status(error.statusCode || (error.code === 11000 || error.name === "VersionError" ? 409 : error.name === "ValidationError" || error.name === "CastError" ? 400 : 500)).json({ error: error.statusCode || error.code === 11000 ? error.message : "Restaurant cost operation failed" });
  }
};
const id = value => mongoose.isObjectIdOrHexString(value);
const propertyFilter = req => ({ property: req.propertyId });
const ensureRestaurant = async (req, restaurantId) => {
  if (!restaurantId) return undefined;
  if (!id(restaurantId)) throw Object.assign(new Error("Invalid restaurant ID"), { statusCode: 400 });
  const restaurant = await Restaurant.findOne({ _id: restaurantId, property: req.propertyId, active: true }).select("_id").lean();
  if (!restaurant) throw Object.assign(new Error("Restaurant not found in this property"), { statusCode: 404 });
  return restaurant._id;
};
const docId = value => { if (!id(value)) throw Object.assign(new Error("Invalid record ID"), { statusCode: 400 }); return value; };
const requireApprover = user => { if (!["admin", "manager", "super_admin"].includes(user.role)) throw Object.assign(new Error("Manager approval is required"), { statusCode: 403 }); };
function localDayBoundary(value, timeZone, endOfDay = false) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Object.assign(new Error("Dashboard dates must use YYYY-MM-DD"), { statusCode: 400 });
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== value) throw Object.assign(new Error("Dashboard date is invalid"), { statusCode: 400 });
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  const target = date.getTime();
  let timestamp = target;
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
    const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const adjustment = target - localAsUtc; timestamp += adjustment; if (!adjustment) break;
  }
  return new Date(timestamp - (endOfDay ? 1 : 0));
}

exports.listIngredients = handler(async req => {
  const filter = propertyFilter(req);
  if (req.query.category) filter.category = req.query.category;
  if (req.query.active !== undefined) filter.active = req.query.active !== "false";
  if (req.query.search) filter.$or = ["name", "code"].map(field => ({ [field]: { $regex: String(req.query.search).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }));
  return Ingredient.find(filter).sort({ name: 1 }).lean();
});
exports.createIngredient = handler(async req => {
  const b = req.body;
  if (!b.code || !b.name || !b.category || !b.baseUnit) throw Object.assign(new Error("Code, name, category and base unit are required"), { statusCode: 400 });
  if (b.defaultSupplier && !(await Supplier.exists({ _id: b.defaultSupplier, property: req.propertyId }))) throw Object.assign(new Error("Supplier must belong to this property"), { statusCode: 400 });
  return Ingredient.create({ property: req.propertyId, code: b.code, name: b.name, category: b.category, description: b.description, baseUnit: b.baseUnit, purchaseUnit: b.purchaseUnit || b.baseUnit, purchaseToBase: b.purchaseToBase ?? 1, minimumStock: b.minimumStock || 0, reorderLevel: b.reorderLevel || 0, maximumStock: b.maximumStock, defaultSupplier: b.defaultSupplier, storageInstructions: b.storageInstructions, perishable: Boolean(b.perishable), trackExpiry: Boolean(b.trackExpiry), createdBy: req.user._id });
});
exports.updateIngredient = handler(async req => {
  const allowed = ["name", "category", "description", "baseUnit", "purchaseUnit", "purchaseToBase", "minimumStock", "reorderLevel", "maximumStock", "defaultSupplier", "storageInstructions", "perishable", "trackExpiry", "active"];
  const updates = Object.fromEntries(allowed.filter(key => req.body[key] !== undefined).map(key => [key, req.body[key]]));
  if (!Object.keys(updates).length) throw Object.assign(new Error("No supported ingredient fields supplied"), { statusCode: 400 });
  if (updates.defaultSupplier && !(await Supplier.exists({ _id: updates.defaultSupplier, property: req.propertyId }))) throw Object.assign(new Error("Supplier must belong to this property"), { statusCode: 400 });
  updates.updatedBy = req.user._id;
  const ingredient = await Ingredient.findOneAndUpdate({ ...propertyFilter(req), _id: docId(req.params.id) }, { $set: updates }, { new: true, runValidators: true });
  if (!ingredient) throw Object.assign(new Error("Ingredient not found"), { statusCode: 404 });
  return ingredient;
});
exports.listLocations = handler(req => StockLocation.find(propertyFilter(req)).sort({ name: 1 }).lean());
exports.createLocation = handler(async req => {
  const restaurant = await ensureRestaurant(req, req.body.restaurant);
  if (!req.body.name) throw Object.assign(new Error("Location name is required"), { statusCode: 400 });
  return StockLocation.create({ property: req.propertyId, restaurant, name: req.body.name, type: req.body.type, createdBy: req.user._id });
});
exports.listBalances = handler(async req => {
  const filter = propertyFilter(req);
  if (req.query.location) filter.location = docId(req.query.location);
  if (req.query.ingredient) filter.ingredient = docId(req.query.ingredient);
  const rows = await StockBalance.find(filter).populate("ingredient", "code name category baseUnit reorderLevel minimumStock").populate("location", "name type").lean({ virtuals: true });
  return rows.map(row => ({ ...row, availableQuantity: row.quantityOnHand - row.reservedQuantity, inventoryValue: inventory.money(row.quantityOnHand * row.averageUnitCost) }));
});
exports.lowStock = handler(async req => {
  const [ingredients, balances] = await Promise.all([
    Ingredient.find({ ...propertyFilter(req), active: true }).sort({ name: 1 }).lean(),
    StockBalance.find(propertyFilter(req)).populate("location", "name").lean()
  ]);
  const byIngredient = new Map();
  for (const row of balances) byIngredient.set(String(row.ingredient), [...(byIngredient.get(String(row.ingredient)) || []), row]);
  return ingredients.map(ingredient => {
    const stock = byIngredient.get(String(ingredient._id)) || [];
    const onHand = stock.reduce((sum, row) => sum + row.quantityOnHand, 0);
    return { ingredient, quantityOnHand: onHand, threshold: Math.max(ingredient.reorderLevel || 0, ingredient.minimumStock || 0), locations: stock.map(row => ({ location: row.location, quantityOnHand: row.quantityOnHand })) };
  }).filter(row => row.quantityOnHand <= row.threshold);
});
exports.expiryAlerts = handler(async req => {
  const horizon = new Date(); horizon.setDate(horizon.getDate() + Math.min(180, Math.max(1, Number(req.query.days) || 30)));
  return InventoryBatch.find({ ...propertyFilter(req), quantityRemaining: { $gt: 0 }, expiryDate: { $lte: horizon } }).populate("ingredient", "code name baseUnit").populate("location", "name").sort({ expiryDate: 1 }).lean();
});
exports.movements = handler(async req => {
  const filter = propertyFilter(req);
  if (req.query.ingredient) filter.ingredient = docId(req.query.ingredient);
  if (req.query.location) filter.location = docId(req.query.location);
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  return StockMovement.find(filter).sort({ createdAt: -1 }).limit(limit).populate("ingredient", "code name baseUnit").populate("location", "name").populate("performedBy", "name").lean();
});
exports.openingBalance = handler(async req => {
  requireApprover(req.user);
  const { ingredient, location, quantity, unitCost, reason } = req.body;
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) throw Object.assign(new Error("Positive quantity and nonnegative unit cost are required"), { statusCode: 400 });
  const movement = await inventory.transact(session => inventory.applyMovement({ property: req.propertyId, ingredient: docId(ingredient), location: docId(location), type: "OPENING_BALANCE", direction: "IN", quantity, unitCost, sourceType: "OpeningBalance", idempotencyKey: req.body.idempotencyKey, reason, performedBy: req.user._id, session }));
  return movement;
});

exports.suppliers = handler(req => Supplier.find(propertyFilter(req)).sort({ name: 1 }).lean());
exports.createSupplier = handler(req => Supplier.create({ ...req.body, property: req.propertyId, createdBy: req.user._id }));
exports.updateSupplier = handler(async req => {
  const fields = ["name", "contactPerson", "phone", "email", "address", "ingredientCategories", "paymentTerms", "leadTimeDays", "taxRegistration", "notes", "active"];
  const updates = Object.fromEntries(fields.filter(key => req.body[key] !== undefined).map(key => [key, req.body[key]]));
  const supplier = await Supplier.findOneAndUpdate({ ...propertyFilter(req), _id: docId(req.params.id) }, { $set: updates }, { new: true, runValidators: true });
  if (!supplier) throw Object.assign(new Error("Supplier not found"), { statusCode: 404 }); return supplier;
});
exports.purchaseOrders = handler(req => PurchaseOrder.find(propertyFilter(req)).sort({ createdAt: -1 }).populate("supplier", "code name").populate("location", "name").lean());
exports.createPurchaseOrder = handler(req => procurement.createPurchaseOrder({ property: req.propertyId, restaurant: req.body.restaurant, currency: req.property?.currency || "LKR", userId: req.user._id, input: req.body }));
exports.purchaseOrderAction = handler(req => procurement.transitionPurchaseOrder({ property: req.propertyId, id: docId(req.params.id), user: req.user, action: req.params.action }));
exports.createReceipt = handler(req => {
  if (req.body.purchaseOrder && String(req.body.purchaseOrder) !== String(req.params.id)) throw Object.assign(new Error("Purchase order path and body do not match"), { statusCode: 400 });
  return procurement.createReceipt({ property: req.propertyId, userId: req.user._id, input: { ...req.body, purchaseOrder: docId(req.params.id) } });
});
exports.receipts = handler(req => GoodsReceipt.find(propertyFilter(req)).sort({ createdAt: -1 }).populate("purchaseOrder", "number status").populate("supplier", "name").lean());
exports.postReceipt = handler(req => procurement.postReceipt({ property: req.propertyId, receiptId: docId(req.params.id), userId: req.user._id }));

exports.recipes = handler(async req => {
  const filter = propertyFilter(req); if (req.query.restaurant) filter.restaurant = await ensureRestaurant(req, req.query.restaurant);
  return MenuRecipe.find(filter).sort({ menuItem: 1, version: -1 }).populate("menuItem", "name price currency").populate("lines.ingredient", "name code baseUnit").lean();
});
exports.createRecipe = handler(async req => recipes.createRecipe({ property: req.propertyId, restaurant: await ensureRestaurant(req, req.body.restaurant), userId: req.user._id, input: req.body }));
exports.approveRecipe = handler(req => { requireApprover(req.user); return recipes.approveRecipe({ property: req.propertyId, recipeId: docId(req.params.id), userId: req.user._id }); });
exports.menuCostAnalysis = handler(async req => {
  const menuItem = docId(req.params.id);
  const recipe = await MenuRecipe.findOne({ ...propertyFilter(req), menuItem, status: "APPROVED", active: true }).sort({ version: -1 }).select("_id").lean();
  if (!recipe) return { missingRecipe: true, costAvailable: false };
  return recipes.analyzeRecipe({ property: req.propertyId, recipeId: recipe._id, locationId: req.query.location });
});
exports.orderRequirements = handler(req => {
  if (!req.query.location) throw Object.assign(new Error("Select a stock location to calculate requirements"), { statusCode: 400 });
  return fulfillment.requirements({ property: req.propertyId, orderId: docId(req.params.orderId), locationId: docId(req.query.location) });
});
exports.fulfillOrderLine = handler(req => fulfillment.fulfill({ property: req.propertyId, orderId: docId(req.params.orderId), lineId: req.body.lineId, preparedQuantity: req.body.preparedQuantity, locationId: docId(req.body.location), idempotencyKey: req.body.idempotencyKey, userId: req.user._id }));
exports.orderFulfillments = handler(req => FoodFulfillment.find({ ...propertyFilter(req), order: docId(req.params.orderId) }).sort({ createdAt: 1 }).populate("preparedBy", "name").lean());

exports.waste = handler(req => RestaurantWaste.find(propertyFilter(req)).sort({ wasteDate: -1 }).populate("restaurant", "name").populate("ingredient", "name code baseUnit").populate("location", "name").populate("reportedBy", "name").lean());
exports.createWaste = handler(async req => {
  const b = req.body; const restaurant = await ensureRestaurant(req, b.restaurant);
  if (!restaurant || !Number.isFinite(b.quantity) || b.quantity <= 0) throw Object.assign(new Error("Restaurant and positive waste quantity are required"), { statusCode: 400 });
  return mongoose.connection.transaction(async session => {
    let unitCost; let ingredient; let location; let unit; let fulfillmentRecord;
    if (b.kind === "RAW_INGREDIENT") {
      ingredient = await Ingredient.findOne({ ...propertyFilter(req), _id: docId(b.ingredient), active: true }).session(session);
      const balance = await StockBalance.findOne({ ...propertyFilter(req), ingredient: b.ingredient, location: docId(b.location) }).session(session).lean();
      if (!ingredient || !balance) throw Object.assign(new Error("Ingredient stock balance was not found"), { statusCode: 404 });
      unitCost = balance.averageUnitCost; location = balance.location; unit = ingredient.baseUnit;
    } else if (b.kind === "PREPARED_FOOD" || b.kind === "BUFFET_LEFTOVER") {
      fulfillmentRecord = await FoodFulfillment.findOneAndUpdate({ ...propertyFilter(req), _id: docId(b.fulfillment), restaurant }, { $inc: { __v: 1 } }, { new: true, session });
      if (!fulfillmentRecord) throw Object.assign(new Error("A matching prepared food fulfillment is required"), { statusCode: 404 });
      unitCost = fulfillmentRecord.totalProductionCost / fulfillmentRecord.preparedQuantity; location = fulfillmentRecord.location; unit = "portion";
    } else {
      throw Object.assign(new Error("Choose raw ingredient waste or link prepared food waste to fulfillment"), { statusCode: 400 });
    }
    const impact = inventory.money(b.quantity * unitCost);
    if (b.kind !== "RAW_INGREDIENT") {
      const priorWaste = await RestaurantWaste.aggregate([{ $match: { property: req.propertyId, fulfillment: fulfillmentRecord._id, status: { $in: ["PENDING", "POSTED"] } } }, { $group: { _id: null, quantity: { $sum: "$quantity" } } }]).session(session);
      const existing = priorWaste[0]?.quantity || 0;
      if (existing + b.quantity > fulfillmentRecord.preparedQuantity + 1e-6) throw Object.assign(new Error("Prepared waste exceeds the remaining fulfilled portions"), { statusCode: 409 });
    }
    const [waste] = await RestaurantWaste.create([{ property: req.propertyId, restaurant, location, ingredient, fulfillment: fulfillmentRecord?._id, quantity: b.quantity, unit, kind: b.kind, reason: b.reason, unitCost, impact, reportedBy: req.user._id, notes: b.notes }], { session });
    return waste;
  });
});
exports.approveWaste = handler(async req => { requireApprover(req.user); return mongoose.connection.transaction(async session => {
  const waste = await RestaurantWaste.findOne({ ...propertyFilter(req), _id: docId(req.params.id) }).session(session);
  if (!waste) throw Object.assign(new Error("Waste record not found"), { statusCode: 404 });
  if (waste.status === "POSTED") return waste;
  if (waste.status !== "PENDING") throw Object.assign(new Error("Waste record is not pending approval"), { statusCode: 409 });
  if (waste.kind === "RAW_INGREDIENT") {
    const movement = await inventory.applyMovement({ property: req.propertyId, restaurant: waste.restaurant, ingredient: waste.ingredient, location: waste.location, type: "RAW_MATERIAL_WASTE", direction: "OUT", quantity: waste.quantity, unitCost: waste.unitCost, sourceType: "RestaurantWaste", sourceId: waste._id, idempotencyKey: `waste:${waste._id}`, reason: waste.reason, performedBy: req.user._id, session });
    waste.movement = movement._id; waste.unitCost = movement.unitCost; waste.impact = movement.totalValue;
  }
  waste.status = "POSTED"; waste.approvedBy = req.user._id; waste.approvedAt = new Date(); await waste.save({ session }); return waste;
}); });
exports.reconciliation = handler(async req => {
  const scope = propertyFilter(req);
  const [fulfillments, productionMovements, receipts, receiptMovements, postedWaste, payments, orders] = await Promise.all([
    FoodFulfillment.find(scope).select("_id ingredientSnapshots totalProductionCost preparedQuantity").lean(),
    StockMovement.find({ ...scope, sourceType: "FoodFulfillment", type: "PRODUCTION_CONSUMPTION" }).lean(),
    GoodsReceipt.find({ ...scope, postingStatus: "POSTED" }).select("_id lines").lean(),
    StockMovement.find({ ...scope, sourceType: "GoodsReceipt", type: "PURCHASE_RECEIPT" }).lean(),
    RestaurantWaste.find({ ...scope, status: "POSTED", kind: "RAW_INGREDIENT" }).select("_id movement quantity impact").lean(),
    Payment.find({ ...scope, purpose: "restaurant_order", paymentStatus: { $in: ["completed", "partially_refunded", "refunded", "posted_to_folio"] } }).select("amount refundAmount paymentStatus currency").lean(),
    RestaurantOrder.find(scope).select("_id total currency").lean()
  ]);
  const mismatches = [];
  const productionByFulfillment = new Map();
  for (const row of productionMovements) {
    const key = String(row.sourceId);
    const lines = productionByFulfillment.get(key) || [];
    lines.push(row); productionByFulfillment.set(key, lines);
  }
  for (const fulfillmentRow of fulfillments) {
    const movements = productionByFulfillment.get(String(fulfillmentRow._id)) || [];
    const expected = new Map();
    for (const line of fulfillmentRow.ingredientSnapshots || []) {
      const key = String(line.ingredient); const current = expected.get(key) || { quantity: 0, value: 0 };
      current.quantity += line.quantity; current.value += line.totalCost; expected.set(key, current);
    }
    const actual = new Map();
    for (const movement of movements) {
      const key = String(movement.ingredient); const current = actual.get(key) || { quantity: 0, value: 0 };
      current.quantity += movement.quantity; current.value += movement.totalValue; actual.set(key, current);
    }
    const ingredientIds = new Set([...expected.keys(), ...actual.keys()]);
    for (const ingredient of ingredientIds) {
      const want = expected.get(ingredient) || { quantity: 0, value: 0 };
      const got = actual.get(ingredient) || { quantity: 0, value: 0 };
      if (Math.abs(want.quantity - got.quantity) > 1e-6 || Math.abs(want.value - got.value) > 0.01) mismatches.push({ source: "FoodFulfillment", sourceId: fulfillmentRow._id, ingredient, expectedQuantity: want.quantity, postedQuantity: got.quantity, expectedCost: inventory.money(want.value), postedCost: inventory.money(got.value) });
    }
  }
  const movementsByReceipt = new Map();
  for (const row of receiptMovements) {
    const key = String(row.sourceId); const lines = movementsByReceipt.get(key) || [];
    lines.push(row); movementsByReceipt.set(key, lines);
  }
  for (const receipt of receipts) {
    const movementRows = movementsByReceipt.get(String(receipt._id)) || [];
    const expectedByIngredient = new Map();
    for (const line of receipt.lines.filter(item => item.acceptedQuantity > 0)) {
      const key = String(line.ingredient);
      expectedByIngredient.set(key, (expectedByIngredient.get(key) || 0) + line.acceptedQuantity * line.conversionToBase);
    }
    for (const [ingredient, expectedQuantity] of expectedByIngredient) {
      const postedQuantity = movementRows.filter(row => String(row.ingredient) === ingredient).reduce((sum, row) => sum + row.quantity, 0);
      if (Math.abs(expectedQuantity - postedQuantity) > 1e-6) mismatches.push({ source: "GoodsReceipt", sourceId: receipt._id, ingredient, expectedQuantity, postedQuantity });
    }
  }
  for (const waste of postedWaste) if (!waste.movement) mismatches.push({ source: "RestaurantWaste", sourceId: waste._id, expectedQuantity: waste.quantity, postedQuantity: 0 });
  const orderPaymentRows = orders.length ? await Payment.find({ ...scope, purpose: "restaurant_order", restaurantOrder: { $in: orders.map(row => row._id) } }).lean() : [];
  const balanceRows = orderBalances(orders, orderPaymentRows);
  return {
    inventory: { fulfillments: fulfillments.length, postedProductionMovements: productionMovements.length, postedReceipts: receipts.length, mismatches },
    financial: {
      grossCollected: inventory.money(payments.filter(row => ["completed", "partially_refunded", "refunded"].includes(row.paymentStatus)).reduce((sum, row) => sum + row.amount, 0)),
      refunds: inventory.money(payments.reduce((sum, row) => sum + (row.refundAmount || 0), 0)),
      netCollected: inventory.money(payments.filter(row => ["completed", "partially_refunded", "refunded"].includes(row.paymentStatus)).reduce((sum, row) => sum + Math.max(0, row.amount - (row.refundAmount || 0)), 0)),
      roomFolioPosted: inventory.money(payments.filter(row => row.paymentStatus === "posted_to_folio").reduce((sum, row) => sum + row.amount, 0)),
      outstandingOrderBalances: inventory.money(balanceRows.reduce((sum, row) => sum + row.balanceDue, 0) / 100),
      pendingPayments: await Payment.countDocuments({ ...scope, purpose: "restaurant_order", paymentStatus: { $in: ["pending", "processing"] } })
    },
    reconciled: mismatches.length === 0
  };
});
exports.adjustments = handler(req => StockAdjustment.find(propertyFilter(req)).sort({ createdAt: -1 }).populate("ingredient", "name code baseUnit").populate("location", "name").lean());
exports.createAdjustment = handler(async req => {
  const b = req.body;
  const balance = await StockBalance.findOne({ ...propertyFilter(req), ingredient: docId(b.ingredient), location: docId(b.location) }).lean();
  const expected = balance?.quantityOnHand || 0;
  if (!Number.isFinite(b.actualQuantity) || b.actualQuantity < 0 || typeof b.reason !== "string" || !b.reason.trim()) throw Object.assign(new Error("Actual count and reason are required"), { statusCode: 400 });
  const ingredient = await Ingredient.findOne({ ...propertyFilter(req), _id: b.ingredient }); if (!ingredient) throw Object.assign(new Error("Ingredient not found"), { statusCode: 404 });
  const adjustment = b.actualQuantity - expected;
  return StockAdjustment.create({ property: req.propertyId, ingredient: ingredient._id, location: b.location, kind: b.kind || "COUNT", expectedQuantity: expected, actualQuantity: b.actualQuantity, adjustment, unitCost: balance?.averageUnitCost || 0, impact: inventory.money(Math.abs(adjustment) * (balance?.averageUnitCost || 0)), reason: b.reason, requestedBy: req.user._id });
});
exports.approveAdjustment = handler(async req => { requireApprover(req.user); return mongoose.connection.transaction(async session => {
  const row = await StockAdjustment.findOne({ ...propertyFilter(req), _id: docId(req.params.id) }).session(session);
  if (!row) throw Object.assign(new Error("Adjustment not found"), { statusCode: 404 });
  if (row.status === "POSTED") return row;
  if (row.status !== "PENDING") throw Object.assign(new Error("Adjustment is not pending"), { statusCode: 409 });
  const current = await StockBalance.findOne({ property: req.propertyId, ingredient: row.ingredient, location: row.location }).session(session);
  if ((current?.quantityOnHand || 0) !== row.expectedQuantity) throw Object.assign(new Error("Stock moved after this count; recount before approval"), { statusCode: 409 });
  const type = row.adjustment >= 0 ? "STOCK_ADJUSTMENT_IN" : "STOCK_ADJUSTMENT_OUT";
  const movement = row.adjustment === 0 ? null : await inventory.applyMovement({ property: req.propertyId, ingredient: row.ingredient, location: row.location, type, direction: row.adjustment > 0 ? "IN" : "OUT", quantity: Math.abs(row.adjustment), unitCost: row.unitCost, sourceType: "StockAdjustment", sourceId: row._id, idempotencyKey: `adjustment:${row._id}`, reason: row.reason, performedBy: req.user._id, session });
  row.status = "POSTED"; row.approvedBy = req.user._id; row.approvedAt = new Date(); row.movement = movement?._id; await row.save({ session }); return row;
}); });

exports.transfers = handler(req => StockTransfer.find(propertyFilter(req)).sort({ createdAt: -1 }).populate("ingredient", "name code baseUnit").populate("fromLocation", "name").populate("toLocation", "name").lean());
exports.createTransfer = handler(async req => {
  const b = req.body;
  if (String(b.fromLocation) === String(b.toLocation) || !Number.isFinite(b.quantity) || b.quantity <= 0) throw Object.assign(new Error("Choose different stock locations and a positive quantity"), { statusCode: 400 });
  const ingredient = await Ingredient.findOne({ ...propertyFilter(req), _id: docId(b.ingredient), active: true });
  const locations = await StockLocation.find({ ...propertyFilter(req), _id: { $in: [docId(b.fromLocation), docId(b.toLocation)] }, active: true });
  if (!ingredient || locations.length !== 2) throw Object.assign(new Error("Ingredient and both locations must belong to this property"), { statusCode: 404 });
  return StockTransfer.create({ property: req.propertyId, number: `TR-${new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase()}`, ingredient: ingredient._id, fromLocation: b.fromLocation, toLocation: b.toLocation, quantity: b.quantity, unitCost: 0, requestedBy: req.user._id, notes: b.notes });
});
exports.approveTransfer = handler(async req => { requireApprover(req.user); return mongoose.connection.transaction(async session => {
  const row = await StockTransfer.findOne({ ...propertyFilter(req), _id: docId(req.params.id) }).session(session);
  if (!row) throw Object.assign(new Error("Transfer not found"), { statusCode: 404 });
  if (row.status === "RECEIVED") return row;
  if (row.status !== "REQUESTED") throw Object.assign(new Error("Transfer is not awaiting approval"), { statusCode: 409 });
  const sourceBalance = await StockBalance.findOne({ property: req.propertyId, ingredient: row.ingredient, location: row.fromLocation }).session(session);
  if (!sourceBalance || sourceBalance.quantityOnHand < row.quantity) throw Object.assign(new Error("Insufficient source stock"), { statusCode: 409 });
  row.unitCost = sourceBalance.averageUnitCost;
  const out = await inventory.applyMovement({ property: req.propertyId, ingredient: row.ingredient, location: row.fromLocation, type: "TRANSFER_OUT", direction: "OUT", quantity: row.quantity, unitCost: row.unitCost, sourceType: "StockTransfer", sourceId: row._id, idempotencyKey: `transfer:${row._id}:out`, reason: row.number, performedBy: req.user._id, session });
  let batchInfo;
  if (out.batchAllocations?.length) {
    const batches = await InventoryBatch.find({ _id: { $in: out.batchAllocations.map(item => item.batch) }, property: req.propertyId }).session(session);
    const byId = new Map(batches.map(batch => [String(batch._id), batch]));
    batchInfo = { allocations: out.batchAllocations.map(item => {
      const source = byId.get(String(item.batch));
      if (!source) throw Object.assign(new Error("Source inventory batch could not be located"), { statusCode: 409 });
      return { batchNumber: source.batchNumber, quantity: item.quantity, unitCost: item.unitCost, manufactureDate: source.manufactureDate, expiryDate: source.expiryDate };
    }) };
  }
  const into = await inventory.applyMovement({ property: req.propertyId, ingredient: row.ingredient, location: row.toLocation, type: "TRANSFER_IN", direction: "IN", quantity: row.quantity, unitCost: row.unitCost, sourceType: "StockTransfer", sourceId: row._id, idempotencyKey: `transfer:${row._id}:in`, reason: row.number, performedBy: req.user._id, batchInfo, session });
  row.outMovement = out._id; row.inMovement = into._id; row.status = "RECEIVED"; row.approvedBy = req.user._id; row.receivedBy = req.user._id; row.dispatchedAt = row.receivedAt = new Date(); await row.save({ session }); return row;
}); });

exports.budgets = handler(req => RestaurantBudget.find(propertyFilter(req)).sort({ periodStart: -1 }).populate("restaurant", "name").lean());
exports.saveBudget = handler(async req => {
  requireApprover(req.user);
  const b = req.body; const restaurant = await ensureRestaurant(req, b.restaurant);
  const start = new Date(b.periodStart); const end = new Date(b.periodEnd);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) throw Object.assign(new Error("Budget period is invalid"), { statusCode: 400 });
  return RestaurantBudget.findOneAndUpdate({ ...propertyFilter(req), restaurant: restaurant || null, periodStart: start, periodEnd: end }, { $set: { budgets: b.budgets, currency: req.property?.currency || "LKR", notes: b.notes, createdBy: req.user._id } }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
});
exports.operatingExpenses = handler(req => FinancialExpense.find({ ...propertyFilter(req), department: "Restaurant" }).sort({ expenseDate: -1 }).populate("restaurant", "name").populate("recordedBy", "name").lean());
exports.createOperatingExpense = handler(async req => {
  const b = req.body; const restaurant = await ensureRestaurant(req, b.restaurant);
  const quantity = Number(b.quantity || 1); const unitCost = Number(b.unitCost);
  if (!restaurant || typeof b.title !== "string" || !b.title.trim() || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) throw Object.assign(new Error("Restaurant, title, quantity and unit cost are required"), { statusCode: 400 });
  const expense = await FinancialExpense.create({ property: req.propertyId, restaurant, title: b.title, description: b.description, category: b.category || "Other", department: "Restaurant", sourceClassification: "OPERATING_EXPENSE", quantity, unitCost, amount: inventory.money(quantity * unitCost), currency: req.property?.currency || "LKR", expenseDate: b.expenseDate || new Date(), supplier: b.supplier, receiptReference: b.receiptReference, notes: b.notes, recordedBy: req.user._id, auditHistory: [{ action: "RESTAURANT_EXPENSE_RECORDED", performedBy: req.user._id }] });
  return expense;
});
exports.dashboard = handler(async req => {
  let start; let end;
  try {
    const timezone = req.property?.timezone || "Asia/Colombo";
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).filter(part => part.type !== "literal").map(part => [part.type, part.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    const firstOfMonth = `${today.slice(0, 7)}-01`;
    start = localDayBoundary(req.query.startDate || firstOfMonth, timezone, false);
    end = localDayBoundary(req.query.endDate || today, timezone, true);
  } catch (error) { throw Object.assign(error, { statusCode: error.statusCode || 400 }); }
  if (end < start || end - start > 367 * 86400000) throw Object.assign(new Error("Dashboard date range is invalid"), { statusCode: 400 });
  const [fulfillments, waste, expenses, payments, folioCharges, balances, ingredients, openPOs, recipesCount, itemCount, expiringBatches] = await Promise.all([
    FoodFulfillment.find({ ...propertyFilter(req), status: { $in: ["PREPARED", "SERVED"] }, confirmedAt: { $gte: start, $lte: end } }).populate("reservation", "status").populate("order", "items").lean(),
    RestaurantWaste.find({ ...propertyFilter(req), status: "POSTED", wasteDate: { $gte: start, $lte: end } }).lean(),
    FinancialExpense.find({ ...propertyFilter(req), department: "Restaurant", expenseDate: { $gte: start, $lte: end } }).lean(),
    Payment.find({ ...propertyFilter(req), purpose: "restaurant_order", paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }, paymentDate: { $gte: start, $lte: end } }).lean(),
    Payment.find({ ...propertyFilter(req), purpose: "restaurant_order", paymentStatus: "posted_to_folio", paymentDate: { $gte: start, $lte: end } }).lean(),
    StockBalance.find(propertyFilter(req)).lean(),
    Ingredient.find({ ...propertyFilter(req), active: true }).lean(),
    PurchaseOrder.countDocuments({ property: req.propertyId, status: { $in: ["SUBMITTED", "APPROVED", "PARTIALLY_RECEIVED"] } }),
    MenuRecipe.countDocuments({ property: req.propertyId, status: "APPROVED", active: true }),
    require("../models/RestaurantMenuItem").countDocuments({ property: req.propertyId, available: true }),
    InventoryBatch.countDocuments({ property: req.propertyId, quantityRemaining: { $gt: 0 }, expiryDate: { $lte: new Date(end.getTime() + 30 * 86400000) } })
  ]);
  const recognized = fulfillments.filter(row => row.reservation?.status === "COMPLETED");
  const wastedPrepared = new Map();
  for (const row of waste.filter(item => ["PREPARED_FOOD", "BUFFET_LEFTOVER"].includes(item.kind) && item.fulfillment)) wastedPrepared.set(String(row.fulfillment), (wastedPrepared.get(String(row.fulfillment)) || 0) + row.quantity);
  const cogs = inventory.money(recognized.reduce((sum, row) => {
    const soldQuantity = Math.max(0, row.preparedQuantity - (wastedPrepared.get(String(row._id)) || 0));
    return sum + (row.preparedQuantity ? row.totalProductionCost * soldQuantity / row.preparedQuantity : 0);
  }, 0));
  const revenue = inventory.money(recognized.reduce((sum, row) => {
    const line = row.order?.items?.find(item => item.lineId === row.lineId);
    const soldQuantity = Math.max(0, row.preparedQuantity - (wastedPrepared.get(String(row._id)) || 0));
    return sum + (line ? line.unitPrice * soldQuantity : 0);
  }, 0));
  const wasteCost = inventory.money(waste.reduce((sum, row) => sum + row.impact, 0));
  const operatingExpenses = inventory.money(expenses.reduce((sum, row) => sum + row.amount, 0));
  const grossCollected = inventory.money(payments.reduce((sum, row) => sum + row.amount, 0));
  const refunds = inventory.money(payments.reduce((sum, row) => sum + (row.refundAmount || 0), 0));
  const collected = inventory.money(Math.max(0, grossCollected - refunds));
  const orderRows = await RestaurantOrder.find({ property: req.propertyId, createdAt: { $gte: start, $lte: end } }).lean();
  const orderPayments = orderRows.length ? await Payment.find({ property: req.propertyId, purpose: "restaurant_order", restaurantOrder: { $in: orderRows.map(row => row._id) } }).lean() : [];
  const outstandingBalances = inventory.money(orderBalances(orderRows, orderPayments).reduce((sum, row) => sum + row.balanceDue, 0) / 100);
  const inventoryValue = inventory.money(balances.reduce((sum, row) => sum + row.quantityOnHand * row.averageUnitCost, 0));
  const stockByIngredient = new Map();
  for (const row of balances) stockByIngredient.set(String(row.ingredient), (stockByIngredient.get(String(row.ingredient)) || 0) + row.quantityOnHand);
  const lowStockCount = ingredients.filter(item => (stockByIngredient.get(String(item._id)) || 0) <= Math.max(item.minimumStock || 0, item.reorderLevel || 0)).length;
  const grossProfit = inventory.money(revenue - cogs);
  const purchaseValue = await StockMovement.aggregate([{ $match: { ...propertyFilter(req), type: "PURCHASE_RECEIPT", effectiveAt: { $gte: start, $lte: end } } }, { $group: { _id: null, value: { $sum: "$totalValue" } } }]);
  const menuOrders = await RestaurantOrder.find({ property: req.propertyId, createdAt: { $gte: start, $lte: end } }).select("_id").lean();
  const completedOrdersWithoutCost = await RestaurantOrder.countDocuments({ property: req.propertyId, createdAt: { $gte: start, $lte: end }, reservation: { $in: await require("../models/RestaurantReservation").find({ property: req.propertyId, status: "COMPLETED" }).distinct("_id") }, _id: { $nin: recognized.map(row => row.order?._id).filter(Boolean) } });
  const operatingProfit = inventory.money(grossProfit - operatingExpenses - wasteCost);
  return { period: { start, end }, currency: req.property?.currency || "LKR", revenue, recognizedRevenue: revenue, grossCollectedPayments: grossCollected, refunds, collectedPayments: collected, outstandingBalances, roomFolioCharges: inventory.money(folioCharges.reduce((sum, row) => sum + row.amount, 0)), foodCost: cogs, foodCostPercent: revenue ? inventory.money(cogs / revenue * 100) : null, grossProfit, grossMarginPercent: revenue ? inventory.money(grossProfit / revenue * 100) : null, operatingExpenses, wasteCost, operatingProfit, operatingMarginPercent: revenue ? inventory.money(operatingProfit / revenue * 100) : null, inventoryValue, totalPurchases: inventory.money(purchaseValue[0]?.value), outstandingPurchaseOrders: openPOs, lowStockIngredients: lowStockCount, expiringBatches, recipeCoverage: itemCount ? recipesCount / itemCount : null, recipeCount: recipesCount, availableMenuItems: itemCount, completedOrdersWithoutCost, revenueRecognitionBasis: "Prepared fulfillment revenue is recognized when the linked dining reservation is COMPLETED. Collections, refunds, outstanding balances, and room-folio postings are separate measures.", periodOrders: menuOrders.length };
});
exports.localDayBoundary = localDayBoundary;
