const mongoose = require("mongoose");
const line = new mongoose.Schema({
  ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true }, description: String,
  quantityOrdered: { type: Number, required: true, min: 0.000001 }, quantityReceived: { type: Number, min: 0, default: 0 },
  purchaseUnit: { type: String, required: true }, conversionToBase: { type: Number, required: true, min: 0.000001 },
  unitPrice: { type: Number, required: true, min: 0 }, discount: { type: Number, min: 0, default: 0 }, tax: { type: Number, min: 0, default: 0 }, receivedValue: { type: Number, min: 0, default: 0 }
});
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, number: { type: String, required: true },
  supplier: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier", required: true }, location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true },
  restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant" }, orderDate: { type: Date, default: Date.now }, expectedDelivery: Date,
  lines: { type: [line], validate: v => v.length > 0 }, deliveryCharge: { type: Number, min: 0, default: 0 },
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ }, total: { type: Number, min: 0, required: true },
  status: { type: String, enum: ["DRAFT", "SUBMITTED", "APPROVED", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "CANCELLED"], default: "DRAFT" },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, approvedAt: Date,
  notes: String, revisionHistory: [{ action: String, user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, at: Date, changes: mongoose.Schema.Types.Mixed }]
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, number: 1 }, { unique: true }); schema.index({ property: 1, status: 1, orderDate: -1 });
module.exports = mongoose.model("PurchaseOrder", schema);
