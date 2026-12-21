const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true },
  ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true },
  batchNumber: { type: String, required: true, trim: true }, receivedQuantity: { type: Number, required: true, min: 0 },
  quantityRemaining: { type: Number, required: true, min: 0 }, unitCost: { type: Number, required: true, min: 0 },
  manufactureDate: Date, expiryDate: Date, sourceReceipt: { type: mongoose.Schema.Types.ObjectId, ref: "GoodsReceipt" },
  status: { type: String, enum: ["AVAILABLE", "DEPLETED", "EXPIRED", "QUARANTINED"], default: "AVAILABLE" }
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, ingredient: 1, location: 1, batchNumber: 1 });
schema.index({ property: 1, location: 1, expiryDate: 1, status: 1 });
module.exports = mongoose.model("InventoryBatch", schema);
