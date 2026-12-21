const mongoose = require("mongoose");

const financialExpenseSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true },
  expenseReference: { type: String, required: true, unique: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 2000, default: "" },
  category: {
    type: String,
    required: true,
    enum: ["Staff", "Food & Beverage", "Maintenance", "Housekeeping", "Utilities", "Marketing", "Event Operations", "Equipment & Inventory", "Other"]
  },
  department: {
    type: String,
    required: true,
    enum: ["Rooms", "Events", "Restaurant", "Offers", "Administration", "Shared", "Other"],
    default: "Other"
  },
  restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant", index: true },
  sourceClassification: { type: String, enum: ["OPERATING_EXPENSE", "INVENTORY_PURCHASE", "OTHER"], default: "OPERATING_EXPENSE" },
  relatedEntityType: { type: String, enum: ["Reservation", "EventBooking", "RestaurantOrder", "MaintenanceTicket", "Other"] },
  relatedEntity: { type: mongoose.Schema.Types.ObjectId },
  quantity: { type: Number, min: 0.0001, default: 1 },
  unitCost: { type: Number, min: 0, required: true },
  amount: { type: Number, min: 0, required: true },
  currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
  expenseDate: { type: Date, required: true, default: Date.now, index: true },
  paymentMethod: { type: String, enum: ["Cash", "Card", "Bank Transfer", "PayHere", "Other"] },
  paymentStatus: { type: String, enum: ["Pending", "Paid"], default: "Pending", index: true },
  paidAt: Date,
  supplier: { type: String, trim: true, maxlength: 160 },
  receiptReference: { type: String, trim: true, maxlength: 160 },
  notes: { type: String, trim: true, maxlength: 2000 },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  auditHistory: [{
    action: { type: String, required: true },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    timestamp: { type: Date, default: Date.now },
    changes: { type: mongoose.Schema.Types.Mixed }
  }]
}, { timestamps: true, optimisticConcurrency: true });

financialExpenseSchema.pre("validate", function() {
  if (this.isNew && !this.expenseReference) {
    const date = new Date();
    const period = `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, "0")}`;
    this.expenseReference = `EXP-${period}-${this._id.toString().slice(-8).toUpperCase()}`;
  }
  if (Number.isFinite(this.quantity) && Number.isFinite(this.unitCost)) {
    this.amount = Math.round(this.quantity * this.unitCost * 100) / 100;
  }
});

financialExpenseSchema.index({ property: 1, expenseDate: -1 });
financialExpenseSchema.index({ property: 1, paymentStatus: 1, expenseDate: -1 });
financialExpenseSchema.index({ property: 1, restaurant: 1, expenseDate: -1 });

module.exports = mongoose.model("FinancialExpense", financialExpenseSchema);
