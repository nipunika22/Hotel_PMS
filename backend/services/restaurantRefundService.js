const mongoose = require("mongoose");
const Payment = require("../models/Payment");
const RestaurantOrder = require("../models/RestaurantOrder");
const DiningSession = require("../models/DiningSession");
const Invoice = require("../models/Invoice");
const { cents, orderBalances } = require("./restaurantBilling");
const { fingerprint } = require("./idempotency");

function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}

async function refundRestaurantPayment({ paymentId, property, userId, amount, reason, reference, idempotencyKey }) {
  if (!mongoose.isObjectIdOrHexString(String(paymentId))) fail(400, "Invalid payment ID");
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 120) fail(400, "A refund idempotency key is required");
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 500) fail(400, "A refund reason of 1 to 500 characters is required");
  return mongoose.connection.transaction(async session => {
    const scope = property ? { property } : {};
    const original = await Payment.findOne({ ...scope, _id: paymentId, purpose: "restaurant_order" }).session(session);
    if (!original) fail(404, "Restaurant payment not found");
    const targetOrderId = original.restaurantOrder || original.previousRestaurantOrder;
    const order = targetOrderId ? await RestaurantOrder.findOne({ ...scope, _id: targetOrderId }).session(session) : null;
    if (!order) fail(404, "Payment order not found");
    if (order.diningSession) await DiningSession.updateOne({ ...scope, _id: order.diningSession }, { $inc: { __v: 1 } }, { session });
    const payment = await Payment.findOneAndUpdate({ ...scope, _id: original._id }, { $inc: { __v: 1 } }, { new: true, session });
    const previousRefund = (payment.refundHistory || []).find(row => row.idempotencyKey === idempotencyKey);
    if (previousRefund) {
      const requestFingerprint = fingerprint({ amountCents: amount === undefined ? "remaining" : cents(amount), reason: reason.trim(), reference: typeof reference === "string" ? reference.trim() : "" });
      const referenceChanged = typeof reference === "string" && reference.trim() && previousRefund.reference !== reference.trim();
      if ((previousRefund.requestFingerprint && previousRefund.requestFingerprint !== requestFingerprint) || (!previousRefund.requestFingerprint && (previousRefund.reason !== reason.trim() || referenceChanged || (amount !== undefined && cents(previousRefund.amount) !== cents(amount))))) fail(409, "Refund idempotency key was reused with different refund details");
      return { payment, replayed: true };
    }
    if (!["completed", "partially_refunded"].includes(payment.paymentStatus)) fail(409, "Only completed restaurant payments can be refunded");
    if (payment.paymentMethod === "Room Folio") fail(409, "Reverse the linked hotel folio charge through the hotel folio workflow before changing dining settlement");
    const refundCents = amount === undefined ? cents(payment.amount) - cents(payment.refundAmount) : cents(amount);
    if (refundCents <= 0 || refundCents > cents(payment.amount) - cents(payment.refundAmount)) fail(409, "Refund amount exceeds the remaining refundable payment balance");
    const proof = typeof reference === "string" ? reference.trim() : "";
    if (["Card", "PayHere"].includes(payment.paymentMethod) && !proof) fail(400, "Provide the external refund confirmation reference");
    const refundReference = proof || `DIN-REF-${Date.now()}-${String(payment._id).slice(-6)}`;
    const now = new Date();
    payment.refundAmount = Number(((cents(payment.refundAmount) + refundCents) / 100).toFixed(2));
    payment.refundReason = reason.trim();
    payment.refundDate = now;
    payment.refundReference = refundReference;
    payment.refundedBy = userId;
    payment.paymentStatus = cents(payment.refundAmount) >= cents(payment.amount) ? "refunded" : "partially_refunded";
    payment.refundHistory.push({ amount: refundCents / 100, reason: reason.trim(), reference: refundReference, idempotencyKey, requestFingerprint: fingerprint({ amountCents: amount === undefined ? "remaining" : cents(amount), reason: reason.trim(), reference: proof }), refundedBy: userId, refundedAt: now });
    payment.auditLog.push({ action: "DINING_PAYMENT_REFUND_RECORDED", performedBy: userId, timestamp: now, notes: reason.trim(), metadata: { amount: refundCents / 100, reference: refundReference } });
    await payment.save({ session });

    const relatedOrders = order.diningSession
      ? await RestaurantOrder.find({ ...scope, diningSession: order.diningSession }).sort({ createdAt: 1, _id: 1 }).session(session).lean()
      : [order.toObject()];
    const relatedPayments = await Payment.find({ ...scope, purpose: "restaurant_order", restaurantOrder: { $in: relatedOrders.map(row => row._id) } }).session(session).lean();
    const balances = orderBalances(relatedOrders, relatedPayments);
    const invoice = order.diningSession ? await Invoice.findOne({ ...scope, diningSession: order.diningSession }).session(session) : null;
    if (invoice) {
      const paid = balances.reduce((sum, row) => sum + row.amountPaid, 0) / 100;
      invoice.totalPaid = paid;
      invoice.advancePaid = paid;
      invoice.balanceDue = Math.max(0, invoice.totalAmount - paid);
      invoice.paymentStatus = invoice.balanceDue === 0 ? "Paid" : paid > 0 ? "Partial" : "Unpaid";
      invoice.status = invoice.balanceDue === 0 ? "Paid" : "Issued";
      invoice.payments.push({ paymentDate: now, amount: -(refundCents / 100), paymentMethod: "Refund", transactionId: refundReference, notes: reason.trim() });
      await invoice.save({ session });
    }
    if (order.diningSession) {
      const diningSession = await DiningSession.findOne({ ...scope, _id: order.diningSession }).session(session);
      const fullySettled = balances.every(row => row.balanceDue === 0);
      if (diningSession && !fullySettled && ["SETTLED", "AWAITING_BILL"].includes(diningSession.status)) {
        diningSession.status = "AWAITING_PAYMENT";
        diningSession.auditHistory.push({ action: "SESSION_BALANCE_REOPENED_BY_REFUND", actor: userId, details: { paymentReference: payment.paymentReference, refundReference } });
        await diningSession.save({ session });
      }
    }
    return { payment, refund: { amount: refundCents / 100, reference: refundReference, reason: reason.trim() } };
  });
}

module.exports = { refundRestaurantPayment };
