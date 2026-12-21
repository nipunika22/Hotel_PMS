const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, code: { type: String, required: true, trim: true, uppercase: true },
  name: { type: String, required: true, trim: true }, contactPerson: String, phone: String, email: { type: String, trim: true, lowercase: true }, address: String,
  ingredientCategories: [String], paymentTerms: { type: String, default: "" }, leadTimeDays: { type: Number, min: 0, default: 0 }, taxRegistration: String,
  notes: String, active: { type: Boolean, default: true }, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ property: 1, code: 1 }, { unique: true });
module.exports = mongoose.model("Supplier", schema);
