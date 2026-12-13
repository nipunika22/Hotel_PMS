const mongoose = require("mongoose");
const TravelAgent = require("../models/TravelAgent");
const Reservation = require("../models/Reservation");
const TravelAgentCommission = require("../models/TravelAgentCommission");
const TravelAgentCommissionPayment = require("../models/TravelAgentCommissionPayment");
const {
  getCommissionOverview,
  isValidObjectId,
  roundMoney
} = require("../services/travelAgentCommissionService");
const { runWithOptionalTransaction } = require("../utils/transactionHelper");

const editableFields = [
  "agentName",
  "companyName",
  "agentCode",
  "licenseNumber",
  "contactPerson",
  "email",
  "phone",
  "address",
  "commissionRate",
  "paymentTerms",
  "creditLimit",
  "contractStartDate",
  "contractEndDate",
  "status"
];

const REQUIRED_FIELDS = [
  "agentName",
  "companyName",
  "agentCode",
  "contactPerson",
  "email",
  "phone",
  "contractStartDate"
];
const REQUIRED_ON_UPDATE = ["agentName", "companyName", "agentCode", "contactPerson", "email", "phone"];
const PAYMENT_TERMS = ["Prepaid", "Credit", "COD"];
const AGENT_STATUSES = ["Active", "Inactive", "Suspended"];

function pickEditableFields(body) {
  return Object.fromEntries(
    editableFields
      .filter((field) => Object.prototype.hasOwnProperty.call(body, field))
      .map((field) => [field, body[field]])
  );
}

function validDate(value) {
  if (value === null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function validateAgentFields(fields, { isCreate = false, currentAgent = null } = {}) {
  const requiredFields = isCreate ? REQUIRED_FIELDS : REQUIRED_ON_UPDATE;
  for (const field of requiredFields) {
    if ((isCreate || Object.prototype.hasOwnProperty.call(fields, field)) &&
        (fields[field] === undefined || fields[field] === null || String(fields[field]).trim() === "")) {
      return `${field === "agentCode" ? "Agent code" : field.replace(/([A-Z])/g, " $1").toLowerCase()} is required`;
    }
  }

  if (Object.prototype.hasOwnProperty.call(fields, "email") &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(fields.email).trim())) {
    return "Enter a valid email address";
  }

  if (Object.prototype.hasOwnProperty.call(fields, "phone")) {
    const phone = String(fields.phone).trim();
    const digits = phone.replace(/\D/g, "");
    if (!/^\+?[0-9().\s-]+$/.test(phone) || digits.length < 7 || digits.length > 15) {
      return "Enter a valid phone number";
    }
  }

  for (const field of ["commissionRate", "creditLimit"]) {
    if (!Object.prototype.hasOwnProperty.call(fields, field)) continue;
    const amount = Number(fields[field]);
    if (!Number.isFinite(amount) || amount < 0 ||
        (field === "commissionRate" && amount > 100)) {
      return field === "commissionRate"
        ? "Commission rate must be between 0 and 100"
        : "Credit limit must be a non-negative number";
    }
    fields[field] = amount;
  }

  if (Object.prototype.hasOwnProperty.call(fields, "paymentTerms") &&
      !PAYMENT_TERMS.includes(fields.paymentTerms)) {
    return "Payment terms must be Prepaid, Credit, or COD";
  }

  if (Object.prototype.hasOwnProperty.call(fields, "status") &&
      !AGENT_STATUSES.includes(fields.status)) {
    return "Status must be Active, Inactive, or Suspended";
  }

  for (const field of ["contractStartDate", "contractEndDate"]) {
    if (!Object.prototype.hasOwnProperty.call(fields, field)) continue;
    const date = validDate(fields[field]);
    if (date === undefined || (field === "contractStartDate" && !date)) {
      return field === "contractStartDate"
        ? "Enter a valid contract start date"
        : "Enter a valid contract end date";
    }
    fields[field] = date;
  }

  const startDate = fields.contractStartDate || currentAgent?.contractStartDate;
  const endDate = Object.prototype.hasOwnProperty.call(fields, "contractEndDate")
    ? fields.contractEndDate
    : currentAgent?.contractEndDate;
  if (startDate && endDate && endDate < startDate) {
    return "Contract end date cannot be earlier than contract start date";
  }

  if (Object.prototype.hasOwnProperty.call(fields, "address") &&
      fields.address !== null &&
      (typeof fields.address !== "object" || Array.isArray(fields.address))) {
    return "Address must be an object";
  }

  if (Object.prototype.hasOwnProperty.call(fields, "agentCode")) {
    fields.agentCode = String(fields.agentCode).trim().toUpperCase();
  }

  return null;
}

function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function isDuplicateKeyError(error) {
  return error && error.code === 11000;
}

function validationError(res, error) {
  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ error: error.message });
  }
  if (isDuplicateKeyError(error)) {
    return res.status(409).json({ error: "Travel agent code already exists" });
  }
  return null;
}

exports.getAgents = async (req, res) => {
  try {
    const agents = await TravelAgent.find().sort({ createdAt: -1 });
    res.json(agents);
  } catch (err) {
    console.error("Load travel agents error:", err);
    res.status(500).json({ error: "Failed to load travel agents" });
  }
};

exports.getActiveAgents = async (req, res) => {
  try {
    const agents = await TravelAgent.find({ status: "Active" }).sort({ companyName: 1 });
    res.json(agents);
  } catch (err) {
    console.error("Load active travel agents error:", err);
    res.status(500).json({ error: "Failed to load active travel agents" });
  }
};

exports.getAgent = async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) {
    return res.status(400).json({ error: "Invalid travel agent ID format" });
  }

  try {
    const agent = await TravelAgent.findById(id);
    if (!agent) return res.status(404).json({ error: "Travel agent not found" });
    res.json(agent);
  } catch (err) {
    console.error("Load travel agent error:", err);
    res.status(500).json({ error: "Failed to load travel agent" });
  }
};

exports.addAgent = async (req, res) => {
  const fields = pickEditableFields(req.body || {});
  const validationMessage = validateAgentFields(fields, { isCreate: true });
  if (validationMessage) return res.status(400).json({ error: validationMessage });

  try {
    const now = new Date();
    const agent = await TravelAgent.create({
      ...fields,
      commissionRateHistory: [{
        rate: Number(fields.commissionRate || 0),
        effectiveFrom: now,
        verified: true
      }]
    });
    res.status(201).json(agent);
  } catch (err) {
    const response = validationError(res, err);
    if (response) return response;
    console.error("Add travel agent error:", err);
    res.status(500).json({ error: "Failed to add travel agent" });
  }
};

exports.updateAgent = async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) {
    return res.status(400).json({ error: "Invalid travel agent ID format" });
  }

  const updates = pickEditableFields(req.body || {});
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: "No editable travel agent fields were provided" });
  }

  try {
    const agent = await TravelAgent.findById(id);
    if (!agent) return res.status(404).json({ error: "Travel agent not found" });
    if (updates.address && agent.address) {
      updates.address = { ...agent.address.toObject(), ...updates.address };
    }
    const validationMessage = validateAgentFields(updates, { currentAgent: agent });
    if (validationMessage) return res.status(400).json({ error: validationMessage });
    if (Object.prototype.hasOwnProperty.call(updates, "commissionRate") &&
        Number(updates.commissionRate) !== Number(agent.commissionRate)) {
      const now = new Date();
      const history = agent.commissionRateHistory || [];
      const openRate = [...history].reverse().find(entry => !entry.effectiveTo);
      if (openRate) {
        openRate.effectiveTo = now;
      } else {
        history.push({
          rate: Number(agent.commissionRate || 0),
          effectiveFrom: agent.createdAt || now,
          effectiveTo: now,
          verified: false
        });
      }
      history.push({
        rate: Number(updates.commissionRate),
        effectiveFrom: now,
        verified: true
      });
      agent.commissionRateHistory = history;
    }
    agent.set(updates);
    await agent.save();
    res.json(agent);
  } catch (err) {
    const response = validationError(res, err);
    if (response) return response;
    console.error("Update travel agent error:", err);
    res.status(500).json({ error: "Failed to update travel agent" });
  }
};

exports.deleteAgent = async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) {
    return res.status(400).json({ error: "Invalid travel agent ID format" });
  }

  try {
    const agent = await TravelAgent.findByIdAndDelete(id);
    if (!agent) return res.status(404).json({ error: "Travel agent not found" });
    res.json({ message: "Travel agent deleted successfully" });
  } catch (err) {
    console.error("Delete travel agent error:", err);
    res.status(500).json({ error: "Failed to delete travel agent" });
  }
};

exports.updateBalance = async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) {
    return res.status(400).json({ error: "Invalid travel agent ID format" });
  }

  const rawBalance = req.body?.balance;
  const balance = Number(rawBalance);
  if (rawBalance === undefined || rawBalance === null || rawBalance === "" || !Number.isFinite(balance)) {
    return res.status(400).json({ error: "A valid balance is required" });
  }

  try {
    const agent = await TravelAgent.findByIdAndUpdate(id, { balance }, {
      new: true,
      runValidators: true
    });
    if (!agent) return res.status(404).json({ error: "Travel agent not found" });
    res.json(agent);
  } catch (err) {
    const response = validationError(res, err);
    if (response) return response;
    console.error("Update travel agent balance error:", err);
    res.status(500).json({ error: "Failed to update travel agent balance" });
  }
};

exports.getAgentStats = async (req, res) => {
  try {
    const [totalAgents, activeAgents, totals, topAgents] = await Promise.all([
      TravelAgent.countDocuments(),
      TravelAgent.countDocuments({ status: "Active" }),
      TravelAgent.aggregate([
        {
          $group: {
            _id: null,
            totalBookings: { $sum: "$totalBookings" },
            totalRevenue: { $sum: "$totalRevenue" }
          }
        }
      ]),
      TravelAgent.find().sort({ totalBookings: -1 }).limit(10)
    ]);

    res.json({
      totalAgents,
      activeAgents,
      totalBookings: totals[0]?.totalBookings || 0,
      totalRevenue: totals[0]?.totalRevenue || 0,
      topAgents
    });
  } catch (err) {
    console.error("Load travel agent statistics error:", err);
    res.status(500).json({ error: "Failed to load travel agent statistics" });
  }
};

exports.getCommissions = async (req, res) => {
  const { agentId, status, from, to } = req.query;
  if (agentId && !isValidObjectId(agentId)) {
    return res.status(400).json({ error: "Invalid travel agent ID format" });
  }
  if (status && !["Pending", "Unpaid", "Paid", "Cancelled", "Needs Review"].includes(status)) {
    return res.status(400).json({ error: "Invalid commission status" });
  }
  if ((from && Number.isNaN(new Date(from).getTime())) ||
      (to && Number.isNaN(new Date(to).getTime()))) {
    return res.status(400).json({ error: "Enter a valid date range" });
  }

  try {
    const overview = await getCommissionOverview({
      agentId,
      status,
      from,
      to,
      propertyId: req.propertyId
    });
    res.json(overview);
  } catch (err) {
    console.error("Load travel agent commissions error:", err);
    res.status(500).json({ error: "Failed to load travel agent commissions" });
  }
};

exports.confirmCommissionRate = async (req, res) => {
  const { id } = req.params;
  const rate = Number(req.body?.rate);
  if (!isValidObjectId(id)) {
    return res.status(400).json({ error: "Invalid commission ID format" });
  }
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    return res.status(400).json({ error: "Commission rate must be between 0 and 100" });
  }

  try {
    const commissionFilter = { _id: id };
    if (req.propertyId) {
      const reservationIds = await Reservation.find({
        property: { $in: [req.propertyId, null] }
      }).distinct("_id");
      commissionFilter.reservation = { $in: reservationIds };
    }
    const commission = await TravelAgentCommission.findOne(commissionFilter);
    if (!commission) return res.status(404).json({ error: "Commission record not found" });
    if (commission.status !== "Needs Review" || commission.settledAmount > 0) {
      return res.status(409).json({ error: "Only unsettled commissions needing rate review can be confirmed" });
    }

    commission.rateSnapshot = rate;
    commission.rateSnapshotVerified = true;
    commission.commissionAmount = roundMoney(commission.commissionableAmount * rate / 100);
    commission.status = "Unpaid";
    await commission.save();
    res.json(commission);
  } catch (err) {
    console.error("Confirm commission rate error:", err);
    res.status(500).json({ error: "Failed to confirm commission rate" });
  }
};

exports.createCommissionPayment = async (req, res) => {
  const { agentId, commissionIds, paymentMethod, paymentDate, externalReference, notes } = req.body || {};
  const allowedMethods = ["Cash", "Bank Transfer", "Cheque", "Other"];
  if (!isValidObjectId(agentId)) {
    return res.status(400).json({ error: "Select a valid travel agent" });
  }
  if (!Array.isArray(commissionIds) || !commissionIds.length ||
      commissionIds.some(id => !isValidObjectId(id)) ||
      new Set(commissionIds.map(String)).size !== commissionIds.length) {
    return res.status(400).json({ error: "Select one or more valid commissions" });
  }
  if (!allowedMethods.includes(paymentMethod)) {
    return res.status(400).json({ error: "Select a valid payment method" });
  }
  if ((externalReference !== undefined && externalReference !== null && typeof externalReference !== "string") ||
      String(externalReference || "").length > 120 ||
      (notes !== undefined && notes !== null && typeof notes !== "string") ||
      String(notes || "").length > 300) {
    return res.status(400).json({ error: "Payment reference or notes exceed the allowed length" });
  }
  const parsedPaymentDate = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(parsedPaymentDate.getTime())) {
    return res.status(400).json({ error: "Enter a valid payment date" });
  }

  try {
    const agentExists = await TravelAgent.exists({ _id: agentId });
    if (!agentExists) return res.status(404).json({ error: "Travel agent not found" });
    const propertyReservationIds = req.propertyId
      ? await Reservation.find({
        property: { $in: [req.propertyId, null] }
      }).distinct("_id")
      : null;

    const payment = await runWithOptionalTransaction(async (session) => {
      const selectedQuery = TravelAgentCommission.find({
        _id: { $in: commissionIds },
        travelAgent: agentId,
        ...(propertyReservationIds ? { reservation: { $in: propertyReservationIds } } : {}),
        status: "Unpaid",
        rateSnapshotVerified: true
      });
      const selected = session ? await selectedQuery.session(session) : await selectedQuery;
      if (selected.length !== commissionIds.length) {
        throw Object.assign(new Error("Selected commissions must be unpaid, verified, and belong to this agent"), {
          statusCode: 409
        });
      }
      const dueByCommission = selected.map((commission) => {
        const due = roundMoney(Number(commission.commissionAmount || 0) -
          Number(commission.settledAmount || 0));
        if (due <= 0) {
          throw Object.assign(new Error("Selected commissions have no amount due"), { statusCode: 409 });
        }
        return { commission, due };
      });

      const allQuery = TravelAgentCommission.find({
        travelAgent: agentId,
        ...(propertyReservationIds ? { reservation: { $in: propertyReservationIds } } : {})
      });
      const allCommissions = session ? await allQuery.session(session) : await allQuery;
      const allCommissionIds = allCommissions.map(item => item._id);
      const paymentQuery = TravelAgentCommissionPayment.find({
        travelAgent: agentId,
        "allocations.commission": { $in: allCommissionIds }
      });
      const existingPayments = session ? await paymentQuery.session(session) : await paymentQuery;
      const outstandingCredits = allCommissions.reduce((sum, commission) => (
        sum + Math.max(0, Number(commission.settledAmount || 0) -
          Number(commission.commissionAmount || 0))
      ), 0);
      const creditsAlreadyApplied = existingPayments.reduce(
        (sum, item) => sum + Number(item.creditApplied || 0), 0
      );
      let creditRemaining = Math.min(
        Math.max(0, outstandingCredits - creditsAlreadyApplied),
        dueByCommission.reduce((sum, item) => sum + item.due, 0)
      );
      const allocations = dueByCommission.map(({ commission, due }) => {
        const creditAmount = roundMoney(Math.min(due, creditRemaining));
        creditRemaining = roundMoney(creditRemaining - creditAmount);
        const cashAmount = roundMoney(due - creditAmount);
        commission.settledAmount = roundMoney(commission.settledAmount + due);
        commission.status = "Paid";
        return {
          commission: commission._id,
          commissionAmount: due,
          cashAmount,
          creditAmount,
          document: commission
        };
      });
      const cashAmount = roundMoney(allocations.reduce((sum, item) => sum + item.cashAmount, 0));
      const creditApplied = roundMoney(allocations.reduce((sum, item) => sum + item.creditAmount, 0));
      const paymentRecord = new TravelAgentCommissionPayment({
        travelAgent: agentId,
        amount: cashAmount,
        creditApplied,
        paymentMethod: cashAmount === 0 ? "Credit Offset" : paymentMethod,
        paymentDate: parsedPaymentDate,
        externalReference: String(externalReference || "").trim(),
        notes: String(notes || "").trim(),
        allocations: allocations.map(({ document, ...item }) => item),
        paidBy: req.user.id
      });

      if (session) {
        await paymentRecord.save({ session });
        for (const { document } of allocations) await document.save({ session });
      } else {
        await paymentRecord.save();
        for (const { document } of allocations) await document.save();
      }
      return paymentRecord;
    });

    res.status(201).json(payment);
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    if (err.code === 11000) {
      return res.status(409).json({ error: "One or more selected commissions have already been settled" });
    }
    console.error("Create travel agent commission payment error:", err);
    res.status(500).json({ error: "Failed to record commission payment" });
  }
};
