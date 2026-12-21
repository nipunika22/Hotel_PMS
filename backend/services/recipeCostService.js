const mongoose = require("mongoose");
const MenuRecipe = require("../models/MenuRecipe");
const RestaurantMenuItem = require("../models/RestaurantMenuItem");
const Ingredient = require("../models/Ingredient");
const StockBalance = require("../models/StockBalance");
const { conversionFactor } = require("./unitConversionService");
const { money, fail } = require("./inventoryService");

async function createRecipe({ property, restaurant, userId, input, previousId }) {
  return mongoose.connection.transaction(async session => {
    const item = await RestaurantMenuItem.findOne({ _id: input.menuItem, property, restaurant }).session(session);
    if (!item) fail(404, "Menu item not found in this restaurant and property");
    if (!Array.isArray(input.lines) || !input.lines.length) fail(400, "Recipe requires at least one ingredient");
    const ingredients = await Ingredient.find({ property, active: true, _id: { $in: input.lines.map(line => line.ingredient) } }).session(session);
    if (ingredients.length !== new Set(input.lines.map(line => String(line.ingredient))).size) fail(400, "Recipe ingredient not found in this property");
    const byId = new Map(ingredients.map(row => [String(row._id), row]));
    const lines = input.lines.map(row => {
      const ingredient = byId.get(String(row.ingredient));
      return { ingredient: ingredient._id, quantity: row.quantity, unit: row.unit, conversionToBase: conversionFactor(row.unit, ingredient) };
    });
    const latest = await MenuRecipe.findOne({ property, menuItem: item._id }).sort({ version: -1 }).session(session);
    const version = (latest?.version || 0) + 1;
    const [recipe] = await MenuRecipe.create([{
      property, restaurant, menuItem: item._id, version, name: input.name || item.name, yieldPortions: input.yieldPortions,
      lines, preparationInstructions: input.preparationInstructions, createdBy: userId,
      status: previousId ? "DRAFT" : "DRAFT"
    }], { session });
    return recipe;
  });
}

async function approveRecipe({ property, recipeId, userId }) {
  return mongoose.connection.transaction(async session => {
    const recipe = await MenuRecipe.findOne({ property, _id: recipeId }).session(session);
    if (!recipe) fail(404, "Recipe not found");
    if (recipe.status === "APPROVED") return recipe;
    await MenuRecipe.updateMany({ property, menuItem: recipe.menuItem, status: "APPROVED", active: true }, { $set: { status: "SUPERSEDED", active: false } }, { session });
    recipe.status = "APPROVED"; recipe.active = true; recipe.approvedBy = userId; recipe.approvedAt = new Date();
    await recipe.save({ session }); return recipe;
  });
}

async function analyzeRecipe({ property, recipeId, locationId }) {
  const recipe = await MenuRecipe.findOne({ property, _id: recipeId }).populate("menuItem", "name price currency").populate("lines.ingredient", "name baseUnit").lean();
  if (!recipe) fail(404, "Recipe not found");
  const rows = await Promise.all(recipe.lines.map(async line => {
    const filter = { property, ingredient: line.ingredient._id };
    if (locationId) filter.location = locationId;
    const balances = await StockBalance.find(filter).lean();
    const totalQty = balances.reduce((sum, row) => sum + row.quantityOnHand, 0);
    const totalValue = balances.reduce((sum, row) => sum + row.quantityOnHand * row.averageUnitCost, 0);
    const unitCost = totalQty ? totalValue / totalQty : 0;
    const neededBase = line.quantity * line.conversionToBase / recipe.yieldPortions;
    const requiredForBatch = line.quantity * line.conversionToBase;
    return { ingredient: line.ingredient, requiredBasePerPortion: neededBase, availableQuantity: totalQty, unitCost, costPerPortion: money(neededBase * unitCost), shortageForBatch: Math.max(0, requiredForBatch - totalQty), hasStockCost: totalQty > 0 };
  }));
  const foodCost = money(rows.reduce((sum, row) => sum + row.costPerPortion, 0));
  const sellingPrice = Number(recipe.menuItem.price) || 0;
  return { recipe, lines: rows, foodCost, sellingPrice, foodCostPercent: sellingPrice > 0 ? money(foodCost / sellingPrice * 100) : null, grossProfit: sellingPrice > 0 ? money(sellingPrice - foodCost) : null, grossMarginPercent: sellingPrice > 0 ? money((sellingPrice - foodCost) / sellingPrice * 100) : null, fullyCosted: rows.every(row => row.hasStockCost) };
}

module.exports = { createRecipe, approveRecipe, analyzeRecipe };
