const Restaurant = require("../models/Restaurant");
const RestaurantReservation = require("../models/RestaurantReservation");
const RestaurantOrder = require("../models/RestaurantOrder");
const RestaurantMenuItem = require("../models/RestaurantMenuItem");
const RestaurantMenuCategory = require("../models/RestaurantMenuCategory");
const Payment = require("../models/Payment");
const DiningSession = require("../models/DiningSession");
const KitchenTicket = require("../models/KitchenTicket");
const RestaurantTable = require("../models/RestaurantTable");
const { recoverablePayHereAttempt, getReservationPaymentsById, summarizeReservationPayment } = require("../services/diningPaymentService");
const { buildPayHereCheckout } = require("../services/payhereService");
const { eligibleStatuses, fail, objectId, saveOrder, settleOrder, settleSession, money } = require("../services/restaurantOrderService");
const { seatReservation } = require("../services/diningSeatingService");
const diningSessions = require("../services/diningSessionService");
const User = require("../models/User");
const kitchenTickets = require("../services/kitchenTicketService");
const { orderBalances, rawAllocations, settledAllocations } = require("../services/restaurantBilling");

const reservationStatuses = RestaurantReservation.schema.path("status").enumValues;

function localDate(date, timezone) {
  const parts = new Intl.DateTimeFormat("en", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: timezone
  }).formatToParts(date);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type).value).join("-");
}

function period(from, to, today) {
  const start = from ?? today;
  const end = to ?? today;
  for (const day of [start, end]) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
      fail(400, "Enter valid start and end dates");
    }
  }
  if (end < start || Date.parse(end) - Date.parse(start) > 366 * 86400000) {
    fail(400, "The date range must be ordered and at most 367 days");
  }
  return [start, end];
}

function between(field, timezone, start, end) {
  const date = { $dateToString: { format: "%Y-%m-%d", date: `$${field}`, timezone } };
  return { $expr: { $and: [{ $gte: [date, start] }, { $lte: [date, end] }] } };
}

const arrival = row => row.status === "NO_SHOW" && row.arrivalStatus !== "ARRIVED"
  ? "NO_SHOW" : row.arrivalStatus || "EXPECTED";

function handle(work) {
  return async (req, res) => {
    try {
      if (!req.propertyId) fail(400, "Select a property");
      const property = req.propertyId;
      const timezone = req.property?.timezone || "Asia/Colombo";
      const currency = req.property?.currency || "LKR";
      const today = localDate(new Date(), timezone);
      const scope = { property };
      let restaurant;
      if (req.params.restaurantId) {
        scope.restaurant = objectId(req.params.restaurantId, "restaurant ID");
        restaurant = await Restaurant.findOne({ property, _id: scope.restaurant, active: true }).lean();
        if (!restaurant) fail(404, "Restaurant not found");
      }
      const data = await work(req, { scope, restaurant, timezone, currency, today }, res);
      res.json({ success: true, data });
    } catch (error) {
      const conflict = error.code === 11000 || error.name === "VersionError";
      if (!error.statusCode && !conflict) console.error("Restaurant operations:", error);
      res.status(error.statusCode || (conflict ? 409 : 500)).json({
        error: error.statusCode ? error.message : conflict
          ? "This record changed or the payment reference is already in use. Refresh and retry."
          : "Restaurant operation failed"
      });
    }
  };
}

async function orderPayments(scope, orders) {
  const payments = orders.length ? await Payment.find({
    ...scope, purpose: "restaurant_order", restaurantOrder: { $in: orders.map(order => order._id) }
  }).sort({ createdAt: -1 }).lean() : [];
  const balances = new Map(orderBalances(orders, payments).map(row => [String(row.order._id), row]));
  const latestByOrder = new Map();
  const paymentsByOrder = new Map();
  for (const payment of payments) for (const allocation of rawAllocations(payment)) {
    if (!latestByOrder.has(allocation.restaurantOrder)) latestByOrder.set(allocation.restaurantOrder, payment);
    const list = paymentsByOrder.get(allocation.restaurantOrder) || [];
    list.push(payment); paymentsByOrder.set(allocation.restaurantOrder, list);
  }
  return new Map(orders.map(order => {
    const balance = balances.get(String(order._id));
    const related = paymentsByOrder.get(String(order._id)) || [];
    const latest = latestByOrder.get(String(order._id));
    let paymentStatus = latest?.paymentStatus || "unpaid";
    if (balance?.balanceDue === 0 && balance.amountPaid > 0) paymentStatus = related.some(row => row.paymentStatus === "posted_to_folio") ? "posted_to_folio" : "completed";
    else if (balance?.amountPaid > 0) paymentStatus = "partially_paid";
    else if (related.some(row => ["pending", "processing"].includes(row.paymentStatus))) paymentStatus = "pending";
    return [String(order._id), { ...latest, paymentStatus, amountPaid: (balance?.amountPaid || 0) / 100, balanceDue: (balance?.balanceDue || 0) / 100 }];
  }));
}

function paymentStatus(payment) {
  return payment?.paymentStatus || "unpaid";
}

exports.dashboard = handle(async (req, { scope, timezone, today }) => {
  const restaurants = await Restaurant.find({ property: scope.property, active: true })
    .select("name restaurantType heroImage featuredImage").sort("sortOrder name").lean();
  const ids = restaurants.map(restaurant => restaurant._id);
  const scopeByRestaurant = { property: scope.property, restaurant: { $in: ids } };
  const [reservations, orders, sales] = await Promise.all([
    RestaurantReservation.find({ ...scopeByRestaurant, $or: [
      { date: today, status: { $nin: ["CANCELLED", "NO_SHOW"] } },
      { arrivalStatus: "ARRIVED", ...between("arrivedAt", timezone, today, today) }
    ] }).select("restaurant date status guestCount arrivalStatus arrivedAt").lean(),
    RestaurantOrder.aggregate([
      { $match: { ...scopeByRestaurant, property: objectId(String(scope.property), "property ID") } },
      { $group: { _id: "$restaurant", total: { $sum: 1 }, today: { $sum: { $cond: [
        { $eq: [{ $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone } }, today] }, 1, 0
      ] } } } }
    ]),
    Payment.find({ ...scopeByRestaurant, purpose: "restaurant_order", restaurantOrder: { $exists: true }, paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] },
      ...between("paymentDate", timezone, today, today)
    }).select("restaurant amount refundAmount currency").lean()
  ]);

  return restaurants.map(restaurant => {
    const matches = row => String(row.restaurant) === String(restaurant._id);
    const reservationsAtVenue = reservations.filter(matches);
    return {
      ...restaurant, today,
      reservationsToday: reservationsAtVenue.filter(row => row.date === today && !["CANCELLED", "NO_SHOW"].includes(row.status)).length,
      arrivedGuests: reservationsAtVenue.filter(row => row.arrivalStatus === "ARRIVED" && row.arrivedAt &&
        localDate(row.arrivedAt, timezone) === today).reduce((total, row) => total + row.guestCount, 0),
      totalOrders: orders.find(row => String(row._id) === String(restaurant._id))?.total || 0,
      ordersToday: orders.find(row => String(row._id) === String(restaurant._id))?.today || 0,
      sales: sumByCurrency(sales.filter(matches).map(payment => ({ currency: payment.currency, amount: Math.max(0, payment.amount - (payment.refundAmount || 0)) })))
    };
  });
});

exports.reservations = handle(async (req, { scope, restaurant, today, currency }) => {
  const { period: filter, status, arrivalStatus, search } = req.query;
  const query = { ...scope };
  if (filter === "today") query.date = today;
  else if (filter === "upcoming") query.date = { $gt: today };
  else if (filter === "past") query.date = { $lt: today };
  else if (filter && filter !== "all") fail(400, "Invalid reservation period");
  if (status) {
    if (!reservationStatuses.includes(status)) fail(400, "Invalid reservation status");
    query.status = status;
  }
  if (arrivalStatus && !["EXPECTED", "ARRIVED", "NO_SHOW"].includes(arrivalStatus)) fail(400, "Invalid arrival status");
  if (search) {
    if (typeof search !== "string" || search.length > 100) fail(400, "Invalid search");
    const pattern = search.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&");
    query.$or = [{ customerName: { $regex: pattern, $options: "i" } }, { confirmationNumber: { $regex: pattern, $options: "i" } }];
  }
  const rows = await RestaurantReservation.find(query)
    .populate({ path: "table", match: scope, select: "tableNumber" })
    .populate("arrivedBy", "name").populate("seatedBy", "name")
    .sort({ date: 1, time: 1, _id: 1 }).lean();
  const orders = await RestaurantOrder.find({ ...scope, reservation: { $in: rows.map(row => row._id) } })
    .select("reservation orderNumber total currency createdAt").sort({ createdAt: 1 }).lean();
  const [payments, reservationPayments] = await Promise.all([
    orderPayments(scope, orders), getReservationPaymentsById(rows)
  ]);
  const ordersByReservation = new Map();
  for (const order of orders) {
    const key = String(order.reservation);
    const group = ordersByReservation.get(key) || [];
    group.push(order); ordersByReservation.set(key, group);
  }
  return {
    restaurant, today, currency,
    reservations: rows.filter(row => !arrivalStatus || arrival(row) === arrivalStatus).map(row => {
      const reservationOrders = ordersByReservation.get(String(row._id)) || [];
      const order = reservationOrders[reservationOrders.length - 1];
      return {
        ...row, ...summarizeReservationPayment(row, reservationPayments.get(String(row._id)) || []),
        arrivalStatus: arrival(row), order, orders: reservationOrders,
        orderPaymentStatus: order ? paymentStatus(payments.get(String(order._id))) : undefined
      };
    })
  };
});

exports.arrive = handle(async (req, { scope }) => {
  const id = objectId(req.params.reservationId, "reservation ID");
  const arrived = await RestaurantReservation.findOneAndUpdate({
    ...scope, _id: id, status: { $in: eligibleStatuses }, arrivalStatus: { $in: ["EXPECTED", null] }
  }, { $set: { arrivalStatus: "ARRIVED", arrivedAt: new Date(), arrivedBy: req.user.id } }, {
    new: true, runValidators: true
  });
  if (arrived) return arrived;
  if (!await RestaurantReservation.exists({ ...scope, _id: id })) fail(404, "Dining reservation not found");
  fail(409, "This reservation cannot be marked as arrived");
});

exports.seat = handle(async (req, { scope }) => seatReservation({
  ...scope, reservationId: objectId(req.params.reservationId, "reservation ID"), userId: req.user.id
}));

exports.menu = handle(async (req, { scope }) => {
  const activeCategories = await RestaurantMenuCategory.find({ ...scope, active: true }).select("_id").lean();
  return RestaurantMenuItem.find({ ...scope, category: { $in: activeCategories.map(category => category._id) }, available: true })
    .select("name price currency").sort("name").lean();
});

function writeOrder(editing) {
  return handle(async (req, { scope, currency }, res) => {
    const reservation = objectId(req.params.reservationId, "reservation ID");
    const order = await saveOrder(scope, reservation, req.user.id, req.body.items, currency, editing, req.body.idempotencyKey);
    if (!editing) {
      const diningReservation = await RestaurantReservation.findOne({ ...scope, _id: reservation });
      await kitchenTickets.createForOrder(order, diningReservation, req.user.id);
    }
    res.status(editing ? 200 : 201);
    return order;
  });
}
exports.createOrder = writeOrder(false);
exports.updateOrder = writeOrder(true);

exports.bill = handle(async (req, { scope, restaurant }) => {
  const order = await RestaurantOrder.findOne({ ...scope, _id: objectId(req.params.orderId, "order ID") }).populate("createdBy", "name").lean();
  if (!order) fail(404, "Order not found");
  const relatedOrders = order.diningSession
    ? await RestaurantOrder.find({ ...scope, diningSession: order.diningSession }).select("_id").lean()
    : [{ _id: order._id }];
  const [allPayments, reservation] = await Promise.all([
    Payment.find({ ...scope, restaurantOrder: { $in: relatedOrders.map(row => row._id) }, purpose: "restaurant_order" }).sort({ createdAt: -1 }).lean(),
    RestaurantReservation.findOne({ ...scope, _id: order.reservation })
      .select("status confirmationNumber customerName guestType hotelReservation").lean()
  ]);
  const payments = allPayments.filter(row => rawAllocations(row).some(allocation => allocation.restaurantOrder === String(order._id))).map(row => {
    const allocation = rawAllocations(row).find(item => item.restaurantOrder === String(order._id));
    const net = settledAllocations(row).find(item => item.restaurantOrder === String(order._id))?.amount;
    const canBeRefunded = ["completed", "partially_refunded", "refunded", "posted_to_folio"].includes(row.paymentStatus);
    return { ...row, amount: (allocation?.amount ?? 0) / 100, refundAmount: allocation && canBeRefunded ? Math.max(0, allocation.amount - (net || 0)) / 100 : 0 };
  });
  const payment = payments[0] || null;
  const balance = orderBalances([order], allPayments)[0];
  const amountPaid = money(balance.amountPaid / 100);
  let checkout;
  if (!order.paymentReconciliationRequired && payment?.paymentStatus === "pending" && payment.paymentMethod === "PayHere") {
    checkout = await buildPayHereCheckout(payment, req.user, `${restaurant.name} ${order.orderNumber}`, "restaurant_order", order._id);
    const operationsUrl = `${new URL(checkout.payHereParams.return_url).origin}/admin/restaurants/operations/${restaurant._id}`;
    checkout.payHereParams.return_url = operationsUrl;
    checkout.payHereParams.cancel_url = operationsUrl;
  }
  return {
    reservation,
    canRecoverPayment: !order.paymentReconciliationRequired && recoverablePayHereAttempt(payment),
    order, payments, amountPaid, balanceDue: money(balance.balanceDue / 100), checkout, restaurant: { name: restaurant.name, location: restaurant.location, phone: restaurant.contactPhone },
    property: { name: req.property?.name, address: req.property?.address },
    payment
  };
});

exports.pay = handle(async (req, { scope, restaurant, currency }) => {
  const result = await settleOrder(scope, objectId(req.params.orderId, "order ID"), req.user.id, req.body, currency);
  const { payment, order } = result;
  if (req.body.method === "PAYHERE" && payment.paymentStatus === "pending") {
    const checkout = await buildPayHereCheckout(payment, req.user, `${restaurant.name} ${order.orderNumber}`,
      "restaurant_order", order._id);
    const operationsUrl = `${new URL(checkout.payHereParams.return_url).origin}/admin/restaurants/operations/${restaurant._id}`;
    checkout.payHereParams.return_url = operationsUrl;
    checkout.payHereParams.cancel_url = operationsUrl;
    return { ...result, checkout };
  }
  return result;
});

exports.paySession = handle(async (req, { scope, restaurant, currency }) => {
  const result = await settleSession(scope, objectId(req.params.sessionId, "session ID"), req.user.id, req.body, currency);
  const { payment, order } = result;
  if (req.body.method === "PAYHERE" && payment.paymentStatus === "pending") {
    const checkout = await buildPayHereCheckout(payment, req.user, `${restaurant.name} ${order.orderNumber} dining session`, "restaurant_order", order._id);
    const operationsUrl = `${new URL(checkout.payHereParams.return_url).origin}/admin/restaurants/operations/${restaurant._id}`;
    checkout.payHereParams.return_url = operationsUrl;
    checkout.payHereParams.cancel_url = operationsUrl;
    return { ...result, checkout };
  }
  return result;
});

function sumByCurrency(payments) {
  const amounts = {};
  for (const payment of payments) {
    amounts[payment.currency] = money((amounts[payment.currency] || 0) + payment.amount);
  }
  return amounts;
}

exports.sales = handle(async (req, { scope, today, timezone }) => {
  const [start, end] = period(req.query.from, req.query.to, today);
  const [orders, periodPayments] = await Promise.all([
    RestaurantOrder.find({ ...scope, ...between("createdAt", timezone, start, end) }).sort({ createdAt: -1 }).lean(),
    Payment.find({ ...scope, purpose: "restaurant_order", restaurantOrder: { $exists: true }, paymentStatus: { $in: ["completed", "partially_refunded", "refunded", "posted_to_folio"] },
      ...between("paymentDate", timezone, start, end)
    }).lean()
  ]);
  const placed = new Set(orders.map(order => String(order._id)));
  const earlierOrderIds = [...new Set(periodPayments.flatMap(payment => rawAllocations(payment).map(row => row.restaurantOrder)))]
    .filter(id => id && !placed.has(String(id)));
  const earlierOrders = await RestaurantOrder.find({ ...scope, _id: { $in: earlierOrderIds } }).lean();
  const historyOrders = [...orders, ...earlierOrders].sort((a, b) => b.createdAt - a.createdAt);
  const allPayments = historyOrders.length ? await Payment.find({ ...scope, purpose: "restaurant_order", restaurantOrder: { $in: historyOrders.map(row => row._id) } }).sort({ createdAt: -1 }).lean() : [];
  const payments = new Map();
  for (const row of allPayments) for (const allocation of rawAllocations(row)) {
    if (!payments.has(allocation.restaurantOrder)) payments.set(allocation.restaurantOrder, { ...row, allocatedAmount: allocation.amount });
  }
  const balanceByOrder = new Map(orderBalances(historyOrders, allPayments).map(row => [String(row.order._id), row]));
  const history = historyOrders.map(order => ({
    ...order, payment: payments.get(String(order._id)) || null,
    payments: allPayments.filter(paymentRow => rawAllocations(paymentRow).some(allocation => allocation.restaurantOrder === String(order._id))),
    amountPaid: (balanceByOrder.get(String(order._id))?.amountPaid || 0) / 100,
    balanceDue: (balanceByOrder.get(String(order._id))?.balanceDue || 0) / 100
  }));
  const placedBalances = orders.map(order => balanceByOrder.get(String(order._id)));
  const placedStatuses = placedBalances.map(balance => balance?.balanceDue === 0 && balance?.amountPaid > 0 ? "completed" : balance?.amountPaid > 0 ? "partially_paid" : "unpaid");
  const collected = periodPayments.filter(payment => ["completed", "partially_refunded", "refunded"].includes(payment.paymentStatus));
  const totals = sumByCurrency(orders.map(order => ({ currency: order.currency, amount: order.total })));
  const averages = Object.fromEntries(Object.entries(totals).map(([currency, total]) => [
    currency, money(total / orders.filter(order => order.currency === currency).length)
  ]));
  const refunds = sumByCurrency(collected.map(payment => ({ currency: payment.currency, amount: payment.refundAmount || 0 })));
  const revenueByDay = new Map();
  for (const payment of collected) {
    const day = localDate(payment.paymentDate, timezone);
    const row = revenueByDay.get(day) || { date: day, gross: {}, refunds: {}, net: {} };
    row.gross[payment.currency] = money((row.gross[payment.currency] || 0) + payment.amount);
    row.refunds[payment.currency] = money((row.refunds[payment.currency] || 0) + (payment.refundAmount || 0));
    row.net[payment.currency] = money((row.net[payment.currency] || 0) + Math.max(0, payment.amount - (payment.refundAmount || 0)));
    revenueByDay.set(day, row);
  }
  const menuTotals = new Map();
  for (const order of orders) for (const item of order.items) {
    const quantity = Math.max(0, item.quantity - (item.cancelledQuantity || 0));
    if (!quantity) continue;
    const key = String(item.menuItem);
    const current = menuTotals.get(key) || { menuItem: item.menuItem, name: item.name, quantity: 0, revenue: 0, currency: order.currency };
    current.quantity += quantity;
    current.revenue = money(current.revenue + item.unitPrice * quantity);
    menuTotals.set(key, current);
  }
  const kitchenTickets = await KitchenTicket.find({ ...scope, ...between("submittedAt", timezone, start, end) }).lean();
  const completedTickets = kitchenTickets.filter(ticket => ticket.servedAt);
  const kitchenPerformance = {
    tickets: kitchenTickets.length,
    served: completedTickets.length,
    cancelled: kitchenTickets.filter(ticket => ticket.status === "CANCELLED").length,
    itemsServed: kitchenTickets.reduce((sum, ticket) => sum + ticket.lines.filter(line => line.status === "SERVED").reduce((subtotal, line) => subtotal + line.quantity, 0), 0),
    averageMinutesToServe: completedTickets.length ? Number((completedTickets.reduce((sum, ticket) => sum + (ticket.servedAt - ticket.submittedAt) / 60000, 0) / completedTickets.length).toFixed(1)) : null
  };
  const diningSessions = await DiningSession.find({ ...scope, ...between("startedAt", timezone, start, end) }).select("table guestCount startedAt endedAt").populate("table", "tableNumber").lean();
  const tableTotals = new Map();
  for (const row of diningSessions) {
    const key = String(row.table?._id || row.table || "unassigned");
    const current = tableTotals.get(key) || { table: row.table?.tableNumber || "Unassigned", sessions: 0, covers: 0, occupiedMinutes: 0 };
    current.sessions += 1; current.covers += row.guestCount;
    if (row.endedAt) current.occupiedMinutes += Math.max(0, (row.endedAt - row.startedAt) / 60000);
    else if (row.status !== "COMPLETED") current.occupiedMinutes += Math.max(0, (Date.now() - row.startedAt) / 60000);
    tableTotals.set(key, current);
  }
  const tables = await RestaurantTable.countDocuments({ ...scope, active: true });
  return {
    today, from: start, to: end, orders: orders.length,
    paidOrders: placedStatuses.filter(status => status === "completed").length,
    unpaidOrders: placedStatuses.filter(status => status !== "completed").length,
    folioOrders: orders.filter(order => allPayments.some(payment => payment.paymentStatus === "posted_to_folio" && rawAllocations(payment).some(allocation => allocation.restaurantOrder === String(order._id)))).length,
    averageOrderValue: averages, collectedSales: sumByCurrency(collected.map(payment => ({ currency: payment.currency, amount: Math.max(0, payment.amount - (payment.refundAmount || 0)) }))),
    outstandingSales: sumByCurrency(orders.map(order => ({ currency: order.currency, amount: (balanceByOrder.get(String(order._id))?.balanceDue || 0) / 100 }))),
    cash: sumByCurrency(collected.filter(payment => payment.paymentMethod === "Cash").map(payment => ({ currency: payment.currency, amount: Math.max(0, payment.amount - (payment.refundAmount || 0)) }))),
    card: sumByCurrency(collected.filter(payment => payment.paymentMethod === "Card").map(payment => ({ currency: payment.currency, amount: Math.max(0, payment.amount - (payment.refundAmount || 0)) }))),
    payHere: sumByCurrency(collected.filter(payment => payment.paymentMethod === "PayHere").map(payment => ({ currency: payment.currency, amount: Math.max(0, payment.amount - (payment.refundAmount || 0)) }))),
    folioPosted: sumByCurrency(periodPayments.filter(payment => payment.paymentStatus === "posted_to_folio")),
    refunds, revenueByDay: [...revenueByDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    menuPerformance: [...menuTotals.values()].sort((a, b) => b.revenue - a.revenue),
    kitchenPerformance,
    tableUtilization: [...tableTotals.values()].sort((a, b) => b.sessions - a.sessions),
    activeTables: tables,
    history
  };
});

exports.sessions = handle(async (req, { scope }) => diningSessions.listSessions({ ...scope, status: req.query.status }));
exports.staff = handle(async (req, { scope }) => User.find({ status: "Active", role: { $in: ["staff", "manager", "admin"] }, $or: [{ property: scope.property }, { allowedProperties: scope.property }] }).select("name role").sort({ name: 1 }).limit(500).lean());
exports.session = handle(async (req, { scope }) => {
  const result = await diningSessions.getSession({ ...scope, sessionId: objectId(req.params.sessionId, "session ID") });
  if (!result) fail(404, "Dining session not found");
  return result;
});
exports.generateSessionInvoice = handle(async (req, { scope }) => {
  const invoice = await diningSessions.generateInvoice({ ...scope, sessionId: objectId(req.params.sessionId, "session ID"), userId: req.user.id });
  if (!invoice) fail(404, "Dining session not found");
  return invoice;
});
exports.kitchenQueue = handle(async (req, { scope }) => kitchenTickets.listQueue({ ...scope, status: req.query.status }));
exports.updateKitchenTicket = handle(async (req, { scope }) => {
  const ticket = await kitchenTickets.updateTicket({ ...scope, ticketId: objectId(req.params.ticketId, "ticket ID"), status: req.body?.status, lineId: req.body?.lineId, reason: req.body?.reason, userId: req.user.id });
  if (!ticket) fail(404, "Kitchen ticket not found");
  return ticket;
});
exports.updateSession = handle(async (req, { scope }) => {
  const sessionId = objectId(req.params.sessionId, "session ID");
  const action = req.body?.action;
  if (action === "status") {
    const updated = await diningSessions.setSessionStatus({ ...scope, sessionId, status: req.body.status, userId: req.user.id });
    if (!updated) fail(404, "Dining session not found");
    return updated;
  }
  if (action === "transfer") return diningSessions.transferTable({ ...scope, sessionId, tableId: objectId(req.body.tableId, "table ID"), userId: req.user.id, timezone: req.property?.timezone });
  if (action === "waiter") {
    const waiterId = req.body.waiterId ? objectId(req.body.waiterId, "waiter ID") : null;
    if (waiterId && !await User.exists({ _id: waiterId, status: "Active", $or: [{ property: scope.property }, { allowedProperties: scope.property }] })) fail(404, "Active waiter not found in this property");
    const result = await diningSessions.assignWaiter({ ...scope, sessionId, waiterId, userId: req.user.id });
    if (!result) fail(404, "Open dining session not found");
    return result;
  }
  fail(400, "Unknown dining session action");
});
