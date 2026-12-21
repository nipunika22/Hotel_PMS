// backend/models/Invoice.js
const mongoose = require("mongoose");

const eventInvoiceLineSchema = new mongoose.Schema({
  description: { type: String, trim: true, required: true },
  quantity: { type: Number, min: 0 },
  unitPrice: { type: Number, min: 0 },
  amount: { type: Number, min: 0, required: true }
}, { _id: false });

const eventInvoiceSnapshotSchema = new mongoose.Schema({
  confirmationNumber: String,
  customerName: String,
  email: String,
  phone: String,
  eventType: String,
  venueName: String,
  venueLocation: String,
  eventDate: String,
  startTime: String,
  endTime: String,
  actualGuestCount: Number,
  foodPackageName: String,
  foodPackageDescription: String,
  foodPackageItems: [String],
  foodPricePerPerson: Number,
  venueRentalFee: Number,
  foodCost: Number,
  additionalServices: [eventInvoiceLineSchema],
  additionalExpenses: [eventInvoiceLineSchema],
  paymentMethod: String,
  paymentReference: String,
  paymentDate: Date,
  propertyName: String,
  propertyAddress: String,
  propertyPhone: String,
  propertyEmail: String,
  propertyLogo: String
}, { _id: false });

const invoiceSchema = new mongoose.Schema({
  property: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Property",
    index: true
  },
  invoiceNumber: {
    type: String,
    required: true,
    unique: true
  },
  reservation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Reservation"
  },
  eventBooking: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "EventBooking"
  },
  diningSession: { type: mongoose.Schema.Types.ObjectId, ref: "DiningSession" },
  diningSnapshot: {
    sessionReference: String,
    restaurantName: String,
    guestName: String,
    guestEmail: String,
    guestPhone: String,
    currency: String,
    orders: [{ orderNumber: String, items: [{ name: String, quantity: Number, unitPrice: Number, amount: Number, specialInstructions: String }] }]
  },
  eventSnapshot: {
    type: eventInvoiceSnapshotSchema
  },
  guest: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Guest"
  },
  invoiceDate: {
    type: Date,
    required: true,
    default: Date.now
  },
  checkInDate: {
    type: Date,
    required: false
  },
  checkOutDate: {
    type: Date,
    required: false
  },
  numberOfNights: {
    type: Number,
    required: false
  },
  roomCharges: {
    type: Number,
    required: true
  },
  extraExpenses: [{
    expense: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GuestExpense"
    },
    expenseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GuestExpense"
    },
    category: String,
    description: String,
    date: Date,
    amount: Number,
    quantity: { type: Number, default: 1 },
    unitPrice: Number,
    taxPercentage: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 }
  }],
  totalExtraExpenses: {
    type: Number,
    default: 0
  },
  subtotal: {
    type: Number,
    required: true
  },
  taxPercentage: {
    type: Number,
    default: 0
  },
  taxAmount: {
    type: Number,
    default: 0
  },
  discountAmount: {
    type: Number,
    default: 0
  },
  discountReason: {
    type: String
  },
  totalAmount: {
    type: Number,
    required: true
  },
  advancePaid: {
    type: Number,
    default: 0
  },
  balanceDue: {
    type: Number,
    required: true
  },
  paymentStatus: {
    type: String,
    enum: ["Unpaid", "Partial", "Paid", "Refunded"],
    default: "Unpaid"
  },
  status: {
    type: String,
    enum: ["Draft", "Issued", "Paid", "Cancelled", "Refunded"],
    default: "Issued"
  },
  payments: [{
    paymentDate: Date,
    amount: Number,
    paymentMethod: String,
    transactionId: String,
    notes: String
  }],
  totalPaid: {
    type: Number,
    default: 0
  },
  billingAddress: {
    name: String,
    street: String,
    city: String,
    state: String,
    country: String,
    zipCode: String
  },
  gstNumber: {
    type: String
  },
  companyName: {
    type: String
  },
  travelAgent: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "TravelAgent"
  },
  commissionAmount: {
    type: Number,
    default: 0
  },
  notes: {
    type: String
  },
  generatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

invoiceSchema.pre("validate", async function() {
  if (this.isNew && !this.invoiceNumber) {
    const count = await this.constructor.countDocuments();
    const date = new Date();
    const year = date.getFullYear().toString().slice(-2);
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    this.invoiceNumber = `INV${year}${month}${(count + 1).toString().padStart(5, '0')}`;
  }
});

invoiceSchema.pre("save", function(next) {
  this.updatedAt = Date.now();
  next();
});

// Property-scoped indexes for billing and accounting queries
invoiceSchema.index({ property: 1, paymentStatus: 1, invoiceDate: 1 });
invoiceSchema.index({ property: 1, reservation: 1 });
invoiceSchema.index({ property: 1, diningSession: 1 }, { unique: true, partialFilterExpression: { diningSession: { $type: "objectId" } } });
invoiceSchema.index({ eventBooking: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("Invoice", invoiceSchema);
