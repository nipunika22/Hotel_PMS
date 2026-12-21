const crypto = require("node:crypto");
const mongoose = require("mongoose");
const DiningSession = require("../models/DiningSession");
const Restaurant = require("../models/Restaurant");
const RestaurantTable = require("../models/RestaurantTable");
const RestaurantOrder = require("../models/RestaurantOrder");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const RestaurantReservation = require("../models/RestaurantReservation");
const { intervalsOverlap } = require("./reservationScheduling");
const { orderBalances, rawAllocations } = require("./restaurantBilling");

const allowedTransitions = { OPEN: ["ACTIVE"], ACTIVE: ["AWAITING_BILL"], AWAITING_BILL: ["ACTIVE", "AWAITING_PAYMENT"], AWAITING_PAYMENT: ["ACTIVE"] };

async function listSessions({ property, restaurant, status }) {
  const query = { property, restaurant, ...(status ? {} : { status: { $ne: "CANCELLED" } }) };
  if (status) query.status = status;
  const sessions = await DiningSession.find(query).sort({ startedAt: -1 }).limit(300).populate("table", "tableNumber capacity location status").populate("waiter", "name").lean();
  if (!sessions.length) return sessions;
  const reservationIds = sessions.map(row => row.reservation).filter(Boolean);
  const orders = reservationIds.length ? await RestaurantOrder.find({ property, restaurant, reservation: { $in: reservationIds } }).sort({ createdAt: 1, _id: 1 }).lean() : [];
  const orderIds = orders.map(order => order._id);
  const payments = orderIds.length ? await Payment.find({ property, restaurantOrder: { $in: orderIds }, purpose: "restaurant_order" }).lean() : [];
  const bySession = new Map();
  for (const session of sessions) {
    const sessionOrders = orders.filter(order => String(order.diningSession || "") === String(session._id) || String(order.reservation) === String(session.reservation || ""));
    const sessionOrderIds = new Set(sessionOrders.map(order => String(order._id)));
    const sessionPayments = payments.filter(payment => sessionOrderIds.has(String(payment.restaurantOrder)));
    const balances = orderBalances(sessionOrders, sessionPayments);
    const byCurrency = {};
    for (const row of balances) {
      const key = row.order.currency;
      const total = byCurrency[key] || { total: 0, amountPaid: 0, balanceDue: 0 };
      total.total += row.total / 100;
      total.amountPaid += row.amountPaid / 100;
      total.balanceDue += row.balanceDue / 100;
      byCurrency[key] = total;
    }
    const gatewayAttempts = sessionPayments.filter(payment => payment.paymentMethod === "PayHere" && ["pending", "processing", "failed", "cancelled"].includes(payment.paymentStatus));
    bySession.set(String(session._id), {
      orders: sessionOrders.length, billByCurrency: byCurrency, gatewayAttempts,
      paymentHistory: sessionPayments.map(payment => ({ _id: payment._id, paymentReference: payment.paymentReference, paymentMethod: payment.paymentMethod, paymentStatus: payment.paymentStatus, amount: payment.amount, currency: payment.currency, paymentDate: payment.paymentDate, refundAmount: payment.refundAmount || 0 }))
    });
  }
  const results = sessions.map(row => ({ ...row, ...(bySession.get(String(row._id)) || { orders: 0, billByCurrency: {} }) }));
  return status ? results : results.filter(row => row.status !== "COMPLETED" || Object.values(row.billByCurrency).some(bill => bill.balanceDue > 0));
}

async function getSession({ property, restaurant, sessionId }) {
  const session = await DiningSession.findOne({ _id: sessionId, property, restaurant }).populate("table", "tableNumber capacity location status").populate("waiter", "name").lean();
  if (!session) return null;
  const orders = session.reservation ? await RestaurantOrder.find({ property, restaurant, reservation: session.reservation }).sort({ createdAt: 1 }).lean() : [];
  const payments = orders.length ? await Payment.find({ property, restaurantOrder: { $in: orders.map(order => order._id) }, purpose: "restaurant_order" }).select("restaurantOrder paymentStatus paymentMethod amount currency paymentDate").lean() : [];
  const balances = new Map(orderBalances(orders, payments).map(row => [String(row.order._id), row]));
  const orderHistory = orders.map(order => {
    const balance = balances.get(String(order._id));
    const orderPayments = payments.filter(payment => rawAllocations(payment).some(row => row.restaurantOrder === String(order._id)));
    return { ...order, payments: orderPayments, amountPaid: balance.amountPaid / 100, balanceDue: balance.balanceDue / 100 };
  });
  const billByCurrency = {};
  for (const order of orderHistory) {
    const row = billByCurrency[order.currency] || { subtotal: 0, amountPaid: 0, balanceDue: 0 };
    row.subtotal += order.total; row.amountPaid += order.amountPaid; row.balanceDue += order.balanceDue;
    billByCurrency[order.currency] = row;
  }
  return { ...session, orders: orderHistory, billByCurrency };
}

async function generateInvoice({ property, restaurant, sessionId, userId }) {
  return mongoose.connection.transaction(async transaction => {
    const sessionRow = await DiningSession.findOneAndUpdate({ _id: sessionId, property, restaurant }, { $inc: { __v: 1 } }, { new: true, session: transaction });
    if (!sessionRow) return null;
    const existing = await Invoice.findOne({ property, diningSession: sessionId }).session(transaction);
    if (existing) return existing;
    if (!["AWAITING_BILL", "AWAITING_PAYMENT", "SETTLED"].includes(sessionRow.status)) throw Object.assign(new Error("Request the final bill before generating an invoice"), { statusCode: 409 });
    const orders = sessionRow.reservation ? await RestaurantOrder.find({ property, restaurant, reservation: sessionRow.reservation }).sort({ createdAt: 1 }).session(transaction).lean() : [];
    if (!orders.length) throw Object.assign(new Error("A dining invoice requires at least one order"), { statusCode: 409 });
    const currencies = new Set(orders.map(order => order.currency));
    if (currencies.size !== 1) throw Object.assign(new Error("Orders use different currencies and cannot share one invoice"), { statusCode: 409 });
    const currency = orders[0].currency;
    const lines = orders.flatMap(order => order.items.filter(item => item.quantity > (item.cancelledQuantity || 0)).map(item => ({ category: "Restaurant", description: `${order.orderNumber}: ${item.name}${item.specialInstructions ? ` — ${item.specialInstructions}` : ""}`, date: order.createdAt, quantity: item.quantity - (item.cancelledQuantity || 0), unitPrice: item.unitPrice, amount: Number((item.unitPrice * (item.quantity - (item.cancelledQuantity || 0))).toFixed(2)) })));
    const total = Number(lines.reduce((sum, line) => sum + line.amount, 0).toFixed(2));
    const ids = orders.map(order => order._id);
    const payments = await Payment.find({ property, restaurantOrder: { $in: ids }, purpose: "restaurant_order", paymentStatus: { $in: ["completed", "partially_refunded", "refunded", "posted_to_folio"] } }).session(transaction).lean();
    const balances = orderBalances(orders, payments);
    const paid = Number((balances.reduce((sum, row) => sum + row.amountPaid, 0) / 100).toFixed(2));
    const reservation = sessionRow.reservation ? await RestaurantReservation.findOne({ _id: sessionRow.reservation, property, restaurant }).session(transaction).lean() : null;
    const [invoice] = await Invoice.create([{
      property, diningSession: sessionId, invoiceDate: new Date(), roomCharges: 0,
      extraExpenses: lines, totalExtraExpenses: total, subtotal: total, taxPercentage: 0, taxAmount: 0,
      discountAmount: 0, totalAmount: total, advancePaid: paid, totalPaid: paid,
      balanceDue: Math.max(0, Number((total - paid).toFixed(2))),
      paymentStatus: paid >= total ? "Paid" : paid > 0 ? "Partial" : "Unpaid",
      payments: payments.flatMap(payment => [
        { paymentDate: payment.paymentDate, amount: payment.amount, paymentMethod: payment.paymentMethod, transactionId: payment.transactionId || payment.paymentReference },
        ...(payment.refundAmount > 0 ? [{ paymentDate: payment.refundDate || payment.paymentDate, amount: -payment.refundAmount, paymentMethod: "Refund", transactionId: payment.refundReference || `REF-${payment.paymentReference}`, notes: payment.refundReason }] : [])
      ]),
      status: paid >= total ? "Paid" : "Issued", generatedBy: userId,
      billingAddress: { name: sessionRow.guestName },
      diningSnapshot: { sessionReference: sessionRow.sessionReference, restaurantName: (await Restaurant.findOne({ _id: restaurant, property }).select("name").session(transaction).lean())?.name, guestName: sessionRow.guestName, guestEmail: reservation?.email, guestPhone: reservation?.phone, currency, orders: orders.map(order => ({ orderNumber: order.orderNumber, items: order.items.map(item => ({ name: item.name, quantity: item.quantity - (item.cancelledQuantity || 0), unitPrice: item.unitPrice, amount: Number((item.unitPrice * (item.quantity - (item.cancelledQuantity || 0))).toFixed(2)), specialInstructions: item.specialInstructions })) })) }
    }], { session: transaction });
    return invoice;
  });
}

async function setSessionStatus({ property, restaurant, sessionId, status, userId }) {
  return mongoose.connection.transaction(async transaction => {
    const session = await DiningSession.findOneAndUpdate({ _id: sessionId, property, restaurant }, { $inc: { __v: 1 } }, { new: true, session: transaction });
    if (!session) return null;
    if (status === "AWAITING_BILL" && session.status === "ACTIVE") {
      const orders = session.reservation ? await RestaurantOrder.find({ property, restaurant, reservation: session.reservation }).session(transaction).lean() : [];
      if (orders.length) {
        const payments = await Payment.find({ property, restaurantOrder: { $in: orders.map(order => order._id) }, purpose: "restaurant_order" }).session(transaction).lean();
        if (orderBalances(orders, payments).every(row => row.balanceDue === 0)) status = "SETTLED";
      }
    }
    if (status === "SETTLED") {
      if (!["ACTIVE", "AWAITING_BILL"].includes(session.status)) throw Object.assign(new Error("Session is not ready to settle"), { statusCode: 409 });
      const orders = session.reservation ? await RestaurantOrder.find({ property, restaurant, reservation: session.reservation }).session(transaction).lean() : [];
      if (orders.length) {
        const payments = await Payment.find({ property, restaurantOrder: { $in: orders.map(order => order._id) }, purpose: "restaurant_order" }).session(transaction).lean();
        if (orderBalances(orders, payments).some(row => row.balanceDue > 0)) throw Object.assign(new Error("Dining orders require verified payment settlement"), { statusCode: 409 });
      } else if (session.status !== "AWAITING_BILL") {
        throw Object.assign(new Error("A no-charge session must request its final bill before closure"), { statusCode: 409 });
      }
    } else if (status === "COMPLETED") {
      if (session.status !== "SETTLED") throw Object.assign(new Error("Settle all session orders before closing the session"), { statusCode: 409 });
      const orders = session.reservation ? await RestaurantOrder.find({ property, restaurant, reservation: session.reservation }).session(transaction).lean() : [];
      if (orders.length) {
        const payments = await Payment.find({ property, restaurantOrder: { $in: orders.map(order => order._id) }, purpose: "restaurant_order" }).session(transaction).lean();
        if (orderBalances(orders, payments).some(row => row.balanceDue > 0)) throw Object.assign(new Error("Every order must have a completed payment or folio posting"), { statusCode: 409 });
      }
      const reservation = session.reservation ? await RestaurantReservation.findOne({ _id: session.reservation, property, restaurant }).session(transaction) : null;
      if (reservation?.table) {
        const released = await RestaurantTable.updateOne({ _id: reservation.table, property, restaurant, status: "OCCUPIED" }, { $set: { status: "CLEANING" } }, { session: transaction });
        if (released.modifiedCount !== 1) throw Object.assign(new Error("Table state changed; refresh before closing"), { statusCode: 409 });
      }
      if (reservation) { reservation.status = "COMPLETED"; await reservation.save({ session: transaction }); }
      session.endedAt = new Date();
    } else if (!allowedTransitions[session.status]?.includes(status)) {
      throw Object.assign(new Error(`Session cannot transition from ${session.status} to ${status}`), { statusCode: 409 });
    }
    session.status = status; session.updatedBy = userId;
    session.auditHistory.push({ action: `SESSION_${status}`, actor: userId });
    await session.save({ session: transaction });
    return session;
  });
}

async function assignWaiter({ property, restaurant, sessionId, waiterId, userId }) {
  return DiningSession.findOneAndUpdate({ _id: sessionId, property, restaurant, status: { $in: ["OPEN", "ACTIVE"] } }, { $set: { waiter: waiterId || undefined, updatedBy: userId }, $push: { auditHistory: { action: waiterId ? "WAITER_ASSIGNED" : "WAITER_UNASSIGNED", actor: userId, details: { waiterId } } } }, { new: true, runValidators: true });
}

async function transferTable({ property, restaurant, sessionId, tableId, userId, timezone }) {
  return mongoose.connection.transaction(async transaction => {
    const current = await DiningSession.findOneAndUpdate({ _id: sessionId, property, restaurant, status: "ACTIVE" }, { $inc: { __v: 1 } }, { new: true, session: transaction });
    if (!current) throw Object.assign(new Error("Active dining session not found"), { statusCode: 404 });
    const venue = await Restaurant.findOneAndUpdate({ _id: restaurant, property, active: true }, { $inc: { reservationAllocationVersion: 1 } }, { new: true, session: transaction });
    if (!venue) throw Object.assign(new Error("Restaurant is unavailable"), { statusCode: 404 });
    const destination = await RestaurantTable.findOne({ _id: tableId, property, restaurant, active: true, status: { $in: ["AVAILABLE", "RESERVED"] } }).session(transaction);
    if (!destination) throw Object.assign(new Error("Destination table is unavailable"), { statusCode: 409 });
    if (destination.capacity < current.guestCount) throw Object.assign(new Error("Destination table capacity is insufficient"), { statusCode: 409 });
    const now = Date.now();
    const expectedRelease = now + Number(venue.reservationDurationMinutes || 90) * 60000;
    const upcoming = await RestaurantReservation.find({ property, restaurant, table: destination._id, status: { $in: ["PENDING", "CONFIRMED"] }, date: { $gte: new Date(now - 86400000).toISOString().slice(0, 10), $lte: new Date(expectedRelease + 86400000).toISOString().slice(0, 10) } }).session(transaction).lean();
    const transferWindow = { startsAt: new Date(now), durationMinutes: Number(venue.reservationDurationMinutes || 90), turnaroundMinutes: Number(venue.reservationTurnaroundMinutes ?? 15), schedulingTimezone: timezone };
    if (upcoming.some(row => intervalsOverlap(row, transferWindow, { timezone: timezone || "Asia/Colombo", turnaroundMinutes: venue.reservationTurnaroundMinutes ?? 15 }))) {
      throw Object.assign(new Error("Destination table has a reservation during the expected transfer window"), { statusCode: 409 });
    }
    const sourceId = current.table;
    const reservation = current.reservation ? await RestaurantReservation.findOne({ _id: current.reservation, property, restaurant }).session(transaction) : null;
    const changed = await RestaurantTable.updateOne({ _id: destination._id, property, restaurant, status: { $in: ["AVAILABLE", "RESERVED"] } }, { $set: { status: "OCCUPIED" } }, { session: transaction });
    if (changed.modifiedCount !== 1) throw Object.assign(new Error("Destination table was just occupied"), { statusCode: 409 });
    if (sourceId && String(sourceId) !== String(destination._id)) {
      const released = await RestaurantTable.updateOne({ _id: sourceId, property, restaurant, status: "OCCUPIED" }, { $set: { status: "CLEANING" } }, { session: transaction });
      if (released.modifiedCount !== 1) throw Object.assign(new Error("Current table state changed"), { statusCode: 409 });
    }
    current.table = destination._id; current.updatedBy = userId;
    current.auditHistory.push({ action: "TABLE_TRANSFERRED", actor: userId, details: { from: String(sourceId || ""), to: String(destination._id) } });
    await current.save({ session: transaction });
    if (reservation) { reservation.table = destination._id; await reservation.save({ session: transaction }); }
    return current;
  });
}

async function startForReservation(reservation, userId, session) {
  const existing = await DiningSession.findOne({ property: reservation.property, reservation: reservation._id }).session(session);
  if (existing) return existing;
  const reference = `DIN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const [created] = await DiningSession.create([{
    property: reservation.property, restaurant: reservation.restaurant, sessionReference: reference,
    reservation: reservation._id, customer: reservation.user, hotelReservation: reservation.hotelReservation,
    guestType: reservation.guestType, guestName: reservation.customerName, roomNumber: reservation.roomNumber,
    table: reservation.table, guestCount: reservation.guestCount, startedAt: reservation.seatedAt || new Date(),
    status: "ACTIVE", createdBy: userId, auditHistory: [{ action: "SESSION_OPENED_FROM_RESERVATION", actor: userId }]
  }], { session });
  return created;
}

async function completeForReservation(reservation, userId, session) {
  const completed = await DiningSession.findOneAndUpdate({ property: reservation.property, reservation: reservation._id, status: "SETTLED" }, {
    $set: { status: "COMPLETED", endedAt: new Date(), updatedBy: userId },
    $push: { auditHistory: { action: "SESSION_COMPLETED", actor: userId } }
  }, { new: true, session });
  if (!completed) throw Object.assign(new Error("Dining settlement changed while closing; refresh and retry"), { statusCode: 409 });
  return completed;
}

async function getSessionRecord({ property, reservationId, session }) {
  return DiningSession.findOne({ property, reservation: reservationId }).session(session);
}

module.exports = { startForReservation, completeForReservation, getSessionRecord, listSessions, getSession, generateInvoice, setSessionStatus, assignWaiter, transferTable };
