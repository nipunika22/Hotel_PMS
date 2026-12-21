const FIXED = Object.freeze({ kg: { dimension: "mass", factor: 1000, base: "g" }, g: { dimension: "mass", factor: 1, base: "g" }, l: { dimension: "volume", factor: 1000, base: "ml" }, ml: { dimension: "volume", factor: 1, base: "ml" }, each: { dimension: "count", factor: 1, base: "each" } });
function conversionFactor(unit, ingredient) {
  const normalized = String(unit || "").trim().toLowerCase();
  const known = FIXED[normalized];
  if (known) {
    if (known.base !== ingredient.baseUnit) throw Object.assign(new Error(`Unit ${unit} is incompatible with ingredient base unit ${ingredient.baseUnit}`), { statusCode: 400 });
    return known.factor;
  }
  if (normalized === String(ingredient.purchaseUnit || "").trim().toLowerCase() && Number.isFinite(ingredient.purchaseToBase) && ingredient.purchaseToBase > 0) return ingredient.purchaseToBase;
  throw Object.assign(new Error(`No conversion is configured for ${unit}`), { statusCode: 400 });
}
function toBase(quantity, unit, ingredient) {
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0) throw Object.assign(new Error("Quantity must be a positive finite number"), { statusCode: 400 });
  return Math.round(quantity * conversionFactor(unit, ingredient) * 1e6) / 1e6;
}
module.exports = { conversionFactor, toBase };
