const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true },
  code: { type: String, required: true, trim: true, uppercase: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: ["Meat and poultry", "Seafood", "Vegetables", "Fruits", "Dairy", "Grains", "Spices", "Oils", "Beverages", "Bakery", "Frozen products", "Packaging", "Other ingredients"], required: true },
  description: { type: String, trim: true, default: "", maxlength: 1000 },
  baseUnit: { type: String, enum: ["g", "ml", "each"], required: true },
  purchaseUnit: { type: String, trim: true, default: "each" },
  purchaseToBase: { type: Number, min: 0.000001, default: 1 },
  minimumStock: { type: Number, min: 0, default: 0 }, reorderLevel: { type: Number, min: 0, default: 0 }, maximumStock: { type: Number, min: 0 },
  defaultSupplier: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier" }, storageInstructions: { type: String, trim: true, default: "" },
  perishable: { type: Boolean, default: false }, trackExpiry: { type: Boolean, default: false }, active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, code: 1 }, { unique: true }); schema.index({ property: 1, category: 1, active: 1 });
module.exports = mongoose.model("Ingredient", schema);
