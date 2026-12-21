const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant" },
  periodStart: { type: Date, required: true }, periodEnd: { type: Date, required: true },
  budgets: { ingredientPurchasing: { type: Number, min: 0, default: 0 }, productionCost: { type: Number, min: 0, default: 0 }, staff: { type: Number, min: 0, default: 0 }, utilities: { type: Number, min: 0, default: 0 }, waste: { type: Number, min: 0, default: 0 }, maintenance: { type: Number, min: 0, default: 0 }, other: { type: Number, min: 0, default: 0 }, targetRevenue: { type: Number, min: 0, default: 0 }, targetOperatingProfit: { type: Number, min: 0, default: 0 }, targetFoodCostPercent: { type: Number, min: 0, max: 100 } },
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ }, notes: String, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, restaurant: 1, periodStart: 1, periodEnd: 1 }, { unique: true });
module.exports = mongoose.model("RestaurantBudget", schema);
