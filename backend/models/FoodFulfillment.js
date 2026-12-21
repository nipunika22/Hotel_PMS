const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, index: true }, restaurant: { type: mongoose.Schema.Types.ObjectId, ref: "Restaurant", required: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantOrder", required: true }, reservation: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantReservation", required: true },
  lineId: { type: String, required: true }, menuItem: { type: mongoose.Schema.Types.ObjectId, ref: "RestaurantMenuItem", required: true },
  preparedQuantity: { type: Number, required: true, min: 0.000001 }, recipe: { type: mongoose.Schema.Types.ObjectId, ref: "MenuRecipe", required: true },
  recipeVersion: { type: Number, required: true }, ingredientSnapshots: [{ ingredient: { type: mongoose.Schema.Types.ObjectId, ref: "Ingredient" }, quantity: Number, unitCost: Number, totalCost: Number }],
  totalProductionCost: { type: Number, required: true, min: 0 }, location: { type: mongoose.Schema.Types.ObjectId, ref: "StockLocation", required: true },
  status: { type: String, enum: ["IN_PREPARATION", "PREPARED", "SERVED", "CANCELLED"], default: "IN_PREPARATION" },
  idempotencyKey: { type: String, required: true }, preparedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, preparedAt: { type: Date, default: Date.now }, confirmedAt: Date, reversedFrom: { type: mongoose.Schema.Types.ObjectId, ref: "FoodFulfillment" }
}, { timestamps: true });
schema.index({ property: 1, idempotencyKey: 1 }, { unique: true }); schema.index({ property: 1, order: 1, lineId: 1 });
module.exports = mongoose.model("FoodFulfillment", schema);
