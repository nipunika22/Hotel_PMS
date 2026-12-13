const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const TravelAgent = require("../models/TravelAgent");
const Reservation = require("../models/Reservation");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const TravelAgentCommission = require("../models/TravelAgentCommission");
const TravelAgentCommissionPayment = require("../models/TravelAgentCommissionPayment");
const Guest = require("../models/Guest");
const User = require("../models/User");
const travelAgentRoutes = require("../routes/travelAgentRoutes");
const reservationRoutes = require("../routes/reservationRoutes");
const { createPendingCommission } = require("../services/travelAgentCommissionService");

process.env.JWT_SECRET = "travel-agent-route-test-secret";

let mongo;
let server;
let baseUrl;
let reservationBaseUrl;
let token;
let userId;
const propertyId = new mongoose.Types.ObjectId();

function validAgent(overrides = {}) {
  return {
    agentName: "Alex Agent",
    companyName: "Example Travel",
    agentCode: "example-001",
    licenseNumber: "LIC-1001",
    contactPerson: "Alex Contact",
    email: "AGENT@EXAMPLE.TEST",
    phone: "+94 77 123 4567",
    address: {
      street: "1 Main Street",
      city: "Colombo",
      state: "Western",
      country: "Sri Lanka",
      zipCode: "00100"
    },
    commissionRate: 12.5,
    paymentTerms: "Credit",
    creditLimit: 25000,
    contractStartDate: "2026-01-01T00:00:00.000Z",
    contractEndDate: "2027-01-01T00:00:00.000Z",
    status: "Active",
    ...overrides
  };
}

async function request(path, options = {}) {
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...options.headers
  };
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
}

async function requestReservation(path, options = {}) {
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...options.headers
  };
  return fetch(`${reservationBaseUrl}${path}`, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
}

describe("travel agent routes", () => {
  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    const user = await User.create({
      name: "Travel Agent Test Admin",
      email: "travel-agent-admin@example.test",
      password: "test-password",
      phone: "100",
      role: "admin"
    });
    userId = user._id;
    token = jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET);

    const app = express();
    app.use(express.json());
    app.use("/api/travel-agents", (req, res, next) => {
      req.propertyId = propertyId;
      next();
    }, travelAgentRoutes);
    app.use("/api/reservations", (req, res, next) => {
      req.propertyId = propertyId;
      next();
    }, reservationRoutes);
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/travel-agents`;
    reservationBaseUrl = `http://127.0.0.1:${server.address().port}/api/reservations`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (mongo) await mongo.stop();
  });

  it("loads without authentication only when authorized and preserves the CRUD/statistics API", async () => {
    const unauthorized = await fetch(baseUrl);
    assert.equal(unauthorized.status, 401);

    const createdResponse = await request("", {
      method: "POST",
      body: { ...validAgent(), totalBookings: 99 }
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.agentCode, "EXAMPLE-001");
    assert.equal(created.email, "agent@example.test");
    assert.equal(created.licenseNumber, "LIC-1001");
    assert.equal(created.contactPerson, "Alex Contact");
    assert.deepEqual(created.address, {
      street: "1 Main Street",
      city: "Colombo",
      state: "Western",
      country: "Sri Lanka",
      zipCode: "00100"
    });
    assert.equal(created.creditLimit, 25000);
    assert.equal(new Date(created.contractStartDate).toISOString(), "2026-01-01T00:00:00.000Z");
    assert.equal(new Date(created.contractEndDate).toISOString(), "2027-01-01T00:00:00.000Z");
    assert.equal(created.totalBookings, 0);
    assert.equal(created.totalRevenue, 0);
    assert.equal(created.balance, 0);

    const secondResponse = await request("", {
      method: "POST",
      body: validAgent({
        agentName: "Inactive Agent",
        companyName: "Inactive Travel",
        agentCode: "inactive-001",
        status: "Inactive"
      })
    });
    assert.equal(secondResponse.status, 201);

    const duplicateResponse = await request("", {
      method: "POST",
      body: validAgent({ agentName: "Duplicate Agent", companyName: "Duplicate Travel" })
    });
    assert.equal(duplicateResponse.status, 409);

    const allAgents = await request("");
    assert.equal((await allAgents.json()).length, 2);
    const activeAgents = await request("/active");
    const active = await activeAgents.json();
    assert.equal(active.length, 1);
    assert.equal(active[0]._id, created._id);

    const statsResponse = await request("/stats");
    const stats = await statsResponse.json();
    assert.equal(stats.totalAgents, 2);
    assert.equal(stats.activeAgents, 1);
    assert.equal(stats.topAgents.length, 2);

    const singleAgentResponse = await request(`/${created._id}`);
    assert.equal(singleAgentResponse.status, 200);
    assert.equal((await singleAgentResponse.json())._id, created._id);

    const updateResponse = await request(`/${created._id}`, {
      method: "PUT",
      body: { commissionRate: 15, status: "Inactive", totalBookings: 500, address: { city: "Kandy" } }
    });
    assert.equal(updateResponse.status, 200);
    const updated = await updateResponse.json();
    assert.equal(updated.commissionRate, 15);
    assert.equal(updated.totalBookings, 0);
    assert.equal(updated.address.street, "1 Main Street");
    assert.equal(updated.address.city, "Kandy");
    const refreshedResponse = await request(`/${created._id}`);
    const refreshed = await refreshedResponse.json();
    assert.equal(refreshed.contactPerson, "Alex Contact");
    assert.equal(refreshed.creditLimit, 25000);

    const balanceResponse = await request(`/${created._id}/balance`, {
      method: "PUT",
      body: { balance: "125.50" }
    });
    assert.equal(balanceResponse.status, 200);
    assert.equal((await balanceResponse.json()).balance, 125.5);
    const invalidBalanceResponse = await request(`/${created._id}/balance`, {
      method: "PUT",
      body: {}
    });
    assert.equal(invalidBalanceResponse.status, 400);

    await TravelAgent.findByIdAndUpdate(created._id, {
      $inc: { totalBookings: 1, totalRevenue: 250 }
    });
    const agentAfterReservationUpdate = await TravelAgent.findById(created._id);
    assert.equal(agentAfterReservationUpdate.totalBookings, 1);
    assert.equal(agentAfterReservationUpdate.totalRevenue, 250);

    const deleteResponse = await request(`/${created._id}`, { method: "DELETE" });
    assert.equal(deleteResponse.status, 200);
    assert.equal((await deleteResponse.json()).message, "Travel agent deleted successfully");
    const deletedAgentResponse = await request(`/${created._id}`);
    assert.equal(deletedAgentResponse.status, 404);
  });

  it("uses the TravelAgent model reference from reservation and invoice schemas", () => {
    assert.equal(Reservation.schema.path("travelAgent").options.ref, "TravelAgent");
    assert.equal(Invoice.schema.path("travelAgent").options.ref, "TravelAgent");
    assert.ok(TravelAgent.schema.path("companyName"));
    assert.ok(TravelAgent.schema.path("agentCode"));
    assert.ok(TravelAgent.schema.path("commissionRate"));
    assert.ok(TravelAgent.schema.path("totalBookings"));
    assert.ok(TravelAgent.schema.path("totalRevenue"));
    assert.ok(TravelAgent.schema.path("contactPerson"));
    assert.ok(TravelAgent.schema.path("address"));
    assert.ok(TravelAgent.schema.path("creditLimit"));
    assert.ok(TravelAgent.schema.path("contractStartDate"));
    assert.ok(TravelAgent.schema.path("contractEndDate"));
  });

  it("validates partner fields and accepts all supported statuses", async () => {
    const invalidPayloads = [
      { email: "not-an-email" },
      { phone: "abc" },
      { commissionRate: -1 },
      { commissionRate: 100.1 },
      { creditLimit: -1 },
      { paymentTerms: "Net 90" },
      { contractEndDate: "2025-01-01T00:00:00.000Z" }
    ];

    for (const [index, invalidFields] of invalidPayloads.entries()) {
      const response = await request("", {
        method: "POST",
        body: validAgent({ agentCode: `INVALID-${index}`, ...invalidFields })
      });
      assert.equal(response.status, 400, JSON.stringify(invalidFields));
    }

    const createdAgents = [];
    for (const status of ["Active", "Inactive", "Suspended"]) {
      const response = await request("", {
        method: "POST",
        body: validAgent({ agentCode: `STATUS-${status}`, status })
      });
      assert.equal(response.status, 201);
      createdAgents.push(await response.json());
    }

    const activeResponse = await request("/active");
    const activeIds = (await activeResponse.json()).map((agent) => agent._id);
    assert.ok(activeIds.includes(createdAgents[0]._id));
    assert.ok(!activeIds.includes(createdAgents[1]._id));
    assert.ok(!activeIds.includes(createdAgents[2]._id));

    const missingRequired = await request("", {
      method: "POST",
      body: validAgent({ companyName: " " })
    });
    assert.equal(missingRequired.status, 400);
  });

  it("rejects inactive and suspended partners for new reservations without changing historical references", async () => {
    const agentResponse = await request("", {
      method: "POST",
      body: validAgent({ agentCode: "RESERVATION-STATUS" })
    });
    assert.equal(agentResponse.status, 201);
    const agent = await agentResponse.json();

    const guest = await Guest.create({
      firstName: "Reservation",
      lastName: "Test Guest",
      phone: "5551234567",
      property: propertyId
    });
    const reservationPayload = {
      guestId: guest._id,
      bookingSource: "Travel Agent",
      travelAgentId: agent._id,
      checkInDate: "2026-12-20T00:00:00.000Z",
      checkOutDate: "2026-12-21T00:00:00.000Z",
      numberOfAdults: 1,
      roomType: "Single",
      ratePerNight: 100
    };

    const reservationResponse = await requestReservation("", {
      method: "POST",
      body: reservationPayload
    });
    assert.equal(reservationResponse.status, 201);
    const reservation = await reservationResponse.json();

    const invoice = await Invoice.create({
      invoiceNumber: `TEST-AGENT-${Date.now()}`,
      reservation: reservation._id,
      guest: guest._id,
      roomCharges: 100,
      subtotal: 100,
      totalAmount: 100,
      balanceDue: 100,
      travelAgent: agent._id,
      generatedBy: userId
    });

    for (const status of ["Inactive", "Suspended"]) {
      const updateResponse = await request(`/${agent._id}`, {
        method: "PUT",
        body: { status }
      });
      assert.equal(updateResponse.status, 200);

      const unavailableReservation = await requestReservation("", {
        method: "POST",
        body: reservationPayload
      });
      assert.equal(unavailableReservation.status, 400);
    }

    const savedReservation = await Reservation.findById(reservation._id);
    const savedInvoice = await Invoice.findById(invoice._id);
    assert.equal(String(savedReservation.travelAgent), String(agent._id));
    assert.equal(String(savedInvoice.travelAgent), String(agent._id));
  });

  it("creates agent-attributed reservations with a pending rate-snapshotted commission and preserves the staff creator", async () => {
    const agentResponse = await request("", {
      method: "POST",
      body: validAgent({
        agentName: "Attribution Agent",
        companyName: "Attribution Travel",
        agentCode: "ATTRIBUTION-001",
        commissionRate: 12.5
      })
    });
    assert.equal(agentResponse.status, 201);
    const agent = await agentResponse.json();
    const guest = await Guest.create({
      firstName: "Attribution",
      lastName: "Guest",
      phone: "5551234570",
      property: propertyId
    });
    const body = {
      guestId: guest._id,
      bookingSource: "travel_agent",
      travelAgentId: agent._id,
      checkInDate: "2026-12-20T00:00:00.000Z",
      checkOutDate: "2026-12-22T00:00:00.000Z",
      numberOfAdults: 1,
      roomType: "Double",
      numberOfRooms: 1,
      ratePerNight: 100,
      taxAmount: 50,
      discountAmount: 20,
      createdBy: new mongoose.Types.ObjectId()
    };

    const response = await requestReservation("", { method: "POST", body });
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(created.bookingSource, "travel_agent");
    assert.equal(String(created.travelAgent._id), String(agent._id));
    assert.equal(String(created.createdBy._id), String(userId));
    assert.equal(created.commissionRateSnapshot, 12.5);

    const commission = await TravelAgentCommission.findOne({ reservation: created._id });
    assert.ok(commission);
    assert.equal(commission.status, "Pending");
    assert.equal(commission.rateSnapshot, 12.5);
    assert.equal(commission.rateSnapshotVerified, true);
    assert.equal(commission.grossCommissionableAmount, 180);
    assert.equal(commission.commissionableAmount, 180);
    assert.equal(commission.commissionAmount, 22.5);

    await TravelAgent.findByIdAndUpdate(agent._id, { commissionRate: 20 });
    const duplicate = await createPendingCommission({
      agent: await TravelAgent.findById(agent._id),
      reservation: await Reservation.findById(created._id)
    });
    assert.equal(String(duplicate._id), String(commission._id));
    assert.equal(await TravelAgentCommission.countDocuments({ reservation: created._id }), 1);

    const pendingResponse = await request(`/commissions?status=Pending&agentId=${agent._id}`);
    assert.equal(pendingResponse.status, 200);
    const pendingOverview = await pendingResponse.json();
    const listed = pendingOverview.commissions.find(item => item.reservation?._id === String(created._id));
    assert.ok(listed);
    assert.equal(listed.status, "Pending");
    assert.equal(listed.reservation.bookingSource, "travel_agent");
    assert.equal(listed.reservation.createdBy.name, "Travel Agent Test Admin");
    assert.equal(pendingOverview.summary.pendingCommissions, 1);

    const earlyPaymentResponse = await request("/commission-payments", {
      method: "POST",
      body: {
        agentId: String(agent._id),
        commissionIds: [String(commission._id)],
        paymentMethod: "Bank Transfer"
      }
    });
    assert.equal(earlyPaymentResponse.status, 409);

    const detailResponse = await requestReservation(`/${created._id}`);
    assert.equal(detailResponse.status, 200);
    const details = await detailResponse.json();
    assert.equal(details.commissionRateSnapshot, 12.5);
    assert.equal(details.createdBy.name, "Travel Agent Test Admin");

    const unchangedAttributionUpdate = await requestReservation(`/${created._id}`, {
      method: "PUT",
      body: {
        bookingSource: "travel_agent",
        travelAgent: String(agent._id),
        specialRequests: "Preserve the original attribution"
      }
    });
    assert.equal(unchangedAttributionUpdate.status, 200);

    await Reservation.findByIdAndUpdate(created._id, {
      status: "Checked-Out",
      actualCheckOutDate: "2026-12-22T00:00:00.000Z"
    });
    await Invoice.create({
      property: propertyId,
      invoiceNumber: `ATTRIBUTION-${Date.now()}`,
      reservation: created._id,
      guest: guest._id,
      roomCharges: 200,
      totalExtraExpenses: 300,
      subtotal: 500,
      taxAmount: 50,
      discountAmount: 20,
      totalAmount: 530,
      totalPaid: 530,
      balanceDue: 0,
      paymentStatus: "Paid",
      status: "Paid",
      travelAgent: agent._id,
      generatedBy: userId
    });
    const reconciledResponse = await request("/commissions");
    assert.equal(reconciledResponse.status, 200);
    const reconciledOverview = await reconciledResponse.json();
    const reconciled = reconciledOverview.commissions.find(
      item => item.reservation?._id === String(created._id)
    );
    assert.equal(reconciled.status, "Unpaid");
    assert.equal(reconciled.rateSnapshot, 12.5);
    assert.equal(reconciled.commissionableAmount, 180);
    assert.equal(reconciled.commissionAmount, 22.5);
    assert.equal(await TravelAgentCommission.countDocuments({ reservation: created._id }), 1);
  });

  it("keeps direct reservations unassociated and rejects invalid agent assignments", async () => {
    const agentResponse = await request("", {
      method: "POST",
      body: validAgent({ agentCode: "DIRECT-VALIDATION" })
    });
    assert.equal(agentResponse.status, 201);
    const agent = await agentResponse.json();
    const guest = await Guest.create({
      firstName: "Direct",
      lastName: "Guest",
      phone: "5551234571",
      property: propertyId
    });
    const basePayload = {
      guestId: guest._id,
      checkInDate: "2026-12-23T00:00:00.000Z",
      checkOutDate: "2026-12-24T00:00:00.000Z",
      numberOfAdults: 1,
      roomType: "Single",
      ratePerNight: 100
    };

    const directResponse = await requestReservation("", {
      method: "POST",
      body: { ...basePayload, bookingSource: "Direct Booking" }
    });
    assert.equal(directResponse.status, 201);
    const direct = await directResponse.json();
    assert.equal(direct.bookingSource, "direct");
    assert.equal(direct.travelAgent, null);
    assert.equal(direct.roomCharges, 100);
    assert.equal(direct.totalAmount, 100);
    assert.equal(await TravelAgentCommission.countDocuments({ reservation: direct._id }), 0);

    const mismatchedUpdate = await requestReservation(`/${direct._id}`, {
      method: "PUT",
      body: { bookingSource: "direct", travelAgent: String(agent._id) }
    });
    assert.equal(mismatchedUpdate.status, 400);
    const attributionUpdate = await requestReservation(`/${direct._id}`, {
      method: "PUT",
      body: { bookingSource: "travel_agent", travelAgent: String(agent._id) }
    });
    assert.equal(attributionUpdate.status, 409);

    const invalidCases = [
      { bookingSource: "travel_agent" },
      { bookingSource: "travel_agent", travelAgentId: "not-an-object-id" },
      { bookingSource: "direct", travelAgentId: String(agent._id) }
    ];
    for (const invalid of invalidCases) {
      const invalidResponse = await requestReservation("", {
        method: "POST",
        body: { ...basePayload, ...invalid }
      });
      assert.equal(invalidResponse.status, 400, JSON.stringify(invalid));
    }

    const invalidReservationValues = [
      { ratePerNight: "not-a-number" },
      { numberOfAdults: 1.5 },
      { taxAmount: "not-an-amount" },
      { discountAmount: 1000 },
      { checkOutDate: "not-a-date" }
    ];
    for (const invalid of invalidReservationValues) {
      const invalidResponse = await requestReservation("", {
        method: "POST",
        body: { ...basePayload, bookingSource: "direct", ...invalid }
      });
      assert.equal(invalidResponse.status, 400, JSON.stringify(invalid));
    }

    const customer = await User.create({
      name: "Unauthorized Reservation User",
      email: "reservation-customer@example.test",
      password: "test-password",
      phone: "100",
      role: "customer"
    });
    const customerToken = jwt.sign({ id: String(customer._id) }, process.env.JWT_SECRET);
    const unauthorizedResponse = await requestReservation("", {
      method: "POST",
      body: { ...basePayload, bookingSource: "travel_agent", travelAgentId: String(agent._id) },
      headers: { Authorization: `Bearer ${customerToken}` }
    });
    assert.equal(unauthorizedResponse.status, 403);
  });

  it("reconciles settled room commissions, records full payouts, and applies refund adjustments without rewriting payment history", async () => {
    const agentResponse = await request("", {
      method: "POST",
      body: validAgent({
        agentName: "Commission Agent",
        companyName: "Commission Travel",
        agentCode: "COMMISSION-001",
        commissionRate: 12.5
      })
    });
    assert.equal(agentResponse.status, 201);
    const agent = await agentResponse.json();
    const guest = await Guest.create({
      firstName: "Commission",
      lastName: "Guest",
      phone: "5551234568",
      property: propertyId
    });
    const checkInDate = new Date(Date.now() + 86400000);
    const checkOutDate = new Date(Date.now() + 3 * 86400000);
    const reservation = await Reservation.create({
      property: propertyId,
      guest: guest._id,
      bookingSource: "Travel Agent",
      travelAgent: agent._id,
      checkInDate,
      checkOutDate,
      actualCheckOutDate: checkOutDate,
      numberOfAdults: 1,
      numberOfGuests: 1,
      roomType: "Double",
      ratePerNight: 500,
      numberOfNights: 2,
      roomCharges: 1000,
      taxAmount: 120,
      discountAmount: 100,
      totalAmount: 1020,
      status: "Checked-Out",
      paymentStatus: "Paid",
      createdBy: userId
    });
    const invoice = await Invoice.create({
      property: propertyId,
      invoiceNumber: `COMMISSION-${Date.now()}`,
      reservation: reservation._id,
      guest: guest._id,
      roomCharges: 1000,
      totalExtraExpenses: 300,
      subtotal: 1300,
      taxAmount: 120,
      discountAmount: 100,
      totalAmount: 1320,
      totalPaid: 1320,
      balanceDue: 0,
      paymentStatus: "Paid",
      status: "Paid",
      travelAgent: agent._id,
      generatedBy: userId
    });

    const overviewResponse = await request("/commissions");
    assert.equal(overviewResponse.status, 200);
    const overview = await overviewResponse.json();
    const commission = overview.commissions.find(item => item.reservation?._id === String(reservation._id));
    assert.ok(commission);
    assert.equal(commission.commissionableAmount, 900);
    assert.equal(commission.rateSnapshot, 12.5);
    assert.equal(commission.commissionAmount, 112.5);
    assert.equal(commission.status, "Unpaid");
    assert.equal(commission.invoice._id, String(invoice._id));

    const payoutResponse = await request("/commission-payments", {
      method: "POST",
      body: {
        agentId: String(agent._id),
        commissionIds: [commission._id],
        paymentMethod: "Bank Transfer",
        paymentDate: "2026-10-04",
        externalReference: "BANK-REF-001",
        notes: "October settlement"
      }
    });
    assert.equal(payoutResponse.status, 201);
    const payout = await payoutResponse.json();
    assert.equal(payout.amount, 112.5);
    assert.equal(payout.externalReference, "BANK-REF-001");
    assert.equal(payout.allocations.length, 1);
    assert.equal(payout.allocations[0].cashAmount, 112.5);
    assert.equal((await TravelAgentCommissionPayment.findById(payout._id)).amount, 112.5);

    const duplicatePayoutResponse = await request("/commission-payments", {
      method: "POST",
      body: {
        agentId: String(agent._id),
        commissionIds: [commission._id],
        paymentMethod: "Cash"
      }
    });
    assert.equal(duplicatePayoutResponse.status, 409);

    await Payment.create({
      property: propertyId,
      invoice: invoice._id,
      reservation: reservation._id,
      user: userId,
      amount: 132,
      refundAmount: 132,
      paymentStatus: "refunded",
      paymentMethod: "Cash"
    });
    const afterRefundResponse = await request("/commissions");
    assert.equal(afterRefundResponse.status, 200);
    const afterRefund = await afterRefundResponse.json();
    const adjusted = afterRefund.commissions.find(item => item._id === commission._id);
    assert.equal(adjusted.commissionAmount, 101.25);
    assert.equal(adjusted.settledAmount, 112.5);
    assert.equal(adjusted.status, "Paid");
    assert.equal(adjusted.adjustments.length, 1);
    assert.equal(afterRefund.payments.length, 1);
    assert.equal(afterRefund.payments[0].amount, 112.5);

    const secondCheckIn = new Date(Date.now() + 10 * 86400000);
    const secondCheckOut = new Date(Date.now() + 12 * 86400000);
    const secondReservation = await Reservation.create({
      property: propertyId,
      guest: guest._id,
      bookingSource: "Travel Agent",
      travelAgent: agent._id,
      checkInDate: secondCheckIn,
      checkOutDate: secondCheckOut,
      actualCheckOutDate: secondCheckOut,
      numberOfAdults: 1,
      numberOfGuests: 1,
      roomType: "Double",
      ratePerNight: 1000,
      numberOfNights: 2,
      roomCharges: 2000,
      taxAmount: 240,
      totalAmount: 2240,
      status: "Checked-Out",
      paymentStatus: "Paid",
      createdBy: userId
    });
    await Invoice.create({
      property: propertyId,
      invoiceNumber: `COMMISSION-SECOND-${Date.now()}`,
      reservation: secondReservation._id,
      guest: guest._id,
      roomCharges: 2000,
      subtotal: 2000,
      taxAmount: 240,
      totalAmount: 2240,
      totalPaid: 2240,
      balanceDue: 0,
      paymentStatus: "Paid",
      status: "Paid",
      travelAgent: agent._id,
      generatedBy: userId
    });
    const afterSecondReservation = await (await request("/commissions")).json();
    const secondCommission = afterSecondReservation.commissions.find(
      item => item.reservation?._id === String(secondReservation._id)
    );
    const offsetPayoutResponse = await request("/commission-payments", {
      method: "POST",
      body: {
        agentId: String(agent._id),
        commissionIds: [secondCommission._id],
        paymentMethod: "Bank Transfer"
      }
    });
    assert.equal(offsetPayoutResponse.status, 201);
    const offsetPayout = await offsetPayoutResponse.json();
    assert.equal(offsetPayout.amount, 238.75);
    assert.equal(offsetPayout.creditApplied, 11.25);
    assert.equal(offsetPayout.allocations[0].cashAmount, 238.75);
    assert.equal(offsetPayout.allocations[0].creditAmount, 11.25);

    const cancelledReservation = await Reservation.create({
      property: propertyId,
      guest: guest._id,
      bookingSource: "Travel Agent",
      travelAgent: agent._id,
      checkInDate: "2026-08-01T00:00:00.000Z",
      checkOutDate: "2026-08-02T00:00:00.000Z",
      numberOfAdults: 1,
      numberOfGuests: 1,
      roomType: "Single",
      ratePerNight: 300,
      numberOfNights: 1,
      roomCharges: 300,
      totalAmount: 300,
      status: "Cancelled",
      createdBy: userId
    });
    await request("/commissions");
    const persisted = await TravelAgentCommission.findById(commission._id);
    assert.equal(persisted.adjustments.length, 1);
    assert.equal(persisted.commissionAmount, 101.25);
    const cancellationRecord = await TravelAgentCommission.findOne({
      reservation: cancelledReservation._id
    });
    assert.equal(cancellationRecord.status, "Cancelled");
    assert.equal(cancellationRecord.commissionAmount, 0);
  });

  it("marks commissions from partners without historical rate data for admin review", async () => {
    const agent = await TravelAgent.create({
      ...validAgent({
        agentName: "Legacy Commission Agent",
        companyName: "Legacy Commission Travel",
        agentCode: "LEGACY-COMMISSION",
        commissionRate: 8
      }),
      commissionRateHistory: []
    });
    const guest = await Guest.create({
      firstName: "Legacy",
      lastName: "Commission",
      phone: "5551234569",
      property: propertyId
    });
    const reservation = await Reservation.create({
      property: propertyId,
      guest: guest._id,
      bookingSource: "Travel Agent",
      travelAgent: agent._id,
      checkInDate: "2026-09-01T00:00:00.000Z",
      checkOutDate: "2026-09-02T00:00:00.000Z",
      actualCheckOutDate: "2026-09-02T12:00:00.000Z",
      numberOfAdults: 1,
      numberOfGuests: 1,
      roomType: "Single",
      ratePerNight: 400,
      numberOfNights: 1,
      roomCharges: 400,
      totalAmount: 400,
      status: "Checked-Out",
      paymentStatus: "Paid",
      createdBy: userId
    });
    await Invoice.create({
      invoiceNumber: `LEGACY-COMMISSION-${Date.now()}`,
      reservation: reservation._id,
      guest: guest._id,
      roomCharges: 400,
      subtotal: 400,
      totalAmount: 400,
      totalPaid: 400,
      balanceDue: 0,
      paymentStatus: "Paid",
      generatedBy: userId
    });

    const overviewResponse = await request("/commissions");
    assert.equal(overviewResponse.status, 200);
    const overview = await overviewResponse.json();
    const commission = overview.commissions.find(item => item.reservation?._id === String(reservation._id));
    assert.equal(commission.status, "Needs Review");
    assert.equal(commission.commissionAmount, 0);

    const confirmResponse = await request(`/commissions/${commission._id}/confirm-rate`, {
      method: "POST",
      body: { rate: 8 }
    });
    assert.equal(confirmResponse.status, 200);
    const confirmed = await confirmResponse.json();
    assert.equal(confirmed.rateSnapshotVerified, true);
    assert.equal(confirmed.commissionAmount, 32);
    assert.equal(confirmed.status, "Unpaid");

    const refreshedResponse = await request("/commissions");
    const refreshed = await refreshedResponse.json();
    const refreshedCommission = refreshed.commissions.find(
      item => item.reservation?._id === String(reservation._id)
    );
    assert.equal(refreshedCommission.status, "Unpaid");
    assert.equal(refreshedCommission.commissionAmount, 32);
  });
});
