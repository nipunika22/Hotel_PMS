const mongoose = require("mongoose");

const foodPackageSchema = new mongoose.Schema({
  property: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Property",
    required: true,
    index: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true,
    default: ""
  },
  foodItems: {
    type: [{
      type: String,
      trim: true
    }],
    required: true,
    validate: {
      validator: (items) => Array.isArray(items) &&
        items.length > 0 &&
        items.every((item) => typeof item === "string" && item.trim().length > 0),
      message: "At least one non-empty food item is required"
    }
  },
  pricePerPerson: {
    type: Number,
    required: true,
    min: [Number.MIN_VALUE, "Price per person must be greater than zero"],
    validate: {
      validator: Number.isFinite,
      message: "Price per person must be a finite number"
    }
  },
  currency: {
    type: String,
    default: "LKR",
    uppercase: true,
    trim: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  }
}, { timestamps: true });

foodPackageSchema.index(
  { property: 1, name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } }
);
foodPackageSchema.index({ property: 1, isActive: 1, name: 1 });

module.exports = mongoose.model("FoodPackage", foodPackageSchema);
