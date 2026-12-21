const mongoose = require("mongoose");
const lineSchema = new mongoose.Schema({ lineId: { type: String, required: true }, menuItem: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantMenuItem", required: true }, name: { type: String, required: true }, quantity: { type: Number, required: true, min: 1 }, specialInstructions: { type: String, trim: true, maxlength: 500, default: "" }, status: { type: String, enum: ["NEW", "ACCEPTED", "PREPARING", "READY", "SERVED", "CANCELLED"], default: "NEW" }, updatedAt: Date }, { _id: false });
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true },
  restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
  ticketNumber: { type: String, required: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantOrder", required: true },
  diningSession: { type: mongoose.Schema.Types.ObjectId, ref: "DiningSession" },
  reservation: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantReservation", required: true },
  tableNumber: String,
  status: { type: String, enum: ["NEW", "ACCEPTED", "PREPARING", "READY", "SERVED", "CANCELLED"], default: "NEW", index: true },
  lines: { type: [lineSchema], required: true },
  submittedAt: { type: Date, default: Date.now },
  acceptedAt: Date, readyAt: Date, servedAt: Date,
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  auditHistory: [{ action: String, actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, at: { type: Date, default: Date.now }, details: mongoose.Schema.Types.Mixed }]
}, { timestamps: true });
schema.index({ property: 1, order: 1 }, { unique: true });
schema.index({ property: 1, restaurant: 1, status: 1, submittedAt: 1 });
module.exports = mongoose.model("KitchenTicket", schema);
