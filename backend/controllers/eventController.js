// backend/controllers/eventController.js
const mongoose = require("mongoose");
const EventVenue = require("../models/EventVenue");
const Event = require("../models/Event");
const EventBooking = require("../models/EventBooking");
const FoodPackage = require("../models/FoodPackage");
const Payment = require("../models/Payment");
const HousekeepingTask = require("../models/HousekeepingTask");
const Invoice = require("../models/Invoice");
const paymentService = require("../services/paymentService");
const billingService = require("../services/billingService");
const housekeepingService = require("../services/housekeepingService");
const {
  withVenueLock,
  withVenueScheduleTransaction,
  checkVenueConflict,
  isDateInFutureOrToday,
  sendEventNotification
} = require("../services/eventService");
const { buildPropertyFilter } = require("../middleware/propertyContext");

const isValidISODate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const isValidTimeRange = (startTime, endTime) =>
  /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime || "") &&
  /^([01]\d|2[0-3]):[0-5]\d$/.test(endTime || "") && endTime > startTime;

// =============================================================================
// PUBLIC / GUEST ENDPOINTS
// =============================================================================

/**
 * GET /api/events
 * Discover published hotel events
 */
exports.getEvents = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, { status: "PUBLISHED" });

    if (req.query.eventType) {
      filter.eventType = req.query.eventType;
    }
    if (req.query.featured === "true") {
      filter.featured = true;
    }
    if (req.query.search) {
      filter.$or = [
        { title: { $regex: req.query.search, $options: "i" } },
        { shortDescription: { $regex: req.query.search, $options: "i" } },
        { description: { $regex: req.query.search, $options: "i" } }
      ];
    }

    const events = await Event.find(filter)
      .populate("venue", "name slug location type capacity min max")
      .sort({ startDate: 1 });

    res.json(events);
  } catch (err) {
    console.error("getEvents error:", err);
    res.status(500).json({ error: "Failed to fetch events" });
  }
};

/**
 * GET /api/events/featured
 * Get featured published events
 */
exports.getFeaturedEvents = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, { status: "PUBLISHED", featured: true });
    const events = await Event.find(filter)
      .populate("venue", "name slug location")
      .sort({ startDate: 1 })
      .limit(6);

    res.json(events);
  } catch (err) {
    console.error("getFeaturedEvents error:", err);
    res.status(500).json({ error: "Failed to fetch featured events" });
  }
};

/**
 * GET /api/events/types
 * List configurable event types / categories
 */
exports.getEventTypes = async (req, res) => {
  try {
    const defaultCategories = [
      {
        slug: "weddings",
        title: "Weddings & Occasions",
        short: "A setting as meaningful as the moment.",
        description: "Elegant settings and thoughtful details for wedding ceremonies, receptions, engagements, anniversaries and milestone occasions.",
        image: "https://images.unsplash.com/photo-1519167758481-83f550bb49b3?auto=format&fit=crop&w=1400&q=85"
      },
      {
        slug: "corporate",
        title: "Corporate Events",
        short: "Ideas deserve an inspiring room.",
        description: "Focused, flexible spaces for conferences, meetings, seminars, workshops and presentations.",
        image: "https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1400&q=85"
      },
      {
        slug: "office-parties",
        title: "Office Parties",
        short: "Bring your people together.",
        description: "Versatile spaces for company celebrations, annual parties, team gatherings and staff events.",
        image: "https://images.unsplash.com/photo-1511795409834-ef04bbd61622?auto=format&fit=crop&w=1400&q=85"
      },
      {
        slug: "private-celebrations",
        title: "Private Celebrations",
        short: "Make room for a little more joy.",
        description: "Intimate and welcoming spaces for birthdays, family gatherings, graduations and anniversaries.",
        image: "https://images.unsplash.com/photo-1464366400600-7168b8af9bc3?auto=format&fit=crop&w=1400&q=85"
      }
    ];

    res.json(defaultCategories);
  } catch (err) {
    console.error("getEventTypes error:", err);
    res.status(500).json({ error: "Failed to fetch event types" });
  }
};

/**
 * GET /api/events/venues
 * Discover active venues and event halls
 */
exports.getVenues = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, { isActive: true });

    if (req.query.category) {
      filter.categories = req.query.category;
    }
    if (req.query.type && req.query.type !== "All venues") {
      filter.type = req.query.type;
    }
    if (req.query.capacity) {
      const cap = Number(req.query.capacity);
      if (!isNaN(cap) && cap > 0) {
        filter.max = { $gte: cap };
      }
    }
    if (req.query.location) {
      filter.location = { $regex: req.query.location, $options: "i" };
    }

    const venues = await EventVenue.find(filter).sort({ name: 1 });
    res.json(venues);
  } catch (err) {
    console.error("getVenues error:", err);
    res.status(500).json({ error: "Failed to fetch venues" });
  }
};

/**
 * GET /api/events/venues/:idOrSlug
 * Single venue by ID or slug
 */
exports.getVenueByIdOrSlug = async (req, res) => {
  try {
    const { idOrSlug } = req.params;
    const isObjectId = mongoose.Types.ObjectId.isValid(idOrSlug);

    const query = isObjectId
      ? buildPropertyFilter(req, { _id: idOrSlug, isActive: true })
      : buildPropertyFilter(req, { slug: idOrSlug, isActive: true });

    const venue = await EventVenue.findOne(query);
    if (!venue) {
      return res.status(404).json({ error: "Event venue not found" });
    }

    res.json(venue);
  } catch (err) {
    console.error("getVenueByIdOrSlug error:", err);
    res.status(500).json({ error: "Failed to fetch venue details" });
  }
};

/**
 * GET /api/events/availability
 * Check if a venue is available for a date & time range
 */
exports.checkAvailability = async (req, res) => {
  try {
    const { venueId, venue: venueSlug, date, startTime, endTime } = req.query;

    if (!date || !startTime || !endTime) {
      return res.status(400).json({ error: "Date, startTime, and endTime are required" });
    }

    if (!isValidISODate(date) || !isValidTimeRange(startTime, endTime)) {
      return res.status(400).json({ error: "A valid date and time range are required" });
    }

    if (!isDateInFutureOrToday(date)) {
      return res.status(400).json({ error: "Requested date must be today or in the future" });
    }

    let resolvedVenueId = venueId;
    if (!resolvedVenueId && venueSlug) {
      const venueObj = await EventVenue.findOne(buildPropertyFilter(req, { slug: venueSlug, isActive: true }));
      if (venueObj) resolvedVenueId = venueObj._id;
    }

    if (!resolvedVenueId) {
      return res.status(400).json({ error: "Venue specification required" });
    }

    if (!mongoose.Types.ObjectId.isValid(resolvedVenueId)) {
      return res.status(400).json({ error: "Valid venue specification required" });
    }
    const activeVenue = await EventVenue.findOne(buildPropertyFilter(req, { _id: resolvedVenueId, isActive: true }));
    if (!activeVenue) {
      return res.status(404).json({ error: "Venue not found or inactive for this property" });
    }

    const conflictResult = await checkVenueConflict({
      propertyId: req.propertyId,
      venueId: resolvedVenueId,
      date,
      startTime,
      endTime
    });

    res.json({
      available: !conflictResult.hasConflict,
      conflict: conflictResult.hasConflict,
      date,
      startTime,
      endTime,
      message: conflictResult.hasConflict
        ? conflictResult.conflictingCleaningTask
          ? "The venue is in its scheduled post-event cleaning period."
          : "Venue has an existing confirmed booking during this time slot."
        : "Venue is available for the requested time slot."
    });
  } catch (err) {
    console.error("checkAvailability error:", err);
    res.status(500).json({ error: "Failed to check venue availability" });
  }
};

/**
 * POST /api/events/bookings (also handles /enquiries)
 * Customer creates an event booking request / enquiry
 */
exports.createBooking = async (req, res) => {
  try {
    const {
      name,
      customerName,
      email,
      phone,
      category,
      eventType,
      hotel,
      hall,
      venue,
      date,
      start,
      startTime,
      end,
      endTime,
      guests,
      guestCount,
      seating,
      seatingArrangement,
      foodPackageId,
      package: selectedPackageName,
      selectedPackage,
      catering,
      cateringRequirements,
      decorations,
      decorationRequirements,
      equipment,
      equipmentRequirements,
      notes,
      specialRequests,
      selectedServices,
      additionalServices
    } = req.body;

    const effectiveName = (customerName || name || "").trim();
    const effectiveEmail = (email || "").trim().toLowerCase();
    const effectivePhone = (phone || "").trim();
    const effectiveCategory = (eventType || category || "").trim();
    const effectiveDate = (date || "").trim();
    const effectiveStart = (startTime || start || "").trim();
    const effectiveEnd = (endTime || end || "").trim();
    const effectiveGuests = Number(guestCount || guests);
    const effectiveVenueRef = hall || venue;

    // Field validations
    if (!effectiveName) {
      return res.status(400).json({ error: "Customer name is required" });
    }
    if (!effectiveEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
      return res.status(400).json({ error: "Valid email address is required" });
    }
    if (!effectivePhone || !/^[+0-9()\s-]{7,25}$/.test(effectivePhone)) {
      return res.status(400).json({ error: "Valid contact phone number is required" });
    }
    if (!effectiveCategory) {
      return res.status(400).json({ error: "Event category is required" });
    }
    if (!effectiveDate || !isValidISODate(effectiveDate)) {
      return res.status(400).json({ error: "A valid event date is required" });
    }
    if (!isDateInFutureOrToday(effectiveDate)) {
      return res.status(400).json({ error: "Event date must be today or a future date" });
    }
    if (!isValidTimeRange(effectiveStart, effectiveEnd)) {
      return res.status(400).json({ error: "Valid start and end times are required; end time must be later" });
    }
    if (isNaN(effectiveGuests) || effectiveGuests < 1) {
      return res.status(400).json({ error: "Estimated guest count must be at least 1" });
    }
    if (!effectiveVenueRef) {
      return res.status(400).json({ error: "An event venue is required" });
    }
    if (typeof foodPackageId !== "string" || !mongoose.Types.ObjectId.isValid(foodPackageId)) {
      return res.status(400).json({ error: "A valid food package is required" });
    }

    // Resolve venue if provided
    let resolvedVenue = null;
    const isObjectId = mongoose.Types.ObjectId.isValid(effectiveVenueRef);
    const venueQuery = isObjectId
      ? buildPropertyFilter(req, { _id: effectiveVenueRef })
      : buildPropertyFilter(req, { slug: effectiveVenueRef });

    resolvedVenue = await EventVenue.findOne(venueQuery);
    if (!resolvedVenue) {
      return res.status(404).json({ error: "Selected event venue was not found in this property" });
    }
    if (!resolvedVenue.isActive) {
      return res.status(400).json({
        error: `Selected venue (${resolvedVenue.name}) is currently inactive and cannot accept bookings.`
      });
    }
    if (effectiveGuests < resolvedVenue.min) {
      return res.status(400).json({
        error: `Guest count (${effectiveGuests}) is below venue minimum capacity (${resolvedVenue.min})`
      });
    }
    if (effectiveGuests > resolvedVenue.max) {
      return res.status(400).json({
        error: `Guest count (${effectiveGuests}) exceeds venue maximum capacity (${resolvedVenue.max})`
      });
    }

    const selectedFoodPackage = await FoodPackage.findOne({
      _id: foodPackageId,
      property: req.propertyId,
      isActive: true
    });
    if (!selectedFoodPackage) {
      return res.status(400).json({ error: "Selected food package is unavailable for this property" });
    }

    // All prices are resolved from property-owned records; client-supplied prices are ignored.
    const finalPackageName = selectedPackageName || selectedPackage || "";
    let selectedPackageRecord = null;
    if (finalPackageName) {
      selectedPackageRecord = (resolvedVenue.packages || []).find(
        (pkg) => pkg.name === finalPackageName && pkg.isActive !== false
      );
      if (!selectedPackageRecord) {
        return res.status(400).json({ error: "Selected package does not belong to this venue or is unavailable" });
      }
    }
    const requestedServiceNames = Array.isArray(selectedServices)
      ? selectedServices
      : (Array.isArray(additionalServices) ? additionalServices : []);
    const activeAdditionalServices = resolvedVenue.additionalServices || [];
    const selectedServiceRecords = [];
    for (const name of requestedServiceNames) {
      const service = activeAdditionalServices.find((item) => item.name === name && item.isActive !== false);
      if (!service) {
        return res.status(400).json({ error: `Selected additional service "${name}" is unavailable for this venue` });
      }
      if (!selectedServiceRecords.some((existing) => existing.name === service.name)) {
        selectedServiceRecords.push(service);
      }
    }

    const venueBasePrice = Number(resolvedVenue.basePrice) || 0;
    const packagePrice = selectedPackageRecord ? (Number(selectedPackageRecord.price) || 0) : 0;
    const basePriceSnapshot = venueBasePrice;
    const packagePriceSnapshot = selectedPackageRecord ? packagePrice : 0;
    const foodPricePerPersonSnapshot = Number(selectedFoodPackage.pricePerPerson);
    const foodCostSnapshot = effectiveGuests * foodPricePerPersonSnapshot;
    const additionalServiceTotal = selectedServiceRecords.reduce(
      (sum, service) => sum + (Number(service.price) || 0),
      0
    );
    const estimatedPrice = basePriceSnapshot + packagePriceSnapshot + foodCostSnapshot + additionalServiceTotal;
    const currency = selectedFoodPackage.currency
      || selectedPackageRecord?.currency
      || selectedServiceRecords.find((service) => service.currency)?.currency
      || resolvedVenue.currency
      || "LKR";

    const bookingData = {
      property: req.propertyId,
      customerName: effectiveName,
      email: effectiveEmail,
      phone: effectivePhone,
      eventType: effectiveCategory,
      venue: resolvedVenue ? resolvedVenue._id : undefined,
      venueName: resolvedVenue ? resolvedVenue.name : (hotel || ""),
      date: effectiveDate,
      startTime: effectiveStart,
      endTime: effectiveEnd,
      guestCount: effectiveGuests,
      seatingArrangement: seatingArrangement || seating || "",
      selectedPackage: finalPackageName,
      foodPackage: selectedFoodPackage._id,
      foodPackageName: selectedFoodPackage.name,
      foodPackageDescription: selectedFoodPackage.description,
      foodPackageFoodItems: selectedFoodPackage.foodItems,
      foodPricePerPersonSnapshot,
      foodCostSnapshot,
      cateringRequirements: cateringRequirements || catering || "",
      decorationRequirements: decorationRequirements || decorations || "",
      equipmentRequirements: equipmentRequirements || equipment || "",
      specialRequests: specialRequests || notes || "",
      status: "PENDING",
      estimatedPrice,
      basePriceSnapshot,
      packagePriceSnapshot,
      additionalServiceNames: selectedServiceRecords.map((service) => service.name),
      additionalServiceSnapshots: selectedServiceRecords.map((service) => ({
        name: service.name,
        amount: Number(service.price) || 0,
        currency: service.currency || resolvedVenue.currency || "LKR"
      })),
      additionalServiceTotal,
      currency,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      user: req.user ? req.user._id : undefined,
      auditLog: [
        {
          action: "ENQUIRY_CREATED",
          performedBy: req.user ? req.user._id : undefined,
          timestamp: new Date(),
          notes: "Customer enquiry submitted via online portal"
        }
      ]
    };
    let newBooking;
    await withVenueLock(resolvedVenue._id, async () => {
      const conflict = await checkVenueConflict({
        propertyId: req.propertyId,
        venueId: resolvedVenue._id,
        date: effectiveDate,
        startTime: effectiveStart,
        endTime: effectiveEnd
      });
      if (conflict.hasConflict) {
        const err = new Error(conflict.conflictingCleaningTask
          ? "Venue is in its post-event cleaning period for the selected date and time"
          : "Venue is unavailable for the selected date and time");
        err.statusCode = 409;
        err.conflict = conflict.conflictingBooking;
        err.cleaningConflict = Boolean(conflict.conflictingCleaningTask);
        throw err;
      }
      newBooking = await EventBooking.create(bookingData);
    }).catch((err) => {
      err.createBookingConflict = true;
      throw err;
    });

    // Send confirmation notification safely
    await sendEventNotification({
      type: "ENQUIRY_RECEIVED",
      booking: newBooking,
      recipientEmail: effectiveEmail
    });

    res.status(201).json({
      message: "Event request submitted successfully",
      booking: newBooking
    });
  } catch (err) {
    console.error("createBooking error:", err);
    if (err.statusCode === 409) {
      return res.status(409).json({
        error: err.message,
        conflictingBooking: err.conflict
      });
    }
    res.status(500).json({ error: "Failed to submit event request" });
  }
};

/**
 * GET /api/events/bookings/:ref
 * Customer lookup of event booking by confirmation reference
 */
exports.getBookingByRef = async (req, res) => {
  try {
    const { ref } = req.params;
    const booking = await EventBooking.findOne(
      buildPropertyFilter(req, { confirmationNumber: ref })
    ).populate("venue", "name slug location type image");

    if (!booking) {
      return res.status(404).json({ error: "Event booking not found" });
    }

    // Sanitize internal staff notes from public customer view
    const safeBooking = booking.toObject();
    delete safeBooking.internalNotes;

    res.json(safeBooking);
  } catch (err) {
    console.error("getBookingByRef error:", err);
    res.status(500).json({ error: "Failed to retrieve booking" });
  }
};

/**
 * GET /api/events/my-bookings
 * Authenticated customer views their own event requests and bookings
 */
exports.getMyBookings = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const filter = buildPropertyFilter(req, {
      $or: [
        { user: req.user._id },
        { email: req.user.email ? req.user.email.toLowerCase() : "" }
      ]
    });

    const bookings = await EventBooking.find(filter)
      .populate("venue", "name slug location type image")
      .sort({ createdAt: -1 });
    const bookingIds = bookings.map((booking) => booking._id);
    const payments = await Payment.find({
      property: req.propertyId,
      eventBooking: { $in: bookingIds },
      paymentStatus: { $in: ["pending", "processing", "completed", "partially_refunded", "refunded", "failed", "cancelled"] }
    }).sort({ createdAt: -1 }).lean();
    const invoices = await Invoice.find({ eventBooking: { $in: bookingIds } })
      .select("_id eventBooking invoiceNumber")
      .lean();
    const byBooking = new Map();
    payments.forEach((payment) => {
      const key = String(payment.eventBooking);
      if (!byBooking.has(key)) byBooking.set(key, []);
      byBooking.get(key).push(payment);
    });
    const invoiceByBooking = new Map(invoices.map((invoice) => [String(invoice.eventBooking), invoice]));
    const enriched = bookings.map((booking) => {
      const related = byBooking.get(String(booking._id)) || [];
      const completed = related.filter((payment) => ["completed", "partially_refunded", "refunded"].includes(payment.paymentStatus));
      const paidAmount = completed.reduce((sum, payment) => (
        sum + Math.max(0, Number(payment.amount || 0) - Number(payment.refundAmount || 0))
      ), 0);
      const billTotal = booking.billingStatus === "FINALIZED"
        ? Number(booking.finalPrice || 0)
        : Number(booking.estimatedPrice || 0);
      const outstandingBalance = Math.max(0, billTotal - paidAmount);
      let paymentStatus = "UNPAID";
      if (completed.length && outstandingBalance === 0 && billTotal > 0) paymentStatus = "PAID";
      else if (completed.length) paymentStatus = "PARTIALLY_PAID";
      else if (related.some((payment) => payment.paymentStatus === "pending" || payment.paymentStatus === "processing")) paymentStatus = "PENDING";
      else if (related.some((payment) => payment.paymentStatus === "failed")) paymentStatus = "FAILED";
      return {
        ...booking.toObject(),
        paymentStatus,
        paidAmount,
        outstandingBalance,
        invoiceId: invoiceByBooking.get(String(booking._id))?._id || null,
        invoiceNumber: invoiceByBooking.get(String(booking._id))?.invoiceNumber || null
      };
    });
    res.json(enriched);
  } catch (err) {
    console.error("getMyBookings error:", err);
    res.status(500).json({ error: "Failed to fetch your bookings" });
  }
};

exports.getMyEventInvoice = async (req, res) => {
  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, {
      _id: req.params.id,
      $or: [{ user: req.user._id }, { email: req.user.email?.toLowerCase() || "" }]
    }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });
    if (booking.billingStatus !== "FINALIZED" || booking.paymentStatus !== "PAID") {
      return res.status(409).json({ error: "The paid event invoice is not available yet" });
    }
    const generatedBy = booking.finalizedBy || booking.confirmedBy;
    if (!generatedBy) {
      return res.status(409).json({ error: "The event invoice is being prepared; please contact the hotel" });
    }
    const invoice = await billingService.getOrCreateInvoiceForEventBooking(
      booking._id,
      generatedBy
    );
    return res.json({ invoice });
  } catch (err) {
    console.error("getMyEventInvoice error:", err);
    return res.status(err.statusCode || 500).json({ error: err.message || "Failed to load event invoice" });
  }
};

/**
 * PUT /api/events/my-bookings/:id/cancel
 * Customer cancels their own pending event booking
 */
exports.cancelMyBooking = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const { id } = req.params;
    const booking = await EventBooking.findOne(
      buildPropertyFilter(req, {
        _id: id,
        $or: [{ user: req.user._id }, { email: req.user.email.toLowerCase() }]
      })
    );

    if (!booking) {
      return res.status(404).json({ error: "Booking not found or unauthorized" });
    }

    if (booking.status === "CANCELLED") {
      return res.status(400).json({ error: "Booking is already cancelled" });
    }
    if (booking.status === "COMPLETED") {
      return res.status(400).json({ error: "Completed bookings cannot be cancelled" });
    }

    booking.status = "CANCELLED";
    booking.cancellationReason = req.body.reason || "Cancelled by customer";
    booking.auditLog.push({
      action: "CANCELLED_BY_CUSTOMER",
      performedBy: req.user._id,
      timestamp: new Date(),
      notes: booking.cancellationReason
    });

    await booking.save();
    res.json({ message: "Booking cancelled successfully", booking });
  } catch (err) {
    console.error("cancelMyBooking error:", err);
    res.status(500).json({ error: "Failed to cancel booking" });
  }
};

/**
 * GET /api/events/:slug
 * Public event details by slug
 */
exports.getEventBySlug = async (req, res) => {
  try {
    const { slug } = req.params;
    const filter = buildPropertyFilter(req, { slug, status: "PUBLISHED" });

    const event = await Event.findOne(filter)
      .populate("venue", "name slug location type area min max facilities seating packages image gallery");

    if (!event) {
      return res.status(404).json({ error: "Event not found" });
    }
    if (req.body.venue !== undefined && req.body.venue) {
      if (!mongoose.Types.ObjectId.isValid(req.body.venue) || !await EventVenue.exists(buildPropertyFilter(req, { _id: req.body.venue }))) {
        return res.status(400).json({ error: "Selected venue does not belong to this property" });
      }
    }

    res.json(event);
  } catch (err) {
    console.error("getEventBySlug error:", err);
    res.status(500).json({ error: "Failed to fetch event" });
  }
};

// =============================================================================
// ADMIN / STAFF MANAGEMENT ENDPOINTS (PROTECTED)
// =============================================================================

/**
 * GET /api/events/admin/dashboard-stats
 * Aggregated metrics for Staff Event Operations Control Center
 */
exports.getAdminDashboardStats = async (req, res) => {
  try {
    const { dateFrom, dateTo } = req.query;
    if ((dateFrom && !isValidISODate(dateFrom)) ||
        (dateTo && !isValidISODate(dateTo)) ||
        (dateFrom && dateTo && dateFrom > dateTo)) {
      return res.status(400).json({ error: "Invalid dashboard date range" });
    }

    const propFilter = buildPropertyFilter(req, {});
    const bookingFilter = { ...propFilter };
    const dateCondition = {};
    if (dateFrom) dateCondition.$gte = dateFrom;
    if (dateTo) dateCondition.$lte = dateTo;
    if (Object.keys(dateCondition).length) bookingFilter.date = dateCondition;
    const finalizedFilter = {
      ...bookingFilter,
      billingStatus: "FINALIZED",
      status: { $nin: ["REJECTED", "CANCELLED"] }
    };
    const paymentFilter = buildPropertyFilter(req, {
      purpose: "event_booking",
      paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
    });
    const paymentDateCondition = {};
    if (dateFrom) paymentDateCondition.$gte = new Date(`${dateFrom}T00:00:00.000Z`);
    if (dateTo) paymentDateCondition.$lte = new Date(`${dateTo}T23:59:59.999Z`);
    if (Object.keys(paymentDateCondition).length) paymentFilter.paymentDate = paymentDateCondition;
    const cleaningFilter = buildPropertyFilter(req, {
      cleaningLocationType: "EVENT_VENUE",
      status: { $in: ["Pending", "Assigned", "In Progress", "Needs Recleaning"] }
    });
    if (Object.keys(dateCondition).length) cleaningFilter.eventDate = dateCondition;
    const todayStr = new Date().toISOString().slice(0, 10);

    const [
      totalEvents,
      publishedEvents,
      draftEvents,
      upcomingEvents,
      totalVenues,
      totalEventBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      cancelledBookings,
      recentBookings,
      billingMetrics,
      receivedRevenueMetrics,
      pendingVenueCleaningTasks,
      monthlyEventRevenue,
      bookingStatusDistribution,
      revenueByEventType,
      revenueByVenue,
      recentEventPayments
    ] = await Promise.all([
      Event.countDocuments(propFilter),
      Event.countDocuments({ ...propFilter, status: "PUBLISHED" }),
      Event.countDocuments({ ...propFilter, status: "DRAFT" }),
      Event.countDocuments({ ...propFilter, status: "PUBLISHED", startDate: { $gte: todayStr } }),
      EventVenue.countDocuments({ ...propFilter, isActive: true }),
      EventBooking.countDocuments(bookingFilter),
      EventBooking.countDocuments({ ...bookingFilter, status: "PENDING" }),
      EventBooking.countDocuments({ ...bookingFilter, status: "CONFIRMED" }),
      EventBooking.countDocuments({ ...bookingFilter, status: "COMPLETED" }),
      EventBooking.countDocuments({ ...bookingFilter, status: "CANCELLED" }),
      EventBooking.find(bookingFilter).sort({ createdAt: -1 }).limit(5),
      EventBooking.aggregate([
        { $match: finalizedFilter },
        {
          $group: {
            _id: null,
            totalEventSales: { $sum: "$finalPrice" },
            outstandingEventPayments: {
              $sum: { $max: [0, { $subtract: ["$finalPrice", { $ifNull: ["$paidAmount", 0] }] }] }
            },
            paidEvents: {
              $sum: {
                $cond: [
                  { $gte: [{ $ifNull: ["$paidAmount", 0] }, "$finalPrice"] },
                  1,
                  0
                ]
              }
            },
            unpaidEvents: {
              $sum: {
                $cond: [{ $eq: [{ $ifNull: ["$paidAmount", 0] }, 0] }, 1, 0]
              }
            }
          }
        }
      ]),
      Payment.aggregate([
        { $match: paymentFilter },
        {
          $group: {
            _id: null,
            receivedEventRevenue: {
              $sum: { $max: [0, { $subtract: ["$amount", { $ifNull: ["$refundAmount", 0] }] }] }
            }
          }
        }
      ]),
      HousekeepingTask.countDocuments(cleaningFilter),
      Payment.aggregate([
        { $match: paymentFilter },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$paymentDate" } },
            revenue: { $sum: { $max: [0, { $subtract: ["$amount", { $ifNull: ["$refundAmount", 0] }] }] } },
            paymentCount: { $sum: 1 }
          }
        },
        { $sort: { _id: 1 } }
      ]),
      EventBooking.aggregate([
        { $match: bookingFilter },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $sort: { _id: 1 } }
      ]),
      EventBooking.aggregate([
        { $match: finalizedFilter },
        { $group: { _id: "$eventType", revenue: { $sum: "$finalPrice" }, bookings: { $sum: 1 } } },
        { $sort: { revenue: -1 } }
      ]),
      EventBooking.aggregate([
        { $match: finalizedFilter },
        { $group: { _id: "$venueName", revenue: { $sum: "$finalPrice" }, bookings: { $sum: 1 } } },
        { $sort: { revenue: -1 } }
      ]),
      Payment.find(paymentFilter)
        .sort({ paymentDate: -1, createdAt: -1 })
        .limit(5)
        .populate("eventBooking", "confirmationNumber customerName eventType venueName")
        .select("paymentReference paymentDate paymentMethod amount refundAmount currency paymentStatus eventBooking")
        .lean()
    ]);
    const billingSummary = billingMetrics[0] || {
      totalEventSales: 0,
      outstandingEventPayments: 0,
      paidEvents: 0,
      unpaidEvents: 0
    };
    const receivedEventRevenue = receivedRevenueMetrics[0]?.receivedEventRevenue || 0;

    res.json({
      totalEvents,
      publishedEvents,
      draftEvents,
      upcomingEvents,
      totalVenues,
      totalEventBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      cancelledBookings,
      totalEventSales: billingSummary.totalEventSales,
      receivedEventRevenue,
      outstandingEventPayments: billingSummary.outstandingEventPayments,
      paidEvents: billingSummary.paidEvents,
      unpaidEvents: billingSummary.unpaidEvents,
      pendingVenueCleaningTasks,
      recentBookings,
      monthlyEventRevenue,
      bookingStatusDistribution,
      revenueByEventType,
      revenueByVenue,
      recentEventPayments
    });
  } catch (err) {
    console.error("getAdminDashboardStats error:", err);
    res.status(500).json({ error: "Failed to fetch dashboard stats" });
  }
};

/**
 * GET /api/events/admin/events
 * Staff event catalog listing (including drafts, archived)
 */
exports.getAdminEvents = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, {});

    if (req.query.status && req.query.status !== "ALL") {
      filter.status = req.query.status;
    }
    if (req.query.eventType) {
      filter.eventType = req.query.eventType;
    }
    if (req.query.search) {
      filter.$or = [
        { title: { $regex: req.query.search, $options: "i" } },
        { shortDescription: { $regex: req.query.search, $options: "i" } }
      ];
    }

    const events = await Event.find(filter)
      .populate("venue", "name slug location")
      .populate("createdBy", "name email")
      .sort({ startDate: -1 });

    res.json(events);
  } catch (err) {
    console.error("getAdminEvents error:", err);
    res.status(500).json({ error: "Failed to fetch admin events" });
  }
};

/**
 * POST /api/events/admin/events
 * Staff creates a new event
 */
exports.createEvent = async (req, res) => {
  try {
    const {
      title,
      eventType,
      shortDescription,
      description,
      venue,
      coverImage,
      gallery,
      startDate,
      endDate,
      startTime,
      endTime,
      minCapacity,
      maxCapacity,
      expectedGuestCount,
      pricingModel,
      basePrice,
      currency,
      status,
      featured,
      termsAndConditions,
      contactEmail,
      contactPhone
    } = req.body;

    if (!title || !startDate) {
      return res.status(400).json({ error: "Title and startDate are required" });
    }

    // Auto-generate slug
    let slug = (req.body.slug || title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    // Ensure unique slug within property
    const existing = await Event.findOne(buildPropertyFilter(req, { slug }));
    if (existing) {
      slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
    }
    if (venue) {
      if (!mongoose.Types.ObjectId.isValid(venue) || !await EventVenue.exists(buildPropertyFilter(req, { _id: venue }))) {
        return res.status(400).json({ error: "Selected venue does not belong to this property" });
      }
    }

    const event = await Event.create({
      property: req.propertyId,
      title,
      slug,
      eventType: eventType || "weddings",
      shortDescription: shortDescription || "",
      description: description || "",
      venue: venue || undefined,
      coverImage: coverImage || "",
      gallery: gallery || [],
      startDate,
      endDate: endDate || startDate,
      startTime: startTime || "09:00",
      endTime: endTime || "17:00",
      minCapacity: Number(minCapacity) || 10,
      maxCapacity: Number(maxCapacity) || 200,
      expectedGuestCount: Number(expectedGuestCount) || 50,
      pricingModel: pricingModel || "Fixed Package",
      basePrice: Number(basePrice) || 0,
      currency: currency || "LKR",
      status: status || "PUBLISHED",
      featured: Boolean(featured),
      termsAndConditions: termsAndConditions || "",
      contactEmail: contactEmail || "",
      contactPhone: contactPhone || "",
      createdBy: req.user ? req.user._id : undefined
    });

    res.status(201).json({ message: "Event created successfully", event });
  } catch (err) {
    console.error("createEvent error:", err);
    res.status(500).json({ error: "Failed to create event" });
  }
};

/**
 * GET /api/events/admin/events/:id
 * Staff view event by ID
 */
exports.getAdminEventById = async (req, res) => {
  try {
    const { id } = req.params;
    const event = await Event.findOne(buildPropertyFilter(req, { _id: id }))
      .populate("venue")
      .populate("createdBy", "name email");

    if (!event) {
      return res.status(404).json({ error: "Event not found" });
    }

    res.json(event);
  } catch (err) {
    console.error("getAdminEventById error:", err);
    res.status(500).json({ error: "Failed to fetch event" });
  }
};

/**
 * PUT /api/events/admin/events/:id
 * Staff updates an existing event
 */
exports.updateEvent = async (req, res) => {
  try {
    const { id } = req.params;
    const event = await Event.findOne(buildPropertyFilter(req, { _id: id }));

    if (!event) {
      return res.status(404).json({ error: "Event not found" });
    }

    const allowedFields = [
      "title",
      "eventType",
      "shortDescription",
      "description",
      "venue",
      "coverImage",
      "gallery",
      "startDate",
      "endDate",
      "startTime",
      "endTime",
      "minCapacity",
      "maxCapacity",
      "expectedGuestCount",
      "pricingModel",
      "basePrice",
      "currency",
      "status",
      "featured",
      "termsAndConditions",
      "contactEmail",
      "contactPhone"
    ];

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        event[field] = req.body[field];
      }
    });

    if (req.user) {
      event.updatedBy = req.user._id;
    }

    await event.save();
    res.json({ message: "Event updated successfully", event });
  } catch (err) {
    console.error("updateEvent error:", err);
    res.status(500).json({ error: "Failed to update event" });
  }
};

/**
 * DELETE /api/events/admin/events/:id
 * Safely archive or remove an event
 */
exports.deleteEvent = async (req, res) => {
  try {
    const { id } = req.params;
    const event = await Event.findOne(buildPropertyFilter(req, { _id: id }));

    if (!event) {
      return res.status(404).json({ error: "Event not found" });
    }

    // Check if bookings reference this event
    const bookingsCount = await EventBooking.countDocuments({ event: event._id });
    if (bookingsCount > 0) {
      // Archive instead of destructive delete to protect booking audit trail
      event.status = "ARCHIVED";
      await event.save();
      return res.json({ message: "Event has existing bookings. Safely archived instead of deleted.", event });
    }

    await Event.deleteOne({ _id: event._id });
    res.json({ message: "Event removed successfully" });
  } catch (err) {
    console.error("deleteEvent error:", err);
    res.status(500).json({ error: "Failed to delete event" });
  }
};

/**
 * PUT /api/events/admin/events/:id/publish
 * Toggle publish / draft
 */
exports.toggleEventPublish = async (req, res) => {
  try {
    const { id } = req.params;
    const event = await Event.findOne(buildPropertyFilter(req, { _id: id }));

    if (!event) {
      return res.status(404).json({ error: "Event not found" });
    }

    event.status = event.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED";
    if (req.user) event.updatedBy = req.user._id;
    await event.save();

    res.json({ message: `Event status changed to ${event.status}`, event });
  } catch (err) {
    console.error("toggleEventPublish error:", err);
    res.status(500).json({ error: "Failed to update publish status" });
  }
};

/**
 * GET /api/events/admin/venues
 * List all venues for property
 */
exports.getAdminVenues = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, {});
    const venues = await EventVenue.find(filter).sort({ name: 1 });
    res.json(venues);
  } catch (err) {
    console.error("getAdminVenues error:", err);
    res.status(500).json({ error: "Failed to fetch admin venues" });
  }
};

/**
 * POST /api/events/admin/venues
 * Staff creates a new venue
 */
exports.createVenue = async (req, res) => {
  try {
    const {
      name,
      hotel,
      location,
      type,
      area,
      min,
      max,
      categories,
      seating,
      facilities,
      image,
      gallery,
      description,
      packages,
      basePrice,
      currency,
      termsAndConditions,
      additionalServices,
      isActive
    } = req.body;

    if (!name || !max) {
      return res.status(400).json({ error: "Venue name and maximum capacity are required" });
    }
    if (min && max && Number(min) > Number(max)) {
      return res.status(400).json({ error: "Minimum capacity cannot exceed maximum capacity" });
    }
    if (basePrice !== undefined && (!Number.isFinite(Number(basePrice)) || Number(basePrice) < 0)) {
      return res.status(400).json({ error: "Base venue price cannot be negative" });
    }
    if (Array.isArray(packages)) {
      for (const pkg of packages) {
        if (!pkg.name || !String(pkg.name).trim()) return res.status(400).json({ error: "Package name is required" });
        if (!Number.isFinite(Number(pkg.price)) || Number(pkg.price) < 0) return res.status(400).json({ error: "Package prices cannot be negative" });
      }
    }
    if (Array.isArray(additionalServices)) {
      for (const service of additionalServices) {
        if (!service.name || !String(service.name).trim()) return res.status(400).json({ error: "Additional service name is required" });
        if (!Number.isFinite(Number(service.price)) || Number(service.price) < 0) return res.status(400).json({ error: "Additional service prices cannot be negative" });
      }
    }

    let slug = (req.body.slug || name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    const existing = await EventVenue.findOne(buildPropertyFilter(req, { slug }));
    if (existing) {
      slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
    }

    const venue = await EventVenue.create({
      property: req.propertyId,
      name,
      slug,
      hotel: hotel || "Serendib Sanctuary · Flagship Property",
      location: location || "Colombo, Sri Lanka",
      type: type || "Indoor",
      area: Number(area) || 100,
      min: Number(min) || 1,
      max: Number(max),
      categories: categories || ["weddings", "corporate", "office-parties", "private-celebrations"],
      seating: seating || ["Banquet", "Reception"],
      facilities: facilities || ["Air conditioning", "Sound system", "Wi-Fi"],
      image: image || "",
      gallery: gallery || [],
      description: description || "",
      packages: packages || [],
      basePrice: Number(basePrice) || 0,
      currency: currency || "LKR",
      termsAndConditions: termsAndConditions || "",
      additionalServices: Array.isArray(additionalServices) ? additionalServices : [],
      isActive: isActive !== undefined ? isActive : true
    });

    res.status(201).json({ message: "Venue created successfully", venue });
  } catch (err) {
    console.error("createVenue error:", err);
    res.status(500).json({ error: "Failed to create venue" });
  }
};

/**
 * PUT /api/events/admin/venues/:id
 * Staff updates an existing venue
 */
exports.updateVenue = async (req, res) => {
  try {
    const { id } = req.params;
    const venue = await EventVenue.findOne(buildPropertyFilter(req, { _id: id }));

    if (!venue) {
      return res.status(404).json({ error: "Venue not found" });
    }

    const effectiveMin = req.body.min !== undefined ? Number(req.body.min) : venue.min;
    const effectiveMax = req.body.max !== undefined ? Number(req.body.max) : venue.max;
    if (effectiveMin > effectiveMax) {
      return res.status(400).json({ error: "Minimum capacity cannot exceed maximum capacity" });
    }
    if (req.body.basePrice !== undefined && (!Number.isFinite(Number(req.body.basePrice)) || Number(req.body.basePrice) < 0)) {
      return res.status(400).json({ error: "Base venue price cannot be negative" });
    }
    if (Array.isArray(req.body.packages)) {
      for (const pkg of req.body.packages) {
        if (!pkg.name || !String(pkg.name).trim()) return res.status(400).json({ error: "Package name is required" });
        if (!Number.isFinite(Number(pkg.price)) || Number(pkg.price) < 0) return res.status(400).json({ error: "Package prices cannot be negative" });
      }
    }
    if (Array.isArray(req.body.additionalServices)) {
      for (const service of req.body.additionalServices) {
        if (!service.name || !String(service.name).trim()) return res.status(400).json({ error: "Additional service name is required" });
        if (!Number.isFinite(Number(service.price)) || Number(service.price) < 0) return res.status(400).json({ error: "Additional service prices cannot be negative" });
      }
    }

    const allowedFields = [
      "name",
      "hotel",
      "location",
      "type",
      "area",
      "min",
      "max",
      "categories",
      "seating",
      "facilities",
      "image",
      "gallery",
      "description",
      "packages",
      "basePrice",
      "currency",
      "termsAndConditions",
      "additionalServices",
      "isActive"
    ];

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        venue[field] = req.body[field];
      }
    });

    await venue.save();
    res.json({ message: "Venue updated successfully", venue });
  } catch (err) {
    console.error("updateVenue error:", err);
    res.status(500).json({ error: "Failed to update venue" });
  }
};

/**
 * DELETE /api/events/admin/venues/:id
 * Soft delete / deactivate venue
 */
exports.deleteVenue = async (req, res) => {
  try {
    const { id } = req.params;
    const venue = await EventVenue.findOne(buildPropertyFilter(req, { _id: id }));

    if (!venue) {
      return res.status(404).json({ error: "Venue not found" });
    }

    // Always toggle active or check if bookings exist
    const bookingsCount = await EventBooking.countDocuments({ venue: venue._id });
    if (bookingsCount > 0) {
      venue.isActive = false;
      await venue.save();
      return res.json({ message: "Venue has historical bookings. Safely deactivated.", venue });
    }

    await EventVenue.deleteOne({ _id: venue._id });
    res.json({ message: "Venue deleted successfully" });
  } catch (err) {
    console.error("deleteVenue error:", err);
    res.status(500).json({ error: "Failed to delete venue" });
  }
};

/**
 * GET /api/events/admin/bookings
 * Staff view of all customer bookings & enquiries
 */
exports.getAdminBookings = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, {});

    if (req.query.status && req.query.status !== "ALL") {
      filter.status = req.query.status;
    }
    if (req.query.billingStatus && req.query.billingStatus !== "ALL") {
      if (!["FINALIZED", "NOT_FINALIZED"].includes(req.query.billingStatus)) {
        return res.status(400).json({ error: "Invalid billing status filter" });
      }
      filter.billingStatus = req.query.billingStatus === "FINALIZED" ? "FINALIZED" : { $ne: "FINALIZED" };
    }
    if (req.query.paymentStatus && req.query.paymentStatus !== "ALL") {
      const validPaymentStatuses = ["UNPAID", "PENDING", "PAID", "FAILED", "PARTIALLY_PAID", "REFUNDED"];
      if (!validPaymentStatuses.includes(req.query.paymentStatus)) {
        return res.status(400).json({ error: "Invalid payment status filter" });
      }
      filter.paymentStatus = req.query.paymentStatus;
    }
    if (req.query.date) {
      filter.date = req.query.date;
    } else if (req.query.dateFrom || req.query.dateTo) {
      const { dateFrom, dateTo } = req.query;
      if ((dateFrom && !isValidISODate(dateFrom)) || (dateTo && !isValidISODate(dateTo)) || (dateFrom && dateTo && dateFrom > dateTo)) {
        return res.status(400).json({ error: "Invalid booking date range" });
      }
      filter.date = {};
      if (dateFrom) filter.date.$gte = dateFrom;
      if (dateTo) filter.date.$lte = dateTo;
    }
    if (req.query.venue) {
      filter.venue = req.query.venue;
    }
    if (req.query.eventType) {
      filter.eventType = req.query.eventType;
    }
    if (req.query.search) {
      const searchTerm = req.query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { customerName: { $regex: searchTerm, $options: "i" } },
        { email: { $regex: searchTerm, $options: "i" } },
        { phone: { $regex: searchTerm, $options: "i" } },
        { confirmationNumber: { $regex: searchTerm, $options: "i" } },
        { venueName: { $regex: searchTerm, $options: "i" } }
      ];
    }

    const bookings = await EventBooking.find(filter)
      .populate("venue", "name slug location type isActive max min basePrice currency packages additionalServices")
      .populate("event", "title slug eventType startDate")
      .populate("user", "name email")
      .populate("confirmedBy", "name email")
      .lean();

    const now = new Date();
    bookings.sort((left, right) => {
      const leftDate = /^\d{4}-\d{2}-\d{2}$/.test(left.date || "")
        ? new Date(`${left.date}T${/^\d{2}:\d{2}$/.test(left.startTime || "") ? left.startTime : "00:00"}:00`)
        : new Date(NaN);
      const rightDate = /^\d{4}-\d{2}-\d{2}$/.test(right.date || "")
        ? new Date(`${right.date}T${/^\d{2}:\d{2}$/.test(right.startTime || "") ? right.startTime : "00:00"}:00`)
        : new Date(NaN);
      const leftValid = !Number.isNaN(leftDate.getTime());
      const rightValid = !Number.isNaN(rightDate.getTime());
      if (!leftValid && !rightValid) return String(left.confirmationNumber || "").localeCompare(String(right.confirmationNumber || ""));
      if (!leftValid) return 1;
      if (!rightValid) return -1;
      const leftUpcoming = leftDate.getTime() >= now.getTime();
      const rightUpcoming = rightDate.getTime() >= now.getTime();
      if (leftUpcoming !== rightUpcoming) return leftUpcoming ? -1 : 1;
      return leftUpcoming ? leftDate - rightDate : rightDate - leftDate;
    });
    res.json(bookings);
  } catch (err) {
    console.error("getAdminBookings error:", err);
    res.status(500).json({ error: "Failed to fetch bookings" });
  }
};

function prepareFinalBill(booking, body, venue) {
  const rawGuestCount = body?.actualGuestCount;
  const isGuestCountInput = typeof rawGuestCount === "number" ||
    (typeof rawGuestCount === "string" && rawGuestCount.trim() !== "");
  const actualGuestCount = isGuestCountInput ? Number(rawGuestCount) : Number.NaN;
  if (!Number.isSafeInteger(actualGuestCount) || actualGuestCount < 0) {
    return { error: "Actual guest count must be a non-negative whole number" };
  }
  if (venue?.max != null && actualGuestCount > venue.max) {
    return { error: `Actual guest count cannot exceed venue capacity (${venue.max})` };
  }

  const foodPricePerPerson = Number(booking.foodPricePerPersonSnapshot);
  const venueFee = Number(booking.basePriceSnapshot);
  const venuePackageFee = Number(booking.packagePriceSnapshot || 0);
  const existingServicesTotal = Number(booking.additionalServiceTotal || 0);
  if (!booking.foodPackageName || !Number.isFinite(foodPricePerPerson) || foodPricePerPerson <= 0 ||
      !Number.isFinite(venueFee) || venueFee < 0 || !Number.isFinite(venuePackageFee) ||
      venuePackageFee < 0 || !Number.isFinite(existingServicesTotal) || existingServicesTotal < 0) {
    return { error: "This booking is missing valid historical pricing snapshots and cannot be finalized" };
  }

  if (body?.currency !== undefined &&
      (typeof body.currency !== "string" || body.currency.toUpperCase() !== (booking.currency || "LKR").toUpperCase())) {
    return { error: "Final bill currency must match the booking currency" };
  }
  if (!Array.isArray(body?.additionalExpenses ?? [])) {
    return { error: "Additional expenses must be provided as a list" };
  }

  const additionalExpenses = [];
  for (const expense of body?.additionalExpenses || []) {
    if (!expense || typeof expense !== "object" || Array.isArray(expense) ||
        typeof expense.name !== "string" || !expense.name.trim()) {
      return { error: "Each additional expense needs a name or description" };
    }
    const hasQuantity = typeof expense.quantity === "number" ||
      (typeof expense.quantity === "string" && expense.quantity.trim() !== "");
    const hasUnitPrice = typeof expense.unitPrice === "number" ||
      (typeof expense.unitPrice === "string" && expense.unitPrice.trim() !== "");
    const quantity = hasQuantity ? Number(expense.quantity) : Number.NaN;
    const unitPrice = hasUnitPrice ? Number(expense.unitPrice) : Number.NaN;
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { error: `Quantity for "${expense.name.trim()}" must be greater than zero` };
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return { error: `Unit price for "${expense.name.trim()}" must be a non-negative number` };
    }
    if (expense.currency !== undefined &&
        (typeof expense.currency !== "string" || expense.currency.toUpperCase() !== (booking.currency || "LKR").toUpperCase())) {
      return { error: `Currency for "${expense.name.trim()}" must match the booking currency` };
    }
    if (expense.notes !== undefined && typeof expense.notes !== "string") {
      return { error: `Notes for "${expense.name.trim()}" must be text` };
    }

    const lineTotal = quantity * unitPrice;
    if (!Number.isFinite(lineTotal)) {
      return { error: `Total for "${expense.name.trim()}" is invalid` };
    }
    additionalExpenses.push({
      name: expense.name.trim(),
      quantity,
      unitPrice,
      lineTotal,
      notes: expense.notes?.trim() || ""
    });
  }

  const finalFoodCost = actualGuestCount * foodPricePerPerson;
  const additionalExpenseTotal = additionalExpenses.reduce((sum, expense) => sum + expense.lineTotal, 0);
  const finalPrice = venueFee + venuePackageFee + finalFoodCost + existingServicesTotal + additionalExpenseTotal;
  if (!Number.isFinite(finalFoodCost) || !Number.isFinite(additionalExpenseTotal) || !Number.isFinite(finalPrice)) {
    return { error: "Final bill total is invalid" };
  }

  return {
    data: {
      actualGuestCount,
      finalFoodCost,
      additionalExpenses,
      additionalExpenseTotal,
      finalPrice
    }
  };
}

/**
 * POST /api/events/admin/bookings/:id/finalize
 * Save the authoritative bill after the event has been completed.
 */
exports.finalizeBooking = async (req, res) => {
  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });
    if (booking.status !== "COMPLETED") {
      return res.status(400).json({ error: "Only completed event bookings can be finalized" });
    }
    if (!booking.confirmedAt) {
      return res.status(400).json({ error: "Unconfirmed event bookings cannot be finalized" });
    }
    if (booking.billingStatus === "FINALIZED") {
      return res.status(409).json({ error: "This event bill has already been finalized" });
    }
    if (await Payment.exists({
      eventBooking: booking._id,
      paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
    })) {
      return res.status(409).json({ error: "An event bill cannot be finalized after a payment has been recorded" });
    }
    if (Number(booking.paidAmount || 0) > 0 || booking.paymentStatus === "PAID") {
      return res.status(409).json({ error: "An event bill cannot be finalized after a payment has been recorded" });
    }

    const venue = booking.venue
      ? await EventVenue.findOne({ _id: booking.venue, property: req.propertyId }).select("max")
      : null;
    if (booking.venue && !venue) {
      return res.status(400).json({ error: "The booking venue is unavailable for bill validation" });
    }
    const result = prepareFinalBill(booking, req.body, venue);
    if (result.error) return res.status(400).json({ error: result.error });

    const finalizedAt = new Date();
    const updatedBooking = await EventBooking.findOneAndUpdate(
      {
        _id: booking._id,
        property: req.propertyId,
        status: "COMPLETED",
        billingStatus: { $ne: "FINALIZED" },
        $and: [
          { $or: [{ paidAmount: 0 }, { paidAmount: { $exists: false } }] },
          { paymentStatus: { $nin: ["PAID", "PARTIALLY_PAID"] } }
        ]
      },
      {
        $set: {
          ...result.data,
          billingStatus: "FINALIZED",
          billingRevision: 1,
          finalizedBy: req.user?._id,
          finalizedAt
        },
        $push: {
          auditLog: {
            action: "EVENT_BILL_FINALIZED",
            performedBy: req.user?._id,
            timestamp: finalizedAt,
            notes: "Final event bill calculated from booked price snapshots"
          },
          billingHistory: {
            revision: 1,
            ...result.data,
            changedBy: req.user?._id,
            changedAt: finalizedAt,
            reason: "Initial event bill finalization"
          }
        }
      },
      { new: true, runValidators: true }
    );
    if (!updatedBooking) {
      return res.status(409).json({ error: "The booking changed or was finalized by another request; reload and try again" });
    }
    return res.json({ message: "Event bill finalized successfully", booking: updatedBooking });
  } catch (err) {
    console.error("finalizeBooking error:", err);
    return res.status(500).json({ error: "Failed to finalize event bill" });
  }
};

/**
 * PUT /api/events/admin/bookings/:id/final-bill
 * Correct a finalized bill before any payment has been recorded.
 */
exports.correctFinalBill = async (req, res) => {
  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });
    if (booking.status !== "COMPLETED" || booking.billingStatus !== "FINALIZED") {
      return res.status(400).json({ error: "Only finalized bills for completed events can be corrected" });
    }
    if (Number(booking.paidAmount || 0) > 0 || booking.paymentStatus === "PAID") {
      return res.status(409).json({ error: "A bill cannot be changed after payment has been recorded" });
    }
    if (await Payment.exists({
      eventBooking: booking._id,
      paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
    })) {
      return res.status(409).json({ error: "A bill cannot be changed after payment has been recorded" });
    }
    if (typeof req.body?.correctionReason !== "string" || !req.body.correctionReason.trim()) {
      return res.status(400).json({ error: "A reason is required to correct a finalized bill" });
    }

    const venue = booking.venue
      ? await EventVenue.findOne({ _id: booking.venue, property: req.propertyId }).select("max")
      : null;
    if (booking.venue && !venue) {
      return res.status(400).json({ error: "The booking venue is unavailable for bill validation" });
    }
    const result = prepareFinalBill(booking, req.body, venue);
    if (result.error) return res.status(400).json({ error: result.error });

    const correctedAt = new Date();
    const currentRevision = Number(booking.billingRevision || 0);
    const updatedBooking = await EventBooking.findOneAndUpdate(
      {
        _id: booking._id,
        property: req.propertyId,
        status: "COMPLETED",
        billingStatus: "FINALIZED",
        billingRevision: currentRevision,
        $and: [
          { $or: [{ paidAmount: 0 }, { paidAmount: { $exists: false } }] },
          { paymentStatus: { $nin: ["PAID", "PARTIALLY_PAID"] } }
        ]
      },
      {
        $set: {
          ...result.data,
          billingRevision: currentRevision + 1,
          finalizedBy: req.user?._id,
          finalizedAt: correctedAt
        },
        $push: {
          auditLog: {
            action: "EVENT_BILL_CORRECTED",
            performedBy: req.user?._id,
            timestamp: correctedAt,
            notes: req.body.correctionReason.trim()
          },
          billingHistory: {
            revision: currentRevision + 1,
            ...result.data,
            changedBy: req.user?._id,
            changedAt: correctedAt,
            reason: req.body.correctionReason.trim()
          }
        }
      },
      { new: true, runValidators: true }
    );
    if (!updatedBooking) {
      return res.status(409).json({ error: "The bill changed or payment was recorded; reload before correcting it" });
    }
    return res.json({ message: "Final event bill corrected successfully", booking: updatedBooking });
  } catch (err) {
    console.error("correctFinalBill error:", err);
    return res.status(500).json({ error: "Failed to correct final event bill" });
  }
};

/**
 * POST /api/events/admin/bookings/:id/payment
 * Record the required full manual payment and recoverably issue follow-up work.
 */
exports.recordEventPayment = async (req, res) => {
  const { amount, paymentMethod, paymentDate, transactionReference, notes } = req.body;
  if (amount === undefined || !paymentMethod) {
    return res.status(400).json({ error: "Amount and payment method are required" });
  }

  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });

    const result = await paymentService.recordEventPayment({
      eventBookingId: booking._id,
      amount,
      paymentMethod,
      paymentDate,
      transactionReference,
      notes,
      receivedBy: req.user.id,
      propertyId: req.propertyId
    });

    let invoice = null;
    let housekeepingTask = null;
    const followUpErrors = [];
    try {
      invoice = await billingService.getOrCreateInvoiceForEventBooking(booking._id, req.user.id);
    } catch (error) {
      console.error("Event invoice generation after payment failed:", error);
      followUpErrors.push("Invoice generation failed; retry it from the booking details.");
    }
    try {
      housekeepingTask = await housekeepingService.createEventVenueCleaningTask(
        booking._id,
        req.user.id,
        req.propertyId
      );
    } catch (error) {
      console.error("Event housekeeping task creation after payment failed:", error);
      followUpErrors.push("Venue cleaning task creation failed; retry it from the booking details.");
    }

    const updatedBooking = await EventBooking.findOne(buildPropertyFilter(req, { _id: booking._id }));
    const payment = await Payment.findById(result.payment._id)
      .populate("user", "name email")
      .populate("property", "name code")
      .populate("auditLog.performedBy", "name email role");
    return res.status(result.isIdempotentReplay ? 200 : 201).json({
      message: result.isIdempotentReplay ? "Payment was already recorded" : "Event payment recorded",
      payment,
      booking: updatedBooking,
      invoice,
      housekeepingTask,
      followUpErrors
    });
  } catch (err) {
    console.error("recordEventPayment error:", err);
    return res.status(err.statusCode || 500).json({ error: err.message || "Failed to record event payment" });
  }
};

exports.retryEventInvoice = async (req, res) => {
  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });
    const invoice = await billingService.getOrCreateInvoiceForEventBooking(booking._id, req.user.id);
    return res.json({ invoice });
  } catch (err) {
    console.error("retryEventInvoice error:", err);
    return res.status(err.statusCode || 500).json({ error: err.message || "Failed to generate event invoice" });
  }
};

exports.getAdminEventInvoice = async (req, res) => {
  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });
    const invoice = await billingService.getOrCreateInvoiceForEventBooking(booking._id, req.user.id);
    return res.json({ invoice });
  } catch (err) {
    console.error("getAdminEventInvoice error:", err);
    return res.status(err.statusCode || 500).json({ error: err.message || "Failed to load event invoice" });
  }
};

exports.retryEventHousekeeping = async (req, res) => {
  try {
    const booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!booking) return res.status(404).json({ error: "Event booking not found" });
    const task = await housekeepingService.createEventVenueCleaningTask(
      booking._id,
      req.user.id,
      req.propertyId
    );
    return res.json({ task });
  } catch (err) {
    console.error("retryEventHousekeeping error:", err);
    return res.status(err.statusCode || 500).json({ error: err.message || "Failed to create venue cleaning task" });
  }
};

/**
 * PUT /api/events/admin/bookings/:id/status
 * Transition booking status (CONFIRMED, REJECTED, CANCELLED, COMPLETED)
 * Enforces venue conflict checking when confirming!
 */
exports.updateBookingStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes, rejectionReason, cancellationReason } = req.body;

    const validStatuses = ["PENDING", "CONFIRMED", "REJECTED", "CANCELLED", "COMPLETED"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: `Invalid status: ${status}` });
    }

    let booking = await EventBooking.findOne(buildPropertyFilter(req, { _id: id }));
    if (!booking) {
      return res.status(404).json({ error: "Booking request not found" });
    }

    // Status transition rules
    if (booking.status === "COMPLETED" && status !== "COMPLETED") {
      return res.status(400).json({ error: "Completed bookings cannot change status" });
    }
    if (booking.status === "CANCELLED" && status !== "CANCELLED") {
      return res.status(400).json({ error: "Cancelled bookings cannot be reopened" });
    }

    // Confirmation and conflict check commit atomically. Updating the venue
    // revision makes concurrent confirmations contend even across app workers.
    if (status === "CONFIRMED" && booking.status !== "CONFIRMED") {
      if (booking.venue) {
        const transactionResult = await withVenueScheduleTransaction(booking.venue, async (session) => {
          const currentBooking = await EventBooking.findOne(buildPropertyFilter(req, { _id: id })).session(session);
          if (!currentBooking) {
            const error = new Error("Booking request not found");
            error.statusCode = 404;
            throw error;
          }
          if (currentBooking.status === "COMPLETED" && status !== "COMPLETED") {
            const error = new Error("Completed bookings cannot change status");
            error.statusCode = 400;
            throw error;
          }
          if (currentBooking.status === "CANCELLED" && status !== "CANCELLED") {
            const error = new Error("Cancelled bookings cannot be reopened");
            error.statusCode = 400;
            throw error;
          }
          if (currentBooking.status === "CONFIRMED") return { booking: currentBooking };

          const venueDoc = await EventVenue.findOne({ _id: currentBooking.venue, property: req.propertyId }).session(session);
          if (!venueDoc || !venueDoc.isActive) {
            const error = new Error(`Cannot confirm booking: Assigned venue${venueDoc ? ` "${venueDoc.name}"` : ""} is missing or inactive.`);
            error.statusCode = 400;
            throw error;
          }
          const conflict = await checkVenueConflict({
            propertyId: req.propertyId,
            venueId: currentBooking.venue,
            date: currentBooking.date,
            startTime: currentBooking.startTime,
            endTime: currentBooking.endTime,
            excludeBookingId: currentBooking._id,
            session
          });
          if (conflict.hasConflict) {
            const error = new Error(conflict.conflictingCleaningTask
              ? "Cannot confirm booking: Venue is scheduled for post-event cleaning during this time"
              : "Cannot confirm booking: Conflicting confirmed booking exists for this venue and time slot");
            error.statusCode = 409;
            error.conflictingBooking = conflict.conflictingBooking;
            throw error;
          }
          await applyBookingStatusUpdate(currentBooking, status, notes, rejectionReason, cancellationReason, req, session);
          return { booking: currentBooking };
        });
        booking = transactionResult.booking;
      } else {
        await applyBookingStatusUpdate(booking, status, notes, rejectionReason, cancellationReason, req, null);
      }
    } else {
      await applyBookingStatusUpdate(booking, status, notes, rejectionReason, cancellationReason, req, null);
    }

    // Send status update notification safely
    await sendEventNotification({
      type: `STATUS_${status}`,
      booking,
      recipientEmail: booking.email
    });

    res.json({ message: `Booking status updated to ${status}`, booking });
  } catch (err) {
    console.error("updateBookingStatus error:", err);
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : "Failed to update booking status", ...(err.conflictingBooking ? { conflictingBooking: err.conflictingBooking } : {}) });
  }
};

async function applyBookingStatusUpdate(booking, status, notes, rejectionReason, cancellationReason, req, session) {
  const previousStatus = booking.status;
  if (status === "CONFIRMED" && previousStatus !== "CONFIRMED") {
    booking.confirmedBy = req.user ? req.user._id : undefined;
    booking.confirmedAt = new Date();
  }
  booking.status = status;
  if (rejectionReason) booking.rejectionReason = rejectionReason;
  if (cancellationReason) booking.cancellationReason = cancellationReason;
  if (notes !== undefined) booking.internalNotes = notes;
  const actionName = (notes && status === previousStatus) ? "INTERNAL_NOTES_UPDATED" : `STATUS_CHANGE_TO_${status}`;
  booking.auditLog.push({
    action: actionName,
    performedBy: req.user ? req.user._id : undefined,
    timestamp: new Date(),
    notes: notes || rejectionReason || cancellationReason || ""
  });
  await booking.save(session ? { session } : undefined);
}

function getFoodPackageProperty(req, res) {
  if (!req.propertyId) {
    res.status(400).json({ error: "Active property context required" });
    return null;
  }
  return req.propertyId;
}

function normalizeFoodPackageInput(body, { partial = false, allowStatus = false } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "A food package object is required" };
  }

  const data = {};
  const has = (field) => Object.prototype.hasOwnProperty.call(body, field);

  if (!partial || has("name")) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      return { error: "Package name is required" };
    }
    data.name = body.name.trim();
  }

  if (has("description")) {
    if (typeof body.description !== "string") {
      return { error: "Description must be a string" };
    }
    data.description = body.description.trim();
  } else if (!partial) {
    data.description = "";
  }

  if (!partial || has("foodItems")) {
    if (!Array.isArray(body.foodItems)) {
      return { error: "Food items must be provided as a list" };
    }
    if (body.foodItems.length === 0 || body.foodItems.some((item) => typeof item !== "string" || !item.trim())) {
      return { error: "At least one non-empty food item is required" };
    }
    data.foodItems = body.foodItems.map((item) => item.trim());
  }

  if (!partial || has("pricePerPerson")) {
    const rawPrice = body.pricePerPerson;
    const isNumericInput = typeof rawPrice === "number" ||
      (typeof rawPrice === "string" && rawPrice.trim() !== "");
    const price = isNumericInput ? Number(rawPrice) : Number.NaN;
    if (!isNumericInput || !Number.isFinite(price) || price <= 0) {
      return { error: "Price per person must be a finite number greater than zero" };
    }
    data.pricePerPerson = price;
  }

  if (has("currency")) {
    if (typeof body.currency !== "string" || !/^[a-zA-Z]{3}$/.test(body.currency.trim())) {
      return { error: "Currency must be a three-letter currency code" };
    }
    data.currency = body.currency.trim().toUpperCase();
  } else if (!partial) {
    data.currency = "LKR";
  }

  if (has("isActive")) {
    if (!allowStatus) {
      return { error: "Use the status endpoint to activate or deactivate a food package" };
    }
    if (typeof body.isActive !== "boolean") {
      return { error: "isActive must be a boolean" };
    }
    data.isActive = body.isActive;
  } else if (!partial && allowStatus) {
    data.isActive = true;
  }

  if (partial && Object.keys(data).length === 0) {
    return { error: "At least one food package field must be provided" };
  }

  return { data };
}

async function findDuplicateFoodPackage(propertyId, name, excludeId) {
  return FoodPackage.findOne({
    property: propertyId,
    name,
    ...(excludeId ? { _id: { $ne: excludeId } } : {})
  }).collation({ locale: "en", strength: 2 });
}

function handleFoodPackageWriteError(res, err, fallbackMessage) {
  console.error(`${fallbackMessage}:`, err);
  if (err.code === 11000) {
    return res.status(409).json({ error: "A food package with this name already exists for this property" });
  }
  if (err.name === "ValidationError" || err.name === "CastError") {
    const validationError = err.name === "ValidationError"
      ? Object.values(err.errors)[0]?.message
      : err.message;
    return res.status(400).json({ error: validationError || "Food package validation failed" });
  }
  return res.status(500).json({ error: fallbackMessage });
}

/**
 * GET /api/events/food-packages
 * Public list of active food packages for the resolved property.
 */
exports.getFoodPackages = async (req, res) => {
  try {
    const propertyId = getFoodPackageProperty(req, res);
    if (!propertyId) return;
    const packages = await FoodPackage.find({ property: propertyId, isActive: true })
      .sort({ name: 1 });
    res.json(packages);
  } catch (err) {
    console.error("getFoodPackages error:", err);
    res.status(500).json({ error: "Failed to fetch food packages" });
  }
};

/**
 * GET /api/events/admin/food-packages
 * Staff list of active and inactive food packages for the authorized property.
 */
exports.getAdminFoodPackages = async (req, res) => {
  try {
    const propertyId = getFoodPackageProperty(req, res);
    if (!propertyId) return;
    const packages = await FoodPackage.find({ property: propertyId })
      .sort({ name: 1 });
    res.json(packages);
  } catch (err) {
    console.error("getAdminFoodPackages error:", err);
    res.status(500).json({ error: "Failed to fetch admin food packages" });
  }
};

/**
 * POST /api/events/admin/food-packages
 * Create a property-wide food package.
 */
exports.createFoodPackage = async (req, res) => {
  const propertyId = getFoodPackageProperty(req, res);
  if (!propertyId) return;

  const { data, error } = normalizeFoodPackageInput(req.body, { allowStatus: true });
  if (error) return res.status(400).json({ error });

  try {
    if (await findDuplicateFoodPackage(propertyId, data.name)) {
      return res.status(409).json({ error: "A food package with this name already exists for this property" });
    }
    const foodPackage = await FoodPackage.create({
      ...data,
      property: propertyId,
      createdBy: req.user?._id,
      updatedBy: req.user?._id
    });
    return res.status(201).json({ message: "Food package created successfully", foodPackage });
  } catch (err) {
    return handleFoodPackageWriteError(res, err, "Failed to create food package");
  }
};

/**
 * PUT /api/events/admin/food-packages/:id
 * Update package details without changing activation status.
 */
exports.updateFoodPackage = async (req, res) => {
  const propertyId = getFoodPackageProperty(req, res);
  if (!propertyId) return;
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid food package ID" });
  }

  const { data, error } = normalizeFoodPackageInput(req.body, { partial: true });
  if (error) return res.status(400).json({ error });

  try {
    const foodPackage = await FoodPackage.findOne({ _id: id, property: propertyId });
    if (!foodPackage) return res.status(404).json({ error: "Food package not found" });
    if (data.name && await findDuplicateFoodPackage(propertyId, data.name, foodPackage._id)) {
      return res.status(409).json({ error: "A food package with this name already exists for this property" });
    }

    Object.assign(foodPackage, data, { updatedBy: req.user?._id });
    await foodPackage.save();
    return res.json({ message: "Food package updated successfully", foodPackage });
  } catch (err) {
    return handleFoodPackageWriteError(res, err, "Failed to update food package");
  }
};

/**
 * PATCH /api/events/admin/food-packages/:id/status
 * Activate or deactivate a food package without deleting it.
 */
exports.updateFoodPackageStatus = async (req, res) => {
  const propertyId = getFoodPackageProperty(req, res);
  if (!propertyId) return;
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid food package ID" });
  }
  if (typeof req.body?.isActive !== "boolean") {
    return res.status(400).json({ error: "isActive must be a boolean" });
  }

  try {
    const foodPackage = await FoodPackage.findOne({ _id: id, property: propertyId });
    if (!foodPackage) return res.status(404).json({ error: "Food package not found" });
    foodPackage.isActive = req.body.isActive;
    foodPackage.updatedBy = req.user?._id;
    await foodPackage.save();
    return res.json({
      message: `Food package ${foodPackage.isActive ? "activated" : "deactivated"} successfully`,
      foodPackage
    });
  } catch (err) {
    return handleFoodPackageWriteError(res, err, "Failed to update food package status");
  }
};
