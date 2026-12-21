const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true },
  ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true },
  quantityOnHand: { type: Number, min: 0, default: 0 }, reservedQuantity: { type: Number, min: 0, default: 0 },
  averageUnitCost: { type: Number, min: 0, default: 0 }, lastMovementAt: Date, version: { type: Number, default: 0 }
}, { timestamps: true, optimisticConcurrency: true });
schema.virtual("availableQuantity").get(function() { return this.quantityOnHand - this.reservedQuantity; });
schema.virtual("inventoryValue").get(function() { return Math.round(this.quantityOnHand * this.averageUnitCost * 100) / 100; });
schema.index({ property: 1, ingredient: 1, location: 1 }, { unique: true });
schema.set("toJSON", { virtuals: true }); schema.set("toObject", { virtuals: true });
module.exports = mongoose.model("StockBalance", schema);
