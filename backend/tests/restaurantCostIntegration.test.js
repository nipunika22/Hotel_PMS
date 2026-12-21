const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const Restaurant = require("../models/Restaurant");
const RestaurantMenuCategory = require("../models/RestaurantMenuCategory");
const RestaurantMenuItem = require("../models/RestaurantMenuItem");
const RestaurantReservation = require("../models/RestaurantReservation");
const RestaurantOrder = require("../models/RestaurantOrder");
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
const Payment = require("../models/Payment");
const FinancialExpense = require("../models/FinancialExpense");
const costController = require("../controllers/restaurantCostController");
const inventory = require("../services/inventoryService");
const procurement = require("../services/procurementService");
const recipeService = require("../services/recipeCostService");
const fulfillmentService = require("../services/foodFulfillmentService");

const DB_NAME = "restaurant_cost_integration_test";
let replSet;
let property;
let user;
let manager;
let restaurant;
let location;
let secondLocation;
let supplier;
let ingredient;

async function invoke(controller, req) {
  let status = 200;
  let body;
  const res = {
    status(code) { status = code; return this; },
    json(value) { body = value; return this; }
  };
  await controller(req, res);
  if (status >= 400) throw Object.assign(new Error(body?.error || `HTTP ${status}`), { statusCode: status });
  return body?.data;
}

async function opening(ing, loc, qty, unitCost, key) {
  return inventory.transact(session => inventory.applyMovement({
    property, ingredient: ing, location: loc, type: "OPENING_BALANCE", direction: "IN",
    quantity: qty, unitCost, sourceType: "OpeningBalance", idempotencyKey: key,
    performedBy: manager, session
  }));
}

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = replSet.getUri(DB_NAME);
  const parsed = new URL(uri);
  assert.match(parsed.hostname, /^(127\.0\.0\.1|localhost|\[::1\])$/);
  assert.equal(parsed.pathname.slice(1), DB_NAME);
  await mongoose.connect(uri, { dbName: DB_NAME, autoIndex: false });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(hello.setName && hello.isWritablePrimary, "isolated test MongoDB replica set must be primary before fixtures are created");

  property = new mongoose.Types.ObjectId();
  user = new mongoose.Types.ObjectId();
  manager = new mongoose.Types.ObjectId();
  restaurant = await Restaurant.create({ property, name: "Cost Test Kitchen", slug: "cost-test-kitchen", cuisine: "Test", location: "Test", openingHours: "Daily" });
  location = await StockLocation.create({ property, restaurant: restaurant._id, name: "Main Store", createdBy: manager });
  secondLocation = await StockLocation.create({ property, restaurant: restaurant._id, name: "Kitchen Store", type: "Restaurant kitchen", createdBy: manager });
  supplier = await Supplier.create({ property, code: "TEST-SUP", name: "Test Supplier", createdBy: manager });
  ingredient = await Ingredient.create({ property, code: "RICE", name: "Rice", category: "Grains", baseUnit: "g", purchaseUnit: "kg", purchaseToBase: 1000, createdBy: manager });
  await Promise.all([StockBalance, StockMovement, FoodFulfillment, PurchaseOrder, GoodsReceipt, RestaurantWaste, StockAdjustment, StockTransfer, Payment].map(model => model.createIndexes()));
});

test.after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop();
});

test("procurement receipts convert units, post partially once, and reconcile to weighted inventory value", async () => {
  await opening(ingredient._id, location._id, 4000, 0.02, "opening-rice");
  const po = await procurement.createPurchaseOrder({
    property, restaurant: restaurant._id, currency: "LKR", userId: manager,
    input: { supplier: supplier._id, location: location._id, lines: [{ ingredient: ingredient._id, quantity: 3, unitPrice: 30 }] }
  });
  await procurement.transitionPurchaseOrder({ property, id: po._id, user: { _id: manager, role: "manager" }, action: "submit" });
  await procurement.transitionPurchaseOrder({ property, id: po._id, user: { _id: manager, role: "manager" }, action: "approve" });
  const poLine = po.lines[0]._id;
  const first = await procurement.createReceipt({ property, userId: manager, input: { purchaseOrder: po._id, supplierInvoiceReference: "INV-COST-1", lines: [{ purchaseOrderLine: poLine, acceptedQuantity: 1 }] } });
  await procurement.postReceipt({ property, receiptId: first._id, userId: manager });
  await procurement.postReceipt({ property, receiptId: first._id, userId: manager });
  assert.equal(await StockMovement.countDocuments({ property, sourceType: "GoodsReceipt", sourceId: first._id }), 1);
  assert.equal((await PurchaseOrder.findById(po._id)).status, "PARTIALLY_RECEIVED");
  await assert.rejects(() => procurement.createReceipt({ property, userId: manager, input: { purchaseOrder: po._id, supplierInvoiceReference: "INV-COST-1", lines: [{ purchaseOrderLine: po.lines[0]._id, acceptedQuantity: 0 }] } }), error => error.statusCode === 409 && /already been posted/.test(error.message));
  const second = await procurement.createReceipt({ property, userId: manager, input: { purchaseOrder: po._id, supplierInvoiceReference: "INV-COST-2", lines: [{ purchaseOrderLine: poLine, acceptedQuantity: 2 }] } });
  await procurement.postReceipt({ property, receiptId: second._id, userId: manager });
  assert.equal((await PurchaseOrder.findById(po._id)).status, "RECEIVED");
  const balance = await StockBalance.findOne({ property, ingredient: ingredient._id, location: location._id });
  assert.equal(balance.quantityOnHand, 7000);
  assert.ok(Math.abs(balance.averageUnitCost - 170 / 7000) < 1e-6);
  assert.equal(await StockMovement.countDocuments({ property, sourceType: "GoodsReceipt" }), 2);
});

test("recipe costing and fulfillment consume ingredients idempotently and reject shortages", async () => {
  const category = await RestaurantMenuCategory.create({ property, restaurant: restaurant._id, name: "Mains" });
  const menu = await RestaurantMenuItem.create({ property, restaurant: restaurant._id, category: category._id, name: "Rice Plate", price: 50 });
  const shortageMenu = await RestaurantMenuItem.create({ property, restaurant: restaurant._id, category: category._id, name: "Large Rice Plate", price: 80 });
  const recipe = await recipeService.createRecipe({ property, restaurant: restaurant._id, userId: manager, input: { menuItem: menu._id, yieldPortions: 1, lines: [{ ingredient: ingredient._id, quantity: 500, unit: "g" }] } });
  await recipeService.approveRecipe({ property, recipeId: recipe._id, userId: manager });
  const cost = await recipeService.analyzeRecipe({ property, recipeId: recipe._id, locationId: location._id });
  assert.equal(cost.foodCost, 12.14);
  assert.equal(cost.fullyCosted, true);
  const shortageRecipe = await recipeService.createRecipe({ property, restaurant: restaurant._id, userId: manager, input: { menuItem: shortageMenu._id, yieldPortions: 1, lines: [{ ingredient: ingredient._id, quantity: 10000, unit: "g" }] } });
  await recipeService.approveRecipe({ property, recipeId: shortageRecipe._id, userId: manager });
  const reservation = await RestaurantReservation.create({ property, restaurant: restaurant._id, customerName: "Test Guest", email: "cost-test@example.test", phone: "000", date: "2026-12-21", time: "12:00", guestCount: 2, status: "SEATED" });
  const firstLineId = "rice-round-line";
  const shortageLineId = "shortage-round-line";
  const order = await RestaurantOrder.create({ property, restaurant: restaurant._id, reservation: reservation._id, orderNumber: "COST-ORDER-1", confirmationNumber: reservation.confirmationNumber, customerName: reservation.customerName, createdBy: manager, currency: "LKR", subtotal: 180, total: 180, items: [
    { lineId: firstLineId, menuItem: menu._id, name: menu.name, quantity: 2, unitPrice: 50, lineTotal: 100 },
    { lineId: shortageLineId, menuItem: shortageMenu._id, name: shortageMenu.name, quantity: 1, unitPrice: 80, lineTotal: 80 }
  ] });
  const first = await fulfillmentService.fulfill({ property, orderId: order._id, lineId: firstLineId, preparedQuantity: 1, locationId: location._id, idempotencyKey: "fulfill-rice-1", userId: manager });
  const retry = await fulfillmentService.fulfill({ property, orderId: order._id, lineId: firstLineId, preparedQuantity: 1, locationId: location._id, idempotencyKey: "fulfill-rice-1", userId: manager });
  assert.equal(String(first._id), String(retry._id));
  await assert.rejects(() => fulfillmentService.fulfill({ property, orderId: order._id, lineId: firstLineId, preparedQuantity: 2, locationId: location._id, idempotencyKey: "fulfill-rice-1", userId: manager }), error => error.statusCode === 409);
  const second = await fulfillmentService.fulfill({ property, orderId: order._id, lineId: firstLineId, preparedQuantity: 1, locationId: location._id, idempotencyKey: "fulfill-rice-2", userId: manager });
  assert.equal(second.preparedQuantity, 1);
  await assert.rejects(() => fulfillmentService.fulfill({ property, orderId: order._id, lineId: shortageLineId, preparedQuantity: 1, locationId: location._id, idempotencyKey: "fulfill-shortage", userId: manager }), error => error.statusCode === 409 && /Insufficient stock/.test(error.message));
  const balance = await StockBalance.findOne({ property, ingredient: ingredient._id, location: location._id });
  assert.equal(balance.quantityOnHand, 6000);
  assert.equal(await FoodFulfillment.countDocuments({ property, order: order._id, lineId: firstLineId }), 2);
  assert.equal(await StockMovement.countDocuments({ property, type: "PRODUCTION_CONSUMPTION", sourceType: "FoodFulfillment" }), 2);
});

test("waste, stock adjustments, transfers, and concurrent deductions preserve movement and balance consistency", async () => {
  const available = await StockBalance.findOne({ property, ingredient: ingredient._id, location: location._id });
  const waste = await invoke(costController.createWaste, { propertyId: property, user: { _id: user }, body: { restaurant: restaurant._id, kind: "RAW_INGREDIENT", ingredient: ingredient._id, location: location._id, quantity: 10, reason: "SPOILED" } });
  const wasteRequest = { propertyId: property, user: { _id: manager, role: "manager" }, params: { id: waste._id } };
  await invoke(costController.approveWaste, wasteRequest);
  await invoke(costController.approveWaste, wasteRequest);
  assert.equal(await StockMovement.countDocuments({ property, sourceType: "RestaurantWaste", sourceId: waste._id }), 1);
  const adjustment = await invoke(costController.createAdjustment, { propertyId: property, user: { _id: user }, body: { ingredient: ingredient._id, location: location._id, actualQuantity: available.quantityOnHand - 20, reason: "Cycle count" } });
  await invoke(costController.approveAdjustment, { propertyId: property, user: { _id: manager, role: "manager" }, params: { id: adjustment._id } });
  const transfer = await invoke(costController.createTransfer, { propertyId: property, user: { _id: user }, body: { ingredient: ingredient._id, fromLocation: location._id, toLocation: secondLocation._id, quantity: 100 } });
  await invoke(costController.approveTransfer, { propertyId: property, user: { _id: manager, role: "manager" }, params: { id: transfer._id } });
  await invoke(costController.approveTransfer, { propertyId: property, user: { _id: manager, role: "manager" }, params: { id: transfer._id } });
  assert.equal(await StockMovement.countDocuments({ property, sourceType: "StockTransfer", sourceId: transfer._id }), 2);
  const source = await StockBalance.findOne({ property, ingredient: ingredient._id, location: location._id });
  const destination = await StockBalance.findOne({ property, ingredient: ingredient._id, location: secondLocation._id });
  assert.equal(destination.quantityOnHand, 100);
  assert.equal(source.quantityOnHand, available.quantityOnHand - 120);

  const raceIngredient = await Ingredient.create({ property, code: "RACE", name: "Race Stock", category: "Other ingredients", baseUnit: "each", createdBy: manager });
  await opening(raceIngredient._id, location._id, 1, 2, "race-opening");
  const raced = await Promise.allSettled(["race-out-a", "race-out-b"].map(key => inventory.transact(session => inventory.applyMovement({ property, ingredient: raceIngredient._id, location: location._id, type: "PRODUCTION_CONSUMPTION", direction: "OUT", quantity: 1, unitCost: 0, sourceType: "ConcurrentTest", idempotencyKey: key, performedBy: manager, session }))));
  assert.equal(raced.filter(row => row.status === "fulfilled").length, 1);
  assert.equal((await StockBalance.findOne({ property, ingredient: raceIngredient._id, location: location._id })).quantityOnHand, 0);
  assert.equal(await StockMovement.countDocuments({ property, ingredient: raceIngredient._id, sourceType: "ConcurrentTest" }), 1);
  assert.ok(await StockMovement.countDocuments({ property }) >= 8);
});

test("financial and inventory reconciliation separates collections, folio postings, refunds, and outstanding balances", async () => {
  const now = new Date();
  const orderA = await RestaurantOrder.create({ property, restaurant: restaurant._id, reservation: new mongoose.Types.ObjectId(), orderNumber: "FIN-ORDER-A", confirmationNumber: "FIN-A", customerName: "Finance A", createdBy: manager, currency: "LKR", subtotal: 50, total: 50, items: [{ menuItem: new mongoose.Types.ObjectId(), name: "A", quantity: 1, unitPrice: 50, lineTotal: 50 }] });
  const orderB = await RestaurantOrder.create({ property, restaurant: restaurant._id, reservation: new mongoose.Types.ObjectId(), orderNumber: "FIN-ORDER-B", confirmationNumber: "FIN-B", customerName: "Finance B", createdBy: manager, currency: "LKR", subtotal: 40, total: 40, items: [{ menuItem: new mongoose.Types.ObjectId(), name: "B", quantity: 1, unitPrice: 40, lineTotal: 40 }] });
  const fulfillmentOrder = await RestaurantOrder.findOne({ orderNumber: "COST-ORDER-1" });
  const fulfilledReservation = await RestaurantReservation.findById(fulfillmentOrder.reservation);
  fulfilledReservation.status = "COMPLETED";
  await fulfilledReservation.save();
  const paymentFields = { property, user, purpose: "restaurant_order", restaurant: restaurant._id, currency: "LKR", paymentMethod: "Card", paymentDate: now };
  await Payment.create({ ...paymentFields, paymentReference: "FIN-PAY-A", restaurantOrder: orderA._id, amount: 30, paymentStatus: "partially_refunded", refundAmount: 5 });
  await Payment.create({ ...paymentFields, paymentReference: "FIN-PAY-B", restaurantOrder: orderB._id, amount: 20, paymentStatus: "completed" });
  await Payment.create({ ...paymentFields, paymentReference: "FIN-FOLIO-B", restaurantOrder: orderB._id, amount: 10, paymentStatus: "posted_to_folio", paymentMethod: "Room Folio" });
  await FinancialExpense.create({ property, restaurant: restaurant._id, title: "Dining supplies", category: "Other", department: "Restaurant", sourceClassification: "OPERATING_EXPENSE", quantity: 1, unitCost: 15, amount: 15, currency: "LKR", expenseDate: now, recordedBy: user });

  const reconciliation = await invoke(costController.reconciliation, { propertyId: property, user: { _id: manager }, query: {} });
  assert.equal(reconciliation.reconciled, true);
  assert.equal(reconciliation.inventory.mismatches.length, 0);
  assert.equal(reconciliation.financial.grossCollected, 50);
  assert.equal(reconciliation.financial.refunds, 5);
  assert.equal(reconciliation.financial.netCollected, 45);
  assert.equal(reconciliation.financial.roomFolioPosted, 10);
  assert.equal(reconciliation.financial.outstandingOrderBalances, 215);

  const localTodayParts = new Intl.DateTimeFormat("en", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const today = Object.fromEntries(localTodayParts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  const date = `${today.year}-${today.month}-${today.day}`;
  const dashboard = await invoke(costController.dashboard, { propertyId: property, property: { timezone: "Asia/Colombo", currency: "LKR" }, user: { _id: manager }, query: { startDate: date, endDate: date } });
  assert.equal(dashboard.grossCollectedPayments, 50);
  assert.equal(dashboard.refunds, 5);
  assert.equal(dashboard.collectedPayments, 45);
  assert.equal(dashboard.outstandingBalances, 215);
  assert.equal(dashboard.revenue, 100);
  assert.equal(dashboard.foodCost, 24.28);
  assert.equal(dashboard.grossProfit, 75.72);
  assert.equal(dashboard.operatingExpenses, 15);
  assert.equal(dashboard.operatingProfit, 60.48);
});
