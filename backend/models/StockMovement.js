const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant" },
  ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true }, location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true },
  type: { type: String, enum: ["OPENING_BALANCE", "PURCHASE_RECEIPT", "PRODUCTION_CONSUMPTION", "RAW_MATERIAL_WASTE", "STOCK_ADJUSTMENT_IN", "STOCK_ADJUSTMENT_OUT", "TRANSFER_OUT", "TRANSFER_IN", "SUPPLIER_RETURN", "RAW_MATERIAL_RETURN", "REVERSAL"], required: true },
  quantity: { type: Number, required: true, min: 0 }, direction: { type: String, enum: ["IN", "OUT"], required: true },
  unitCost: { type: Number, required: true, min: 0 }, totalValue: { type: Number, required: true, min: 0 },
  balanceBefore: { type: Number, required: true, min: 0 }, balanceAfter: { type: Number, required: true, min: 0 },
  sourceType: { type: String, required: true }, sourceId: mongoose.Schema.Types.ObjectId, idempotencyKey: { type: String, required: true },
  relatedMovement: { type: mongoose.Schema.Types.ObjectId, ref: "StockMovement" },
  batchAllocations: [{ batch: { type: mongoose.Schema.Types.ObjectId, ref: "InventoryBatch" }, quantity: Number, unitCost: Number }],
  reason: { type: String, trim: true, default: "" },
  performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, effectiveAt: { type: Date, default: Date.now }, postedAt: { type: Date, default: Date.now }
}, { timestamps: true, strict: "throw" });
schema.index({ property: 1, idempotencyKey: 1 }, { unique: true }); schema.index({ property: 1, ingredient: 1, location: 1, createdAt: -1 }); schema.index({ property: 1, sourceType: 1, sourceId: 1 });
schema.pre("findOneAndUpdate", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("findOneAndReplace", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("updateOne", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("updateMany", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("replaceOne", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("findOneAndDelete", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("deleteOne", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("deleteMany", function() { throw new Error("Posted stock movements are immutable"); });
schema.pre("deleteOne", { document: true, query: false }, function() { throw new Error("Posted stock movements are immutable"); });
module.exports = mongoose.model("StockMovement", schema);
