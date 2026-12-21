const mongoose = require("mongoose");
const { Schema } = mongoose;

const itemSchema = new Schema({
  lineId: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  menuItem: { type: Schema.Types.ObjectId, ref: "RestaurantMenuItem", required: true },
  name: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1 },
  specialInstructions: { type: String, trim: true, maxlength: 500, default: "" },
  cancelledQuantity: { type: Number, min: 0, default: 0 },
  cancellationReason: { type: String, trim: true, maxlength: 500 },
  cancelledAt: Date,
  cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
  unitPrice: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 }
}, { _id: false });

const orderSchema = new Schema({
  property: { type: Schema.Types.ObjectId, ref: "Property", required: true },
  restaurant: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  reservation: { type: Schema.Types.ObjectId, ref: "RestaurantReservation", required: true },
  diningSession: { type: Schema.Types.ObjectId, ref: "DiningSession", index: true },
  idempotencyKey: { type: String, trim: true, maxlength: 120 },
  idempotencyFingerprint: { type: String, match: /^[a-f0-9]{64}$/ },
  orderNumber: { type: String, required: true },
  confirmationNumber: { type: String, required: true },
  customerName: { type: String, required: true },
  tableNumber: String,
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  items: { type: [itemSchema], required: true },
  subtotal: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
  paymentReconciliationRequired: { type: Boolean, default: false },
  settlementStarted: { type: Boolean, default: false }
}, { timestamps: true, optimisticConcurrency: true });

orderSchema.index({ property: 1, restaurant: 1, createdAt: -1 });
orderSchema.index({ property: 1, reservation: 1, createdAt: 1 });
orderSchema.index({ property: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });

module.exports = mongoose.model("RestaurantOrder", orderSchema);
