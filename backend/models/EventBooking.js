// backend/models/EventBooking.js
const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema({
  action: {
    type: String,
    required: true
  },
  performedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  timestamp: {
    type: Date,
    default: Date.now
  },
  notes: {
    type: String,
    default: ""
  }
}, { _id: false });

const additionalExpenseSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  quantity: {
    type: Number,
    required: true,
    min: Number.MIN_VALUE
  },
  unitPrice: {
    type: Number,
    required: true,
    min: 0
  },
  lineTotal: {
    type: Number,
    required: true,
    min: 0
  },
  notes: {
    type: String,
    trim: true,
    default: ""
  }
});

const eventBookingSchema = new mongoose.Schema({
  property: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Property",
    required: true,
    index: true
  },
  confirmationNumber: {
    type: String,
    required: true,
    unique: true
  },
  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Event"
  },
  venue: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "EventVenue"
  },
  venueName: {
    type: String,
    default: ""
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  customerName: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    trim: true,
    lowercase: true
  },
  phone: {
    type: String,
    required: true,
    trim: true
  },
  eventType: {
    type: String,
    required: true,
    trim: true
  },
  date: {
    type: String,
    required: true // Format: "YYYY-MM-DD"
  },
  startTime: {
    type: String,
    required: true // Format: "HH:MM"
  },
  endTime: {
    type: String,
    required: true // Format: "HH:MM"
  },
  guestCount: {
    type: Number,
    required: true,
    min: 1
  },
  seatingArrangement: {
    type: String,
    default: ""
  },
  selectedPackage: {
    type: String,
    default: ""
  },
  foodPackage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "FoodPackage"
  },
  foodPackageName: {
    type: String,
    trim: true,
    default: ""
  },
  foodPackageDescription: {
    type: String,
    trim: true,
    default: ""
  },
  foodPackageFoodItems: [{
    type: String,
    trim: true
  }],
  foodPricePerPersonSnapshot: {
    type: Number,
    min: 0
  },
  foodCostSnapshot: {
    type: Number,
    min: 0,
    default: 0
  },
  actualGuestCount: {
    type: Number,
    min: 0,
    validate: {
      validator: (value) => Number.isInteger(value),
      message: "Actual guest count must be a whole number"
    }
  },
  finalFoodCost: {
    type: Number,
    min: 0
  },
  additionalExpenses: {
    type: [additionalExpenseSchema],
    default: []
  },
  additionalExpenseTotal: {
    type: Number,
    min: 0,
    default: 0
  },
  finalPrice: {
    type: Number,
    min: 0
  },
  finalizedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  finalizedAt: {
    type: Date
  },
  billingStatus: {
    type: String,
    enum: ["NOT_FINALIZED", "FINALIZED"],
    default: "NOT_FINALIZED",
    index: true
  },
  billingRevision: {
    type: Number,
    min: 0,
    default: 0
  },
  billingHistory: [{
    revision: { type: Number, required: true, min: 1 },
    actualGuestCount: { type: Number, required: true, min: 0 },
    finalFoodCost: { type: Number, required: true, min: 0 },
    additionalExpenses: { type: [additionalExpenseSchema], default: [] },
    additionalExpenseTotal: { type: Number, required: true, min: 0 },
    finalPrice: { type: Number, required: true, min: 0 },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    changedAt: { type: Date, required: true },
    reason: { type: String, trim: true, default: "" }
  }],
  cateringRequirements: {
    type: String,
    default: ""
  },
  decorationRequirements: {
    type: String,
    default: ""
  },
  equipmentRequirements: {
    type: String,
    default: ""
  },
  specialRequests: {
    type: String,
    default: ""
  },
  status: {
    type: String,
    enum: ["PENDING", "CONFIRMED", "REJECTED", "CANCELLED", "COMPLETED"],
    default: "PENDING"
  },
  internalNotes: {
    type: String,
    default: ""
  },
  rejectionReason: {
    type: String,
    default: ""
  },
  cancellationReason: {
    type: String,
    default: ""
  },
  confirmedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  confirmedAt: {
    type: Date
  },
  estimatedPrice: {
    type: Number,
    default: 0
  },
  basePriceSnapshot: {
    type: Number,
    min: 0
  },
  packagePriceSnapshot: {
    type: Number,
    min: 0
  },
  additionalServiceNames: [{
    type: String,
    trim: true
  }],
  additionalServiceSnapshots: [{
    name: { type: String, trim: true },
    amount: { type: Number, min: 0 },
    currency: { type: String, trim: true, uppercase: true }
  }],
  additionalServiceTotal: {
    type: Number,
    min: 0,
    default: 0
  },
  paymentStatus: {
    type: String,
    enum: ["UNPAID", "PENDING", "PAID", "FAILED", "PARTIALLY_PAID", "REFUNDED"],
    default: "UNPAID",
    index: true
  },
  paidAmount: {
    type: Number,
    min: 0,
    default: 0
  },
  paymentMethod: {
    type: String,
    trim: true
  },
  paidAt: {
    type: Date
  },
  housekeepingTask: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "HousekeepingTask"
  },
  housekeepingStatus: {
    type: String,
    enum: ["NOT_REQUIRED", "PENDING", "ASSIGNED", "IN_PROGRESS", "COMPLETED"],
    default: "NOT_REQUIRED",
    index: true
  },
  currency: {
    type: String,
    default: "LKR"
  },
  auditLog: [auditLogSchema],
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

eventBookingSchema.pre("validate", function(next) {
  if (!this.confirmationNumber) {
    const now = new Date();
    const yearMonth = now.getFullYear().toString().slice(-2) + (now.getMonth() + 1).toString().padStart(2, "0");
    const rand = Math.floor(1000 + Math.random() * 9000);
    this.confirmationNumber = `EVT-${yearMonth}-${rand}`;
  }
  this.updatedAt = Date.now();
  next();
});

eventBookingSchema.index({ property: 1, venue: 1, date: 1, status: 1 });
eventBookingSchema.index({ property: 1, status: 1 });
eventBookingSchema.index({ property: 1, user: 1 });
eventBookingSchema.index({ property: 1, email: 1 });

module.exports = mongoose.model("EventBooking", eventBookingSchema);
