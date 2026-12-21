// Backward-compatible, non-destructive order/session linkage reconciliation.
// Defaults to a read-only dry run. --apply is deliberately restricted to a
// non-production NODE_ENV and an explicitly supplied isolated database URI.
const mongoose = require("mongoose");
const RestaurantOrder = require("../models/RestaurantOrder");
const RestaurantReservation = require("../models/RestaurantReservation");
const DiningSession = require("../models/DiningSession");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");

async function main() {
  const apply = process.argv.includes("--apply");
  if (!process.env.MONGODB_URI || (apply && !["development", "test"].includes(String(process.env.NODE_ENV).toLowerCase()))) {
    throw new Error("Supply an isolated MONGODB_URI; applying is forbidden when NODE_ENV is production");
  }
  if (apply && !/mongodb(?:\+srv)?:\/\/(?:[^/@]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(process.env.MONGODB_URI)) {
    throw new Error("Applying this migration requires an explicitly isolated local MongoDB URI");
  }
  mongoose.set("autoIndex", false);
  await mongoose.connect(process.env.MONGODB_URI);
  const orderIndexes = await RestaurantOrder.collection.indexes();
  const paymentIndexes = await Payment.collection.indexes();
  const invoiceIndexes = await Invoice.collection.indexes();
  const legacyOrderIndex = orderIndexes.find(index => index.unique && index.key?.reservation === 1 && Object.keys(index.key).length === 1);
  const legacyPaymentIndex = paymentIndexes.find(index => index.unique && index.key?.restaurantOrder === 1 && Object.keys(index.key).length === 1);
  const hasIndex = (indexes, key) => indexes.some(index => JSON.stringify(index.key) === JSON.stringify(key));
  const orderIdempotencyIndex = orderIndexes.find(index => JSON.stringify(index.key) === JSON.stringify({ property: 1, idempotencyKey: 1 }));
  if (orderIdempotencyIndex && (!orderIdempotencyIndex.unique || !orderIdempotencyIndex.partialFilterExpression?.idempotencyKey)) throw new Error(`Existing index ${orderIdempotencyIndex.name} conflicts with the property idempotency constraint; review before applying`);
  const sessionInvoiceIndex = invoiceIndexes.find(index => JSON.stringify(index.key) === JSON.stringify({ property: 1, diningSession: 1 }));
  if (sessionInvoiceIndex && !sessionInvoiceIndex.unique) throw new Error(`Existing index ${sessionInvoiceIndex.name} conflicts with unique session invoice constraint; review before applying`);
  const [duplicateOrderKeys, duplicateSessionInvoices] = await Promise.all([
    RestaurantOrder.aggregate([
      { $match: { idempotencyKey: { $type: "string" } } },
      { $group: { _id: { property: "$property", idempotencyKey: "$idempotencyKey" }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } }, { $limit: 20 }
    ]),
    Invoice.aggregate([
      { $match: { diningSession: { $type: "objectId" } } },
      { $group: { _id: { property: "$property", diningSession: "$diningSession" }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } }, { $limit: 20 }
    ])
  ]);
  const indexPlan = {
    removeLegacyUniqueOrderReservationIndex: legacyOrderIndex?.name || null,
    removeLegacyUniquePaymentOrderIndex: legacyPaymentIndex?.name || null,
    ensureOrderRoundIndex: { property: 1, reservation: 1, createdAt: 1 },
    ensurePaymentHistoryIndex: { property: 1, restaurantOrder: 1, paymentDate: 1 },
    ensureSessionInvoiceUniqueIndex: { property: 1, diningSession: 1 },
    existingDiningSessionInvoiceIndex: sessionInvoiceIndex?.name || null,
    existingOrderRoundIndex: hasIndex(orderIndexes, { property: 1, reservation: 1, createdAt: 1 }),
    existingPaymentHistoryIndex: hasIndex(paymentIndexes, { property: 1, restaurantOrder: 1, paymentDate: 1 }),
    existingOrderIdempotencyIndex: orderIdempotencyIndex?.name || null,
    duplicateOrderIdempotencyKeys: duplicateOrderKeys,
    duplicateDiningSessionInvoices: duplicateSessionInvoices
  };
  if (apply) {
    if (duplicateOrderKeys.length || duplicateSessionInvoices.length) throw new Error("Duplicate order idempotency keys or session invoices must be reviewed before applying indexes");
    // Build the replacement indexes before removing historical uniqueness so a
    // failed create leaves the existing single-round/payment constraint intact.
    if (!hasIndex(orderIndexes, { property: 1, reservation: 1, createdAt: 1 })) await RestaurantOrder.collection.createIndex({ property: 1, reservation: 1, createdAt: 1 }, { name: "property_reservation_createdAt" });
    if (!orderIdempotencyIndex) await RestaurantOrder.collection.createIndex({ property: 1, idempotencyKey: 1 }, { name: "property_idempotencyKey_unique", unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
    if (!hasIndex(paymentIndexes, { property: 1, restaurantOrder: 1, paymentDate: 1 })) await Payment.collection.createIndex({ property: 1, restaurantOrder: 1, paymentDate: 1 }, { name: "property_restaurantOrder_paymentDate" });
    if (!sessionInvoiceIndex) await Invoice.collection.createIndex({ property: 1, diningSession: 1 }, { name: "property_diningSession_unique", unique: true, partialFilterExpression: { diningSession: { $type: "objectId" } } });
    if (legacyOrderIndex) await RestaurantOrder.collection.dropIndex(legacyOrderIndex.name);
    if (legacyPaymentIndex) await Payment.collection.dropIndex(legacyPaymentIndex.name);
  }
  let scanned = 0; let linked = 0; let created = 0; let skipped = 0;
  const cursor = RestaurantOrder.find({ diningSession: { $exists: false } }).cursor();
  for await (const order of cursor) {
    scanned += 1;
    const reservation = await RestaurantReservation.findOne({ _id: order.reservation, property: order.property, restaurant: order.restaurant }).lean();
    if (!reservation?.table || !order.createdBy) { skipped += 1; continue; }
    if (!apply) { linked += 1; continue; }
    await mongoose.connection.transaction(async session => {
      let diningSession = await DiningSession.findOne({ property: order.property, reservation: reservation._id }).session(session);
      if (!diningSession) {
        const cancelled = ["CANCELLED", "NO_SHOW"].includes(reservation.status);
        const completed = reservation.status === "COMPLETED";
        const [createdSession] = await DiningSession.create([{
          property: order.property, restaurant: order.restaurant,
          sessionReference: `DIN-BF-${String(order._id)}`, reservation: reservation._id,
          customer: reservation.user, hotelReservation: reservation.hotelReservation,
          guestType: reservation.guestType, guestName: reservation.customerName, roomNumber: reservation.roomNumber,
          table: reservation.table, guestCount: reservation.guestCount,
          startedAt: reservation.seatedAt || order.createdAt || new Date(), endedAt: completed ? reservation.updatedAt : undefined,
          status: cancelled ? "CANCELLED" : completed ? "COMPLETED" : "ACTIVE",
          createdBy: order.createdBy, auditHistory: [{ action: "LEGACY_ORDER_SESSION_BACKFILL", actor: order.createdBy, details: { orderId: order._id } }]
        }], { session });
        diningSession = createdSession; created += 1;
      }
      await RestaurantOrder.updateOne({ _id: order._id, property: order.property, diningSession: { $exists: false } }, { $set: { diningSession: diningSession._id } }, { session });
      linked += 1;
    });
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", indexes: indexPlan, scanned, linked, created, skipped }));
  await mongoose.disconnect();
}
main().catch(async error => { console.error(error.message); await mongoose.disconnect().catch(() => {}); process.exitCode = 1; });
