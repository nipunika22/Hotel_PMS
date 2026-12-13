const mongoose = require("mongoose");

const allocationSchema = new mongoose.Schema({
  commission: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "TravelAgentCommission",
    required: true
  },
  commissionAmount: { type: Number, required: true, min: 0 },
  cashAmount: { type: Number, required: true, min: 0 },
  creditAmount: { type: Number, required: true, min: 0 }
}, { _id: false });

const travelAgentCommissionPaymentSchema = new mongoose.Schema({
  travelAgent: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "TravelAgent",
    required: true,
    index: true
  },
  paymentReference: { type: String, required: true, unique: true },
  amount: { type: Number, required: true, min: 0 },
  creditApplied: { type: Number, default: 0, min: 0 },
  paymentMethod: {
    type: String,
    enum: ["Cash", "Bank Transfer", "Cheque", "Other", "Credit Offset"],
    required: true
  },
  paymentDate: { type: Date, required: true, default: Date.now },
  externalReference: { type: String, trim: true, default: "", maxlength: 120 },
  notes: { type: String, default: "" },
  allocations: { type: [allocationSchema], validate: value => value.length > 0 },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });

travelAgentCommissionPaymentSchema.index({ travelAgent: 1, paymentDate: -1 });
travelAgentCommissionPaymentSchema.index(
  { "allocations.commission": 1 },
  { unique: true }
);

travelAgentCommissionPaymentSchema.pre("validate", function(next) {
  if (!this.paymentReference) {
    const now = new Date();
    const yearMonth = now.getFullYear().toString().slice(-2) +
      (now.getMonth() + 1).toString().padStart(2, "0");
    const suffix = Math.floor(100000 + Math.random() * 900000);
    this.paymentReference = `TAP-${yearMonth}-${suffix}`;
  }
  next();
});

module.exports = mongoose.model("TravelAgentCommissionPayment", travelAgentCommissionPaymentSchema);
