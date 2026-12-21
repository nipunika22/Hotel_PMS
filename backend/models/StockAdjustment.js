const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true }, kind: { type: String, enum: ["COUNT", "DAMAGED", "EXPIRED", "SPOILED", "MISSING", "FOUND", "CORRECTION"], required: true },
  expectedQuantity: { type: Number, required: true, min: 0 }, actualQuantity: { type: Number, required: true, min: 0 }, adjustment: { type: Number, required: true }, unitCost: { type: Number, required: true, min: 0 }, impact: { type: Number, required: true, min: 0 },
  reason: { type: String, required: true, maxlength: 1000 }, status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED", "POSTED"], default: "PENDING" },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, approvedAt: Date, movement: { type: mongoose.Schema.Types.ObjectId, ref: "StockMovement" }
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, status: 1, createdAt: -1 }); module.exports = mongoose.model("StockAdjustment", schema);
