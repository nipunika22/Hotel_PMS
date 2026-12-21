const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const Restaurant = require("../models/Restaurant");
const RestaurantTable = require("../models/RestaurantTable");
const RestaurantReservation = require("../models/RestaurantReservation");
const RestaurantOrder = require("../models/RestaurantOrder");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const DiningSession = require("../models/DiningSession");

const DB_NAME = "dining_migration_rehearsal_test";
const SCRIPTS = ["scripts/backfillDiningSessions.js", "scripts/reconcileDiningReservationSchedules.js"];
let replSet;
let uri;
let property;
let user;
let restaurant;
let table;
let reservation;
let order;
let invoice;

function runMigration(script, apply = false) {
  const result = spawnSync(process.execPath, [script, ...(apply ? ["--apply"] : [])], {
    cwd: process.cwd(), encoding: "utf8", timeout: 30000,
    env: { ...process.env, NODE_ENV: "test", MONGODB_URI: uri }
  });
  return { ...result, output: `${result.stdout || ""}${result.stderr || ""}` };
}

function parseSummary(result) {
  const line = result.output.split(/\r?\n/).find(row => row.trim().startsWith("{"));
  assert.ok(line, result.output);
  return JSON.parse(line);
}

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  uri = replSet.getUri(DB_NAME);
  const parsed = new URL(uri);
  assert.match(parsed.hostname, /^(127\.0\.0\.1|localhost|\[::1\])$/);
  assert.equal(parsed.pathname.slice(1), DB_NAME);
  await mongoose.connect(uri, { dbName: DB_NAME, autoIndex: false });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(hello.setName && hello.isWritablePrimary);

  property = new mongoose.Types.ObjectId();
  user = new mongoose.Types.ObjectId();
  restaurant = await Restaurant.create({ property, name: "Legacy Dining", slug: "legacy-dining", cuisine: "Test", location: "Test", openingHours: "Daily", reservationDurationMinutes: 120, reservationTurnaroundMinutes: 20 });
  table = await RestaurantTable.create({ property, restaurant: restaurant._id, tableNumber: "L1", capacity: 4 });
  reservation = await RestaurantReservation.create({ property, restaurant: restaurant._id, table: table._id, customerName: "Legacy Guest", email: "legacy@example.test", phone: "000", date: "2026-12-21", time: "19:00", guestCount: 2, status: "COMPLETED" });
  order = await RestaurantOrder.create({
    property, restaurant: restaurant._id, reservation: reservation._id, orderNumber: "LEGACY-ORDER-1",
    confirmationNumber: reservation.confirmationNumber, customerName: reservation.customerName, createdBy: user,
    currency: "LKR", subtotal: 50, total: 50, idempotencyKey: "legacy-duplicate-key",
    items: [{ menuItem: new mongoose.Types.ObjectId(), name: "Legacy meal", quantity: 1, unitPrice: 50, lineTotal: 50 }]
  });
  invoice = await Invoice.create({ property, invoiceNumber: "LEGACY-INV-1", diningSession: new mongoose.Types.ObjectId(), roomCharges: 0, subtotal: 50, totalAmount: 50, balanceDue: 0, generatedBy: user });
  const payment = await Payment.create({ property, user, purpose: "restaurant_order", restaurantOrder: order._id, amount: 50, currency: "LKR", paymentStatus: "completed", paymentReference: "LEGACY-PAYMENT-1" });
  assert.equal(String(payment.restaurantOrder), String(order._id));
  await RestaurantOrder.collection.createIndex({ reservation: 1 }, { unique: true, name: "legacy_single_order_per_reservation" });
  await Payment.collection.createIndex({ restaurantOrder: 1 }, { unique: true, name: "legacy_single_payment_per_order" });

  // Seed duplicate migration keys without the not-yet-installed replacement indexes.
  const otherReservation = await RestaurantReservation.create({ property, restaurant: restaurant._id, table: table._id, customerName: "Duplicate Guest", email: "duplicate@example.test", phone: "000", date: "2026-12-21", time: "20:00", durationMinutes: 90, turnaroundMinutes: 15, startsAt: new Date("2026-12-21T14:30:00Z"), endsAt: new Date("2026-12-21T16:00:00Z"), schedulingTimezone: "Asia/Colombo", guestCount: 1, status: "COMPLETED" });
  await RestaurantOrder.collection.insertOne({
    property, restaurant: restaurant._id, reservation: otherReservation._id,
    orderNumber: "LEGACY-ORDER-DUP", confirmationNumber: otherReservation.confirmationNumber,
    customerName: otherReservation.customerName, createdBy: user, idempotencyKey: "legacy-duplicate-key",
    currency: "LKR", subtotal: 10, total: 10,
    items: [{ menuItem: new mongoose.Types.ObjectId(), name: "Duplicate legacy meal", quantity: 1, unitPrice: 10, lineTotal: 10 }],
    createdAt: new Date(), updatedAt: new Date()
  });
  const duplicateInvoiceSession = new mongoose.Types.ObjectId();
  await Invoice.create([
    { property, invoiceNumber: "LEGACY-DUP-INV-1", diningSession: duplicateInvoiceSession, roomCharges: 0, subtotal: 10, totalAmount: 10, balanceDue: 0, generatedBy: user },
    { property, invoiceNumber: "LEGACY-DUP-INV-2", diningSession: duplicateInvoiceSession, roomCharges: 0, subtotal: 10, totalAmount: 10, balanceDue: 0, generatedBy: user }
  ]);
});

test.after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop();
});

test("migration dry runs detect duplicates; isolated apply is repeatable and preserves legacy records", async () => {
  for (const script of SCRIPTS) {
    assert.ok(script.endsWith(".js"));
  }
  const scheduleDryRun = runMigration(SCRIPTS[1]);
  assert.equal(scheduleDryRun.status, 0, scheduleDryRun.output);
  assert.deepEqual(parseSummary(scheduleDryRun), { mode: "dry-run", scanned: 1, ambiguous: 0, updated: 0 });

  const backfillDryRun = runMigration(SCRIPTS[0]);
  assert.equal(backfillDryRun.status, 0, backfillDryRun.output);
  const drySummary = parseSummary(backfillDryRun);
  assert.equal(drySummary.mode, "dry-run");
  assert.equal(drySummary.scanned, 2);
  assert.equal(drySummary.created, 0);
  assert.equal(drySummary.indexes.duplicateOrderIdempotencyKeys.length, 1);
  assert.equal(drySummary.indexes.duplicateDiningSessionInvoices.length, 1);
  assert.equal(await DiningSession.countDocuments({ property }), 0);
  assert.equal((await RestaurantOrder.findById(order._id)).diningSession, undefined);
  assert.equal(await Payment.countDocuments({ property, restaurantOrder: order._id }), 1);
  assert.equal(await Invoice.countDocuments({ property }), 3);
  assert.equal(await RestaurantOrder.collection.indexExists("property_reservation_createdAt"), false, "dry run must not create replacement indexes");
  assert.equal(await Payment.collection.indexExists("property_restaurantOrder_paymentDate"), false, "dry run must not create replacement indexes");

  const unsafeApply = runMigration(SCRIPTS[0], true);
  assert.notEqual(unsafeApply.status, 0);
  assert.match(unsafeApply.output, /Duplicate order idempotency keys or session invoices/);
  assert.equal(await RestaurantOrder.collection.indexExists("legacy_single_order_per_reservation"), true);
  assert.equal(await Payment.collection.indexExists("legacy_single_payment_per_order"), true);

  await RestaurantOrder.collection.deleteOne({ orderNumber: "LEGACY-ORDER-DUP" });
  await Invoice.deleteOne({ invoiceNumber: "LEGACY-DUP-INV-2" });

  // Simulate an interrupted run after replacement indexes were built but before
  // legacy unique indexes were dropped. Re-running --apply must finish safely.
  await RestaurantOrder.collection.createIndex({ property: 1, reservation: 1, createdAt: 1 }, { name: "property_reservation_createdAt" });
  await RestaurantOrder.collection.createIndex({ property: 1, idempotencyKey: 1 }, { name: "property_idempotencyKey_unique", unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
  await Payment.collection.createIndex({ property: 1, restaurantOrder: 1, paymentDate: 1 }, { name: "property_restaurantOrder_paymentDate" });
  await Invoice.collection.createIndex({ property: 1, diningSession: 1 }, { name: "property_diningSession_unique", unique: true, partialFilterExpression: { diningSession: { $type: "objectId" } } });

  const scheduleApply = runMigration(SCRIPTS[1], true);
  assert.equal(scheduleApply.status, 0, scheduleApply.output);
  assert.deepEqual(parseSummary(scheduleApply), { mode: "apply", scanned: 1, ambiguous: 0, updated: 1 });
  const scheduled = await RestaurantReservation.findById(reservation._id);
  assert.equal(scheduled.durationMinutes, 120);
  assert.equal(scheduled.turnaroundMinutes, 20);
  assert.equal(scheduled.schedulingTimezone, "Asia/Colombo");
  assert.equal(scheduled.endsAt.getTime() - scheduled.startsAt.getTime(), 120 * 60000);

  const backfillApply = runMigration(SCRIPTS[0], true);
  assert.equal(backfillApply.status, 0, backfillApply.output);
  const applied = parseSummary(backfillApply);
  assert.equal(applied.mode, "apply");
  assert.equal(applied.scanned, 1);
  assert.equal(applied.created, 1);
  assert.equal(applied.linked, 1);
  assert.equal(await RestaurantOrder.collection.indexExists("legacy_single_order_per_reservation"), false);
  assert.equal(await Payment.collection.indexExists("legacy_single_payment_per_order"), false);
  assert.equal(await RestaurantOrder.collection.indexExists("property_idempotencyKey_unique"), true);
  assert.equal(await RestaurantOrder.collection.indexExists("property_reservation_createdAt"), true);
  assert.equal(await Payment.collection.indexExists("property_restaurantOrder_paymentDate"), true);
  assert.equal(await Invoice.collection.indexExists("property_diningSession_unique"), true);

  const savedOrder = await RestaurantOrder.findById(order._id);
  const session = await DiningSession.findById(savedOrder.diningSession);
  assert.ok(session);
  assert.equal(String(session.reservation), String(reservation._id));
  assert.equal(session.status, "COMPLETED");
  assert.equal(await Payment.countDocuments({ property, restaurantOrder: order._id }), 1);
  assert.equal((await Payment.findOne({ property, restaurantOrder: order._id })).amount, 50);
  assert.equal((await Invoice.findById(invoice._id)).totalAmount, 50);

  const repeatSchedule = runMigration(SCRIPTS[1], true);
  assert.equal(repeatSchedule.status, 0, repeatSchedule.output);
  assert.deepEqual(parseSummary(repeatSchedule), { mode: "apply", scanned: 0, ambiguous: 0, updated: 0 });
  const repeatBackfill = runMigration(SCRIPTS[0], true);
  assert.equal(repeatBackfill.status, 0, repeatBackfill.output);
  assert.equal(parseSummary(repeatBackfill).created, 0);
  assert.equal(await DiningSession.countDocuments({ property }), 1);
});
