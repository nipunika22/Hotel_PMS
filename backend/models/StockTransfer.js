const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, number: { type: String, required: true }, ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true },
  fromLocation: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true }, toLocation: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true },
  quantity: { type: Number, required: true, min: 0.000001 }, unitCost: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ["REQUESTED", "APPROVED", "DISPATCHED", "RECEIVED", "CANCELLED"], default: "REQUESTED" },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, dispatchedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  dispatchedAt: Date, receivedAt: Date, outMovement: { type: mongoose.Schema.Types.ObjectId, ref: "StockMovement" }, inMovement: { type: mongoose.Schema.Types.ObjectId, ref: "StockMovement" }, notes: String
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, number: 1 }, { unique: true }); module.exports = mongoose.model("StockTransfer", schema);
