const mongoose = require("mongoose");
const RestaurantOrder = require("../models/RestaurantOrder");
const RestaurantReservation = require("../models/RestaurantReservation");
const RestaurantMenuItem = require("../models/RestaurantMenuItem");
const RestaurantMenuCategory = require("../models/RestaurantMenuCategory");
const Reservation = require("../models/Reservation");
const GuestExpense = require("../models/GuestExpense");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const FoodFulfillment = require("../models/FoodFulfillment");
const DiningSession = require("../models/DiningSession");
const kitchenTickets = require("./kitchenTicketService");
const { recoverablePayHereAttempt } = require("./diningPaymentService");
const { cents, orderBalances, allocatePayment } = require("./restaurantBilling");
const { fingerprint } = require("./idempotency");

const eligibleStatuses = ["PENDING", "CONFIRMED", "SEATED"];
const money = (value) => Math.round(value * 100) / 100;

function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}

function objectId(value, label) {
  if (typeof value !== "string" || !mongoose.isObjectIdOrHexString(value)) fail(400, `Invalid ${label}`);
  return new mongoose.Types.ObjectId(value);
}

async function priceItems(scope, inputs, currency, previousItems = []) {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 100) {
    fail(400, "An order must contain between 1 and 100 menu items");
  }
  const quantities = new Map();
  for (const row of inputs) {
    const id = String(objectId(row?.menuItem, "menu item ID"));
    if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 100) {
      fail(400, "Menu item quantities must be whole numbers from 1 to 100");
    }
    if (quantities.has(id)) fail(400, "Combine duplicate menu selections into one line");
    quantities.set(id, row.quantity);
  }
  const activeCategories = await RestaurantMenuCategory.find({ ...scope, active: true }).select("_id").lean();
  const menu = await RestaurantMenuItem.find({ ...scope, _id: { $in: [...quantities.keys()] }, category: { $in: activeCategories.map(category => category._id) }, available: true }).lean();
  const byId = new Map(menu.map(item => [String(item._id), item]));
  const snapshots = new Map(previousItems.map(item => [String(item.menuItem), item]));
  return [...quantities].map(([id, quantity]) => {
    const previous = snapshots.get(id);
    const item = byId.get(id);
    if ((!previous || quantity > previous.quantity) && !item) fail(400, "A selected menu item is unavailable");
    if (item && (!previous || quantity > previous.quantity) && item.currency !== currency) {
      fail(400, "Menu item currency differs from the order currency");
    }
    const unitPrice = previous?.unitPrice ?? money(item.price);
    const instructions = typeof inputs.find(row => String(row.menuItem) === id)?.specialInstructions === "string" ? inputs.find(row => String(row.menuItem) === id).specialInstructions.trim() : (previous?.specialInstructions || "");
    if (instructions.length > 500) fail(400, "Item instructions must be 500 characters or fewer");
    return { lineId: previous?.lineId || new mongoose.Types.ObjectId().toString(), menuItem: id, name: previous?.name ?? item.name, quantity, unitPrice, lineTotal: money(quantity * unitPrice), specialInstructions: instructions };
  });
}

function orderInputFingerprint(items) {
  const canonicalItems = (Array.isArray(items) ? items : []).map(row => ({
    menuItem: String(row?.menuItem ?? ""), quantity: row?.quantity,
    specialInstructions: typeof row?.specialInstructions === "string" ? row.specialInstructions.trim() : ""
  })).sort((left, right) => left.menuItem.localeCompare(right.menuItem));
  return fingerprint(canonicalItems);
}

function orderMatchesRequest(order, requestFingerprint) {
  if (order.idempotencyFingerprint) return order.idempotencyFingerprint === requestFingerprint;
  return orderInputFingerprint(order.items) === requestFingerprint;
}

async function saveOrder(scope, reservationId, userId, inputs, currency, editing, idempotencyKey) {
  const reservation = await RestaurantReservation.findOne({ ...scope, _id: reservationId })
    .populate({ path: "table", match: scope, select: "tableNumber" });
  if (!reservation) fail(404, "Dining reservation not found");
  if (reservation.status !== "SEATED" || reservation.arrivalStatus !== "ARRIVED") {
    fail(409, "The guest must be seated before staff can create or edit an order");
  }
  if (!editing && idempotencyKey) {
    if (typeof idempotencyKey !== "string" || idempotencyKey.length > 120) fail(400, "Invalid order idempotency key");
    const prior = await RestaurantOrder.findOne({ ...scope, idempotencyKey });
    if (prior) {
      if (String(prior.reservation) !== String(reservationId)) fail(409, "Order idempotency key was used for another reservation");
      if (!orderMatchesRequest(prior, orderInputFingerprint(inputs))) fail(409, "Order idempotency key was reused with different order lines");
      return prior;
    }
  }
  const current = editing ? await RestaurantOrder.findOne({ ...scope, reservation: reservationId }).sort({ createdAt: -1 }) : null;
  if (editing && !current) fail(404, "Order not found");
  if (current?.settlementStarted) fail(409, "Order items are locked after settlement starts");

  const orderCurrency = current?.currency || currency;
  const items = await priceItems(scope, inputs, orderCurrency, current?.items);
  const total = money(items.reduce((sum, item) => sum + item.lineTotal, 0));
  if (!total) fail(400, "The order total must be greater than zero");
  if (current) {
    return mongoose.connection.transaction(async session => {
      const locked = await RestaurantOrder.findOneAndUpdate({ ...scope, _id: current._id, __v: current.__v }, { $inc: { __v: 1 } }, { new: true, session });
      if (!locked) fail(409, "Order changed; refresh and retry");
      if (locked.settlementStarted) fail(409, "Order items are locked after settlement starts");
      const prepared = await FoodFulfillment.aggregate([
        { $match: { property: new mongoose.Types.ObjectId(String(scope.property)), order: locked._id, status: { $in: ["PREPARED", "SERVED"] } } },
        { $group: { _id: "$lineId", quantity: { $sum: "$preparedQuantity" } } }
      ]).session(session);
      const preparedByLine = new Map(prepared.map(row => [row._id, row.quantity]));
      const requestedById = new Map(inputs.map(row => [String(row.menuItem), row.quantity]));
      for (const previous of locked.items) {
        const preparedQuantity = preparedByLine.get(previous.lineId) || 0;
        if (preparedQuantity && (requestedById.get(String(previous.menuItem)) || 0) < preparedQuantity) fail(409, "Order quantity cannot be reduced below portions already prepared");
      }
      locked.set({ items, subtotal: total, total });
      await locked.save({ session });
      await kitchenTickets.createForOrder(locked, reservation, userId, session);
      return locked;
    });
  }

  return mongoose.connection.transaction(async session => {
    if (idempotencyKey) {
      const existing = await RestaurantOrder.findOne({ ...scope, idempotencyKey }).session(session);
      if (existing) {
        if (String(existing.reservation) !== String(reservationId)) fail(409, "Order idempotency key was used for another reservation");
        if (!orderMatchesRequest(existing, orderInputFingerprint(inputs))) fail(409, "Order idempotency key was reused with different order lines");
        return existing;
      }
    }
    const locked = await RestaurantReservation.findOneAndUpdate({ ...scope, _id: reservationId, status: "SEATED", arrivalStatus: "ARRIVED" }, { $inc: { orderAllocationVersion: 1 } }, { new: true, session });
    if (!locked) fail(409, "Reservation changed; refresh and retry");
    const existingSession = await DiningSession.findOne({ ...scope, reservation: reservationId }).session(session);
    const diningSession = existingSession
      ? await DiningSession.findOneAndUpdate({ ...scope, _id: existingSession._id, status: "ACTIVE" }, { $inc: { __v: 1 } }, { new: true, session })
      : null;
    if (existingSession && !diningSession) fail(409, "Reopen the session before submitting another order round");
    const round = await RestaurantOrder.countDocuments({ ...scope, reservation: reservationId }).session(session) + 1;
    const suffix = round === 1 ? "" : `-${String(round).padStart(2, "0")}`;
    const [order] = await RestaurantOrder.create([{
      ...scope, reservation: reservationId, orderNumber: `ORD-${reservation.confirmationNumber}${suffix}`,
      idempotencyKey, idempotencyFingerprint: idempotencyKey ? orderInputFingerprint(inputs) : undefined,
      diningSession: diningSession?._id,
      confirmationNumber: reservation.confirmationNumber, customerName: reservation.customerName,
      tableNumber: reservation.table?.tableNumber, createdBy: userId,
      items, subtotal: total, total, currency: orderCurrency
    }], { session });
    await kitchenTickets.createForOrder(order, locked, userId, session);
    return order;
  });
}

async function settleDining(scope, { orderId, sessionId }, userId, { method, amount, transactionReference, idempotencyKey }, propertyCurrency) {
  const methods = { CASH: "Cash", CARD: "Card", PAYHERE: "PayHere", ROOM_FOLIO: "Room Folio" };
  if (!Object.hasOwn(methods, method)) fail(400, "Invalid payment method");
  const reference = typeof transactionReference === "string" ? transactionReference.trim() : "";
  if (method === "CARD" && (!reference || reference.length > 120)) fail(400, "Enter the reference from the successful external card transaction");
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) fail(400, "Payment amount must be a positive number");
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 120) fail(400, "A payment idempotency key is required");

  return mongoose.connection.transaction(async session => {
    let diningSession;
    let order;
    if (sessionId) {
      diningSession = await DiningSession.findOneAndUpdate({ ...scope, _id: sessionId, status: { $in: ["ACTIVE", "AWAITING_BILL", "AWAITING_PAYMENT", "COMPLETED"] } }, { $inc: { __v: 1 } }, { new: true, session });
      if (!diningSession) fail(404, "Open dining session not found");
    } else {
      order = await RestaurantOrder.findOne({ ...scope, _id: orderId }).session(session);
      if (!order) fail(404, "Order not found");
      if (order.diningSession) diningSession = await DiningSession.findOneAndUpdate({ ...scope, _id: order.diningSession, status: { $in: ["ACTIVE", "AWAITING_BILL", "AWAITING_PAYMENT", "COMPLETED"] } }, { $inc: { __v: 1 } }, { new: true, session });
      order = await RestaurantOrder.findOneAndUpdate({ ...scope, _id: orderId }, { $inc: { __v: 1 } }, { new: true, session });
    }

    const sessionOrders = diningSession
      ? await RestaurantOrder.find({ ...scope, diningSession: diningSession._id }).sort({ createdAt: 1, _id: 1 }).session(session)
      : [order];
    if (!sessionOrders.length) fail(409, "There are no order rounds to settle");
    const billOrders = sessionId ? sessionOrders : [order];
    if (billOrders.some(row => row.currency !== billOrders[0].currency)) fail(409, "Orders with different currencies cannot share one settlement");
    if (orderId && diningSession && !sessionOrders.some(row => String(row._id) === String(orderId))) fail(404, "Order not found in this session");

    const sameRequest = await Payment.findOne({ ...scope, idempotencyKey }).session(session);
    if (sameRequest) {
      const requestFingerprint = fingerprint({ target: sessionId ? `session:${sessionId}` : `order:${orderId}`, method, amountCents: cents(amount), transactionReference: method === "CARD" ? reference : "" });
      const sameTarget = sessionId
        ? String(sameRequest.diningSession || "") === String(diningSession._id)
        : String(sameRequest.restaurantOrder || "") === String(order._id) &&
          !(sameRequest.restaurantOrderAllocations || []).some(row => String(row.restaurantOrder) !== String(order._id));
      if (!sameTarget || sameRequest.paymentMethod !== methods[method] || cents(sameRequest.amount) !== cents(amount) || (sameRequest.idempotencyFingerprint && sameRequest.idempotencyFingerprint !== requestFingerprint) || (method === "CARD" && sameRequest.transactionId !== reference)) fail(409, "Payment idempotency key was used for a different settlement");
      return { payment: sameRequest, order: order || billOrders[0], diningSession, idempotentReplay: true };
    }
    if (billOrders.some(row => row.paymentReconciliationRequired)) fail(409, "This bill requires payment reconciliation");
    const reservation = await RestaurantReservation.findOne({ ...scope, _id: billOrders[0].reservation }).session(session);
    if (!reservation || ["CANCELLED", "NO_SHOW"].includes(reservation.status)) fail(409, "The dining reservation cannot be settled");
    const attempts = await Payment.find({ ...scope, restaurantOrder: { $in: sessionOrders.map(row => row._id) }, purpose: "restaurant_order" }).sort({ createdAt: -1 }).session(session);
    const pending = attempts.find(row => ["pending", "processing"].includes(row.paymentStatus));
    if (pending) {
      if (pending.paymentMethod === "PayHere" && recoverablePayHereAttempt(pending)) {
        pending.previousRestaurantOrder = order._id; pending.restaurantOrder = undefined;
        pending.auditLog.push({ action: "RESTAURANT_ORDER_ATTEMPT_SUPERSEDED", performedBy: userId });
        await pending.save({ session });
      } else fail(409, "An existing payment attempt must be reconciled before another payment");
    }
    // A signed failure/cancellation closes the gateway attempt, but a provider
    // may still deliver a late success callback. Retire those attempts from
    // the active order index before creating a replacement settlement.
    for (const retired of attempts.filter(row => row.paymentMethod === "PayHere" && ["failed", "cancelled"].includes(row.paymentStatus) && !row.previousRestaurantOrder)) {
      retired.previousRestaurantOrder = order?._id || billOrders[0]._id;
      retired.restaurantOrder = undefined;
      retired.auditLog.push({ action: "RESTAURANT_ORDER_ATTEMPT_SUPERSEDED", performedBy: userId, notes: "Replaced after terminal gateway failure" });
      await retired.save({ session });
    }
    const currentBalances = orderBalances(billOrders, attempts);
    const due = currentBalances.reduce((sum, row) => sum + row.balanceDue, 0);
    const paymentAmount = cents(amount);
    if (paymentAmount <= 0 || paymentAmount > due) fail(409, "Payment amount exceeds the outstanding bill balance");
    if (method === "ROOM_FOLIO" && billOrders[0].currency !== propertyCurrency) fail(409, "Order and folio currencies differ");
    const allocations = allocatePayment(billOrders, attempts, paymentAmount / 100);
    if (!allocations?.length) fail(409, "Payment amount could not be allocated to outstanding orders");

    for (const allocation of allocations) {
      const allocatedOrder = billOrders.find(row => String(row._id) === String(allocation.restaurantOrder));
      allocatedOrder.settlementStarted = true;
      await allocatedOrder.save({ session });
    }
    const payment = new Payment({
      ...scope, purpose: "restaurant_order", restaurantOrder: allocations[0].restaurantOrder,
      restaurantOrderAllocations: allocations, diningSession: diningSession?._id,
      restaurantReservation: reservation._id,
      user: userId, amount: paymentAmount / 100, currency: billOrders[0].currency,
      paymentMethod: methods[method], paymentStatus: method === "PAYHERE" ? "pending" : "completed",
      gateway: method === "PAYHERE" ? "PayHere" : "Manual", idempotencyKey,
      idempotencyFingerprint: fingerprint({ target: sessionId ? `session:${sessionId}` : `order:${orderId}`, method, amountCents: paymentAmount, transactionReference: method === "CARD" ? reference : "" }),
      transactionId: method === "CARD" ? reference : undefined,
      confirmedAt: ["CASH", "CARD"].includes(method) ? new Date() : undefined,
      auditLog: [{ action: "RESTAURANT_ORDER_PAYMENT_RECORDED", performedBy: userId, metadata: { amount: paymentAmount / 100 } }]
    });

    if (method === "ROOM_FOLIO") {
      const stay = reservation.guestType === "Hotel Guest" && reservation.hotelReservation
        ? await Reservation.findOne({ _id: reservation.hotelReservation, property: scope.property, status: "Checked-In" }).session(session) : null;
      if (!stay || !stay.guest) fail(409, "A linked checked-in hotel stay is required");
      await Reservation.updateOne({ _id: stay._id }, { $inc: { __v: 1 } }, { session });
      if (await Invoice.exists({ reservation: stay._id }).session(session)) fail(409, "The stay already has an invoice. Use another payment method.");
      const label = diningSession ? `Dining session ${diningSession.sessionReference}` : `Restaurant order ${billOrders[0].orderNumber}`;
      const expense = new GuestExpense({ property: scope.property, reservation: stay._id, guest: stay.guest, category: "Restaurant", description: label, quantity: 1, unitPrice: paymentAmount / 100, amount: paymentAmount / 100, totalAmount: paymentAmount / 100, paymentStatus: "Added to Bill", addedBy: userId });
      await expense.save({ session });
      payment.folioExpense = expense._id;
      payment.paymentStatus = "posted_to_folio";
    }
    await payment.save({ session });

    const allPayments = await Payment.find({ ...scope, restaurantOrder: { $in: sessionOrders.map(row => row._id) }, purpose: "restaurant_order" }).session(session).lean();
    const sessionBalances = orderBalances(sessionOrders, allPayments);
    const fullyPaid = sessionBalances.every(row => row.balanceDue === 0);
    if (fullyPaid && diningSession && ["AWAITING_BILL", "AWAITING_PAYMENT"].includes(diningSession.status)) {
      diningSession.status = "SETTLED";
      diningSession.auditHistory.push({ action: "SESSION_SETTLED", actor: userId });
      await diningSession.save({ session });
    }

    const invoice = diningSession ? await Invoice.findOne({ property: scope.property, diningSession: diningSession._id }).session(session) : null;
    if (invoice) {
      const paid = sessionBalances.reduce((sum, row) => sum + row.amountPaid, 0) / 100;
      invoice.totalPaid = paid; invoice.advancePaid = paid; invoice.balanceDue = Math.max(0, invoice.totalAmount - paid);
      invoice.paymentStatus = invoice.balanceDue === 0 ? "Paid" : paid > 0 ? "Partial" : "Unpaid";
      invoice.status = invoice.balanceDue === 0 ? "Paid" : "Issued";
      if (method !== "PAYHERE") invoice.payments.push({ paymentDate: payment.paymentDate, amount: payment.amount, paymentMethod: payment.paymentMethod, transactionId: payment.transactionId || payment.paymentReference });
      await invoice.save({ session });
    }
    const billPaid = currentBalances.reduce((sum, row) => sum + row.amountPaid, 0) / 100;
    return { payment, order: order || billOrders[0], diningSession, amountPaid: billPaid, balanceDue: Math.max(0, due - paymentAmount) / 100 };
  });
}

function settleOrder(scope, orderId, userId, body, propertyCurrency) {
  return settleDining(scope, { orderId }, userId, body, propertyCurrency);
}

function settleSession(scope, sessionId, userId, body, propertyCurrency) {
  return settleDining(scope, { sessionId }, userId, body, propertyCurrency);
}

module.exports = { eligibleStatuses, money, fail, objectId, saveOrder, settleOrder, settleSession, orderInputFingerprint, orderMatchesRequest };
