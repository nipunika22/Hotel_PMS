const mongoose = require("mongoose");
const TravelAgent = require("../models/TravelAgent");
const Reservation = require("../models/Reservation");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const TravelAgentCommission = require("../models/TravelAgentCommission");
const TravelAgentCommissionPayment = require("../models/TravelAgentCommissionPayment");

const MONEY_EPSILON = 0.01;

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function getRateAtDate(agent, date) {
  const timestamp = new Date(date).getTime();
  const history = agent.commissionRateHistory || [];
  const match = history.find((entry) => {
    const start = entry.effectiveFrom ? new Date(entry.effectiveFrom).getTime() : 0;
    const end = entry.effectiveTo ? new Date(entry.effectiveTo).getTime() : Infinity;
    return timestamp >= start && timestamp < end;
  });

  if (match) return { rate: Number(match.rate), verified: Boolean(match.verified) };
  return { rate: Number(agent.commissionRate || 0), verified: false };
}

function hasFullyPaidInvoice(invoice, netPaid) {
  return invoice.paymentStatus === "Paid" ||
    invoice.status === "Paid" ||
    netPaid + MONEY_EPSILON >= Number(invoice.totalAmount || 0);
}

function getInvoicePayments(invoice, reservationId, paymentRows) {
  const ledger = paymentRows.filter((item) => (
    String(item.invoice || "") === String(invoice._id) ||
    (reservationId && String(item.reservation || "") === String(reservationId))
  ));
  const netPaid = ledger.reduce((sum, item) => (
    sum + Math.max(0, Number(item.amount || 0) - Number(item.refundAmount || 0))
  ), 0);
  const refunds = ledger.reduce((sum, item) => sum + Number(item.refundAmount || 0), 0);

  const unmatchedEmbedded = (invoice.payments || []).filter((embedded) => {
    const amount = Number(embedded.amount || 0);
    const reference = embedded.transactionId ? String(embedded.transactionId) : null;
    const paidAt = embedded.paymentDate ? new Date(embedded.paymentDate).getTime() : null;
    return !ledger.some((item) => {
      const ledgerReference = item.transactionId || item.paymentReference;
      if (reference && ledgerReference && reference === String(ledgerReference)) return true;
      if (Math.abs(Number(item.amount || 0) - amount) > MONEY_EPSILON) return false;
      return paidAt && item.paymentDate &&
        Math.abs(new Date(item.paymentDate).getTime() - paidAt) < 60000;
    });
  });
  const embeddedPaid = unmatchedEmbedded.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const fallbackPaid = ledger.length
    ? 0
    : Number(invoice.totalPaid ?? invoice.advancePaid ?? 0);

  return {
    netPaid: Math.max(netPaid + embeddedPaid, fallbackPaid),
    refunds: roundMoney(refunds)
  };
}

function getNetCommissionableAmount(invoice) {
  return roundMoney(Math.max(
    0,
    Number(invoice.roomCharges || 0) - Number(invoice.discountAmount || 0)
  ));
}

async function createPendingCommission({ agent, reservation, session = null }) {
  let existingQuery = TravelAgentCommission.findOne({ reservation: reservation._id });
  if (session) existingQuery = existingQuery.session(session);
  const existing = await existingQuery;
  if (existing) return existing;

  const commissionableAmount = roundMoney(Math.max(
    0,
    Number(reservation.roomCharges || 0) - Number(reservation.discountAmount || 0)
  ));
  const rateSnapshot = Number(agent.commissionRate || 0);
  const commission = new TravelAgentCommission({
    travelAgent: agent._id,
    reservation: reservation._id,
    checkoutDate: reservation.checkOutDate,
    grossCommissionableAmount: commissionableAmount,
    commissionableAmount,
    rateSnapshot,
    rateSnapshotVerified: true,
    commissionAmount: roundMoney(commissionableAmount * rateSnapshot / 100),
    status: "Pending"
  });
  if (session) await commission.save({ session });
  else await commission.save();
  return commission;
}

async function applyRefundAdjustment(commission, target) {
  const previousAmount = Number(commission.commissionAmount || 0);
  const nextAmount = roundMoney(target.commissionAmount);
  const refundChanged = Math.abs(Number(commission.refundAmount || 0) - target.refundAmount) > MONEY_EPSILON;
  const amountChanged = Math.abs(previousAmount - nextAmount) > MONEY_EPSILON;

  if ((refundChanged || amountChanged) && commission.isNew === false) {
    commission.adjustments.push({
      amount: roundMoney(nextAmount - previousAmount),
      refundAmount: target.refundAmount,
      reason: target.reason || (refundChanged
        ? "Commission adjusted proportionally to reservation invoice refunds"
        : "Commission adjusted because the reservation was cancelled or marked no-show")
    });
  }

  commission.grossCommissionableAmount = target.grossCommissionableAmount;
  commission.commissionableAmount = target.commissionableAmount;
  commission.refundAmount = target.refundAmount;
  commission.commissionAmount = nextAmount;
}

async function reconcileAgent(agent, { propertyId } = {}) {
  const filter = { travelAgent: agent._id };
  if (propertyId) filter.property = { $in: [propertyId, null] };
  const reservations = await Reservation.find(filter).sort({ checkOutDate: 1 }).lean();
  if (!reservations.length) return;

  const reservationIds = reservations.map(item => item._id);
  const invoices = await Invoice.find({ reservation: { $in: reservationIds } })
    .sort({ invoiceDate: 1, createdAt: 1 }).lean();
  const invoiceByReservation = new Map();
  invoices.forEach((invoice) => {
    const key = String(invoice.reservation);
    if (!invoiceByReservation.has(key)) invoiceByReservation.set(key, invoice);
  });
  const existingCommissions = await TravelAgentCommission.find({
    reservation: { $in: reservationIds }
  });
  const commissionByReservation = new Map(
    existingCommissions.map(item => [String(item.reservation), item])
  );
  const paymentRows = invoices.length
    ? await Payment.find({
      $or: [
        { invoice: { $in: invoices.map(item => item._id) } },
        { reservation: { $in: reservationIds } }
      ],
      paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
    }).lean()
    : [];

  for (const reservation of reservations) {
    const existing = commissionByReservation.get(String(reservation._id));
    if (["Cancelled", "No-Show"].includes(reservation.status)) {
      if (existing && existing.status !== "Cancelled") {
        await applyRefundAdjustment(existing, {
          grossCommissionableAmount: existing.grossCommissionableAmount,
          commissionableAmount: 0,
          refundAmount: existing.refundAmount,
          commissionAmount: 0,
          reason: "Commission reversed because the reservation was cancelled or marked no-show"
        });
        existing.status = existing.settledAmount > 0 ? "Paid" : "Cancelled";
        await existing.save();
      } else if (!existing) {
        await TravelAgentCommission.create({
          travelAgent: agent._id,
          reservation: reservation._id,
          invoice: invoiceByReservation.get(String(reservation._id))?._id,
          checkoutDate: reservation.actualCheckOutDate || reservation.checkOutDate,
          status: "Cancelled"
        });
      }
      continue;
    }

    if (reservation.status !== "Checked-Out") continue;
    const invoice = invoiceByReservation.get(String(reservation._id));
    if (!invoice) continue;

    const paymentData = getInvoicePayments(invoice, reservation._id, paymentRows);
    if (!hasFullyPaidInvoice(invoice, paymentData.netPaid)) continue;

    const checkoutDate = reservation.actualCheckOutDate || reservation.checkOutDate;
    const grossCommissionableAmount = getNetCommissionableAmount(invoice);
    const invoiceTotal = Math.max(Number(invoice.totalAmount || 0), 0);
    const refundRatio = invoiceTotal > 0
      ? Math.min(1, paymentData.refunds / invoiceTotal)
      : (paymentData.refunds > 0 ? 1 : 0);
    const commissionableAmount = roundMoney(grossCommissionableAmount * (1 - refundRatio));
    const rateInfo = existing?.rateSnapshotVerified
      ? { rate: Number(existing.rateSnapshot), verified: true }
      : getRateAtDate(agent, checkoutDate);
    const commissionAmount = rateInfo.verified
      ? roundMoney(commissionableAmount * rateInfo.rate / 100)
      : 0;
    const target = {
      grossCommissionableAmount,
      commissionableAmount,
      refundAmount: paymentData.refunds,
      commissionAmount
    };

    if (existing) {
      await applyRefundAdjustment(existing, target);
      existing.invoice = invoice._id;
      existing.checkoutDate = checkoutDate;
      if (!existing.rateSnapshotVerified && rateInfo.verified) {
        existing.rateSnapshot = rateInfo.rate;
        existing.rateSnapshotVerified = true;
      }
      if (!existing.rateSnapshotVerified || !rateInfo.verified) {
        existing.status = "Needs Review";
      } else if (existing.settledAmount > 0) {
        existing.status = "Paid";
      } else {
        existing.status = "Unpaid";
      }
      await existing.save();
      continue;
    }

    const commission = new TravelAgentCommission({
      travelAgent: agent._id,
      reservation: reservation._id,
      invoice: invoice._id,
      checkoutDate,
      grossCommissionableAmount,
      commissionableAmount,
      rateSnapshot: rateInfo.rate,
      rateSnapshotVerified: rateInfo.verified,
      commissionAmount,
      refundAmount: paymentData.refunds,
      status: rateInfo.verified ? "Unpaid" : "Needs Review"
    });
    if (paymentData.refunds > 0) {
      commission.adjustments.push({
        amount: roundMoney(commissionAmount - grossCommissionableAmount * rateInfo.rate / 100),
        refundAmount: paymentData.refunds,
        reason: "Initial commission reflects invoice refunds recorded before reconciliation"
      });
    }
    await commission.save();
  }
}

async function reconcileCommissions({ agentId, propertyId } = {}) {
  const agentFilter = agentId ? { _id: agentId } : {};
  const agents = await TravelAgent.find(agentFilter);
  for (const agent of agents) {
    await reconcileAgent(agent, { propertyId });
  }
}

function addDateFilter(query, from, to) {
  if (!from && !to) return;
  query.checkoutDate = {};
  if (from) query.checkoutDate.$gte = new Date(from);
  if (to) {
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    query.checkoutDate.$lte = end;
  }
}

async function getCommissionOverview({ agentId, status, from, to, propertyId } = {}) {
  await reconcileCommissions({ agentId, propertyId });

  const commissionFilter = {};
  if (agentId) commissionFilter.travelAgent = agentId;
  if (status) commissionFilter.status = status;
  addDateFilter(commissionFilter, from, to);
  if (propertyId) {
    const reservationIds = await Reservation.find({
      property: { $in: [propertyId, null] }
    }).distinct("_id");
    commissionFilter.reservation = { $in: reservationIds };
  }
  const commissions = await TravelAgentCommission.find(commissionFilter)
    .populate("travelAgent", "companyName agentName agentCode")
    .populate({
      path: "reservation",
      select: "reservationNumber status bookingSource travelAgent checkOutDate actualCheckOutDate createdBy",
      populate: { path: "createdBy", select: "name email" }
    })
    .populate("invoice", "invoiceNumber totalAmount paymentStatus")
    .sort({ checkoutDate: -1, createdAt: -1 })
    .lean();

  const agentFilter = agentId ? { _id: agentId } : {};
  const agents = await TravelAgent.find(agentFilter).sort({ companyName: 1 }).lean();
  const performanceCommissionFilter = {};
  if (agentId) performanceCommissionFilter.travelAgent = agentId;
  addDateFilter(performanceCommissionFilter, from, to);
  if (propertyId) {
    performanceCommissionFilter.reservation = commissionFilter.reservation;
  }
  const performanceCommissions = await TravelAgentCommission.find(performanceCommissionFilter)
    .populate("travelAgent", "companyName agentName agentCode")
    .lean();
  const reservationFilter = {
    travelAgent: { $in: agents.map(agent => agent._id) },
    status: { $nin: ["Cancelled", "No-Show"] }
  };
  if (propertyId) reservationFilter.property = { $in: [propertyId, null] };
  let reservations = await Reservation.find(reservationFilter)
    .select("travelAgent status roomCharges discountAmount actualCheckOutDate checkOutDate")
    .lean();
  if (from || to) {
    const fromTime = from ? new Date(from).getTime() : -Infinity;
    const toDate = to ? new Date(to) : null;
    if (toDate) toDate.setHours(23, 59, 59, 999);
    const toTime = toDate ? toDate.getTime() : Infinity;
    reservations = reservations.filter((item) => {
      const occurredAt = new Date(item.actualCheckOutDate || item.checkOutDate).getTime();
      return occurredAt >= fromTime && occurredAt <= toTime;
    });
  }
  const visibleCommissionIds = performanceCommissions.map(item => item._id);
  const paymentFilter = {
    ...(agentId ? { travelAgent: agentId } : {}),
    "allocations.commission": { $in: visibleCommissionIds }
  };
  const payments = await TravelAgentCommissionPayment.find(paymentFilter)
    .populate("travelAgent", "companyName agentCode")
    .populate("paidBy", "name")
    .sort({ paymentDate: -1 })
    .lean();

  const agentStats = agents.map((agent) => {
    const agentReservations = reservations.filter(item => String(item.travelAgent) === String(agent._id));
    const agentCommissions = performanceCommissions.filter(item =>
      item.travelAgent && String(item.travelAgent._id) === String(agent._id)
    );
    const agentPayments = payments.filter(item =>
      item.travelAgent && String(item.travelAgent._id) === String(agent._id)
    );
    const roomRevenue = agentReservations
      .filter(item => item.status === "Checked-Out")
      .reduce((sum, item) => sum + Math.max(0,
        Number(item.roomCharges || 0) - Number(item.discountAmount || 0)
      ), 0);
    const earnedCommissions = agentCommissions.filter(item =>
      !["Pending", "Cancelled"].includes(item.status)
    );
    const commissionEarned = earnedCommissions.reduce((sum, item) => sum + Number(item.commissionAmount || 0), 0);
    const settled = agentCommissions.reduce((sum, item) => sum + Number(item.settledAmount || 0), 0);
    return {
      travelAgent: agent,
      totalBookings: agentReservations.length,
      checkedOutBookings: agentReservations.filter(item => item.status === "Checked-Out").length,
      roomRevenue: roundMoney(roomRevenue),
      commissionEarned: roundMoney(commissionEarned),
      commissionPaid: roundMoney(agentPayments.reduce((sum, item) => (
        sum + item.allocations
          .filter(allocation => agentCommissions.some(commission =>
            String(commission._id) === String(allocation.commission)
          ))
          .reduce((allocationSum, allocation) => allocationSum + Number(allocation.cashAmount || 0), 0)
      ), 0)),
      commissionPayable: roundMoney(commissionEarned - settled + agentPayments.reduce((sum, item) => (
        sum + item.allocations
          .filter(allocation => agentCommissions.some(commission =>
            String(commission._id) === String(allocation.commission)
          ))
          .reduce((allocationSum, allocation) => allocationSum + Number(allocation.creditAmount || 0), 0)
      ), 0))
    };
  });

  const totalEarned = commissions
    .filter(item => !["Pending", "Cancelled"].includes(item.status))
    .reduce((sum, item) => sum + Number(item.commissionAmount || 0), 0);
  const totalSettled = commissions.reduce((sum, item) => sum + Number(item.settledAmount || 0), 0);
  const filteredCommissionIds = new Set(commissions.map(item => String(item._id)));
  const totalPaid = payments.reduce((sum, payment) => (
    sum + payment.allocations
      .filter(allocation => filteredCommissionIds.has(String(allocation.commission)))
      .reduce((allocationSum, allocation) => allocationSum + Number(allocation.cashAmount || 0), 0)
  ), 0);
  const creditApplied = payments.reduce((sum, payment) => (
    sum + payment.allocations
      .filter(allocation => filteredCommissionIds.has(String(allocation.commission)))
      .reduce((allocationSum, allocation) => allocationSum + Number(allocation.creditAmount || 0), 0)
  ), 0);
  return {
    commissions,
    payments,
    agents: agentStats,
    summary: {
      eligibleCommissions: commissions.filter(item => item.status !== "Cancelled").length,
      pendingCommissions: commissions.filter(item => item.status === "Pending").length,
      totalCommissionableAmount: roundMoney(commissions.reduce(
        (sum, item) => sum + Number(item.commissionableAmount || 0), 0
      )),
      totalEarned: roundMoney(totalEarned),
      totalPaid: roundMoney(totalPaid),
      totalPayable: roundMoney(totalEarned - totalSettled + creditApplied),
      needsReview: commissions.filter(item => item.status === "Needs Review").length
    }
  };
}

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

module.exports = {
  reconcileCommissions,
  createPendingCommission,
  getCommissionOverview,
  isValidObjectId,
  roundMoney
};
