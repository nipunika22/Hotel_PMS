const mongoose = require("mongoose");

const travelAgentAddressSchema = new mongoose.Schema({
  street: { type: String, trim: true },
  city: { type: String, trim: true },
  state: { type: String, trim: true },
  country: { type: String, trim: true },
  zipCode: { type: String, trim: true }
}, { _id: false });

const commissionRateHistorySchema = new mongoose.Schema({
  rate: { type: Number, required: true, min: 0, max: 100 },
  effectiveFrom: { type: Date, required: true },
  effectiveTo: { type: Date },
  verified: { type: Boolean, default: true }
}, { _id: false });

const travelAgentSchema = new mongoose.Schema({
  agentName: {
    type: String,
    required: true,
    trim: true
  },
  companyName: {
    type: String,
    required: true,
    trim: true
  },
  agentCode: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true
  },
  licenseNumber: {
    type: String,
    trim: true
  },
  contactPerson: {
    type: String,
    trim: true
  },
  email: {
    type: String,
    lowercase: true,
    trim: true,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address"]
  },
  phone: {
    type: String,
    trim: true,
    validate: {
      validator(value) {
        if (!value) return true;
        const digits = value.replace(/\D/g, "");
        return /^\+?[0-9().\s-]+$/.test(value) && digits.length >= 7 && digits.length <= 15;
      },
      message: "Enter a valid phone number"
    }
  },
  address: {
    type: travelAgentAddressSchema,
    default: undefined
  },
  commissionRate: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  commissionRateHistory: {
    type: [commissionRateHistorySchema],
    default: []
  },
  paymentTerms: {
    type: String,
    default: "Credit",
    enum: ["Prepaid", "Credit", "COD"],
    trim: true
  },
  creditLimit: {
    type: Number,
    default: 0,
    min: 0
  },
  contractStartDate: {
    type: Date
  },
  contractEndDate: {
    type: Date,
    validate: {
      validator(value) {
        return !value || !this.contractStartDate || value >= this.contractStartDate;
      },
      message: "Contract end date cannot be earlier than contract start date"
    }
  },
  status: {
    type: String,
    enum: ["Active", "Inactive", "Suspended"],
    default: "Active"
  },
  totalBookings: {
    type: Number,
    default: 0
  },
  totalRevenue: {
    type: Number,
    default: 0
  },
  balance: {
    type: Number,
    default: 0
  }
}, { timestamps: true });

module.exports = mongoose.model("TravelAgent", travelAgentSchema);
