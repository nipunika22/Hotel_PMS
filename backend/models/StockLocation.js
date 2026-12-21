const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true },
  restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant" },
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ["Main storeroom", "Restaurant kitchen", "Cold storage", "Freezer", "Bar storage", "Bakery", "Other"], default: "Main storeroom" },
  active: { type: Boolean, default: true }, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });
schema.index({ property: 1, name: 1 }, { unique: true });
module.exports = mongoose.model("StockLocation", schema);
