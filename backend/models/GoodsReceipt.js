const mongoose = require("mongoose");
const line = new mongoose.Schema({
  purchaseOrderLine: { type: mongoose.Schema.Types.ObjectId }, ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient", required: true },
  acceptedQuantity: { type: Number, required: true, min: 0 }, rejectedQuantity: { type: Number, min: 0, default: 0 }, purchaseUnit: { type: String, required: true },
  conversionToBase: { type: Number, required: true, min: 0.000001 }, unitCost: { type: Number, required: true, min: 0 },
  batchNumber: String, manufactureDate: Date, expiryDate: Date
});
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, number: { type: String, required: true },
  purchaseOrder: { type: mongoose.Schema.Types.ObjectId, ref: "PurchaseOrder", required: true }, supplier: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier", required: true },
  supplierInvoiceReference: String, location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true }, lines: { type: [line], validate: v => v.length > 0 },
  receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  receivedAt: { type: Date, default: Date.now }, postedAt: Date, postingStatus: { type: String, enum: ["DRAFT", "POSTED", "CANCELLED"], default: "DRAFT" }, notes: String
}, { timestamps: true });
schema.index({ property: 1, number: 1 }, { unique: true }); schema.index({ property: 1, purchaseOrder: 1 });
module.exports = mongoose.model("GoodsReceipt", schema);
