const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true },
  restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
  sessionReference: { type: String, required: true, trim: true },
  reservation: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantReservation" },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  hotelReservation: { type: mongoose.Schema.Types.ObjectId, ref: "Reservation" },
  guestType: { type: String, enum: ["Hotel Guest", "Outside Guest"], required: true },
  guestName: { type: String, required: true, trim: true },
  roomNumber: { type: String, trim: true, default: "" },
  table: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantTable", required: true },
  guestCount: { type: Number, required: true, min: 1 },
  waiter: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  startedAt: { type: Date, required: true, default: Date.now },
  endedAt: Date,
  status: { type: String, enum: ["OPEN", "ACTIVE", "AWAITING_BILL", "AWAITING_PAYMENT", "SETTLED", "COMPLETED", "CANCELLED"], default: "ACTIVE", index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  auditHistory: [{ action: String, actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, at: { type: Date, default: Date.now }, details: mongoose.Schema.Types.Mixed }]
}, { timestamps: true });
schema.index({ property: 1, sessionReference: 1 }, { unique: true });
schema.index({ property: 1, restaurant: 1, status: 1, startedAt: -1 });
schema.index({ property: 1, reservation: 1 }, { unique: true, partialFilterExpression: { reservation: { $type: "objectId" } } });
module.exports = mongoose.model("DiningSession", schema);
