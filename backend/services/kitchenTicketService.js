const KitchenTicket = require("../models/KitchenTicket");
const FoodFulfillment = require("../models/FoodFulfillment");
const RestaurantOrder = require("../models/RestaurantOrder");
const Payment = require("../models/Payment");
const RestaurantWaste = require("../models/RestaurantWaste");
const transitions = { NEW: ["ACCEPTED", "CANCELLED"], ACCEPTED: ["PREPARING", "CANCELLED"], PREPARING: ["READY", "CANCELLED"], READY: ["SERVED", "CANCELLED"], SERVED: [], CANCELLED: [] };
const canTransition = (from, to) => Boolean(transitions[from]?.includes(to));

async function createForOrder(order, reservation, userId, session) {
  const prior = await KitchenTicket.findOne({ property: order.property, order: order._id }).session(session);
  if (prior) {
    const expected = order.items.map(item => ({
      lineId: item.lineId, menuItem: String(item.menuItem), name: item.name,
      quantity: item.quantity, specialInstructions: item.specialInstructions || ""
    }));
    const matches = prior.lines.length === expected.length && prior.lines.every((line, index) => {
      const wanted = expected[index];
      return line.lineId === wanted.lineId && String(line.menuItem) === wanted.menuItem &&
        line.name === wanted.name && line.quantity === wanted.quantity &&
        (line.specialInstructions || "") === wanted.specialInstructions;
    });
    if (matches) return prior;
    if (prior.status !== "NEW" || prior.lines.some(line => line.status !== "NEW")) {
      throw Object.assign(new Error("Kitchen ticket has already started; submit changed items as a new order round"), { statusCode: 409 });
    }
    prior.lines = expected.map(line => ({ ...line, status: "NEW" }));
    prior.auditHistory.push({ action: "KOT_UPDATED_BEFORE_ACCEPTANCE", actor: userId });
    await prior.save({ session });
    return prior;
  }
  try {
    const data = { property: order.property, restaurant: order.restaurant, order: order._id, diningSession: order.diningSession, reservation: reservation._id, ticketNumber: `KOT-${order.orderNumber}`, tableNumber: order.tableNumber, lines: order.items.map(item => ({ lineId: item.lineId, menuItem: item.menuItem, name: item.name, quantity: item.quantity, specialInstructions: item.specialInstructions || "" })), createdBy: userId, auditHistory: [{ action: "KOT_SUBMITTED", actor: userId }] };
    if (session) {
      const [created] = await KitchenTicket.create([data], { session });
      return created;
    }
    return await KitchenTicket.create(data);
  } catch (error) {
    if (error.code === 11000) return KitchenTicket.findOne({ property: order.property, order: order._id }).session(session);
    throw error;
  }
}

async function listQueue({ property, restaurant, status }) {
  return KitchenTicket.find({ property, restaurant, ...(status ? { status } : { status: { $nin: ["SERVED", "CANCELLED"] } }) }).sort({ submittedAt: 1 }).limit(250).populate("reservation", "customerName guestCount date time").lean();
}

async function updateTicket({ property, restaurant, ticketId, status, lineId, reason, userId }) {
  return require("mongoose").connection.transaction(async session => {
    const ticket = await KitchenTicket.findOneAndUpdate({ _id: ticketId, property, restaurant }, { $inc: { __v: 1 } }, { new: true, session });
    if (!ticket) return null;
    const target = lineId ? ticket.lines.find(line => line.lineId === lineId) : null;
    if (lineId && !target) throw Object.assign(new Error("Kitchen ticket line not found"), { statusCode: 404 });
    const current = target ? target.status : ticket.status;
    if (current === status) return ticket;
    if (!canTransition(current, status)) throw Object.assign(new Error(`Kitchen status cannot transition from ${current} to ${status}`), { statusCode: 409 });
    if (status === "CANCELLED" && (typeof reason !== "string" || !reason.trim())) throw Object.assign(new Error("A reason is required to cancel kitchen items"), { statusCode: 400 });
    if (status === "CANCELLED") {
      const order = await RestaurantOrder.findOne({ _id: ticket.order, property, restaurant }).session(session);
      if (!order || order.settlementStarted) throw Object.assign(new Error("Settled orders cannot be cancelled; use the authorized refund workflow"), { statusCode: 409 });
      const existingPayments = await Payment.exists({ property, restaurantOrder: order._id, paymentStatus: { $in: ["pending", "processing", "completed", "posted_to_folio"] } }).session(session);
      if (existingPayments) throw Object.assign(new Error("Order has a payment attempt; reconcile or refund it before cancelling"), { statusCode: 409 });
      const selectedLines = lineId ? [lineId] : ticket.lines.filter(line => transitions[line.status]?.includes("CANCELLED")).map(line => line.lineId);
      const candidates = await FoodFulfillment.find({ property, order: order._id, lineId: { $in: selectedLines }, status: { $in: ["PREPARED", "SERVED"] } }).select("_id").session(session).lean();
      const fulfilled = [];
      for (const candidate of candidates) {
        const locked = await FoodFulfillment.findOneAndUpdate({ property, _id: candidate._id, status: { $in: ["PREPARED", "SERVED"] } }, { $inc: { __v: 1 } }, { new: true, session });
        if (locked) fulfilled.push(locked);
      }
      if (fulfilled.some(row => row.status === "SERVED")) throw Object.assign(new Error("Served portions cannot be cancelled; use the authorized refund workflow"), { statusCode: 409 });
      for (const row of fulfilled) {
        const priorWaste = await RestaurantWaste.aggregate([
          { $match: { property, fulfillment: row._id, status: { $in: ["PENDING", "POSTED"] } } },
          { $group: { _id: null, quantity: { $sum: "$quantity" } } }
        ]).session(session);
        const remainingWaste = Math.max(0, row.preparedQuantity - (priorWaste[0]?.quantity || 0));
        if (remainingWaste > 0) {
          const unitCost = row.preparedQuantity ? row.totalProductionCost / row.preparedQuantity : 0;
          await RestaurantWaste.create([{
            property, restaurant, location: row.location, fulfillment: row._id,
            quantity: remainingWaste, unit: "portion", kind: "PREPARED_FOOD", reason: "CANCELLED_FOOD",
            unitCost, impact: Math.round(remainingWaste * unitCost * 100) / 100,
            status: "PENDING", reportedBy: userId, notes: reason.trim().slice(0, 500)
          }], { session });
        }
      }
      for (const id of selectedLines) {
        const item = order.items.find(value => value.lineId === id);
        if (item) { item.cancelledQuantity = item.quantity; item.cancellationReason = reason.trim().slice(0, 500); item.cancelledAt = new Date(); item.cancelledBy = userId; }
      }
      const net = order.items.reduce((sum, item) => sum + item.unitPrice * Math.max(0, item.quantity - (item.cancelledQuantity || 0)), 0);
      order.subtotal = order.total = Math.round(net * 100) / 100;
      await order.save({ session });
    }
    if (target) { target.status = status; target.updatedAt = new Date(); }
    else ticket.lines.forEach(line => { if (transitions[line.status]?.includes(status)) { line.status = status; line.updatedAt = new Date(); } });
    const lineStatuses = ticket.lines.map(line => line.status);
    if (lineStatuses.every(value => value === "CANCELLED")) ticket.status = "CANCELLED";
    else if (lineStatuses.every(value => value === "SERVED" || value === "CANCELLED")) ticket.status = "SERVED";
    else if (lineStatuses.every(value => ["READY", "SERVED", "CANCELLED"].includes(value))) ticket.status = "READY";
    else if (lineStatuses.some(value => ["PREPARING", "READY", "SERVED"].includes(value))) ticket.status = "PREPARING";
    else if (lineStatuses.some(value => value === "ACCEPTED")) ticket.status = "ACCEPTED";
    if (status === "ACCEPTED") ticket.acceptedAt ||= new Date();
    if (status === "READY") ticket.readyAt = new Date();
    if (status === "SERVED") ticket.servedAt = new Date();
    if (status === "SERVED") {
      const servedLines = lineId ? [lineId] : ticket.lines.filter(line => line.status === "SERVED").map(line => line.lineId);
      await FoodFulfillment.updateMany({ property, order: ticket.order, lineId: { $in: servedLines }, status: "PREPARED" }, { $set: { status: "SERVED" } }, { session });
    }
    ticket.auditHistory.push({ action: `KOT_${status}`, actor: userId, ...(status === "CANCELLED" ? { details: { reason: reason.trim(), preparedWasteRecorded: true } } : {}) });
    await ticket.save({ session });
    return ticket;
  });
}

module.exports = { createForOrder, listQueue, updateTicket, canTransition };
