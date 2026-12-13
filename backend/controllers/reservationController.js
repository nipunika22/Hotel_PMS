// backend/controllers/reservationController.js
const mongoose = require("mongoose");
const Reservation = require("../models/Reservation");
const Guest = require("../models/Guest");
const Room = require("../models/Room");
const TravelAgent = require("../models/TravelAgent");
const { assertAvailable, findCheckedInLegacyBooking } = require("../services/availabilityService");
const {
  calculateCharges,
  assertTransition,
  generateReservationNumber,
  normalizeBookingSource
} = require("../services/reservationService");
const {
  createPendingCommission
} = require("../services/travelAgentCommissionService");
const TravelAgentCommission = require("../models/TravelAgentCommission");
const { withRoomLock, runWithOptionalTransaction } = require("../utils/transactionHelper");
const { getInvoicePaidAmount } = require("../services/paymentService");
const { createCheckoutTask } = require("../services/housekeepingService");
const { buildPropertyFilter, getActivePropertyId } = require("../middleware/propertyContext");
const notificationService = require("../services/notificationService");

function parseReservationNumber(value, field, { required = false, defaultValue, minimum = 0, integer = false } = {}) {
  if (value === undefined || value === null) {
    if (!required) return defaultValue;
    throw Object.assign(new Error(`${field} is required`), { statusCode: 400 });
  }
  if (typeof value !== "number" && typeof value !== "string") {
    throw Object.assign(new Error(`${field} must be a valid number`), { statusCode: 400 });
  }
  if (typeof value === "string" && !value.trim()) {
    throw Object.assign(new Error(`${field} must be a valid number`), { statusCode: 400 });
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || (integer && !Number.isInteger(parsed))) {
    throw Object.assign(new Error(`${field} must be a valid ${integer ? "whole number" : "amount"}`), { statusCode: 400 });
  }
  return parsed;
}

// Get all reservations
exports.getReservations = async (req, res) => {
  try {
    const filter = buildPropertyFilter(req, {});
    const reservations = await Reservation.find(filter)
      .populate("guest", "firstName lastName phone email")
      .populate("room", "roomNumber roomType")
      .populate("travelAgent", "companyName agentName agentCode")
      .populate("createdBy", "name email")
      .sort({ createdAt: -1 });
    res.json(reservations);
  } catch (err) {
    res.status(500).json({ error: "Failed to load reservations" });
  }
};

// Get reservations by status
exports.getReservationsByStatus = async (req, res) => {
  const { status } = req.query;

  if (!status) {
    return res.status(400).json({ error: "Status is required" });
  }

  try {
    const filter = buildPropertyFilter(req, { status });
    const reservations = await Reservation.find(filter)
      .populate("guest", "firstName lastName phone email")
      .populate("room", "roomNumber roomType")
      .populate("travelAgent", "companyName agentName agentCode")
      .populate("createdBy", "name email")
      .sort({ checkInDate: 1 });

    res.json(reservations);
  } catch (err) {
    res.status(500).json({ error: "Failed to load reservations" });
  }
};

// Get reservations by date range
exports.getReservationsByDateRange = async (req, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: "Start date and end date are required" });
  }

  try {
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    const filter = buildPropertyFilter(req, {
      $or: [
        { checkInDate: { $gte: start, $lte: end } },
        { checkOutDate: { $gte: start, $lte: end } },
        { 
          checkInDate: { $lte: start },
          checkOutDate: { $gte: end }
        }
      ]
    });

    const reservations = await Reservation.find(filter)
      .populate("guest", "firstName lastName phone")
      .populate("room", "roomNumber roomType")
      .populate("travelAgent", "companyName agentName agentCode")
      .populate("createdBy", "name email")
      .sort({ checkInDate: 1 });

    res.json(reservations);
  } catch (err) {
    res.status(500).json({ error: "Failed to load reservations" });
  }
};

// Get single reservation
exports.getReservation = async (req, res) => {
  const { id } = req.params;

  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }))
      .populate("guest")
      .populate("room")
      .populate("travelAgent")
      .populate("additionalGuests")
      .populate("createdBy", "name email");

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    const resObj = reservation.toObject();
    const Booking = require("../models/Booking");
    const linkedBooking = await Booking.findOne({ reservation: reservation._id }).select("_id").lean();
    if (linkedBooking) {
      resObj.booking = linkedBooking._id;
      resObj.bookingId = linkedBooking._id;
    }
    const commission = await TravelAgentCommission.findOne({ reservation: reservation._id })
      .select("rateSnapshot")
      .lean();
    resObj.commissionRateSnapshot = commission ? commission.rateSnapshot : null;

    res.json(resObj);
  } catch (err) {
    res.status(500).json({ error: "Failed to load reservation" });
  }
};

// Create new reservation
exports.createReservation = async (req, res) => {
  const {
    guestId,
    roomId,
    bookingSource,
    travelAgentId,
    bookingReference,
    checkInDate,
    checkOutDate,
    numberOfAdults,
    numberOfChildren,
    roomType,
    numberOfRooms,
    ratePerNight,
    taxAmount,
    discountAmount,
    discountReason,
    advancePayment,
    mealPlan,
    specialRequests,
    purpose,
    additionalGuestIds
  } = req.body;

  if (!guestId || !checkInDate || !checkOutDate || !roomType) {
    return res.status(400).json({ error: "Required fields are missing" });
  }
  if (!mongoose.Types.ObjectId.isValid(String(guestId))) {
    return res.status(400).json({ error: "Invalid guest ID format" });
  }
  if (roomId && !mongoose.Types.ObjectId.isValid(String(roomId))) {
    return res.status(400).json({ error: "Invalid room ID format" });
  }

  let numericValues;
  try {
    numericValues = {
      numberOfAdults: parseReservationNumber(numberOfAdults, "Number of adults", { required: true, minimum: 1, integer: true }),
      numberOfChildren: parseReservationNumber(numberOfChildren, "Number of children", { defaultValue: 0, integer: true }),
      numberOfRooms: parseReservationNumber(numberOfRooms, "Number of rooms", { defaultValue: 1, minimum: 1, integer: true }),
      ratePerNight: parseReservationNumber(ratePerNight, "Rate per night", { required: true, minimum: Number.MIN_VALUE }),
      taxAmount: parseReservationNumber(taxAmount, "Tax amount", { defaultValue: 0 }),
      discountAmount: parseReservationNumber(discountAmount, "Discount amount", { defaultValue: 0 }),
      advancePayment: parseReservationNumber(advancePayment, "Advance payment", { defaultValue: 0 })
    };
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message });
  }

  const checkIn = new Date(checkInDate);
  const checkOut = new Date(checkOutDate);
  if (!Number.isFinite(checkIn.getTime()) || !Number.isFinite(checkOut.getTime())) {
    return res.status(400).json({ error: "Check-in and check-out dates must be valid" });
  }
  const nights = Math.ceil((checkOut - checkIn) / (1000 * 60 * 60 * 24));
  if (nights < 1) {
    return res.status(400).json({ error: "Check-out date must be after check-in date" });
  }
  const roomCharges = numericValues.ratePerNight * nights * numericValues.numberOfRooms;
  const totalAmount = roomCharges + numericValues.taxAmount - numericValues.discountAmount;
  if (!Number.isFinite(roomCharges) || !Number.isFinite(totalAmount)) {
    return res.status(400).json({ error: "Reservation amounts exceed supported numeric limits" });
  }
  if (numericValues.discountAmount > roomCharges + numericValues.taxAmount) {
    return res.status(400).json({ error: "Discount cannot exceed reservation charges" });
  }

  const normalizedBookingSource = normalizeBookingSource(bookingSource);
  if (!normalizedBookingSource) {
    return res.status(400).json({ error: "Select a valid booking source" });
  }
  const hasTravelAgentId = travelAgentId !== undefined &&
    travelAgentId !== null &&
    String(travelAgentId).trim() !== "";
  if (normalizedBookingSource === "travel_agent" && !hasTravelAgentId) {
    return res.status(400).json({ error: "Travel agent is required for this booking source" });
  }
  if (normalizedBookingSource !== "travel_agent" && hasTravelAgentId) {
    return res.status(400).json({ error: "Travel agent can only be assigned to Travel Agent bookings" });
  }
  if (hasTravelAgentId && !mongoose.Types.ObjectId.isValid(String(travelAgentId))) {
    return res.status(400).json({ error: "Invalid travel agent ID format" });
  }

  try {
    const executeCreation = async () => {
      return runWithOptionalTransaction(async (session) => {
        let travelAgent = null;
        let guestQuery = Guest.findOne(buildPropertyFilter(req, { _id: guestId }));
        if (session) guestQuery = guestQuery.session(session);
        const guest = await guestQuery;
        if (!guest) {
          const err = new Error("Guest not found");
          err.statusCode = 404;
          throw err;
        }

        // If room is assigned, check availability
        let assignedRoom = null;
        if (roomId) {
          let roomQuery = Room.findOne(buildPropertyFilter(req, { _id: roomId }));
          if (session) roomQuery = roomQuery.session(session);
          assignedRoom = await roomQuery;
          if (!assignedRoom) {
            const err = new Error("Room not found");
            err.statusCode = 404;
            throw err;
          }

          await assertAvailable({ room: assignedRoom, roomId, checkInDate: checkIn, checkOutDate: checkOut }, session);
        }

        if (normalizedBookingSource === "travel_agent") {
          let agentQuery = TravelAgent.findById(travelAgentId);
          if (session) agentQuery = agentQuery.session(session);
          travelAgent = await agentQuery;
          if (!travelAgent) {
            const err = new Error("Travel agent not found");
            err.statusCode = 404;
            throw err;
          }
          if (travelAgent.status !== "Active") {
            const err = new Error("Only active travel agents can be used for new reservations");
            err.statusCode = 400;
            throw err;
          }
        }

        // Generate reservation number
        const reservationNumber = await generateReservationNumber(session);

        // Calculate charges on the server; client-supplied totals are never trusted.
        let targetPropertyId = req.propertyId || (assignedRoom && assignedRoom.property);
        if (!targetPropertyId) {
          targetPropertyId = await getActivePropertyId();
        }

        const newReservation = new Reservation({
          property: targetPropertyId,
          reservationNumber,
          guest: guestId,
          room: roomId || null,
          bookingSource: normalizedBookingSource,
          travelAgent: travelAgent?._id || null,
          bookingReference,
          checkInDate: checkIn,
          checkOutDate: checkOut,
          numberOfAdults: numericValues.numberOfAdults,
          numberOfChildren: numericValues.numberOfChildren,
          roomType,
          numberOfRooms: numericValues.numberOfRooms,
          ratePerNight: numericValues.ratePerNight,
          numberOfNights: nights,
          roomCharges,
          taxAmount: numericValues.taxAmount,
          discountAmount: numericValues.discountAmount,
          discountReason,
          totalAmount,
          advancePayment: numericValues.advancePayment,
          mealPlan: mealPlan || "None",
          specialRequests,
          purpose,
          numberOfGuests: numericValues.numberOfAdults + numericValues.numberOfChildren,
          additionalGuests: additionalGuestIds || [],
          paymentStatus: numericValues.advancePayment > 0 ? "Partial" : "Pending",
          createdBy: req.user.id
        });

        await newReservation.save({ session });

        if (travelAgent) {
          await createPendingCommission({
            agent: travelAgent,
            reservation: newReservation,
            session
          });
        }

        // Update room status if room is assigned
        if (roomId) {
          let updateRoomQuery = Room.findByIdAndUpdate(roomId, { 
            status: "Reserved",
            currentReservation: newReservation._id
          });
          if (session) updateRoomQuery = updateRoomQuery.session(session);
          await updateRoomQuery;
        }

        // Update guest statistics
        guest.totalStays += 1;
        await guest.save({ session });

        // Update travel agent statistics
        if (travelAgent) {
          let updateAgentQuery = TravelAgent.findByIdAndUpdate(travelAgent._id, {
            $inc: { totalBookings: 1, totalRevenue: totalAmount }
          });
          if (session) updateAgentQuery = updateAgentQuery.session(session);
          await updateAgentQuery;
        }

        return newReservation._id;
      });
    };

    const reservationId = roomId ? await withRoomLock(roomId, executeCreation) : await executeCreation();

    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: reservationId }))
      .populate("guest")
      .populate("room")
      .populate("travelAgent")
      .populate("createdBy", "name email");
    const commission = await TravelAgentCommission.findOne({ reservation: reservationId })
      .select("rateSnapshot")
      .lean();
    const reservationResponse = reservation.toObject();
    reservationResponse.commissionRateSnapshot = commission ? commission.rateSnapshot : null;

    // Operational notifications
    try {
      if (reservation?.guest?.user) {
        notificationService.createNotification({
          recipient: reservation.guest.user,
          title: "Reservation Confirmed",
          message: `Your reservation #${reservation.reservationNumber} for ${reservation.room ? "Room " + reservation.room.roomNumber : "your stay"} has been confirmed.`,
          category: "reservation",
          priority: "normal",
          actionUrl: `/reservations/${reservation._id}`,
          relatedEntity: { entityType: "Reservation", entityId: reservation._id }
        }).catch(err => console.error("Notification trigger error:", err));
      }
      notificationService.sendAudienceNotification({
        audience: "department",
        department: "Front Desk",
        title: "New Reservation Created",
        message: `Reservation #${reservation.reservationNumber} created for guest ${guest.firstName} ${guest.lastName}.`,
        category: "reservation",
        priority: "normal",
        actionUrl: `/reservations/${reservation._id}`,
        relatedEntity: { entityType: "Reservation", entityId: reservation._id }
      }).catch(err => console.error("Notification trigger error:", err));
    } catch (e) {}

    res.status(201).json(reservationResponse);
  } catch (err) {
    console.error("Create reservation error:", err);
    if (err.name === "ValidationError") {
      const details = Object.values(err.errors || {}).map((item) => `${item.path}: ${item.message}`);
      return res.status(400).json({
        error: "Reservation data failed validation",
        details
      });
    }
    if (err.name === "CastError") {
      return res.status(400).json({ error: `Invalid value for ${err.path}` });
    }
    if (err.code === 11000) {
      return res.status(409).json({ error: "A conflicting reservation record already exists" });
    }
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : "Failed to create reservation" });
  }
};

// Update reservation
exports.updateReservation = async (req, res) => {
  const { id } = req.params;
    const allowedFields = [
      "guest", "room", "bookingSource", "travelAgent", "bookingReference",
      "checkInDate", "checkOutDate", "numberOfAdults", "numberOfChildren",
      "roomType", "numberOfRooms", "ratePerNight", "taxAmount", "discountAmount",
      "discountReason", "mealPlan", "specialRequests", "purpose", "status"
    ];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowedFields.includes(key)));

  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }));

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    const sourceProvided = Object.prototype.hasOwnProperty.call(updates, "bookingSource");
    const agentProvided = Object.prototype.hasOwnProperty.call(updates, "travelAgent");
    if (sourceProvided || agentProvided) {
      const currentSource = normalizeBookingSource(reservation.bookingSource) || reservation.bookingSource;
      const nextSource = sourceProvided
        ? normalizeBookingSource(updates.bookingSource)
        : currentSource;
      const currentAgentId = reservation.travelAgent ? String(reservation.travelAgent) : null;
      const nextAgentId = agentProvided
        ? (updates.travelAgent ? String(updates.travelAgent).trim() : null)
        : currentAgentId;

      if (!nextSource) {
        return res.status(400).json({ error: "Select a valid booking source" });
      }
      if (nextAgentId && !mongoose.Types.ObjectId.isValid(nextAgentId)) {
        return res.status(400).json({ error: "Invalid travel agent ID format" });
      }
      if (nextSource === "travel_agent" && !nextAgentId) {
        return res.status(400).json({ error: "Travel agent is required for this booking source" });
      }
      if (nextSource !== "travel_agent" && nextAgentId) {
        return res.status(400).json({ error: "Travel agent can only be assigned to Travel Agent bookings" });
      }

      const attributionChanged = nextSource !== currentSource || nextAgentId !== currentAgentId;
      if (attributionChanged && (
        currentSource === "travel_agent" ||
        nextSource === "travel_agent" ||
        currentAgentId ||
        nextAgentId
      )) {
        return res.status(409).json({
          error: "Travel agent attribution can only be set when creating a reservation"
        });
      }

      if (sourceProvided) updates.bookingSource = nextSource;
      if (agentProvided) updates.travelAgent = nextAgentId;
    }

    if (updates.room) {
      const room = await Room.findOne(buildPropertyFilter(req, { _id: updates.room }));
      if (!room) return res.status(400).json({ error: "Select a room in the assigned property" });
    }
    if (updates.guest) {
      const guest = await Guest.findOne(buildPropertyFilter(req, { _id: updates.guest }));
      if (!guest) return res.status(400).json({ error: "Select a guest in the assigned property" });
    }

    if (["Checked-In", "Checked-Out"].includes(updates.status)) {
      return res.status(409).json({ error: "Use the check-in or checkout action to update a stay." });
    }
    if (updates.status) {
      assertTransition(reservation.status, updates.status);
    }

    // If dates are updated, recalculate charges
    if (updates.checkInDate || updates.checkOutDate || updates.ratePerNight || updates.numberOfRooms) {
      const checkIn = new Date(updates.checkInDate || reservation.checkInDate);
      const checkOut = new Date(updates.checkOutDate || reservation.checkOutDate);
      const nights = Math.ceil((checkOut - checkIn) / (1000 * 60 * 60 * 24));
      const rate = updates.ratePerNight || reservation.ratePerNight;
      const rooms = updates.numberOfRooms || reservation.numberOfRooms;
      
      updates.numberOfNights = nights;
      updates.roomCharges = rate * nights * rooms;
      updates.totalAmount = updates.roomCharges + (updates.taxAmount || reservation.taxAmount) - (updates.discountAmount || reservation.discountAmount);
    }

    const updatedReservation = await Reservation.findOneAndUpdate(buildPropertyFilter(req, { _id: id }), updates, {
      new: true,
      runValidators: true
    })
      .populate("guest")
      .populate("room")
      .populate("travelAgent");

    res.json(updatedReservation);
  } catch (err) {
    console.error("Update failed:", err.message);
    res.status(500).json({ error: "Failed to update reservation" });
  }
};

// Check-in guest
exports.checkIn = async (req, res) => {
  const { id } = req.params;
  const { roomId, actualCheckInDate } = req.body;

  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }));

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    if (reservation.status === "Checked-In") {
      return res.status(400).json({ error: "Guest is already checked in" });
    }
    assertTransition(reservation.status, "Checked-In");

    const targetRoomId = reservation.room || roomId;
    if (!targetRoomId) {
      return res.status(400).json({ error: "Please assign a room before check-in" });
    }

    await withRoomLock(targetRoomId, () => runWithOptionalTransaction(async (session) => {
      const current = await Reservation.findOne(buildPropertyFilter(req, { _id: id })).session(session);
      assertTransition(current.status, "Checked-In");
      if (current.room && !current.room.equals(targetRoomId)) {
        throw Object.assign(new Error("Room assignment changed. Retry check-in."), { statusCode: 409 });
      }

      const room = await Room.findOne(buildPropertyFilter(req, { _id: targetRoomId })).session(session);
      if (!room) throw Object.assign(new Error("Room not found"), { statusCode: 404 });
      if (!room.isActive || !["Available", "Reserved"].includes(room.status) ||
          ["Dirty", "Pickup"].includes(room.cleaningStatus)) {
        throw Object.assign(new Error("Room is unavailable for check-in."), { statusCode: 409 });
      }
      const checkedIn = await Reservation.exists({ room: room._id, status: "Checked-In" }).session(session);
      if (checkedIn || await findCheckedInLegacyBooking(room._id, session)) {
        throw Object.assign(new Error("Room is already occupied."), { statusCode: 409 });
      }

      // Save the room first so a concurrent housekeeping operation cannot release an occupied room.
      room.status = "Occupied";
      room.currentReservation = current._id;
      room.cleaningStatus = "Dirty";
      await room.save({ session });

      current.room = room._id;
      current.status = "Checked-In";
      current.actualCheckInDate = actualCheckInDate || new Date();
      await current.save({ session });
    }));

    const updatedReservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }))
      .populate("guest")
      .populate("room")
      .populate("travelAgent");

    // Notify guest on check-in
    try {
      if (updatedReservation?.guest?.user) {
        notificationService.createNotification({
          recipient: updatedReservation.guest.user,
          title: "Welcome to Serendib Sanctuary",
          message: `You are now checked in to Room ${updatedReservation.room?.roomNumber || ""}. Have a wonderful stay!`,
          category: "reservation",
          priority: "normal",
          actionUrl: `/reservations/${updatedReservation._id}`,
          relatedEntity: { entityType: "Reservation", entityId: updatedReservation._id }
        }).catch(() => {});
      }
    } catch (e) {}

    res.json(updatedReservation);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : "Failed to check in guest" });
  }
};

// Check-out guest
exports.checkOut = async (req, res) => {
  const { id } = req.params;
  const { actualCheckOutDate } = req.body;

  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }))
      .populate("guest")
      .populate("room")
      .populate("travelAgent");

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    const Invoice = require("../models/Invoice");
    // The reservation was already property-scoped. Legacy invoices can inherit its property.
    const invoiceFilter = { reservation: reservation._id };
    if (req.propertyId) invoiceFilter.property = { $in: [req.propertyId, null] };
    const findInvoice = (session = null) => Invoice.findOne(invoiceFilter).sort({ createdAt: 1, _id: 1 }).session(session);

    if (reservation.status === "Checked-Out") {
      return res.json({ reservation, invoice: await findInvoice(), alreadyCheckedOut: true });
    }
    if (reservation.status !== "Checked-In") {
      return res.status(400).json({ error: "Guest is not checked in" });
    }
    assertTransition(reservation.status, "Checked-Out");

    const invoice = await withRoomLock(`checkout-invoice:${id}`, () => runWithOptionalTransaction(async (session) => {
      const existing = await findInvoice(session);
      if (existing) return existing;

      // Coordinate invoice creation with restaurant folio posting on the same stay.
      await Reservation.updateOne({ _id: reservation._id }, { $inc: { __v: 1 } }, { session });

      // Auto-generate invoice
      const GuestExpense = require("../models/GuestExpense");
      const expenses = await GuestExpense.find({ reservation: id }).session(session);
      
      const totalExtraExpenses = expenses.reduce((sum, exp) => sum + exp.totalAmount, 0);
      const subtotal = reservation.roomCharges + totalExtraExpenses;
      const taxAmount = reservation.taxAmount;
      const totalAmount = subtotal + taxAmount - (reservation.discountAmount || 0);

      // Generate invoice number
      const now = new Date();
      const yearMonth = now.getFullYear().toString().slice(-2) + (now.getMonth() + 1).toString().padStart(2, '0');
      const count = await Invoice.countDocuments({
        invoiceNumber: new RegExp(`^INV${yearMonth}`)
      }).session(session);
      const invoiceNumber = `INV${yearMonth}${(count + 1).toString().padStart(5, '0')}`;

      const invoice = new Invoice({
        property: reservation.property || req.propertyId,
        invoiceNumber,
        reservation: reservation._id,
        guest: reservation.guest._id,
        travelAgent: reservation.travelAgent?._id,
        invoiceDate: new Date(),
        checkInDate: reservation.checkInDate,
        checkOutDate: reservation.actualCheckOutDate || new Date(),
        numberOfNights: reservation.numberOfNights,
        roomCharges: reservation.roomCharges,
        extraExpenses: expenses.map(exp => ({
          date: exp.expenseDate,
          category: exp.category,
          description: exp.description,
          amount: exp.totalAmount
        })),
        totalExtraExpenses,
        subtotal,
        taxPercentage: (taxAmount / subtotal) * 100 || 0,
        taxAmount,
        discountAmount: reservation.discountAmount || 0,
        discountReason: reservation.discountReason,
        totalAmount,
        advancePaid: reservation.advancePayment || 0,
        totalPaid: reservation.advancePayment || 0,
        balanceDue: totalAmount - (reservation.advancePayment || 0),
        paymentStatus: (reservation.advancePayment || 0) >= totalAmount ? 'Paid' : 
                      (reservation.advancePayment || 0) > 0 ? 'Partial' : 'Unpaid',
        billingAddress: reservation.guest.address,
        generatedBy: req.user.id
      });

      return invoice.save({ session });
    }));

    const paid = await getInvoicePaidAmount(invoice);
    const latestBalanceDue = Math.max(0, Number(invoice.totalAmount || 0) - paid);
    if (latestBalanceDue > 0) {
      return res.status(400).json({ 
        error: "Cannot check out. Outstanding balance of LKR " + latestBalanceDue.toLocaleString() + " must be paid first.",
        invoiceId: invoice._id,
        balanceDue: latestBalanceDue
      });
    }

    // Save checkout and its housekeeping handoff in the same room operation.
    const finishCheckout = async (session) => {
      const current = await Reservation.findOne(buildPropertyFilter(req, { _id: id })).session(session);
      if (current?.status === "Checked-Out") return false;
      if (!current) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
      if (String(current.room) !== String(reservation.room?._id || reservation.room)) {
        throw Object.assign(new Error("Room assignment changed. Retry checkout."), { statusCode: 409 });
      }
      assertTransition(current.status, "Checked-Out");
      current.status = "Checked-Out";
      current.actualCheckOutDate = actualCheckOutDate || new Date();
      await current.save({ session });
      if (current.room) {
        await createCheckoutTask(current.room, current._id, req.user.id, session, { roomLocked: true });
      }
      return true;
    };
    const checkedOut = reservation.room
      ? await withRoomLock(reservation.room._id || reservation.room, () => runWithOptionalTransaction(finishCheckout))
      : await runWithOptionalTransaction(finishCheckout);

    const updatedReservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }))
      .populate("guest")
      .populate("room")
      .populate("travelAgent");

    // Notify guest on check-out
    try {
      if (checkedOut && updatedReservation?.guest?.user) {
        notificationService.createNotification({
          recipient: updatedReservation.guest.user,
          title: "Check-Out Complete",
          message: `Thank you for staying with Serendib Sanctuary. Your check-out for reservation #${updatedReservation.reservationNumber} is complete.`,
          category: "reservation",
          priority: "normal",
          actionUrl: `/reservations/${updatedReservation._id}`,
          relatedEntity: { entityType: "Reservation", entityId: updatedReservation._id }
        }).catch(() => {});
      }
    } catch (e) {}

    res.json({ 
      reservation: updatedReservation,
      invoice,
      alreadyCheckedOut: !checkedOut
    });
  } catch (err) {
    console.error("Checkout error:", err);
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : "Failed to check out guest" });
  }
};

// Cancel reservation
exports.cancelReservation = async (req, res) => {
  const { id } = req.params;
  const { cancellationReason, cancellationCharges } = req.body;

  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }));

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }

    assertTransition(reservation.status, "Cancelled");

    reservation.status = "Cancelled";
    reservation.cancellationDate = new Date();
    reservation.cancellationReason = cancellationReason;
    reservation.cancellationCharges = cancellationCharges || 0;
    await reservation.save();

    // Update room status if room was assigned
    if (reservation.room) {
      await Room.findOneAndUpdate(buildPropertyFilter(req, {
        _id: reservation.room, status: "Reserved",
        currentReservation: { $in: [reservation._id, null] }
      }), {
        status: "Available",
        currentReservation: null
      });
    }

    const updatedReservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }))
      .populate("guest")
      .populate("room")
      .populate("travelAgent");

    res.json({ message: "Reservation cancelled successfully", reservation: updatedReservation });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : "Failed to cancel reservation" });
  }
};

// Mark a confirmed reservation as a terminal no-show.
exports.markNoShow = async (req, res) => {
  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: req.params.id }));
    if (!reservation) return res.status(404).json({ error: "Reservation not found" });
    assertTransition(reservation.status, "No-Show");
    reservation.status = "No-Show";
    reservation.cancellationDate = new Date();
    await reservation.save();
    if (reservation.room) {
      await Room.findOneAndUpdate(buildPropertyFilter(req, {
        _id: reservation.room, status: "Reserved",
        currentReservation: { $in: [reservation._id, null] }
      }), { status: "Available", currentReservation: null });
    }
    res.json(reservation);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : "Failed to mark reservation as no-show" });
  }
};

// Delete reservation
exports.deleteReservation = async (req, res) => {
  const { id } = req.params;

  try {
    const reservation = await Reservation.findOne(buildPropertyFilter(req, { _id: id }));
    if (!reservation) return res.status(404).json({ error: "Reservation not found" });
    return res.status(409).json({ error: "Reservations are retained for booking and payment history. Use cancellation to close this reservation." });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete reservation" });
  }
};

// Get dashboard statistics
exports.getDashboardStats = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const checkingInToday = await Reservation.countDocuments({
      checkInDate: { $gte: today, $lt: tomorrow },
      status: "Confirmed"
    });

    const checkingOutToday = await Reservation.countDocuments({
      checkOutDate: { $gte: today, $lt: tomorrow },
      status: "Checked-In"
    });

    const currentOccupancy = await Reservation.countDocuments({
      status: "Checked-In"
    });

    const confirmedReservations = await Reservation.countDocuments({
      status: "Confirmed"
    });

    const Payment = require("../models/Payment");
    const paymentMatch = buildPropertyFilter(req, {
      paymentDate: { $gte: today, $lt: tomorrow },
      paymentStatus: { $in: ["completed", "partially_refunded", "refunded"] }
    });

    const revenueTodayAgg = await Payment.aggregate([
      { $match: paymentMatch },
      {
        $group: {
          _id: null,
          total: {
            $sum: {
              $subtract: [
                "$amount",
                { $ifNull: ["$refundAmount", 0] }
              ]
            }
          }
        }
      }
    ]);

    const revenueToday = Math.max(0, revenueTodayAgg[0]?.total || 0);

    res.json({
      checkingInToday,
      checkingOutToday,
      currentOccupancy,
      confirmedReservations,
      revenueToday
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to load dashboard statistics" });
  }
};

// Get payments for a specific reservation
exports.getReservationPayments = async (req, res) => {
  const { id } = req.params;
  try {
    const paymentService = require("../services/paymentService");
    const payments = await paymentService.getReservationPayments(id);
    res.json(payments);
  } catch (err) {
    res.status(500).json({ error: "Failed to load reservation payments" });
  }
};
