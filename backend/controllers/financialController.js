const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const FinancialExpense = require("../models/FinancialExpense");
const User = require("../models/User");
const { buildPropertyFilter } = require("../middleware/propertyContext");

const COLLECTED = ["completed", "partially_refunded", "refunded"];
const DEPARTMENTS = ["Rooms", "Events", "Restaurant", "Offers", "Administration", "Shared", "Other"];
const TYPES = ["ALL", "Income", "Expense", "Refund"];
const STATUSES = ["ALL", ...COLLECTED, "Paid", "Pending"];
const PAYMENT_METHODS = ["ALL", "Cash", "Card", "Online", "PayHere", "Bank Transfer", "Room Folio", "Other"];
const EXPENSE_CATEGORIES = ["Staff", "Food & Beverage", "Maintenance", "Housekeeping", "Utilities", "Marketing", "Event Operations", "Equipment & Inventory", "Other"];
const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function statusForError(error) {
  if (error.statusCode) return error.statusCode;
  if (error.code === 11000) return 409;
  if (["ValidationError", "CastError"].includes(error.name)) return 400;
  return 500;
}

function messageForError(error, fallback) {
  if (error.code === 11000) return "A financial record with this reference already exists";
  return statusForError(error) < 500 ? error.message : fallback;
}

function validateFilters(query) {
  if (query.type && !TYPES.includes(query.type)) {
    const error = new Error("Transaction type filter is invalid");
    error.statusCode = 400;
    throw error;
  }
  if (query.status && !STATUSES.includes(query.status)) {
    const error = new Error("Transaction status filter is invalid");
    error.statusCode = 400;
    throw error;
  }
  if (query.department && !["ALL", ...DEPARTMENTS].includes(query.department)) {
    const error = new Error("Department filter is invalid");
    error.statusCode = 400;
    throw error;
  }
  if (query.paymentMethod && !PAYMENT_METHODS.includes(query.paymentMethod)) {
    const error = new Error("Payment method filter is invalid");
    error.statusCode = 400;
    throw error;
  }
}

function localMidnightToUtc(dateValue, timeZone) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1, day));
  if (target.toISOString().slice(0, 10) !== dateValue) {
    const error = new Error("Date filters must be valid ISO dates");
    error.statusCode = 400;
    throw error;
  }
  let timestamp = target.getTime();
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    });
  } catch {
    const error = new Error("The property's configured timezone is invalid");
    error.statusCode = 400;
    throw error;
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp))
      .filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
    const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const adjustment = target.getTime() - localAsUtc;
    timestamp += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(timestamp);
}

function dateBounds(query, timeZone = "UTC") {
  const bounds = {};
  for (const [key, value] of [["$gte", query.startDate], ["$lte", query.endDate]]) {
    if (!value) continue;
    if (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
      const error = new Error("Date filters must be valid ISO dates");
      error.statusCode = 400;
      throw error;
    }
    let date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      if (key === "$lte") {
        const nextDay = new Date(`${value}T00:00:00.000Z`);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        date = localMidnightToUtc(nextDay.toISOString().slice(0, 10), timeZone);
        date.setUTCMilliseconds(date.getUTCMilliseconds() - 1);
      } else {
        date = localMidnightToUtc(value, timeZone);
      }
    } else {
      date = new Date(value);
    }
    if (Number.isNaN(date.getTime())) {
      const error = new Error("Date filters must be valid ISO dates");
      error.statusCode = 400;
      throw error;
    }
    bounds[key] = date;
  }
  if (bounds.$gte && bounds.$lte && bounds.$gte > bounds.$lte) {
    const error = new Error("startDate must be before or equal to endDate");
    error.statusCode = 400;
    throw error;
  }
  return bounds;
}

function scopedFilter(req, dateField, query = req.query) {
  const filter = buildPropertyFilter(req, {});
  const dates = dateBounds(query, req.property?.timezone || "UTC");
  if (Object.keys(dates).length) filter[dateField] = dates;
  return filter;
}

function departmentForPurpose(purpose) {
  if (purpose === "event_booking") return "Events";
  if (purpose === "restaurant_dining" || purpose === "restaurant_order") return "Restaurant";
  if (purpose === "room_booking" || purpose === "invoice_settlement") return "Rooms";
  return "Other";
}

exports.getOverview = async (req, res) => {
  try {
    validateFilters(req.query);
    const paymentFilter = scopedFilter(req, "paymentDate");
    const expenseFilter = scopedFilter(req, "expenseDate");
    const invoiceFilter = scopedFilter(req, "invoiceDate");
    const departmentPurposes = {
      Rooms: ["room_booking", "invoice_settlement"],
      Events: ["event_booking"],
      Restaurant: ["restaurant_dining", "restaurant_order"],
      Other: ["custom"]
    };
    const type = req.query.type || "ALL";
    const status = req.query.status || "ALL";
    const department = req.query.department || "ALL";
    const expenseStatusSelected = ["Paid", "Pending"].includes(status);
    if (departmentPurposes[department]) paymentFilter.purpose = { $in: departmentPurposes[department] };
    else if (department !== "ALL") paymentFilter._id = { $exists: false };
    if (req.query.paymentMethod && req.query.paymentMethod !== "ALL") paymentFilter.paymentMethod = req.query.paymentMethod;
    if (type === "Expense" || expenseStatusSelected) paymentFilter._id = { $exists: false };
    if (type === "Income" || type === "Refund" || COLLECTED.includes(status)) expenseFilter._id = { $exists: false };
    if (department !== "ALL") expenseFilter.department = department;
    if (type !== "ALL" || expenseStatusSelected) invoiceFilter._id = { $exists: false };
    if (department === "Events") invoiceFilter.eventBooking = { $exists: true };
    else if (department === "Rooms") invoiceFilter.reservation = { $exists: true };
    else if (department !== "ALL") invoiceFilter._id = { $exists: false };
    const currency = req.property?.currency || "LKR";
    const timeZone = req.property?.timezone || "UTC";
    paymentFilter.currency = currency;
    expenseFilter.currency = currency;
    const refundFilter = buildPropertyFilter(req, {});
    const refundDates = dateBounds(req.query, req.property?.timezone || "UTC");
    if (Object.keys(refundDates).length) {
      refundFilter.$or = [
        { refundDate: refundDates },
        { refundDate: { $exists: false }, paymentDate: refundDates },
        { refundDate: null, paymentDate: refundDates }
      ];
    }
    Object.entries(paymentFilter).forEach(([key, value]) => {
      if (key !== "paymentDate") refundFilter[key] = value;
    });
    const paymentStatuses = type === "Refund"
      ? ["partially_refunded", "refunded"]
      : COLLECTED.includes(status) ? [status] : COLLECTED;
    const [paymentRows, refundRows, expenseRows, invoices, revenueByPurpose, refundByPurpose, expensesByCategory, methods, refundsByMethod, revenueDays, refundDays, expenseDays] = await Promise.all([
      Payment.aggregate([
        { $match: { ...paymentFilter, paymentStatus: { $in: paymentStatuses } } },
        { $group: {
          _id: null,
          gross: { $sum: "$amount" },
          count: { $sum: 1 }
        } }
      ]),
      Payment.aggregate([
        { $match: { ...refundFilter, paymentStatus: { $in: paymentStatuses }, refundAmount: { $gt: 0 } } },
        { $group: {
          _id: null,
          refunds: { $sum: "$refundAmount" },
          count: { $sum: 1 }
        } }
      ]),
      FinancialExpense.aggregate([
        { $match: { ...expenseFilter, paymentStatus: { $in: expenseStatusSelected ? [status] : ["Paid", "Pending"] } } },
        { $group: {
          _id: "$paymentStatus",
          amount: { $sum: "$amount" },
          count: { $sum: 1 }
        } }
      ]),
      Invoice.aggregate([
        { $match: { ...invoiceFilter, status: { $in: ["Issued", "Paid"] } } },
        { $group: {
          _id: null,
          sales: { $sum: "$totalAmount" },
          receivables: { $sum: { $max: [0, { $subtract: ["$totalAmount", { $max: [
            { $ifNull: ["$totalPaid", 0] },
            { $ifNull: ["$advancePaid", 0] },
            { $reduce: {
              input: { $ifNull: ["$payments", []] },
              initialValue: 0,
              in: { $add: ["$$value", { $ifNull: ["$$this.amount", 0] }] }
            } }
          ] }] }] } },
          count: { $sum: 1 }
        } }
      ]),
      Payment.aggregate([
        { $match: { ...paymentFilter, paymentStatus: { $in: paymentStatuses } } },
        { $group: {
          _id: "$purpose",
          gross: { $sum: "$amount" }
        } }
      ]),
      Payment.aggregate([
        { $match: { ...refundFilter, paymentStatus: { $in: paymentStatuses }, refundAmount: { $gt: 0 } } },
        { $group: {
          _id: "$purpose",
          refunds: { $sum: "$refundAmount" }
        } }
      ]),
      FinancialExpense.aggregate([
        { $match: { ...expenseFilter, paymentStatus: "Paid" } },
        { $group: { _id: { category: "$category", department: "$department" }, amount: { $sum: "$amount" } } }
      ]),
      Payment.aggregate([
        { $match: { ...paymentFilter, paymentStatus: { $in: paymentStatuses } } },
        { $group: {
          _id: { $ifNull: ["$paymentMethod", "$gatewayMethod"] },
          gross: { $sum: "$amount" },
          count: { $sum: 1 }
        } }
      ]),
      Payment.aggregate([
        { $match: { ...refundFilter, paymentStatus: { $in: paymentStatuses }, refundAmount: { $gt: 0 } } },
        { $group: {
          _id: { $ifNull: ["$paymentMethod", "$gatewayMethod"] },
          refunds: { $sum: "$refundAmount" },
          count: { $sum: 1 }
        } }
      ]),
      Payment.aggregate([
        { $match: { ...paymentFilter, paymentStatus: { $in: paymentStatuses } } },
        { $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$paymentDate", timezone: timeZone } },
          revenue: { $sum: "$amount" }
        } }
      ]),
      Payment.aggregate([
        { $match: { ...refundFilter, paymentStatus: { $in: paymentStatuses }, refundAmount: { $gt: 0 } } },
        { $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: { $ifNull: ["$refundDate", "$paymentDate"] }, timezone: timeZone } },
          refunds: { $sum: "$refundAmount" }
        } }
      ]),
      FinancialExpense.aggregate([
        { $match: { ...expenseFilter, paymentStatus: "Paid" } },
        { $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$expenseDate", timezone: timeZone } },
          expenses: { $sum: "$amount" }
        } }
      ])
    ]);

    const grossRevenue = roundMoney(paymentRows[0]?.gross);
    const totalRefunds = roundMoney(refundRows[0]?.refunds);
    const netRevenue = roundMoney(grossRevenue - totalRefunds);
    const expensesByStatus = Object.fromEntries(expenseRows.map((row) => [row._id, row]));
    const totalPaidExpenses = roundMoney(expensesByStatus.Paid?.amount);
    const pendingExpenses = roundMoney(expensesByStatus.Pending?.amount);
    const displayedGrossRevenue = type === "Expense" || type === "Refund" || expenseStatusSelected ? 0 : grossRevenue;
    const displayedRefunds = type === "Income" || type === "Expense" || expenseStatusSelected ? 0 : totalRefunds;
    const displayedNetRevenue = type === "Expense" || type === "Refund" || expenseStatusSelected
      ? 0
      : type === "Income" ? grossRevenue : netRevenue;
    const netIncome = roundMoney(displayedNetRevenue - totalPaidExpenses);
    const days = new Map();
    revenueDays.forEach((row) => days.set(row._id, { date: row._id, revenue: roundMoney(row.revenue), refunds: 0, expenses: 0 }));
    refundDays.forEach((row) => {
      const current = days.get(row._id) || { date: row._id, revenue: 0, refunds: 0, expenses: 0 };
      current.refunds = roundMoney(row.refunds);
      days.set(row._id, current);
    });
    expenseDays.forEach((row) => {
      const current = days.get(row._id) || { date: row._id, revenue: 0, refunds: 0, expenses: 0 };
      current.expenses = roundMoney(row.expenses);
      days.set(row._id, current);
    });

    const departmentTotals = new Map();
    if (type !== "Expense" && !expenseStatusSelected) {
      const purposeTotals = new Map();
      revenueByPurpose.forEach((row) => purposeTotals.set(row._id, { gross: row.gross, refunds: 0 }));
      refundByPurpose.forEach((row) => {
        const totals = purposeTotals.get(row._id) || { gross: 0, refunds: 0 };
        totals.refunds = row.refunds;
        purposeTotals.set(row._id, totals);
      });
      purposeTotals.forEach((totals, purpose) => {
        const department = departmentForPurpose(purpose);
        const amount = type === "Refund" ? -totals.refunds : type === "Income" ? totals.gross : totals.gross - totals.refunds;
        departmentTotals.set(department, (departmentTotals.get(department) || 0) + amount);
      });
    }

    const paymentMethodTotals = new Map();
    methods.forEach((row) => paymentMethodTotals.set(row._id || "Other", { gross: row.gross, refunds: 0, count: row.count, refundCount: 0 }));
    refundsByMethod.forEach((row) => {
      const method = row._id || "Other";
      const totals = paymentMethodTotals.get(method) || { gross: 0, refunds: 0, count: 0, refundCount: 0 };
      totals.refunds = row.refunds;
      totals.refundCount = row.count;
      paymentMethodTotals.set(method, totals);
    });
    const paymentMethodResults = [...paymentMethodTotals].map(([method, totals]) => ({
      method,
      amount: roundMoney(type === "Refund" ? totals.refunds : totals.gross),
      count: type === "Refund" ? totals.refundCount : totals.count
    }));

    res.json({
      basis: "Cash basis for collected revenue and paid expenses; sales and receivables reflect issued invoices.",
      currency: req.property?.currency || "LKR",
      summary: {
        totalSales: roundMoney(invoices[0]?.sales),
        grossRevenue: displayedGrossRevenue,
        netRevenue: displayedNetRevenue,
        totalPaidExpenses,
        netIncome,
        netIncomeMargin: displayedNetRevenue > 0 ? roundMoney((netIncome / displayedNetRevenue) * 100) : 0,
        outstandingReceivables: roundMoney(invoices[0]?.receivables),
        totalRefunds: displayedRefunds,
        totalRefundedCount: displayedRefunds ? refundRows[0]?.count || 0 : 0,
        pendingExpenses,
        successfulTransactions: paymentRows[0]?.count || 0,
        pendingExpenseCount: expensesByStatus.Pending?.count || 0
      },
      revenueByDepartment: [...departmentTotals].map(([department, amount]) => ({ department, amount: roundMoney(amount) })),
      expensesByCategory: expensesByCategory.map((row) => ({
        category: row._id.category,
        department: row._id.department,
        amount: roundMoney(row.amount)
      })),
      paymentMethods: paymentMethodResults,
      trends: [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
        .map((row) => ({
          ...row,
          revenue: roundMoney(type === "Refund" ? -row.refunds : type === "Income" ? row.revenue : row.revenue - row.refunds),
          netIncome: roundMoney(type === "Refund" ? -row.refunds : type === "Income" ? row.revenue : row.revenue - row.refunds - row.expenses)
        }))
    });
  } catch (error) {
    const status = statusForError(error);
    if (status >= 500) console.error("Financial overview error:", error);
    res.status(status).json({ error: messageForError(error, "Failed to load financial overview") });
  }
};

exports.getTransactions = async (req, res) => {
  try {
    validateFilters(req.query);
    const exportFormat = req.query.format;
    if (exportFormat && !["csv", "xlsx"].includes(exportFormat)) {
      return res.status(400).json({ error: "Export format must be csv or xlsx" });
    }
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 25);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ error: "Page must be positive and limit must be between 1 and 100" });
    }
    const skip = (page - 1) * limit;
    if (skip > 10000) return res.status(400).json({ error: "Requested page is too far ahead; narrow the filters" });
    const paymentFilter = scopedFilter(req, "paymentDate");
    const expenseFilter = scopedFilter(req, "expenseDate");
    const type = req.query.type || "ALL";
    const status = req.query.status || "ALL";
    const department = req.query.department || "ALL";
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const currency = req.property?.currency || "LKR";
    paymentFilter.currency = currency;
    expenseFilter.currency = currency;
    const transactionDates = dateBounds(req.query, req.property?.timezone || "UTC");
    delete paymentFilter.paymentDate;
    if (Object.keys(transactionDates).length) {
      const dateAlternatives = [];
      if (type !== "Refund") dateAlternatives.push({ paymentDate: transactionDates });
      if (type !== "Income") {
        dateAlternatives.push({
          refundAmount: { $gt: 0 },
          $or: [
            { refundDate: transactionDates },
            { refundDate: { $exists: false }, paymentDate: transactionDates },
            { refundDate: null, paymentDate: transactionDates }
          ]
        });
      }
      paymentFilter.$and = [{ $or: dateAlternatives }];
    }
    const purposeByDepartment = {
      Rooms: ["room_booking", "invoice_settlement"],
      Events: ["event_booking"],
      Restaurant: ["restaurant_dining", "restaurant_order"],
      Other: ["custom"]
    };
    const matchingPurposes = purposeByDepartment[department];
    if (matchingPurposes) paymentFilter.purpose = { $in: matchingPurposes };
    else if (department !== "ALL") paymentFilter._id = { $exists: false };
    if (req.query.paymentMethod && req.query.paymentMethod !== "ALL") {
      paymentFilter.paymentMethod = req.query.paymentMethod;
      expenseFilter.paymentMethod = req.query.paymentMethod;
    }
    if (COLLECTED.includes(status)) paymentFilter.paymentStatus = status;
    if (["Paid", "Pending"].includes(status)) expenseFilter.paymentStatus = status;
    if (department !== "ALL") expenseFilter.department = department;
    const searchRegex = search ? new RegExp(escapeRegex(search), "i") : null;
    if (searchRegex) {
      expenseFilter.$or = [
        { expenseReference: searchRegex },
        { title: searchRegex },
        { supplier: searchRegex }
      ];
    }

    const includePayments = type !== "Expense" && !["Paid", "Pending"].includes(status) && (department === "ALL" || matchingPurposes);
    const includeExpenses = type !== "Income" && type !== "Refund" && !COLLECTED.includes(status);
    if (!COLLECTED.includes(status) && !["Paid", "Pending"].includes(status)) {
      paymentFilter.paymentStatus = { $in: COLLECTED };
    }
    const incomeRow = {
      id: { $toString: "$_id" },
      reference: "$paymentReference",
      date: "$paymentDate",
      type: "Income",
      department: {
        $switch: {
          branches: [
            { case: { $eq: ["$purpose", "event_booking"] }, then: "Events" },
            { case: { $in: ["$purpose", ["restaurant_dining", "restaurant_order"]] }, then: "Restaurant" },
            { case: { $in: ["$purpose", ["room_booking", "invoice_settlement"]] }, then: "Rooms" }
          ],
          default: "Other"
        }
      },
      description: { $concat: [{ $replaceAll: { input: { $ifNull: ["$purpose", "payment"] }, find: "_", replacement: " " } }, " payment"] },
      relatedReference: { $toString: { $ifNull: ["$invoice", { $ifNull: ["$eventBooking", { $ifNull: ["$booking", { $ifNull: ["$restaurantOrder", "$restaurantReservation"] }] }] }] } },
      customerOrSupplier: { $ifNull: [{ $arrayElemAt: ["$matchedUser.name", 0] }, "Guest"] },
      paymentMethod: { $ifNull: ["$paymentMethod", { $ifNull: ["$gatewayMethod", "Other"] }] },
      amount: "$amount",
      currency: { $ifNull: ["$currency", currency] },
      status: "$paymentStatus",
      sortId: { $toString: "$_id" }
    };
    const refundRow = {
      id: { $concat: ["refund-", { $toString: "$_id" }] },
      reference: { $ifNull: ["$refundReference", { $concat: ["REF-", "$paymentReference"] }] },
      date: { $ifNull: ["$refundDate", "$paymentDate"] },
      type: "Refund",
      department: incomeRow.department,
      description: { $ifNull: ["$refundReason", "Processed refund"] },
      relatedReference: "$paymentReference",
      customerOrSupplier: { $ifNull: [{ $arrayElemAt: ["$matchedUser.name", 0] }, "Guest"] },
      paymentMethod: { $ifNull: ["$paymentMethod", "Other"] },
      amount: "$refundAmount",
      currency: { $ifNull: ["$currency", currency] },
      status: "$paymentStatus",
      sortId: { $concat: ["refund-", { $toString: "$_id" }] }
    };
    const paymentRows = [];
    if (type !== "Refund") paymentRows.push(incomeRow);
    if (type !== "Income") paymentRows.push({ $cond: [{ $gt: [{ $ifNull: ["$refundAmount", 0] }, 0] }, refundRow, null] });
    const pipeline = [
      { $match: includePayments ? paymentFilter : { _id: { $exists: false } } },
      ...(includePayments ? [
        { $lookup: { from: User.collection.name, localField: "user", foreignField: "_id", as: "matchedUser" } },
        ...(searchRegex ? [{ $match: { $or: [
          { paymentReference: searchRegex },
          { transactionId: searchRegex },
          { gatewayTransactionId: searchRegex },
          { "matchedUser.name": searchRegex }
        ] } }] : []),
        { $project: { rows: paymentRows } },
        { $unwind: "$rows" },
        { $match: { rows: { $ne: null } } },
        { $replaceRoot: { newRoot: "$rows" } }
      ] : []),
      ...(includeExpenses ? [{
        $unionWith: {
          coll: FinancialExpense.collection.name,
          pipeline: [
            { $match: expenseFilter },
            { $project: {
              id: { $toString: "$_id" },
              reference: "$expenseReference",
              date: "$expenseDate",
              type: "Expense",
              department: "$department",
              description: "$title",
              relatedReference: { $toString: "$relatedEntity" },
              customerOrSupplier: { $ifNull: ["$supplier", ""] },
              paymentMethod: { $ifNull: ["$paymentMethod", ""] },
              amount: "$amount",
              currency: "$currency",
              status: "$paymentStatus",
              sortId: { $toString: "$_id" }
            } }
          ]
        }
      }] : []),
      ...(Object.keys(transactionDates).length ? [{ $match: { date: transactionDates } }] : []),
      ...(searchRegex ? [{ $match: { $or: [
        { reference: searchRegex },
        { description: searchRegex },
        { customerOrSupplier: searchRegex }
      ] } }] : []),
      { $sort: { date: -1, sortId: -1 } }
    ];
    if (exportFormat) {
      const XLSX = require("xlsx");
      const rows = await Payment.aggregate([...pipeline, { $limit: 100001 }, { $project: { sortId: 0, _id: 0 } }]);
      if (rows.length > 100000) return res.status(413).json({ error: "Export exceeds 100,000 rows; narrow the filters" });
      const safeRows = rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [
        key,
        typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
      ])));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(safeRows), "Transactions");
      const buffer = XLSX.write(workbook, { bookType: exportFormat, type: "buffer" });
      const extension = exportFormat === "csv" ? "csv" : "xlsx";
      res.set({
        "Content-Type": exportFormat === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="HotelPMS-Financial-Transactions-${new Date().toISOString().slice(0, 10)}.${extension}"`
      });
      return res.send(buffer);
    }
    pipeline.push({
      $facet: {
        transactions: [{ $skip: skip }, { $limit: limit }, { $project: { sortId: 0, _id: 0 } }],
        total: [{ $count: "count" }]
      }
    });
    const [result = { transactions: [], total: [] }] = await Payment.aggregate(pipeline);
    const total = result.total[0]?.count || 0;
    res.json({ transactions: result.transactions, pagination: {
      page, limit, total, pages: Math.ceil(total / limit) || 1
    } });
  } catch (error) {
    const status = statusForError(error);
    if (status >= 500) console.error("Financial transactions error:", error);
    res.status(status).json({ error: messageForError(error, "Failed to load financial transactions") });
  }
};

exports.getExpenses = async (req, res) => {
  try {
    if (req.query.status && !["ALL", "Paid", "Pending"].includes(req.query.status)) {
      return res.status(400).json({ error: "Expense status filter is invalid" });
    }
    if (req.query.category && !["ALL", ...EXPENSE_CATEGORIES].includes(req.query.category)) {
      return res.status(400).json({ error: "Expense category filter is invalid" });
    }
    const filter = scopedFilter(req, "expenseDate");
    const currency = req.property?.currency || "LKR";
    filter.currency = currency;
    if (req.query.status && req.query.status !== "ALL") filter.paymentStatus = req.query.status;
    if (req.query.category && req.query.category !== "ALL") filter.category = req.query.category;
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 25);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ error: "Page must be positive and limit must be between 1 and 100" });
    }
    const [expenses, total] = await Promise.all([
      FinancialExpense.find(filter).populate("recordedBy", "name").populate("paidBy", "name")
        .sort({ expenseDate: -1 }).skip((page - 1) * limit).limit(limit),
      FinancialExpense.countDocuments(filter)
    ]);
    res.json({ expenses, pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } });
  } catch (error) {
    const status = statusForError(error);
    if (status >= 500) console.error("Get financial expenses error:", error);
    res.status(status).json({ error: messageForError(error, "Failed to load expenses") });
  }
};

exports.getExpense = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, { _id: req.params.id });
    const expense = await FinancialExpense.findOne(filter).populate("recordedBy", "name").populate("paidBy", "name");
    if (!expense) return res.status(404).json({ error: "Expense not found" });
    res.json({ expense });
  } catch (error) {
    const status = statusForError(error);
    if (status >= 500) console.error("Get financial expense error:", error);
    res.status(status).json({ error: messageForError(error, "Failed to load expense") });
  }
};

exports.createExpense = async (req, res) => {
  try {
    if (!req.propertyId) return res.status(400).json({ error: "Select a property before recording an expense" });
    const { title, description, category, department, restaurant, sourceClassification, quantity = 1, unitCost, currency, expenseDate, supplier, receiptReference, notes, relatedEntityType, relatedEntity } = req.body;
    const qty = Number(quantity);
    const cost = Number(unitCost);
    if (typeof title !== "string" || !title.trim() || typeof category !== "string" || typeof department !== "string" || !Number.isFinite(qty) || qty <= 0 ||
        !Number.isFinite(cost) || cost < 0) {
      return res.status(400).json({ error: "Enter a title, category, department, positive quantity, and valid unit cost" });
    }
    const propertyCurrency = (req.property?.currency || "LKR").toUpperCase();
    if (currency && (typeof currency !== "string" || currency.toUpperCase() !== propertyCurrency)) {
      return res.status(400).json({ error: `Expense currency must match the property currency (${propertyCurrency})` });
    }
    if (restaurant && !(await require("../models/Restaurant").exists({ _id: restaurant, property: req.propertyId }))) {
      return res.status(400).json({ error: "Restaurant must belong to the selected property" });
    }
    const expense = await FinancialExpense.create({
      property: req.propertyId, title, description, category, department, quantity: qty, unitCost: cost,
      restaurant, sourceClassification,
      currency: propertyCurrency, expenseDate: expenseDate || new Date(),
      supplier, receiptReference, notes, relatedEntityType, relatedEntity, recordedBy: req.user.id,
      auditHistory: [{ action: "EXPENSE_RECORDED", performedBy: req.user.id }]
    });
    res.status(201).json({ expense });
  } catch (error) {
    const status = statusForError(error);
    if (status >= 500) console.error("Create financial expense error:", error);
    res.status(status).json({ error: messageForError(error, "Failed to record expense") });
  }
};

exports.updateExpense = async (req, res) => {
  try {
    const expense = await FinancialExpense.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!expense) return res.status(404).json({ error: "Expense not found" });
    if (expense.paymentStatus === "Paid") return res.status(409).json({ error: "Paid expenses are locked" });
    const allowed = ["title", "description", "category", "department", "restaurant", "sourceClassification", "quantity", "unitCost", "expenseDate", "supplier", "receiptReference", "notes", "relatedEntityType", "relatedEntity"];
    const changes = {};
    const updates = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        changes[field] = { from: expense[field], to: req.body[field] };
        updates[field] = req.body[field];
      }
    }
    if (Object.keys(changes).length === 0) return res.status(400).json({ error: "Provide at least one expense field to update" });
    const quantity = Number(updates.quantity ?? expense.quantity);
    const unitCost = Number(updates.unitCost ?? expense.unitCost);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
      return res.status(400).json({ error: "Quantity and unit cost must be valid positive amounts" });
    }
    const restaurantId = updates.restaurant ?? expense.restaurant;
    if (restaurantId && !(await require("../models/Restaurant").exists({ _id: restaurantId, property: req.propertyId }))) return res.status(400).json({ error: "Restaurant must belong to the selected property" });
    updates.amount = roundMoney(quantity * unitCost);
    const updatedExpense = await FinancialExpense.findOneAndUpdate(
      buildPropertyFilter(req, { _id: req.params.id, paymentStatus: "Pending", __v: expense.__v }),
      {
        $set: updates,
        $inc: { __v: 1 },
        $push: { auditHistory: { action: "EXPENSE_UPDATED", performedBy: req.user.id, changes } }
      },
      { new: true, runValidators: true }
    );
    if (!updatedExpense) {
      const current = await FinancialExpense.findOne(buildPropertyFilter(req, { _id: req.params.id })).select("paymentStatus");
      if (!current) return res.status(404).json({ error: "Expense not found" });
      return res.status(409).json({ error: current.paymentStatus === "Paid" ? "Paid expenses are locked" : "Expense changed concurrently; reload and try again" });
    }
    res.json({ expense: updatedExpense });
  } catch (error) {
    const status = error.name === "VersionError" ? 409 : statusForError(error);
    const message = status === 409 && error.name === "VersionError" ? "Expense changed concurrently; reload and try again" : messageForError(error, "Failed to update expense");
    if (status >= 500) console.error("Update financial expense error:", error);
    res.status(status).json({ error: message });
  }
};

exports.markExpensePaid = async (req, res) => {
  try {
    const methods = ["Cash", "Card", "Bank Transfer", "PayHere", "Other"];
    if (!methods.includes(req.body.paymentMethod)) return res.status(400).json({ error: "Choose a valid payment method" });
    const paidAt = req.body.paidAt ? new Date(req.body.paidAt) : new Date();
    if (Number.isNaN(paidAt.getTime())) return res.status(400).json({ error: "Paid date is invalid" });
    const set = { paymentStatus: "Paid", paymentMethod: req.body.paymentMethod, paidAt, paidBy: req.user.id };
    if (req.body.receiptReference !== undefined) set.receiptReference = req.body.receiptReference;
    const expense = await FinancialExpense.findOneAndUpdate(
      buildPropertyFilter(req, { _id: req.params.id, paymentStatus: "Pending" }),
      {
        $set: set,
        $inc: { __v: 1 },
        $push: { auditHistory: { action: "EXPENSE_MARKED_PAID", performedBy: req.user.id, changes: { paymentMethod: req.body.paymentMethod, paidAt } } }
      },
      { new: true, runValidators: true }
    );
    if (!expense) {
      const current = await FinancialExpense.findOne(buildPropertyFilter(req, { _id: req.params.id })).select("paymentStatus");
      if (!current) return res.status(404).json({ error: "Expense not found" });
      return res.status(409).json({ error: "Expense is already marked paid" });
    }
    res.json({ expense });
  } catch (error) {
    const status = statusForError(error);
    if (status >= 500) console.error("Mark financial expense paid error:", error);
    res.status(status).json({ error: messageForError(error, "Failed to mark expense paid") });
  }
};
