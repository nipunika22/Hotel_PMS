const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant", required: true },
  location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation" }, ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient" },
  fulfillment: { type: mongoose.Schema.Types.ObjectId, ref: "FoodFulfillment" }, quantity: { type: Number, required: true, min: 0.000001 }, unit: { type: String, required: true },
  kind: { type: String, enum: ["RAW_INGREDIENT", "PREPARED_FOOD", "BUFFET_LEFTOVER", "INVENTORY_DISCREPANCY", "OTHER"], required: true },
  reason: { type: String, enum: ["EXPIRED", "SPOILED", "DAMAGED", "PREPARATION_WASTE", "OVERPRODUCTION", "CANCELLED_FOOD", "BUFFET_LEFTOVER", "OTHER"], required: true },
  unitCost: { type: Number, required: true, min: 0 }, impact: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED", "POSTED"], default: "PENDING" },
  reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, approvedAt: Date, wasteDate: { type: Date, default: Date.now }, notes: String, movement: { type: mongoose.Schema.Types.ObjectId, ref: "StockMovement" }
}, { timestamps: true });
schema.index({ property: 1, restaurant: 1, wasteDate: -1 });
module.exports = mongoose.model("RestaurantWaste", schema);
