const mongoose = require("mongoose");
const RestaurantReservation = require("../models/RestaurantReservation");
const RestaurantTable = require("../models/RestaurantTable");
const Restaurant = require("../models/Restaurant");
const { intervalsOverlap } = require("./reservationScheduling");
const diningSessions = require("./diningSessionService");
const RestaurantOrder = require("../models/RestaurantOrder");
const Payment = require("../models/Payment");
const { orderBalances } = require("./restaurantBilling");

function conflict(message) {
  throw Object.assign(new Error(message), { statusCode: 409 });
}
function shiftDate(value, amount) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10);
}

async function seatReservation({ property, restaurant, reservationId, userId }) {
  return mongoose.connection.transaction(async session => {
    const reservation = await RestaurantReservation.findOne({
      _id: reservationId, property, restaurant,
      status: { $in: ["PENDING", "CONFIRMED"] }, arrivalStatus: "ARRIVED"
    }).session(session);
    if (!reservation) {
      const exists = await RestaurantReservation.exists({ _id: reservationId, property, restaurant }).session(session);
      if (!exists) throw Object.assign(new Error("Dining reservation not found"), { statusCode: 404 });
      conflict("Only an arrived, active reservation can be seated");
    }
    if (!reservation.table) conflict("This reservation has no assigned table");

    const table = await RestaurantTable.findOne({
      _id: reservation.table, property, restaurant, active: true,
      status: { $in: ["AVAILABLE", "RESERVED"] }
    }).session(session);
    if (!table) conflict("The assigned table is unavailable or belongs to another restaurant");
    if (reservation.guestCount > table.capacity) conflict("The assigned table does not have enough seats for this reservation");

    const occupied = await RestaurantReservation.exists({
      _id: { $ne: reservation._id }, property, restaurant, table: table._id,
      status: "SEATED"
    }).session(session);
    if (occupied) conflict("The assigned table is occupied by another seated guest");

    const tableUpdate = await RestaurantTable.updateOne({
      _id: table._id, property, restaurant, active: true,
      status: { $in: ["AVAILABLE", "RESERVED"] }
    }, { $set: { status: "OCCUPIED" } }, { session });
    if (tableUpdate.modifiedCount !== 1) conflict("The assigned table was just occupied; refresh and retry");

    reservation.status = "SEATED";
    reservation.seatedAt = new Date();
    reservation.seatedBy = userId;
    await reservation.save({ session });
    await diningSessions.startForReservation(reservation, userId, session);
    return reservation;
  });
}

async function completeReservation({ property, reservationId, userId }) {
  return mongoose.connection.transaction(async session => {
    const reservation = await RestaurantReservation.findOne({ _id: reservationId, property }).session(session);
    if (!reservation) return null;
    if (reservation.status !== "SEATED") return reservation;
    const diningSession = await diningSessions.getSessionRecord({ property, reservationId, session });
    if (diningSession && diningSession.status !== "SETTLED") conflict("Settle the dining session before completing the reservation or releasing its table");
    if (!diningSession) {
      const orders = await RestaurantOrder.find({ property, reservation: reservation._id }).session(session).lean();
      if (orders.length) {
        const payments = await Payment.find({ property, restaurantOrder: { $in: orders.map(row => row._id) }, purpose: "restaurant_order" }).session(session).lean();
        if (orderBalances(orders, payments).some(row => row.balanceDue > 0)) conflict("Settle all dining orders before completing the reservation");
      }
    }
    if (reservation.table) {
      const released = await RestaurantTable.updateOne({
        _id: reservation.table, property, restaurant: reservation.restaurant, status: "OCCUPIED"
      }, { $set: { status: "CLEANING" } }, { session });
      if (released.modifiedCount !== 1) conflict("The assigned table state changed; refresh before completing this reservation");
    }
    reservation.status = "COMPLETED";
    await reservation.save({ session });
    if (diningSession) await diningSessions.completeForReservation(reservation, userId, session);
    return reservation;
  });
}

async function assignReservationTable({ property, reservationId, tableId, userId, timezone }) {
  return mongoose.connection.transaction(async session => {
    const reservation = await RestaurantReservation.findOne({ _id: reservationId, property, status: { $in: ["PENDING", "CONFIRMED"] }, arrivalStatus: { $ne: "ARRIVED" } }).session(session);
    if (!reservation) conflict("Only an upcoming, not-arrived reservation can be reassigned");
    const restaurant = await Restaurant.findOneAndUpdate({ _id: reservation.restaurant, property, active: true }, { $inc: { reservationAllocationVersion: 1 } }, { new: true, session });
    if (!restaurant) conflict("Restaurant is unavailable");
    const table = await RestaurantTable.findOne({ _id: tableId, property, restaurant: reservation.restaurant, active: true, status: { $in: ["AVAILABLE", "RESERVED"] } }).session(session);
    if (!table) conflict("Table is inactive, unavailable, or belongs to another restaurant/property");
    if (table.capacity < reservation.guestCount) conflict("Table capacity is below reservation guest count");
    const others = await RestaurantReservation.find({ _id: { $ne: reservation._id }, property, restaurant: reservation.restaurant, table: table._id, date: { $gte: shiftDate(reservation.date, -1), $lte: shiftDate(reservation.date, 1) }, status: { $in: ["PENDING", "CONFIRMED", "SEATED"] } }).session(session).lean();
    const candidate = reservation.toObject();
    if (others.some(row => intervalsOverlap(row, candidate, { timezone: timezone || reservation.schedulingTimezone || "Asia/Colombo", turnaroundMinutes: restaurant.reservationTurnaroundMinutes ?? 15 }))) conflict("Table has an overlapping active reservation");
    const previousTable = reservation.table;
    reservation.table = table._id;
    reservation.modificationHistory.push({ changedBy: userId, changes: { table: { from: String(previousTable || ""), to: String(table._id) } } });
    await reservation.save({ session });
    return reservation;
  });
}

module.exports = { seatReservation, completeReservation, assignReservationTable };
