const mongoose = require("mongoose");
const PurchaseOrder = require("../models/PurchaseOrder");
const GoodsReceipt = require("../models/GoodsReceipt");
const Supplier = require("../models/Supplier");
const Ingredient = require("../models/Ingredient");
const StockLocation = require("../models/StockLocation");
const { applyMovement, money, fail } = require("./inventoryService");

async function createPurchaseOrder({ property, restaurant, currency, userId, input }) {
  return mongoose.connection.transaction(async session => {
    const [supplier, location] = await Promise.all([
      Supplier.findOne({ _id: input.supplier, property, active: true }).session(session),
      StockLocation.findOne({ _id: input.location, property, active: true }).session(session)
    ]);
    if (!supplier || !location) fail(404, "Select an active supplier and stock location from this property");
    if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 200) fail(400, "Purchase order must contain 1 to 200 lines");
    const ids = input.lines.map(line => line.ingredient);
    const ingredients = await Ingredient.find({ property, active: true, _id: { $in: ids } }).session(session);
    if (ingredients.length !== new Set(ids.map(String)).size) fail(400, "Each purchase line must reference one active property ingredient");
    const byId = new Map(ingredients.map(row => [String(row._id), row]));
    const lines = input.lines.map(row => {
      const ingredient = byId.get(String(row.ingredient));
      if (!Number.isFinite(row.quantity) || row.quantity <= 0 || !Number.isFinite(row.unitPrice) || row.unitPrice < 0) fail(400, "Purchase quantity and unit price are invalid");
      return { ingredient: ingredient._id, quantityOrdered: row.quantity, quantityReceived: 0, purchaseUnit: ingredient.purchaseUnit, conversionToBase: ingredient.purchaseToBase, unitPrice: money(row.unitPrice), discount: money(Number(row.discount) || 0), tax: money(Number(row.tax) || 0), receivedValue: 0 };
    });
    const subtotal = lines.reduce((sum, row) => sum + row.quantityOrdered * row.unitPrice - row.discount + row.tax, 0);
    const deliveryCharge = money(Number(input.deliveryCharge) || 0);
    const number = `PO-${new Date().toISOString().slice(2, 7).replace("-", "")}-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`;
    const [po] = await PurchaseOrder.create([{
      property, restaurant, number, supplier: supplier._id, location: location._id, orderDate: input.orderDate || new Date(),
      expectedDelivery: input.expectedDelivery, lines, deliveryCharge, currency, total: money(subtotal + deliveryCharge), createdBy: userId, notes: input.notes
    }], { session });
    return po;
  });
}

async function transitionPurchaseOrder({ property, id, user, action }) {
  return mongoose.connection.transaction(async session => {
    const po = await PurchaseOrder.findOne({ property, _id: id }).session(session);
    if (!po) fail(404, "Purchase order not found");
    const transitions = { submit: { DRAFT: "SUBMITTED" }, approve: { SUBMITTED: "APPROVED" }, cancel: { DRAFT: "CANCELLED", SUBMITTED: "CANCELLED", APPROVED: "CANCELLED" }, close: { RECEIVED: "CLOSED" } };
    const next = transitions[action]?.[po.status];
    if (!next) fail(409, `Purchase order cannot ${action} from ${po.status}`);
    if (action === "approve" && !["admin", "manager", "finance", "super_admin"].includes(user.role)) fail(403, "Manager approval is required");
    po.status = next;
    po.revisionHistory.push({ action: action.toUpperCase(), user: user._id, at: new Date() });
    if (action === "approve") { po.approvedBy = user._id; po.approvedAt = new Date(); }
    await po.save({ session }); return po;
  });
}

async function createReceipt({ property, userId, input }) {
  return mongoose.connection.transaction(async session => {
    const po = await PurchaseOrder.findOne({ property, _id: input.purchaseOrder }).session(session);
    if (!po || !["APPROVED", "PARTIALLY_RECEIVED"].includes(po.status)) fail(409, "Only approved, open purchase orders can be received");
    const location = await StockLocation.findOne({ property, _id: po.location, active: true }).session(session);
    if (!location) fail(404, "Purchase order stock location is inactive");
    const lines = (input.lines || []).map(row => {
      const poLine = po.lines.id(row.purchaseOrderLine);
      if (!poLine) fail(400, "Receipt line does not belong to this purchase order");
      if (!Number.isFinite(row.acceptedQuantity) || row.acceptedQuantity < 0 || !Number.isFinite(row.rejectedQuantity || 0) || (row.rejectedQuantity || 0) < 0) fail(400, "Receipt quantities are invalid");
      if (row.acceptedQuantity + poLine.quantityReceived > poLine.quantityOrdered + 1e-6) fail(409, "Over-receiving is not permitted");
      return { purchaseOrderLine: poLine._id, ingredient: poLine.ingredient, acceptedQuantity: row.acceptedQuantity, rejectedQuantity: row.rejectedQuantity || 0, purchaseUnit: poLine.purchaseUnit, conversionToBase: poLine.conversionToBase, unitCost: Number.isFinite(row.unitCost) ? row.unitCost : poLine.unitPrice, batchNumber: row.batchNumber, manufactureDate: row.manufactureDate, expiryDate: row.expiryDate };
    });
    if (!lines.length) fail(400, "At least one receipt line is required");
    const tracked = await Ingredient.find({ property, _id: { $in: lines.map(line => line.ingredient) }, trackExpiry: true }).select("_id").session(session);
    const trackedIds = new Set(tracked.map(row => String(row._id)));
    if (lines.some(line => line.acceptedQuantity > 0 && trackedIds.has(String(line.ingredient)) && (!line.batchNumber || !line.expiryDate))) fail(400, "Expiry-tracked ingredients require a supplier batch number and expiry date");
    if (input.supplierInvoiceReference) {
      const duplicate = await GoodsReceipt.exists({ property, supplier: po.supplier, supplierInvoiceReference: input.supplierInvoiceReference, postingStatus: "POSTED" }).session(session);
      if (duplicate) fail(409, "This supplier invoice has already been posted");
    }
    const [receipt] = await GoodsReceipt.create([{
      property, number: `GR-${new Date().toISOString().slice(2, 7).replace("-", "")}-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`,
      purchaseOrder: po._id, supplier: po.supplier, supplierInvoiceReference: input.supplierInvoiceReference,
      location: po.location, lines, receivedBy: userId, notes: input.notes
    }], { session });
    return receipt;
  });
}

async function postReceipt({ property, receiptId, userId }) {
  return mongoose.connection.transaction(async session => {
    const receipt = await GoodsReceipt.findOne({ property, _id: receiptId }).session(session);
    if (!receipt) fail(404, "Goods receipt not found");
    if (receipt.postingStatus === "POSTED") return receipt;
    if (receipt.postingStatus !== "DRAFT") fail(409, "Receipt cannot be posted in its current state");
    const po = await PurchaseOrder.findOne({ property, _id: receipt.purchaseOrder }).session(session);
    if (!po) fail(404, "Purchase order not found");
    const acceptedGross = receipt.lines.reduce((sum, line) => sum + line.acceptedQuantity * line.unitCost, 0);
    const expectedGross = po.lines.reduce((sum, line) => sum + line.quantityOrdered * line.unitPrice - line.discount + line.tax, 0);
    const deliveryAllocated = expectedGross > 0 ? (po.deliveryCharge || 0) * Math.min(1, acceptedGross / expectedGross) : 0;
    for (const line of receipt.lines) {
      if (!line.acceptedQuantity) continue;
      const poLine = po.lines.id(line.purchaseOrderLine);
      if (!poLine || poLine.quantityReceived + line.acceptedQuantity > poLine.quantityOrdered + 1e-6) fail(409, "Receipt quantity exceeds the remaining purchase order amount");
      const proportion = acceptedGross ? (line.acceptedQuantity * line.unitCost) / acceptedGross : 0;
      const landedUnit = line.unitCost + deliveryAllocated * proportion / line.acceptedQuantity;
      const baseQuantity = line.acceptedQuantity * line.conversionToBase;
      const idempotencyKey = `goods-receipt:${receipt._id}:${line._id}`;
      const tracksExpiry = await Ingredient.exists({ property, _id: line.ingredient, trackExpiry: true }).session(session);
      await applyMovement({ property, ingredient: line.ingredient, location: receipt.location, type: "PURCHASE_RECEIPT", direction: "IN", quantity: baseQuantity, unitCost: landedUnit / line.conversionToBase, sourceType: "GoodsReceipt", sourceId: receipt._id, idempotencyKey, reason: receipt.number, performedBy: userId, batchInfo: tracksExpiry ? { batchNumber: line.batchNumber, manufactureDate: line.manufactureDate, expiryDate: line.expiryDate, sourceReceipt: receipt._id } : undefined, session });
      poLine.quantityReceived += line.acceptedQuantity;
      poLine.receivedValue = money(poLine.receivedValue + line.acceptedQuantity * landedUnit);
    }
    const allReceived = po.lines.every(line => line.quantityReceived + 1e-6 >= line.quantityOrdered);
    const anyReceived = po.lines.some(line => line.quantityReceived > 0);
    po.status = allReceived ? "RECEIVED" : anyReceived ? "PARTIALLY_RECEIVED" : po.status;
    await po.save({ session });
    receipt.postingStatus = "POSTED"; receipt.postedAt = new Date(); receipt.verifiedBy = userId;
    await receipt.save({ session });
    return receipt;
  });
}

module.exports = { createPurchaseOrder, transitionPurchaseOrder, createReceipt, postReceipt };
