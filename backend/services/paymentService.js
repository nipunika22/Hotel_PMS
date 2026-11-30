// backend/services/paymentService.js
const mongoose = require("mongoose");
const Payment = require("../models/Payment");
const Reservation = require("../models/Reservation");
const Booking = require("../models/Booking");
const Invoice = require("../models/Invoice");
const Guest = require("../models/Guest");
const User = require("../models/User");
const EventBooking = require("../models/EventBooking");
const { runWithOptionalTransaction, withRoomLock } = require("../utils/transactionHelper");
const { getActivePropertyId } = require("../middleware/propertyContext");

/**
 * Normalizes payment methods into the supported Payment schema enum:
 * ["Cash", "Card", "Online", "PayHere", "Bank Transfer"]
 */
function normalizePaymentMethod(method) {
  if (!method) return null;
  const cleaned = String(method).trim().toLowerCase();
  if (cleaned.includes("cash")) return "Cash";
  if (cleaned.includes("card") || cleaned.includes("credit") || cleaned.includes("debit") || cleaned.includes("visa") || cleaned.includes("master")) {
    return "Card";
  }
  if (cleaned.includes("bank") || cleaned.includes("transfer") || cleaned.includes("cheque") || cleaned.includes("net banking")) {
    return "Bank Transfer";
  }
  if (cleaned.includes("payhere")) return "PayHere";
  if (cleaned.includes("online") || cleaned.includes("upi")) return "Online";
  return null;
}

/**
 * Calculates current paid amount and outstanding balance for a reservation
 * by querying completed transactions from the canonical Payment ledger.
 */
async function getReservationFinancials(reservationId, session = null) {
  const query = {
    reservation: reservationId,
    paymentStatus: { $in: ["completed", "partially_refunded"] }
  };
  let paymentQuery = Payment.find(query);
  if (session) paymentQuery = paymentQuery.session(session);
  const completedPayments = await paymentQuery.lean();

  const collectedFromPayments = completedPayments.reduce((sum, p) => {
    const net = (p.amount || 0) - (p.refundAmount || 0);
    return sum + Math.max(0, net);
  }, 0);

  return {
    collectedFromPayments,
    completedPayments
  };
}

async function getInvoicePaidAmount(invoice, session = null) {
  const invoiceLinks = [{ invoice: invoice._id }];
  const reservationId = invoice.reservation?._id || invoice.reservation;
  if (reservationId) invoiceLinks.push({ reservation: reservationId });
  let query = Payment.find({
    $or: invoiceLinks,
    paymentStatus: { $in: ["completed", "partially_refunded"] }
  });
  if (session) query = query.session(session);
  const ledgerPayments = await query.lean();

  const ledgerPaid = ledgerPayments.reduce((sum, payment) => {
    return sum + Math.max(0, Number(payment.amount || 0) - Number(payment.refundAmount || 0));
  }, 0);

  const unmatchedEmbeddedPayments = (invoice.payments || []).filter((embeddedPayment) => {
    const embeddedAmount = Number(embeddedPayment.amount || 0);
    const embeddedReference = embeddedPayment.transactionId ? String(embeddedPayment.transactionId) : null;
    const embeddedTime = embeddedPayment.paymentDate ? new Date(embeddedPayment.paymentDate).getTime() : null;

    return !ledgerPayments.some((ledgerPayment) => {
      const ledgerReference = ledgerPayment.transactionId || ledgerPayment.paymentReference;
      if (embeddedReference && ledgerReference && String(ledgerReference) === embeddedReference) return true;
      if (Math.abs(Number(ledgerPayment.amount || 0) - embeddedAmount) > 0.001) return false;
      if (!embeddedTime || !ledgerPayment.paymentDate) return false;
      return Math.abs(new Date(ledgerPayment.paymentDate).getTime() - embeddedTime) < 60000;
    });
  });

  const embeddedPaid = unmatchedEmbeddedPayments.reduce(
    (sum, payment) => sum + Number(payment.amount || 0),
    0
  );

  return Math.max(
    Number(invoice.totalPaid ?? invoice.advancePaid ?? 0),
    ledgerPaid + embeddedPaid
  );
}

async function recordEventPayment({
  eventBookingId,
  amount,
  paymentMethod,
  transactionReference,
  notes,
  receivedBy,
  paymentDate,
  propertyId
}) {
  const paymentAmount = Number(amount);
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    throw Object.assign(new Error("Payment amount must be greater than zero"), { statusCode: 400 });
  }
  const normalizedMethod = normalizePaymentMethod(paymentMethod);
  if (!["Cash", "Card", "Bank Transfer"].includes(normalizedMethod)) {
    throw Object.assign(new Error("Payment method must be Cash, Card, or Bank Transfer"), { statusCode: 400 });
  }
  const parsedPaymentDate = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(parsedPaymentDate.getTime())) {
    throw Object.assign(new Error("Payment date is invalid"), { statusCode: 400 });
  }
  const idempotencyKey = `event-booking-${eventBookingId}-full-payment`;

  return withRoomLock(eventBookingId, () => runWithOptionalTransaction(async (session) => {
    const bookingQuery = EventBooking.findById(eventBookingId);
    if (session) bookingQuery.session(session);
    const booking = await bookingQuery;
    if (!booking || (propertyId && String(booking.property) !== String(propertyId))) {
      throw Object.assign(new Error("Event booking not found"), { statusCode: 404 });
    }

    const existingQuery = Payment.findOne({ idempotencyKey });
    if (session) existingQuery.session(session);
    const existing = await existingQuery;
    if (existing) {
      if (String(existing.eventBooking) !== String(booking._id)) {
        throw Object.assign(new Error("Event payment idempotency conflict"), { statusCode: 409 });
      }
      if (existing.paymentStatus === "completed") {
        return { payment: existing, booking, isIdempotentReplay: true };
      }
      throw Object.assign(new Error("A payment record already exists for this event booking"), { statusCode: 409 });
    }

    if (booking.status !== "COMPLETED" || booking.billingStatus !== "FINALIZED" || !Number.isFinite(booking.finalPrice)) {
      throw Object.assign(new Error("The event bill must be finalized after the event before payment"), { statusCode: 400 });
    }
    if (["CANCELLED", "REJECTED"].includes(booking.status)) {
      throw Object.assign(new Error("Payments cannot be recorded for cancelled or rejected events"), { statusCode: 400 });
    }

    const paymentsQuery = Payment.find({
      eventBooking: booking._id,
      paymentStatus: { $in: ["completed", "partially_refunded"] }
    }).select("amount refundAmount");
    if (session) paymentsQuery.session(session);
    const payments = await paymentsQuery;
    const paidAmount = payments.reduce((sum, payment) => (
      sum + Math.max(0, Number(payment.amount || 0) - Number(payment.refundAmount || 0))
    ), 0);
    const outstandingBalance = Math.max(0, Number(booking.finalPrice) - paidAmount);
    if (outstandingBalance <= 0) {
      throw Object.assign(new Error("This event bill has already been paid"), { statusCode: 409 });
    }
    if (Math.abs(paymentAmount - outstandingBalance) > 0.01) {
      throw Object.assign(new Error(`Full outstanding balance of ${booking.currency || "LKR"} ${outstandingBalance.toLocaleString()} is required`), { statusCode: 400 });
    }

    const payment = new Payment({
      property: booking.property,
      user: booking.user || receivedBy,
      purpose: "event_booking",
      eventBooking: booking._id,
      amount: outstandingBalance,
      currency: booking.currency || "LKR",
      paymentMethod: normalizedMethod,
      paymentStatus: "completed",
      gateway: "none",
      gatewayMethod: normalizedMethod,
      paymentDate: parsedPaymentDate,
      confirmedAt: new Date(),
      transactionId: transactionReference?.trim() || undefined,
      idempotencyKey,
      notes: notes?.trim() || "",
      auditLog: [{
        action: "EVENT_MANUAL_PAYMENT_RECORDED",
        performedBy: receivedBy,
        timestamp: new Date(),
        notes: notes?.trim() || `Full event bill received by ${normalizedMethod}`,
        metadata: { recordedBy: String(receivedBy), amount: outstandingBalance, method: normalizedMethod }
      }]
    });
    await payment.save({ session });

    booking.paidAmount = paidAmount + outstandingBalance;
    booking.paymentStatus = "PAID";
    booking.paymentMethod = normalizedMethod;
    booking.paidAt = parsedPaymentDate;
    booking.auditLog.push({
      action: "EVENT_PAYMENT_RECORDED",
      performedBy: receivedBy,
      timestamp: new Date(),
      notes: `Full payment of ${booking.currency || "LKR"} ${outstandingBalance.toLocaleString()} recorded (${payment.paymentReference})`
    });
    await booking.save({ session });

    return { payment, booking, isIdempotentReplay: false };
  }));
}

/**
 * Unified Payment Recording Operation
 * Atomically records a payment against a reservation/booking/invoice,
 * updates the canonical Payment ledger, and synchronizes all dependent models.
 *
 * @param {Object} params
 * @param {string|ObjectId} [params.reservationId]
 * @param {string|ObjectId} [params.bookingId]
 * @param {string|ObjectId} [params.invoiceId]
 * @param {number} params.amount
 * @param {string} params.paymentMethod
 * @param {string} [params.transactionReference]
 * @param {string} [params.transactionId]
 * @param {string} [params.notes]
 * @param {string|ObjectId} params.receivedBy - Staff user recording the payment
 * @param {string} [params.idempotencyKey]
 * @param {Date} [params.paymentDate]
 * @param {string|ObjectId} [params.propertyId]
 */
async function recordPayment(params) {
  const {
    reservationId,
    bookingId,
    invoiceId,
    amount,
    paymentMethod,
    transactionReference,
    transactionId,
    notes,
    receivedBy,
    idempotencyKey,
    paymentDate,
    propertyId
  } = params;

  const paymentAmount = Number(amount);
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    const error = new Error("Payment amount must be greater than zero");
    error.statusCode = 400;
    throw error;
  }

  const normalizedMethod = normalizePaymentMethod(paymentMethod);
  if (!normalizedMethod) {
    const error = new Error("A valid payment method is required");
    error.statusCode = 400;
    throw error;
  }
  const effectiveRef = transactionReference || transactionId || undefined;

  // Resolve the common lock key so reservation- and invoice-based requests for the
  // same bill are serialized together within this process.
  const linkedReservation = invoiceId && !reservationId ? (await Invoice.findById(invoiceId).select("reservation").lean())?.reservation : null;
  const lockKey = reservationId || linkedReservation || invoiceId || bookingId;

  return await withRoomLock(lockKey, async () => {
    // Idempotency check inside the lock also covers simultaneous retries.
  if (idempotencyKey) {
    const existing = await Payment.findOne({ idempotencyKey, paymentStatus: "completed" })
      .populate("user", "name email")
      .populate("reservation")
      .populate("booking");
    if (existing) {
      const existingInvoiceId = existing.invoice?._id || existing.invoice;
      const existingReservationId = existing.reservation?._id || existing.reservation;
      const existingBookingId = existing.booking?._id || existing.booking;
      if (
        (invoiceId && existingInvoiceId && String(existingInvoiceId) !== String(invoiceId)) ||
        (reservationId && existingReservationId && String(existingReservationId) !== String(reservationId)) ||
        (bookingId && existingBookingId && String(existingBookingId) !== String(bookingId))
      ) {
        const error = new Error("Idempotency key is already used for a different payment");
        error.statusCode = 409;
        throw error;
      }
      return {
        success: true,
        isIdempotentReplay: true,
        payment: existing,
        message: "Payment already processed with this idempotency key"
      };
    }
  }

  return await runWithOptionalTransaction(async (session) => {
    // 1. Resolve Target Reservation, Booking, and Invoice
    let reservation = null;
    let booking = null;
    let invoice = null;

    if (invoiceId) {
      let iq = Invoice.findById(invoiceId);
      if (session) iq = iq.session(session);
      invoice = await iq;
      if (!invoice) {
        const error = new Error("Invoice not found");
        error.statusCode = 404;
        throw error;
      }
    }

    if (reservationId) {
      let q = Reservation.findById(reservationId).populate("guest");
      if (session) q = q.session(session);
      reservation = await q;
    }

    if (!reservation && bookingId) {
      let bq = Booking.findById(bookingId);
      if (session) bq = bq.session(session);
      booking = await bq;

      if (booking?.reservation) {
        let rq = Reservation.findById(booking.reservation).populate("guest");
        if (session) rq = rq.session(session);
        reservation = await rq;
      }
    }

    if (!reservation && invoice) {
      if (invoice?.reservation) {
        let rq = Reservation.findById(invoice.reservation).populate("guest");
        if (session) rq = rq.session(session);
        reservation = await rq;
      }
    }

    if (invoice && reservation && invoice.reservation.toString() !== reservation._id.toString()) {
      const error = new Error("Reservation does not match the invoice");
      error.statusCode = 400;
      throw error;
    }

    // Try to find counterpart Booking if we resolved Reservation first
    if (reservation && !booking) {
      let bq = Booking.findOne({ reservation: reservation._id });
      if (session) bq = bq.session(session);
      booking = await bq;
    }

    // Try to find counterpart Invoice if we resolved Reservation first
    if (reservation && !invoice) {
      let iq = Invoice.findOne({ reservation: reservation._id, status: { $ne: "Cancelled" } });
      if (session) iq = iq.session(session);
      invoice = await iq;
    }

    if (!reservation && !booking && !invoice) {
      const error = new Error("No valid reservation, booking, or invoice found to apply payment");
      error.statusCode = 404;
      throw error;
    }

    // 2. Prevent accidental duplicate rapid-fire submissions (within 3 seconds)
    if (reservation && !idempotencyKey) {
      const recentDuplicate = await Payment.findOne({
        reservation: reservation._id,
        amount: paymentAmount,
        paymentMethod: normalizedMethod,
        paymentStatus: "completed",
        createdAt: { $gte: new Date(Date.now() - 3000) }
      });
      if (recentDuplicate) {
        return {
          success: true,
          isDuplicateSuppressed: true,
          payment: recentDuplicate,
          message: "Duplicate payment submission suppressed"
        };
      }
    }

    // 3. Compute Authoritative Total and Outstanding Balance
    if (invoice && (
      invoice.status === "Cancelled" ||
      invoice.paymentStatus === "Refunded"
    )) {
      const error = new Error("Payments cannot be recorded for a cancelled or refunded invoice");
      error.statusCode = 400;
      throw error;
    }

    const totalAmount = Number(invoice?.totalAmount ?? reservation?.totalAmount ?? booking?.totalPrice ?? 0);

    let currentPaid = 0;
    if (invoice) {
      currentPaid = await getInvoicePaidAmount(invoice, session);
    } else if (reservation) {
      const fin = await getReservationFinancials(reservation._id, session);
      currentPaid = fin.collectedFromPayments;
      // Handle legacy records where advancePayment was set before Payment docs were recorded
      if (currentPaid === 0 && Number(reservation.advancePayment) > 0) {
        currentPaid = Number(reservation.advancePayment);
      }
    }

    const outstandingBalance = Math.max(0, totalAmount - currentPaid);

    if (outstandingBalance <= 0) {
      const error = new Error("This reservation is already fully paid (outstanding balance is 0)");
      error.statusCode = 400;
      throw error;
    }

    if (paymentAmount > outstandingBalance) {
      const error = new Error(
        `Payment amount (LKR ${paymentAmount.toLocaleString()}) exceeds the outstanding balance of LKR ${outstandingBalance.toLocaleString()}`
      );
      error.statusCode = 400;
      throw error;
    }

    // 4. Resolve Target User and Property
    let targetProperty =
      propertyId ||
      reservation?.property ||
      booking?.property ||
      invoice?.property;

    if (!targetProperty) {
      targetProperty = await getActivePropertyId();
    }

    let userDocId = booking?.user || null;
    if (!userDocId && reservation?.guest) {
      const guestObj = reservation.guest;
      userDocId = guestObj.user || null;
    }
    if (!userDocId && reservation?.createdBy) {
      userDocId = reservation.createdBy;
    }
    if (!userDocId && receivedBy) {
      userDocId = receivedBy;
    }

    // 5. Create Canonical Payment Document
    const payment = new Payment({
      property: targetProperty,
      user: userDocId,
      purpose: invoice ? "invoice_settlement" : "room_booking",
      amount: paymentAmount,
      currency: "LKR",
      paymentMethod: normalizedMethod,
      paymentStatus: "completed",
      confirmedAt: new Date(),
      paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
      transactionId: effectiveRef,
      gateway: "none",
      gatewayMethod: normalizedMethod,
      idempotencyKey: idempotencyKey || undefined,
      notes: notes || "",
      reservation: reservation?._id || undefined,
      booking: booking?._id || undefined,
      invoice: invoice?._id || undefined,
      auditLog: [
        {
          action: "MANUAL_PAYMENT_RECORDED",
          performedBy: receivedBy,
          timestamp: new Date(),
          notes: notes || `Recorded ${normalizedMethod} payment of LKR ${paymentAmount.toLocaleString()}`,
          metadata: {
            amount: paymentAmount,
            method: normalizedMethod,
            reference: effectiveRef,
            receivedBy: receivedBy ? String(receivedBy) : null
          }
        }
      ]
    });

    await payment.save({ session });

    // 6. Compute New Statuses
    const newPaidAmount = currentPaid + paymentAmount;
    const newBalanceDue = Math.max(0, totalAmount - newPaidAmount);

    const isFullySettled = newBalanceDue <= 0;
    const reservationPaymentStatus = isFullySettled ? "Paid" : "Partial";
    const bookingPaymentStatus = isFullySettled ? "paid" : "pending";
    const invoicePaymentStatus = isFullySettled ? "Paid" : "Partial";

    // 7. Update Reservation
    if (reservation) {
      reservation.advancePayment = newPaidAmount;
      reservation.paymentStatus = reservationPaymentStatus;
      if (!reservation.paymentMethod || reservation.paymentMethod === "Unspecified") {
        reservation.paymentMethod = normalizedMethod;
      }
      await reservation.save({ session });
    }

    // 8. Update Booking
    if (booking) {
      booking.paymentStatus = bookingPaymentStatus;
      if (!booking.paymentMethod || booking.paymentMethod === "Cash") {
        booking.paymentMethod = normalizedMethod;
      }
      await booking.save({ session });
    }

    // 9. Update Invoice (if exists)
    if (invoice) {
      invoice.payments.push({
        paymentDate: payment.paymentDate,
        amount: paymentAmount,
        paymentMethod: normalizedMethod,
        transactionId: effectiveRef || payment.paymentReference,
        notes: notes || ""
      });
      invoice.totalPaid = newPaidAmount;
      invoice.balanceDue = newBalanceDue;
      invoice.paymentStatus = invoicePaymentStatus;
      await invoice.save({ session });
    }

    // Populate payment response
    const populatedPayment = await Payment.findById(payment._id)
      .populate("user", "name email phone")
      .populate("property", "name code")
      .populate({
        path: "reservation",
        select: "reservationNumber status paymentStatus totalAmount advancePayment paymentMethod"
      })
      .populate({
        path: "booking",
        select: "bookingStatus paymentStatus paymentMethod totalPrice"
      })
      .populate({
        path: "auditLog.performedBy",
        select: "name email role"
      });

    return {
      success: true,
      payment: populatedPayment || payment,
      paidAmount: newPaidAmount,
      balanceDue: newBalanceDue,
      paymentStatus: reservationPaymentStatus,
      isFullySettled
    };
  });
  });
}

/**
 * Retrieve verified payment history for a given reservation
 */
async function getReservationPayments(reservationId) {
  return await Payment.find({
    reservation: reservationId
  })
    .populate("user", "name email")
    .populate("auditLog.performedBy", "name email role")
    .sort({ paymentDate: -1, createdAt: -1 });
}

module.exports = {
  normalizePaymentMethod,
  getReservationFinancials,
  getInvoicePaidAmount,
  recordPayment,
  recordEventPayment,
  getReservationPayments
};
