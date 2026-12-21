// backend/controllers/paymentController.js
const mongoose = require("mongoose");
const Payment = require("../models/Payment");
const Booking = require("../models/Booking");
const Reservation = require("../models/Reservation");
const EventBooking = require("../models/EventBooking");
const Invoice = require("../models/Invoice");
const Property = require("../models/Property");
const User = require("../models/User");
const { buildPropertyFilter, getActivePropertyId } = require("../middleware/propertyContext");
const {
  getPayHereConfig,
  formatPayHereAmount,
  buildPayHereCheckout,
  verifyNotificationSignature,
  mapPayHereStatusCode
} = require("../services/payhereService");
const paymentService = require("../services/paymentService");
const { initiateReservationPayment, applyDiningCallback, recordDiningAmountMismatch, canReadReservation } = require("../services/diningPaymentService");
const { refundRestaurantPayment } = require("../services/restaurantRefundService");

function canReadRestaurantOrderPayments(req) {
  return !!req.propertyId &&
    ["admin", "manager", "staff", "finance", "super_admin"].includes(req.user?.role) &&
    (req.user.role !== "admin" || !req.user.departmentAdmin ||
      [...(req.user.adminDepartments || []), ...(req.user.adminPermissions || [])].includes("dining"));
}

function restaurantOrderPaymentFilter(req) {
  const alternatives = [{ purpose: { $ne: "restaurant_order" } }];
  if (canReadRestaurantOrderPayments(req)) {
    alternatives.push({ purpose: "restaurant_order", property: req.propertyId });
  }
  return { $or: alternatives };
}

function canReadPayment(req, payment) {
  if (!["restaurant_order", "restaurant_dining"].includes(payment.purpose)) return true;
  if (!req.propertyId || String(payment.property?._id || payment.property) !== String(req.propertyId)) return false;
  return canReadRestaurantOrderPayments(req) ||
    (payment.purpose === "restaurant_dining" && canReadReservation(req.user, payment.restaurantReservation || {}));
}

/**
 * Helper: Find authoritative business record and calculate amount
 */
const resolveBusinessEntity = async (purpose, targetId, sessionUser) => {
  let record = null;
  let amount = 0;
  let currency = "LKR";
  let title = "Serendib Sanctuary Hospitality Service";
  let propertyId = null;

  switch (purpose) {
    case "room_booking": {
      record = await Booking.findById(targetId)
        .populate("room", "roomNumber roomType basePrice property")
        .populate("reservation");
      if (!record) throw new Error("Room booking not found");
      // Security: verify user authorization
      if (sessionUser.role !== "admin" && sessionUser.role !== "staff" && sessionUser.role !== "finance" && record.user.toString() !== sessionUser.id) {
        const err = new Error("Not authorized to pay for this booking");
        err.statusCode = 403;
        throw err;
      }
      amount = Number(record.totalPrice || 0);
      propertyId = record.property || record.room?.property;
      title = `Serendib Sanctuary Stay — Room ${record.room?.roomNumber || ""} (${record.room?.roomType || "Suite"})`;
      break;
    }

    case "event_booking": {
      record = await EventBooking.findById(targetId).populate("venue", "name property");
      if (!record) throw new Error("Event booking request not found");
      if (sessionUser.role !== "admin" && sessionUser.role !== "staff" && sessionUser.role !== "finance" && record.user && record.user.toString() !== sessionUser.id) {
        const err = new Error("Not authorized to pay for this event booking");
        err.statusCode = 403;
        throw err;
      }
      amount = Number(record.estimatedPrice || 0);
      currency = record.currency || "LKR";
      propertyId = record.property || record.venue?.property;
      title = `Event Booking — ${record.venueName || record.venue?.name || "Sanctuary Venue"} (${record.eventType})`;
      break;
    }

    case "invoice_settlement": {
      record = await Invoice.findById(targetId).populate("guest");
      if (!record) throw new Error("Invoice not found");
      amount = Number(record.balanceDue || record.totalAmount || 0);
      propertyId = record.property;
      title = `Invoice Settlement — #${record.invoiceNumber}`;
      break;
    }

    default:
      throw new Error(`Unsupported payment purpose: ${purpose}`);
  }

  if (amount <= 0) {
    const err = new Error("Payable amount must be greater than zero");
    err.statusCode = 400;
    throw err;
  }

  return { record, amount, currency, title, propertyId };
};

/**
 * 1. INITIATE PAYMENT (POST /api/payments/initiate)
 * Generates secure PayHere checkout parameters and hash on the server.
 */
exports.initiatePayment = async (req, res) => {
  const { purpose = "room_booking", targetId, customAmount, notes } = req.body;

  if (!targetId) {
    return res.status(400).json({ error: "Target record ID is required" });
  }

  try {
    if (purpose === "restaurant_dining") {
      const { reservation, payment } = await initiateReservationPayment({
        targetId, property: req.propertyId, user: req.user, notes
      });
      const title = `Dining at ${reservation.restaurant?.name || "Restaurant"} · ${reservation.confirmationNumber}`;
      const checkout = await buildPayHereCheckout(payment, req.user, title, purpose, targetId);
      for (const key of ["return_url", "cancel_url"]) {
        const url = new URL(checkout.payHereParams[key]);
        url.searchParams.set("propertyId", String(payment.property));
        checkout.payHereParams[key] = url.toString();
      }
      return res.json(checkout);
    }
    const { record, amount: authoritativeAmount, currency, title, propertyId } = await resolveBusinessEntity(
      purpose,
      targetId,
      req.user
    );

    if (purpose === "event_booking" && record.foodPackage) {
      return res.status(400).json({
        error: "New event bookings are paid manually after the final bill is issued"
      });
    }

    // If already paid
    if (purpose === "room_booking" && record.paymentStatus === "paid") {
      return res.status(400).json({ error: "This booking has already been paid for." });
    }

    // Effective payment amount (authoritative)
    const payableAmount = authoritativeAmount;
    const targetPropertyId = propertyId || req.propertyId || (await getActivePropertyId());

    // Check for an existing pending payment for this exact purpose & record
    const query = {
      user: req.user.id,
      purpose,
      paymentStatus: "pending"
    };
    if (purpose === "room_booking") query.booking = targetId;
    if (purpose === "event_booking") query.eventBooking = targetId;
    if (purpose === "invoice_settlement") query.invoice = targetId;

    let payment = await Payment.findOne(query);

    if (!payment) {
      payment = new Payment({
        property: targetPropertyId,
        user: req.user.id,
        purpose,
        amount: payableAmount,
        currency,
        paymentMethod: "PayHere",
        paymentStatus: "pending",
        gateway: "PayHere",
        notes: notes || "",
        ...(purpose === "room_booking" && { booking: targetId, reservation: record.reservation?._id || record.reservation }),
        ...(purpose === "event_booking" && { eventBooking: targetId }),
        ...(purpose === "invoice_settlement" && { invoice: targetId }),
        auditLog: [
          {
            action: "PAYMENT_INITIATED",
            performedBy: req.user.id,
            timestamp: new Date(),
            notes: `Checkout initiated for ${purpose} (${payableAmount} ${currency})`
          }
        ]
      });
      await payment.save();
    } else {
      // Refresh amount in case changed server-side
      payment.amount = payableAmount;
      payment.currency = currency;
      payment.auditLog.push({
        action: "PAYMENT_REINITIATED",
        performedBy: req.user.id,
        timestamp: new Date(),
        notes: `Checkout re-initiated for ${purpose}`
      });
      await payment.save();
    }

    res.status(200).json(await buildPayHereCheckout(payment, req.user, title, purpose, targetId));
  } catch (err) {
    console.error("initiatePayment error:", err);
    res.status(err.statusCode || 500).json({ error: err.message || "Failed to initiate payment" });
  }
};

/**
 * 2. PAYHERE WEBHOOK / NOTIFY_URL (POST /api/payments/payhere/notify)
 * Official server-to-server confirmation from PayHere.
 */
exports.handlePayHereWebhook = async (req, res) => {
  try {
    const {
      merchant_id,
      order_id,
      payment_id,
      payhere_amount,
      payhere_currency,
      status_code,
      md5sig,
      method,
      status_message,
      custom_1,
      custom_2
    } = req.body;

    if (!merchant_id || !order_id || !payhere_amount || !status_code || !md5sig) {
      return res.status(400).send("Missing required PayHere notification parameters");
    }

    // Verify cryptographic signature
    const isValidSignature = verifyNotificationSignature({
      merchantId: merchant_id,
      orderId: order_id,
      payhereAmount: payhere_amount,
      payhereCurrency: payhere_currency,
      statusCode: status_code,
      receivedMd5sig: md5sig
    });

    if (!isValidSignature) {
      console.error(`[PAYHERE] Tampering detected! Invalid MD5 signature for Order ID: ${order_id}`);
      return res.status(400).send("Invalid signature");
    }

    // Find the associated Payment record by unique order_id (paymentReference)
    const payment = await Payment.findOne({ paymentReference: order_id });
    if (!payment) {
      console.warn(`[PAYHERE] Payment reference not found: ${order_id}`);
      return res.status(404).send("Payment reference not found");
    }

    if (["restaurant_order", "restaurant_dining"].includes(payment.purpose)) {
      if (formatPayHereAmount(payment.amount) !== formatPayHereAmount(payhere_amount) ||
          payment.currency !== String(payhere_currency || "").toUpperCase()) {
        await recordDiningAmountMismatch(payment);
        return res.status(400).send("Amount or currency mismatch");
      }
      await applyDiningCallback(payment, { status_code, payment_id, method, status_message });
      return res.status(200).send("OK");
    }

    // Amount & Currency verification against database
    const expectedAmount = formatPayHereAmount(payment.amount);
    const receivedAmount = formatPayHereAmount(payhere_amount);
    if (expectedAmount !== receivedAmount || (payment.currency && payment.currency.toUpperCase() !== payhere_currency.toUpperCase())) {
      console.error(`[PAYHERE] Amount/Currency mismatch! Expected ${expectedAmount} ${payment.currency}, received ${receivedAmount} ${payhere_currency}`);
      payment.paymentStatus = "failed";
      payment.notes = `Amount mismatch: expected ${expectedAmount}, received ${receivedAmount}`;
      payment.auditLog.push({
        action: "PAYMENT_FAILED_AMOUNT_MISMATCH",
        timestamp: new Date(),
        notes: `Gateway reported ${receivedAmount} ${payhere_currency}, database expected ${expectedAmount} ${payment.currency}`
      });
      await payment.save();
      return res.status(400).send("Amount or currency mismatch");
    }

    // Idempotency: If already completed, respond 200 without duplicate action
    if (payment.paymentStatus === "completed") {
      return res.status(200).send("Already confirmed");
    }

    let mappedStatus = mapPayHereStatusCode(status_code);
    if (mappedStatus === "completed" && payment.purpose === "event_booking" && payment.eventBooking) {
      const eventBooking = await EventBooking.findById(payment.eventBooking).select("foodPackage");
      if (eventBooking?.foodPackage) mappedStatus = "cancelled";
    }

    payment.gatewayTransactionId = payment_id || order_id;
    payment.transactionId = payment_id || order_id;
    payment.gatewayStatusCode = Number(status_code);
    payment.gatewayMethod = method || "Card";
    payment.gatewayStatusMessage = status_message || "";
    payment.paymentStatus = mappedStatus;

    if (mappedStatus === "completed") {
      payment.confirmedAt = new Date();
      payment.auditLog.push({
        action: "PAYMENT_CONFIRMED_WEBHOOK",
        timestamp: new Date(),
        notes: `PayHere payment successfully confirmed via webhook. Gateway Ref: ${payment_id}, Method: ${method}`
      });

      // Synchronize related business record atomically
      if (payment.purpose === "room_booking" && payment.booking) {
        const booking = await Booking.findById(payment.booking);
        if (booking) {
          booking.paymentStatus = "paid";
          booking.paymentMethod = "Online";
          await booking.save();

          if (booking.reservation) {
            const reservation = await Reservation.findById(booking.reservation);
            if (reservation) {
              reservation.paymentStatus = "Paid";
              reservation.advancePayment = payment.amount;
              await reservation.save();
            }
          }
        }
      } else if (payment.purpose === "event_booking" && payment.eventBooking) {
        const eventBooking = await EventBooking.findById(payment.eventBooking);
        if (eventBooking) {
          const confirmedPayments = await Payment.find({
            eventBooking: eventBooking._id,
            paymentStatus: "completed"
          }).select("amount");
          eventBooking.paidAmount = confirmedPayments.reduce((sum, confirmed) => sum + (Number(confirmed.amount) || 0), 0);
          const savedTotal = Number(eventBooking.estimatedPrice) || 0;
          eventBooking.paymentStatus = savedTotal > 0 && eventBooking.paidAmount >= savedTotal
            ? "PAID"
            : (eventBooking.paidAmount > 0 ? "PARTIALLY_PAID" : "UNPAID");
          eventBooking.auditLog.push({
            action: "PAYMENT_CONFIRMED",
            timestamp: new Date(),
            notes: `Online deposit of ${payment.amount} LKR received via PayHere (${payment.paymentReference})`
          });
          await eventBooking.save();
        }
      } else if (payment.purpose === "invoice_settlement" && payment.invoice) {
        const invoice = await Invoice.findById(payment.invoice);
        if (invoice) {
          invoice.payments.push({
            paymentDate: new Date(),
            amount: payment.amount,
            paymentMethod: "PayHere Online",
            transactionId: payment_id || order_id,
            notes: `Settled via PayHere. Ref: ${payment.paymentReference}`
          });
          invoice.totalPaid = (invoice.totalPaid || 0) + payment.amount;
          invoice.balanceDue = Math.max(0, (invoice.totalAmount || 0) - invoice.totalPaid);
          invoice.paymentStatus = invoice.balanceDue === 0 ? "Paid" : "Partial";
          await invoice.save();
        }
      }
    } else {
      payment.auditLog.push({
        action: `PAYMENT_${mappedStatus.toUpperCase()}`,
        timestamp: new Date(),
        notes: `PayHere notification arrived with status ${status_code}: ${status_message || mappedStatus}`
      });
    }

    await payment.save();
    return res.status(200).send("OK");
  } catch (err) {
    console.error("handlePayHereWebhook error:", err);
    return res.status(err.statusCode || 500).send(err.statusCode ? err.message : "Internal processing error");
  }
};

/**
 * 3. VERIFY PAYMENT STATUS (GET /api/payments/verify/:reference)
 * Customer return URL & polling verification.
 */
exports.verifyPaymentStatus = async (req, res) => {
  const { reference } = req.params;

  try {
    const payment = await Payment.findOne({ paymentReference: reference })
      .populate("user", "name email phone")
      .populate("property", "name code city address phone email")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType basePrice images" }
      })
      .populate("restaurantReservation")
      .populate("eventBooking")
      .populate("invoice");

    if (!payment || !canReadPayment(req, payment)) {
      return res.status(404).json({ error: "Payment record not found" });
    }

    // Customer can only view their own payment; Staff/Admin can view any
    if (
      req.user.role !== "admin" &&
      req.user.role !== "staff" &&
      req.user.role !== "finance" &&
      req.user.role !== "manager" &&
      req.user.role !== "super_admin" &&
      payment.user._id.toString() !== req.user.id
    ) {
      return res.status(403).json({ error: "Unauthorized access to payment details" });
    }

    res.json(payment);
  } catch (err) {
    res.status(500).json({ error: "Failed to verify payment status" });
  }
};

/**
 * 4. GET MY PAYMENTS (GET /api/payments/my-payments)
 * Customer portal payment history.
 */
exports.getMyPayments = async (req, res) => {
  try {
    const payments = await Payment.find({ user: req.user.id, ...restaurantOrderPaymentFilter(req) })
      .populate("property", "name city")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType" }
      })
      .populate("restaurantReservation", "confirmationNumber date time guestCount diningType")
      .populate("eventBooking", "confirmationNumber eventType date venueName")
      .populate("invoice", "invoiceNumber totalAmount balanceDue")
      .sort({ createdAt: -1 });

    res.json(payments);
  } catch (err) {
    res.status(500).json({ error: "Failed to load customer payment history" });
  }
};

/**
 * 5. GET ALL PAYMENTS (GET /api/payments)
 * Admin & Financial Manager paginated transactions list with search and filters.
 */
exports.getPayments = async (req, res) => {
  try {
    const {
      status,
      purpose,
      startDate,
      endDate,
      search,
      page = 1,
      limit = 20
    } = req.query;

    const filter = buildPropertyFilter(req, { $and: [restaurantOrderPaymentFilter(req)] });

    if (status && status !== "ALL") {
      filter.paymentStatus = status.toLowerCase();
    }
    if (purpose && purpose !== "ALL") {
      filter.purpose = purpose;
    }
    if (req.query.reservation) {
      filter.reservation = req.query.reservation;
    }
    if (req.query.booking) {
      filter.booking = req.query.booking;
    }
    if (startDate || endDate) {
      filter.paymentDate = {};
      if (startDate) filter.paymentDate.$gte = new Date(startDate);
      if (endDate) {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        filter.paymentDate.$lte = e;
      }
    }
    if (search) {
      const searchRegex = new RegExp(search.trim(), "i");
      filter.$or = [
        { paymentReference: searchRegex },
        { gatewayTransactionId: searchRegex },
        { transactionId: searchRegex }
      ];
    }

    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const total = await Payment.countDocuments(filter);

    const payments = await Payment.find(filter)
      .populate("user", "name email phone")
      .populate("property", "name code city")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType" }
      })
      .populate("restaurantReservation", "confirmationNumber date time customerName")
      .populate("eventBooking", "confirmationNumber eventType date venueName customerName")
      .populate("invoice", "invoiceNumber totalAmount balanceDue")
      .populate("refundedBy", "name email")
      .populate("auditLog.performedBy", "name email role")
      .sort({ paymentDate: -1 })
      .skip(skip)
      .limit(Number(limit));

    res.json({
      payments,
      pagination: {
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit)) || 1,
        limit: Number(limit)
      }
    });
  } catch (err) {
    console.error("getPayments error:", err);
    res.status(500).json({ error: "Failed to load payments" });
  }
};

/**
 * 6. GET SINGLE PAYMENT (GET /api/payments/:id)
 */
exports.getPayment = async (req, res) => {
  const { id } = req.params;

  try {
    const payment = await Payment.findById(id)
      .populate("user", "name email phone address")
      .populate("property", "name code city address phone email")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType basePrice amenities" }
      })
      .populate("restaurantReservation")
      .populate("eventBooking")
      .populate("invoice")
      .populate("refundedBy", "name email");

    if (!payment || !canReadPayment(req, payment)) {
      return res.status(404).json({ error: "Payment not found" });
    }

    // Role check: customer can only view own payment
    if (
      req.user.role === "customer" &&
      payment.user._id.toString() !== req.user.id
    ) {
      return res.status(403).json({ error: "Not authorized to access this payment" });
    }

    res.json(payment);
  } catch (err) {
    res.status(500).json({ error: "Failed to load payment" });
  }
};

/**
 * 7. FINANCIAL ANALYTICS & DASHBOARD METRICS (GET /api/payments/financial-analytics)
 * Authoritative financial overview for Admin and Financial Manager.
 */
exports.getFinancialAnalytics = async (req, res) => {
  try {
    const { startDate, endDate, propertyId } = req.query;

    const baseFilter = buildPropertyFilter(req, restaurantOrderPaymentFilter(req));
    if (propertyId && propertyId !== "ALL") {
      baseFilter.property = new mongoose.Types.ObjectId(propertyId);
    }
    if (startDate || endDate) {
      baseFilter.paymentDate = {};
      if (startDate) baseFilter.paymentDate.$gte = new Date(startDate);
      if (endDate) {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        baseFilter.paymentDate.$lte = e;
      }
    }

    // Confirmed Revenue & Volume (Gross Confirmed includes completed, partially_refunded, and refunded)
    const confirmedMatch = {
      ...baseFilter,
      paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
    };
    const confirmedAgg = await Payment.aggregate([
      { $match: confirmedMatch },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: "$amount" },
          count: { $sum: 1 }
        }
      }
    ]);

    const totalConfirmedRevenue = confirmedAgg[0]?.totalRevenue || 0;
    const totalConfirmedCount = confirmedAgg[0]?.count || 0;

    // Status breakdown
    const statusCounts = await Payment.aggregate([
      { $match: baseFilter },
      {
        $group: {
          _id: "$paymentStatus",
          count: { $sum: 1 },
          amount: { $sum: "$amount" }
        }
      }
    ]);

    const statusMap = {};
    statusCounts.forEach((s) => {
      statusMap[s._id] = { count: s.count, amount: s.amount };
    });

    // Refund totals
    const refundMatch = {
      ...baseFilter,
      paymentStatus: { $in: ["partially_refunded", "refunded"] }
    };
    const refundAgg = await Payment.aggregate([
      { $match: refundMatch },
      {
        $group: {
          _id: null,
          totalRefunded: { $sum: "$refundAmount" },
          count: { $sum: 1 }
        }
      }
    ]);
    const totalRefundedAmount = refundAgg[0]?.totalRefunded || 0;
    const totalRefundedCount = refundAgg[0]?.count || 0;

    const netRevenue = Math.max(0, totalConfirmedRevenue - totalRefundedAmount);

    // Revenue by Purpose (Rooms vs Restaurant vs Events vs Invoices)
    const purposeAgg = await Payment.aggregate([
      { $match: confirmedMatch },
      {
        $group: {
          _id: "$purpose",
          revenue: {
            $sum: { $max: [0, { $subtract: ["$amount", { $ifNull: ["$refundAmount", 0] }] }] }
          },
          count: { $sum: 1 }
        }
      }
    ]);

    // Revenue by Property
    const propertyAgg = await Payment.aggregate([
      { $match: confirmedMatch },
      {
        $group: {
          _id: "$property",
          revenue: {
            $sum: { $max: [0, { $subtract: ["$amount", { $ifNull: ["$refundAmount", 0] }] }] }
          },
          count: { $sum: 1 }
        }
      },
      {
        $lookup: {
          from: "properties",
          localField: "_id",
          foreignField: "_id",
          as: "propertyDetails"
        }
      },
      {
        $unwind: { path: "$propertyDetails", preserveNullAndEmptyArrays: true }
      },
      {
        $project: {
          propertyName: { $ifNull: ["$propertyDetails.name", "Default Property"] },
          revenue: 1,
          count: 1
        }
      }
    ]);

    // Revenue over time (Last 30 days or daily grouping)
    const timelineAgg = await Payment.aggregate([
      { $match: confirmedMatch },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$paymentDate" } },
          revenue: {
            $sum: { $max: [0, { $subtract: ["$amount", { $ifNull: ["$refundAmount", 0] }] }] }
          },
          count: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]);

    // Payment Methods breakdown
    const methodAgg = await Payment.aggregate([
      { $match: confirmedMatch },
      {
        $group: {
          _id: { $ifNull: ["$paymentMethod", "$gatewayMethod"] },
          count: { $sum: 1 },
          revenue: {
            $sum: { $max: [0, { $subtract: ["$amount", { $ifNull: ["$refundAmount", 0] }] }] }
          }
        }
      }
    ]);

    let cashCollections = 0;
    let cardCollections = 0;
    let bankTransferCollections = 0;
    let onlineCollections = 0;

    methodAgg.forEach((m) => {
      const name = (m._id || "").toLowerCase();
      if (name.includes("cash")) cashCollections += m.revenue;
      else if (name.includes("card") || name.includes("visa") || name.includes("master")) cardCollections += m.revenue;
      else if (name.includes("bank") || name.includes("transfer") || name.includes("cheque")) bankTransferCollections += m.revenue;
      else onlineCollections += m.revenue;
    });

    // Outstanding balances from active reservations
    const reservationMatch = {
      paymentStatus: { $in: ["Pending", "Partial"] },
      status: { $nin: ["Cancelled", "No-Show"] }
    };
    if (propertyId && propertyId !== "ALL") {
      reservationMatch.property = new mongoose.Types.ObjectId(propertyId);
    }
    const outstandingAgg = await Reservation.aggregate([
      { $match: reservationMatch },
      {
        $group: {
          _id: "$paymentStatus",
          count: { $sum: 1 },
          totalOutstanding: {
            $sum: { $subtract: ["$totalAmount", { $ifNull: ["$advancePayment", 0] }] }
          }
        }
      }
    ]);

    let pendingReservationsCount = 0;
    let partialReservationsCount = 0;
    let totalOutstandingBalance = 0;

    outstandingAgg.forEach((o) => {
      if (o._id === "Pending") pendingReservationsCount += o.count;
      if (o._id === "Partial") partialReservationsCount += o.count;
      totalOutstandingBalance += Math.max(0, o.totalOutstanding || 0);
    });

    res.json({
      summary: {
        totalConfirmedRevenue,
        totalConfirmedCount,
        pendingCount: statusMap.pending?.count || 0,
        pendingAmount: statusMap.pending?.amount || 0,
        failedCount: statusMap.failed?.count || 0,
        cancelledCount: statusMap.cancelled?.count || 0,
        totalRefundedAmount,
        totalRefundedCount,
        netRevenue,
        cashCollections,
        cardCollections,
        bankTransferCollections,
        onlineCollections,
        pendingReservationsCount,
        partialReservationsCount,
        totalOutstandingBalance
      },
      revenueByPurpose: purposeAgg,
      revenueByProperty: propertyAgg,
      timeline: timelineAgg,
      methods: methodAgg
    });
  } catch (err) {
    console.error("getFinancialAnalytics error:", err);
    res.status(500).json({ error: "Failed to generate financial analytics" });
  }
};

/**
 * 8. PROCESS REFUND (POST /api/payments/:id/refund)
 * Role restricted: admin, finance, super_admin.
 */
exports.processRefund = async (req, res) => {
  const { id } = req.params;
  const { amount, reason, reference, idempotencyKey } = req.body;

  try {
    const payment = await Payment.findOne(buildPropertyFilter(req, { _id: id }));
    if (!payment) {
      return res.status(404).json({ error: "Payment not found" });
    }
    if (payment.purpose === "restaurant_order") {
      try {
        const result = await refundRestaurantPayment({ paymentId: id, property: req.propertyId || payment.property, userId: req.user.id, amount, reason, reference, idempotencyKey });
        return res.json({ message: "Restaurant payment refund recorded", ...result });
      } catch (serviceError) {
        if (serviceError.statusCode || serviceError.code === 11000) {
          return res.status(serviceError.statusCode || 409).json({ error: serviceError.message });
        }
        throw serviceError;
      }
    }


    if (payment.paymentStatus !== "completed" && payment.paymentStatus !== "partially_refunded") {
      return res.status(400).json({ error: "Only completed payments can be refunded" });
    }

    const refundValue = Number(amount) || payment.amount;
    if (refundValue <= 0 || refundValue > payment.amount) {
      return res.status(400).json({ error: `Refund amount must be between 1 and ${payment.amount}` });
    }

    const newRefundTotal = (payment.refundAmount || 0) + refundValue;
    if (newRefundTotal > payment.amount) {
      return res.status(400).json({ error: "Total refunded exceeds payment amount" });
    }

    payment.refundAmount = newRefundTotal;
    payment.refundReason = reason || "Staff initiated refund";
    payment.refundDate = new Date();
    payment.refundReference = `REF-${Date.now().toString().slice(-6)}`;
    payment.refundedBy = req.user.id;
    payment.paymentStatus = newRefundTotal === payment.amount ? "refunded" : "partially_refunded";

    payment.auditLog.push({
      action: payment.paymentStatus === "refunded" ? "FULL_REFUND_PROCESSED" : "PARTIAL_REFUND_PROCESSED",
      performedBy: req.user.id,
      timestamp: new Date(),
      notes: `Refund of ${refundValue} ${payment.currency} processed. Reason: ${payment.refundReason}`
    });

    await payment.save();

    // If linked to Booking, update status
    if (payment.booking) {
      const booking = await Booking.findById(payment.booking);
      if (booking) {
        booking.paymentStatus = payment.paymentStatus === "refunded" ? "refunded" : "paid";
        await booking.save();
      }
    }
    if (payment.purpose === "event_booking" && payment.eventBooking) {
      const eventBooking = await EventBooking.findOne({
        _id: payment.eventBooking,
        property: payment.property
      });
      if (eventBooking) {
        const eventPayments = await Payment.find({
          eventBooking: eventBooking._id,
          purpose: "event_booking",
          paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
        }).select("amount refundAmount");
        const netPaid = eventPayments.reduce((sum, item) => (
          sum + Math.max(0, Number(item.amount || 0) - Number(item.refundAmount || 0))
        ), 0);
        eventBooking.paidAmount = netPaid;
        eventBooking.paymentStatus = netPaid >= Number(eventBooking.finalPrice || 0)
          ? "PAID"
          : netPaid > 0
            ? "PARTIALLY_PAID"
            : "REFUNDED";
        eventBooking.auditLog.push({
          action: "EVENT_PAYMENT_REFUNDED",
          performedBy: req.user.id,
          timestamp: new Date(),
          notes: `Refund of ${refundValue} ${payment.currency} recorded (${payment.refundReference})`
        });
        await eventBooking.save();

        const invoice = await Invoice.findOne({ eventBooking: eventBooking._id });
        if (invoice) {
          invoice.totalPaid = netPaid;
          invoice.advancePaid = netPaid;
          invoice.balanceDue = Math.max(0, Number(invoice.totalAmount || 0) - netPaid);
          invoice.paymentStatus = netPaid === 0
            ? "Refunded"
            : netPaid >= Number(invoice.totalAmount || 0)
              ? "Paid"
              : "Partial";
          invoice.status = netPaid === 0 ? "Refunded" : netPaid >= Number(invoice.totalAmount || 0) ? "Paid" : "Issued";
          await invoice.save();
        }
      }
    }

    res.json({
      message: `Refund of ${refundValue} ${payment.currency} processed successfully`,
      payment
    });
  } catch (err) {
    console.error("processRefund error:", err);
    res.status(500).json({ error: "Failed to process refund" });
  }
};

/**
 * 9. SIMULATE SANDBOX PAYMENT (POST /api/payments/simulate-sandbox-confirmation)
 * Development & test helper to test PayHere signature verification and state machine.
 */
exports.simulateSandboxPayment = async (req, res) => {
  const { paymentReference } = req.body;

  if (!paymentReference) {
    return res.status(400).json({ error: "paymentReference is required" });
  }

  const config = getPayHereConfig();
  if (!config.isSandbox && process.env.NODE_ENV === "production") {
    return res.status(403).json({ error: "Simulation only permitted in Sandbox / Dev environment" });
  }

  try {
    const payment = await Payment.findOne({ paymentReference });
    if (!payment) {
      return res.status(404).json({ error: "Payment not found" });
    }
    if (["restaurant_order", "restaurant_dining"].includes(payment.purpose)) {
      return res.status(409).json({ error: "Restaurant order settlements require their dedicated workflow" });
    }


    // Generate real signature as PayHere server would
    const crypto = require("crypto");
    const secretHash = crypto.createHash("md5").update(config.merchantSecret).digest("hex").toUpperCase();
    const formattedAmount = formatPayHereAmount(payment.amount);
    const rawSig = `${config.merchantId}${payment.paymentReference}${formattedAmount}${payment.currency}2${secretHash}`;
    const md5sig = crypto.createHash("md5").update(rawSig).digest("hex").toUpperCase();

    // Dispatch internally through handlePayHereWebhook
    const mockReq = {
      body: {
        merchant_id: config.merchantId,
        order_id: payment.paymentReference,
        payment_id: `SIM-PH-${Date.now()}`,
        payhere_amount: formattedAmount,
        payhere_currency: payment.currency,
        status_code: 2,
        md5sig: md5sig,
        method: "VISA",
        status_message: "Sandbox test payment successfully authorized"
      }
    };

    let responseSent = false;
    const mockRes = {
      status: (code) => ({
        send: (msg) => {
          if (!responseSent) {
            responseSent = true;
            res.status(code).json({ status: code, message: msg, simulated: true });
          }
        }
      })
    };

    await exports.handlePayHereWebhook(mockReq, mockRes);
  } catch (err) {
    console.error("simulateSandboxPayment error:", err);
    res.status(500).json({ error: "Simulation failed: " + err.message });
  }
};

/**
 * 10. CREATE PAYMENT (Unified manual cash/staff entries & client payments)
 */
exports.createPayment = async (req, res) => {
  const {
    reservationId,
    bookingId,
    invoiceId,
    amount,
    paymentMethod,
    transactionId,
    transactionReference,
    notes,
    idempotencyKey,
    paymentDate
  } = req.body;

  if (!reservationId && !bookingId && !invoiceId) {
    return res.status(400).json({ error: "Reservation ID, Booking ID, or Invoice ID is required" });
  }

  if (!amount || !paymentMethod) {
    return res.status(400).json({ error: "Amount and payment method are required" });
  }

  try {
    // Authorization check
    const staffRoles = ["admin", "staff", "finance", "manager", "super_admin"];
    const isStaff = staffRoles.includes(req.user.role);

    if (!isStaff) {
      // Customer can only pay for their own record
      if (bookingId) {
        const booking = await Booking.findById(bookingId).select("user");
        if (!booking || booking.user.toString() !== req.user.id) {
          return res.status(403).json({ error: "Not authorized to create payment for this booking" });
        }
      } else if (reservationId) {
        const resv = await Reservation.findById(reservationId).populate("guest");
        const guestUserId = resv?.guest?.user?.toString();
        const createdById = resv?.createdBy?.toString();
        if (guestUserId !== req.user.id && createdById !== req.user.id) {
          return res.status(403).json({ error: "Not authorized to create payment for this reservation" });
        }
      }
    }

    const result = await paymentService.recordPayment({
      reservationId,
      bookingId,
      invoiceId,
      amount,
      paymentMethod,
      transactionReference: transactionReference || transactionId,
      transactionId,
      notes,
      receivedBy: req.user.id,
      idempotencyKey,
      paymentDate,
      propertyId: req.propertyId
    });

    // Populate response consistently for backward compatibility
    const payment = await Payment.findById(result.payment._id)
      .populate("user", "name email")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType" }
      })
      .populate("reservation")
      .populate("auditLog.performedBy", "name email role");

    res.status(201).json(payment || result.payment);
  } catch (err) {
    console.error("createPayment error:", err);
    res.status(err.statusCode || 500).json({ error: err.message || "Failed to create payment" });
  }
};

/**
 * 11. UPDATE PAYMENT
 */
exports.updatePayment = async (req, res) => {
  const { id } = req.params;
  const updates = req.body;

  try {
    if (["purpose", "restaurantOrder", "previousRestaurantOrder", "restaurant", "folioExpense", "reconciliationRequired", "reconciliationReason"].some(key => Object.hasOwn(updates, key)) ||
        Object.keys(updates).some(key => key.startsWith("$"))) {
      return res.status(400).json({ error: "Payment relationship fields cannot be updated" });
    }
    const payment = await Payment.findOneAndUpdate({ _id: id, purpose: { $nin: ["restaurant_order", "restaurant_dining"] } }, updates, {
      new: true,
      runValidators: true
    })
      .populate("user", "name email")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType" }
      });

    if (!payment) {
      return res.status(404).json({ error: "Payment not found" });
    }

    res.json(payment);
  } catch (err) {
    res.status(500).json({ error: "Failed to update payment" });
  }
};

/**
 * 12. DELETE PAYMENT
 */
exports.deletePayment = async (req, res) => {
  const { id } = req.params;

  try {
    const payment = await Payment.findById(id);

    if (!payment) {
      return res.status(404).json({ error: "Payment not found" });
    }
    if (["restaurant_order", "restaurant_dining"].includes(payment.purpose)) {
      return res.status(409).json({ error: "Restaurant order settlements require their dedicated workflow" });
    }


    if (payment.booking) {
      const booking = await Booking.findById(payment.booking);
      if (booking) {
        booking.paymentStatus = "pending";
        await booking.save();
      }
    }

    await Payment.findByIdAndDelete(id);
    res.json({ message: "Payment deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete payment" });
  }
};

/**
 * 13. GET PAYMENTS BY DATE (Backward compatibility)
 */
exports.getPaymentsByDate = async (req, res) => {
  const { date } = req.query;

  if (!date) {
    return res.status(400).json({ error: "Date is required" });
  }

  try {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(date);
    end.setHours(23, 59, 59, 999);

    const filter = buildPropertyFilter(req, {
      ...restaurantOrderPaymentFilter(req),
      paymentDate: { $gte: start, $lte: end }
    });

    const payments = await Payment.find(filter)
      .populate("user", "name email")
      .populate({
        path: "booking",
        populate: { path: "room", select: "roomNumber roomType" }
      })
      .sort({ paymentDate: -1 });

    res.json(payments);
  } catch (err) {
    res.status(500).json({ error: "Failed to load payment records" });
  }
};
