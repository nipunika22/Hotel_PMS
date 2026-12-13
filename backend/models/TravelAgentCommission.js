const mongoose = require("mongoose");

const adjustmentSchema = new mongoose.Schema({
  amount: { type: Number, required: true },
  refundAmount: { type: Number, default: 0 },
  reason: { type: String, required: true },
  recordedAt: { type: Date, default: Date.now }
}, { _id: false });

const travelAgentCommissionSchema = new mongoose.Schema({
  travelAgent: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "TravelAgent",
    required: true,
    index: true
  },
  reservation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Reservation",
    required: true,
    unique: true,
    index: true
  },
  invoice: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Invoice",
    index: true
  },
  checkoutDate: { type: Date },
  grossCommissionableAmount: { type: Number, default: 0, min: 0 },
  commissionableAmount: { type: Number, default: 0, min: 0 },
  rateSnapshot: { type: Number, default: 0, min: 0, max: 100 },
  rateSnapshotVerified: { type: Boolean, default: false },
  commissionAmount: { type: Number, default: 0, min: 0 },
  refundAmount: { type: Number, default: 0, min: 0 },
  settledAmount: { type: Number, default: 0, min: 0 },
  status: {
    type: String,
    enum: ["Pending", "Unpaid", "Paid", "Cancelled", "Needs Review"],
    default: "Unpaid",
    index: true
  },
  adjustments: [adjustmentSchema]
}, { timestamps: true });

travelAgentCommissionSchema.index({ travelAgent: 1, checkoutDate: -1 });
travelAgentCommissionSchema.index({ travelAgent: 1, status: 1, checkoutDate: -1 });

module.exports = mongoose.model("TravelAgentCommission", travelAgentCommissionSchema);
