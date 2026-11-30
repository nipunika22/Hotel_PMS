const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

process.env.JWT_SECRET = "financial-management-test-secret";

const financialRoutes = require("../routes/financialRoutes");
const { propertyContext } = require("../middleware/propertyContext");
const HotelChain = require("../models/HotelChain");
const Property = require("../models/Property");
const User = require("../models/User");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const FinancialExpense = require("../models/FinancialExpense");

let mongo;
let server;
let baseUrl;
let property;
let otherProperty;
let financeUser;
let otherFinanceUser;
let customer;
let token;
let otherToken;
let customerToken;

const makeToken = (user) => jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
const request = (path, method = "GET", data, authToken = token, propertyId = property?._id) => fetch(`${baseUrl}${path}`, {
  method,
  headers: {
    Authorization: `Bearer ${authToken}`,
    "Content-Type": "application/json",
    ...(propertyId ? { "x-property-id": String(propertyId) } : {})
  },
  ...(data ? { body: JSON.stringify(data) } : {})
});

describe("Financial management API", () => {
  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    const chain = await HotelChain.create({ name: "Finance Test Chain", code: "FIN", status: "Active" });
    property = await Property.create({
      name: "Finance Test Property",
      code: "FIN-A",
      chain: chain._id,
      currency: "LKR",
      status: "Active"
    });
    otherProperty = await Property.create({
      name: "Other Finance Property",
      code: "FIN-B",
      chain: chain._id,
      currency: "USD",
      status: "Active"
    });
    financeUser = await User.create({
      name: "Finance User",
      email: "finance-test@example.com",
      phone: "0771111111",
      password: "password123",
      role: "finance",
      property: property._id
    });
    otherFinanceUser = await User.create({
      name: "Other Finance User",
      email: "finance-test-other@example.com",
      phone: "0771111112",
      password: "password123",
      role: "finance",
      property: otherProperty._id
    });
    customer = await User.create({
      name: "Finance Customer",
      email: "finance-customer@example.com",
      phone: "0771111113",
      password: "password123",
      role: "customer"
    });
    token = makeToken(financeUser);
    otherToken = makeToken(otherFinanceUser);
    customerToken = makeToken(customer);

    const app = express();
    app.use(express.json());
    app.use(propertyContext);
    app.use("/api/financial", financialRoutes);
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/financial`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState) await mongoose.disconnect();
    if (mongo) await mongo.stop();
  });

  it("calculates property-scoped cash flow, refunds, paid expenses, invoice receivables, and paginated transactions", async () => {
    const payment = await Payment.create({
      property: property._id,
      purpose: "event_booking",
      user: customer._id,
      amount: 100,
      currency: "LKR",
      paymentStatus: "partially_refunded",
      refundAmount: 20,
      refundReason: "Partial cancellation",
      paymentDate: new Date()
    });
    await Payment.create({
      property: property._id,
      purpose: "event_booking",
      user: customer._id,
      amount: 900,
      currency: "USD",
      paymentStatus: "completed",
      paymentDate: new Date()
    });
    const localDateParts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: property.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date()).filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
    const localToday = `${localDateParts.year}-${String(localDateParts.month).padStart(2, "0")}-${String(localDateParts.day).padStart(2, "0")}`;
    const localMidnightUtc = new Date(Date.UTC(localDateParts.year, localDateParts.month - 1, localDateParts.day) - (5 * 60 + 30) * 60 * 1000);
    await Payment.create({
      property: property._id,
      purpose: "event_booking",
      user: customer._id,
      amount: 10,
      currency: "LKR",
      paymentStatus: "completed",
      paymentDate: new Date(localMidnightUtc.getTime() + 60 * 1000)
    });
    await Payment.create({
      property: property._id,
      purpose: "event_booking",
      user: customer._id,
      amount: 50,
      currency: "LKR",
      paymentStatus: "partially_refunded",
      refundAmount: 30,
      refundReason: "Refund from earlier booking",
      paymentDate: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
      refundDate: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
    });
    const invoice = await Invoice.create({
      property: property._id,
      invoiceNumber: "FIN-INV-001",
      roomCharges: 100,
      subtotal: 100,
      totalAmount: 100,
      advancePaid: 0,
      totalPaid: 0,
      balanceDue: 80,
      payments: [{ paymentDate: new Date(), amount: 20, paymentMethod: "Cash" }],
      generatedBy: financeUser._id
    });
    assert.ok(invoice._id);

    const pendingResponse = await request("/expenses", "POST", {
      title: "Cleaning supplies",
      category: "Housekeeping",
      department: "Rooms",
      quantity: 3,
      unitCost: 15,
      expenseDate: new Date().toISOString()
    });
    assert.equal(pendingResponse.status, 201);
    const pendingExpense = (await pendingResponse.json()).expense;
    assert.equal(pendingExpense.amount, 45);
    assert.equal(pendingExpense.currency, "LKR");
    const updateResponse = await request(`/expenses/${pendingExpense._id}`, "PUT", {
      title: "Cleaning supplies - monthly",
      quantity: 4,
      unitCost: 10
    });
    assert.equal(updateResponse.status, 200);
    const updatedExpense = (await updateResponse.json()).expense;
    assert.equal(updatedExpense.amount, 40);
    assert.equal(updatedExpense.auditHistory.at(-1).action, "EXPENSE_UPDATED");

    const paidResponses = await Promise.all([
      request(`/expenses/${pendingExpense._id}/pay`, "POST", { paymentMethod: "Cash" }),
      request(`/expenses/${pendingExpense._id}/pay`, "POST", { paymentMethod: "Cash" })
    ]);
    assert.deepEqual(paidResponses.map((response) => response.status).sort(), [200, 409]);
    const paidResponse = paidResponses.find((response) => response.status === 200);
    const paidExpense = (await paidResponse.json()).expense;
    assert.equal(paidExpense.paymentStatus, "Paid");
    assert.equal(paidExpense.auditHistory.at(-1).action, "EXPENSE_MARKED_PAID");

    const overviewResponse = await request("/overview");
    assert.equal(overviewResponse.status, 200);
    const overview = await overviewResponse.json();
    assert.equal(overview.currency, "LKR");
    assert.equal(overview.summary.grossRevenue, 160);
    assert.equal(overview.summary.totalRefunds, 50);
    assert.equal(overview.summary.netRevenue, 110);
    assert.equal(overview.summary.totalPaidExpenses, 40);
    assert.equal(overview.summary.netIncome, 70);
    assert.equal(overview.summary.outstandingReceivables, 80);

    const now = new Date();
    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const dateRangeResponse = await request(`/overview?startDate=${encodeURIComponent(startOfDay)}&endDate=${encodeURIComponent(now.toISOString())}`);
    const dateRange = await dateRangeResponse.json();
    assert.equal(dateRange.summary.grossRevenue, 100);
    assert.equal(dateRange.summary.totalRefunds, 20);
    assert.equal(dateRange.summary.netRevenue, 80);

    const localDateRangeResponse = await request(`/overview?startDate=${localToday}&endDate=${localToday}`);
    const localDateRange = await localDateRangeResponse.json();
    assert.equal(localDateRange.summary.grossRevenue, 110);
    assert.equal(localDateRange.summary.totalRefunds, 20);
    assert.equal(localDateRange.summary.netRevenue, 90);

    const refundDay = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const refundDayStart = new Date(Date.UTC(refundDay.getUTCFullYear(), refundDay.getUTCMonth(), refundDay.getUTCDate())).toISOString();
    const refundDayEnd = new Date(`${refundDayStart.slice(0, 10)}T23:59:59.999Z`).toISOString();
    const refundOnlyResponse = await request(`/overview?startDate=${encodeURIComponent(refundDayStart)}&endDate=${encodeURIComponent(refundDayEnd)}`);
    const refundOnly = await refundOnlyResponse.json();
    assert.equal(refundOnly.summary.grossRevenue, 0);
    assert.equal(refundOnly.summary.totalRefunds, 30);
    assert.equal(refundOnly.summary.netRevenue, -30);
    const refundTransactionsResponse = await request(`/transactions?type=Refund&startDate=${encodeURIComponent(refundDayStart)}&endDate=${encodeURIComponent(refundDayEnd)}`);
    const refundTransactions = await refundTransactionsResponse.json();
    assert.equal(refundTransactions.pagination.total, 1);
    assert.equal(refundTransactions.transactions[0].amount, 30);

    const transactionResponse = await request("/transactions?limit=2");
    assert.equal(transactionResponse.status, 200);
    const transactions = await transactionResponse.json();
    assert.equal(transactions.pagination.total, 6);
    assert.equal(transactions.pagination.pages, 3);
    assert.equal(transactions.transactions.length, 2);
    assert.ok(transactions.transactions.some((row) => row.type === "Refund" || row.type === "Expense"));

    const refundResponse = await request("/transactions?type=Refund");
    assert.equal(refundResponse.status, 200);
    const refunds = await refundResponse.json();
    assert.equal(refunds.pagination.total, 2);
    assert.ok(refunds.transactions.some((row) => row.amount === 20 && row.reference === (payment.refundReference || `REF-${payment.paymentReference}`)));

    const escapedSearchResponse = await request("/transactions?search=.*");
    assert.equal(escapedSearchResponse.status, 200);
    assert.equal((await escapedSearchResponse.json()).pagination.total, 0);

    const exportResponse = await request("/transactions/export?format=csv");
    assert.equal(exportResponse.status, 200);
    assert.match(exportResponse.headers.get("content-type"), /text\/csv/);
    assert.match(exportResponse.headers.get("content-disposition"), /attachment/);
  });

  it("rejects manipulated filters, mismatched currencies, repeated settlement, and unauthorized property access", async () => {
    const invalidFilterResponse = await request("/transactions?type=Invalid");
    assert.equal(invalidFilterResponse.status, 400);
    const invalidDateResponse = await request("/transactions?startDate=2026-02-31");
    assert.equal(invalidDateResponse.status, 400);

    const currencyResponse = await request("/expenses", "POST", {
      title: "Foreign currency attempt",
      category: "Other",
      department: "Other",
      quantity: 1,
      unitCost: 10,
      currency: "USD"
    });
    assert.equal(currencyResponse.status, 400);

    const unauthorizedResponse = await request("/overview", "GET", undefined, token, otherProperty._id);
    assert.equal(unauthorizedResponse.status, 403);

    const customerResponse = await request("/overview", "GET", undefined, customerToken);
    assert.equal(customerResponse.status, 403);

    const paidExpense = await FinancialExpense.findOne({ property: property._id, paymentStatus: "Paid" });
    const repeatedSettlement = await request(`/expenses/${paidExpense._id}/pay`, "POST", { paymentMethod: "Cash" });
    assert.equal(repeatedSettlement.status, 409);

    const paidEditResponse = await request(`/expenses/${paidExpense._id}`, "PUT", { title: "Changed after payment" });
    assert.equal(paidEditResponse.status, 409);

    const foreignExpenseResponse = await request("/expenses", "POST", {
      title: "Cross-property attempt",
      category: "Other",
      department: "Other",
      quantity: 1,
      unitCost: 10
    }, otherToken, property._id);
    assert.equal(foreignExpenseResponse.status, 403);

    const formulaExpenseResponse = await request("/expenses", "POST", {
      title: "=1+1",
      category: "Other",
      department: "Other",
      quantity: 1,
      unitCost: 1
    });
    assert.equal(formulaExpenseResponse.status, 201);
    const safeExportResponse = await request("/transactions/export?format=csv");
    assert.equal(safeExportResponse.status, 200);
    assert.match(await safeExportResponse.text(), /'=1\+1/);
  });
});
