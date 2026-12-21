const mongoose = require("mongoose");
const ingredientLine = new mongoose.Schema({
  ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true }, quantity: { type: Number, required: true, min: 0.000001 },
  unit: { type: String, required: true, enum: ["g", "kg", "ml", "l", "each"] }, conversionToBase: { type: Number, required: true, min: 0.000001 }
});
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant", required: true },
  menuItem: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantMenuItem", required: true }, version: { type: Number, required: true, min: 1 },
  name: { type: String, required: true, trim: true }, yieldPortions: { type: Number, required: true, min: 0.000001 },
  lines: { type: [ingredientLine], validate: v => v.length > 0 }, preparationInstructions: String, effectiveAt: { type: Date, default: Date.now },
  status: { type: String, enum: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SUPERSEDED", "REJECTED"], default: "DRAFT" }, active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, approvedAt: Date
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, menuItem: 1, version: 1 }, { unique: true }); schema.index({ property: 1, menuItem: 1, status: 1, active: 1 });
module.exports = mongoose.model("MenuRecipe", schema);
