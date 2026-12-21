// backend/tests/restaurant.test.js
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= "isolated-dining-integration-test-secret";
// Prevent the imported application from seeing a configured production URI.
process.env.MONGO_URI = "";
process.env.MONGODB_URI = "";
delete process.env.VERCEL;

const seedInitialData = require("../config/seedData");
const app = require("../server");
const HotelChain = require("../models/HotelChain");
const Property = require("../models/Property");
const User = require("../models/User");
const Guest = require("../models/Guest");
const Room = require("../models/Room");
const Reservation = require("../models/Reservation");
const GuestExpense = require("../models/GuestExpense");

const Restaurant = require("../models/Restaurant");
const RestaurantTable = require("../models/RestaurantTable");
const RestaurantMenuCategory = require("../models/RestaurantMenuCategory");
const RestaurantMenuItem = require("../models/RestaurantMenuItem");
const RestaurantBuffet = require("../models/RestaurantBuffet");
const RestaurantOffer = require("../models/RestaurantOffer");
const RestaurantReservation = require("../models/RestaurantReservation");
const RestaurantOrder = require("../models/RestaurantOrder");
const DiningSession = require("../models/DiningSession");
const KitchenTicket = require("../models/KitchenTicket");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const FoodFulfillment = require("../models/FoodFulfillment");
const RestaurantWaste = require("../models/RestaurantWaste");

let server = null;
let mongo = null;
let BASE_URL = "";

let chainId = null;
let propAId = null;
let propBId = null;

let adminToken = null;
let propAStaffToken = null;
let propBStaffToken = null;
let propAFinanceToken = null;
let customerToken = null;

let sampleHotelReservationId = null;

describe("RESTAURANT EXPERIENCE MODULE — Automated Comprehensive Test Suite", () => {
  before(async () => {
    // Transactions are part of the dining behavior under test, so use an
    // isolated single-member WiredTiger replica set, never an app URI.
    const databaseName = "dining_module_integration_test";
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
    const isolatedUri = mongo.getUri(databaseName);
    await mongoose.connect(isolatedUri, { dbName: databaseName });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName, "test MongoDB must be running as a replica set");
    assert.strictEqual(hello.isWritablePrimary, true, "test replica set primary must be ready before seeding");
    assert.strictEqual(mongoose.connection.name, databaseName, "test data must use its dedicated database");
    await seedInitialData();

    // 2. Start ephemeral test server
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const port = server.address().port;
        BASE_URL = `http://127.0.0.1:${port}/api`;
        resolve();
      });
    });

    // 3. Ensure HotelChain exists
    let chain = await HotelChain.findOne({ code: "GHHG" });
    if (!chain) {
      chain = await HotelChain.create({
        name: "Grand Horizon Hospitality Group",
        code: "GHHG",
        status: "Active"
      });
    }
    chainId = chain._id;

    // 4. Ensure Property A (SL-MAIN)
    let propA = await Property.findOne({ code: "SL-MAIN" });
    if (!propA) {
      propA = await Property.create({
        chain: chainId,
        name: "Serendib Sanctuary Colombo",
        code: "SL-MAIN",
        country: "Sri Lanka",
        countryCode: "LK",
        city: "Colombo",
        currency: "LKR",
        status: "Active"
      });
    }
    propAId = propA._id;

    // 5. Create Property B for cross-property tests
    let propB = await Property.findOne({ code: "REST-PROP-B" });
    if (!propB) {
      propB = await Property.create({
        chain: chainId,
        name: "Serendib Hill Sanctuary",
        code: "REST-PROP-B",
        country: "Sri Lanka",
        countryCode: "LK",
        city: "Kandy",
        currency: "LKR",
        status: "Active"
      });
    }
    propBId = propB._id;

    // 6. Create Tokens
    const adminUser = await User.create({
      name: "Chain Admin",
      email: `admin_${Date.now()}@hotel.com`,
      password: "Password123!",
      phone: "0771234561",
      role: "admin"
    });
    adminToken = jwt.sign({ id: adminUser._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

    const staffA = await User.create({
      name: "Staff Property A",
      email: `staffa_${Date.now()}@hotel.com`,
      password: "Password123!",
      phone: "0771234562",
      role: "staff",
      property: propAId,
      allowedProperties: [propAId]
    });
    propAStaffToken = jwt.sign({ id: staffA._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

    const staffB = await User.create({
      name: "Staff Property B",
      email: `staffb_${Date.now()}@hotel.com`,
      password: "Password123!",
      phone: "0771234563",
      role: "staff",
      property: propBId,
      allowedProperties: [propBId]
    });
    propBStaffToken = jwt.sign({ id: staffB._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

    const financeA = await User.create({
      name: "Finance Property A",
      email: `financea_${Date.now()}@hotel.com`,
      password: "Password123!",
      phone: "0771234564",
      role: "finance",
      property: propAId,
      allowedProperties: [propAId]
    });
    propAFinanceToken = jwt.sign({ id: financeA._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

    const customerUser = await User.create({
      name: "Test Dining Guest",
      email: `guest_${Date.now()}@customer.com`,
      password: "Password123!",
      phone: "0771234564",
      role: "customer"
    });
    customerToken = jwt.sign({ id: customerUser._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

    // 7. Seed an active hotel room reservation in Property A to test Hotel Guest folio linking
    const testGuest = await Guest.create({
      property: propAId,
      firstName: "Arthur",
      lastName: "Pendelton",
      email: "arthur.pendelton@example.com",
      phone: "+94 77 987 6543",
      nationalIdType: "Passport",
      nationalIdNumber: "PASS987654",
      nationality: "British",
      guestType: "VIP"
    });

    const testRoom = await Room.create({
      property: propAId,
      roomNumber: `R-TEST-${Date.now().toString().slice(-4)}`,
      roomType: "Suite",
      floor: 3,
      basePrice: 200,
      capacity: { maxAdults: 2, maxChildren: 1, maxOccupancy: 3 },
      bedConfiguration: "King Bed",
      view: "Sea View",
      status: "Occupied"
    });

    const hotelRes = await Reservation.create({
      property: propAId,
      reservationNumber: `RES-TEST-${Date.now().toString().slice(-5)}`,
      guest: testGuest._id,
      room: testRoom._id,
      bookingSource: "Hotel Website",
      checkInDate: new Date(),
      checkOutDate: new Date(Date.now() + 3 * 86400000),
      numberOfAdults: 2,
      roomType: "Suite",
      ratePerNight: 200,
      numberOfNights: 3,
      roomCharges: 600,
      totalAmount: 600,
      status: "Checked-In",
      numberOfGuests: 2,
      createdBy: adminUser._id
    });
    sampleHotelReservationId = hotelRes._id;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (mongo) await mongo.stop();
  });

  // =========================================================================
  // TEST CASES
  // =========================================================================

  it("1. Restaurant belongs to property and seeded records exist for Property A", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    assert.ok(azureTide, "Azure Tide Seafood Restaurant should exist in Property A");
    assert.strictEqual(azureTide.property.toString(), propAId.toString(), "Azure Tide property must match Property A");

    const spiceSilk = await Restaurant.findOne({ property: propAId, slug: "spice-and-silk" });
    assert.ok(spiceSilk, "Spice & Silk All-Day Dining should exist in Property A");
    assert.strictEqual(spiceSilk.property.toString(), propAId.toString(), "Spice & Silk property must match Property A");
  });

  it("2. Customer can view active restaurants via GET /api/restaurants", async () => {
    const res = await fetch(`${BASE_URL}/restaurants`, {
      headers: { "x-property-id": propAId.toString() }
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.ok(Array.isArray(body.data));
    assert.ok(body.data.length >= 2, "Should return at least Azure Tide and Spice & Silk");

    const slugs = body.data.map((r) => r.slug);
    assert.ok(slugs.includes("azure-tide"));
    assert.ok(slugs.includes("spice-and-silk"));
  });

  it("3. Customer can view restaurant detail and menu items via GET /api/restaurants/:slug", async () => {
    const res = await fetch(`${BASE_URL}/restaurants/azure-tide`, {
      headers: { "x-property-id": propAId.toString() }
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.data.slug, "azure-tide");
    assert.ok(Array.isArray(body.data.menuCategories), "Should include menu categories");
    assert.ok(body.data.menuCategories.length > 0, "Should have menu categories");

    const starterCat = body.data.menuCategories.find((c) => c.name.includes("STARTERS"));
    assert.ok(starterCat, "STARTERS category should be returned");
    assert.ok(Array.isArray(starterCat.items), "Category items should be populated");
    assert.ok(starterCat.items.length > 0, "STARTERS should have items");
  });

  it("4. Customer can view buffet sessions for Spice & Silk", async () => {
    const res = await fetch(`${BASE_URL}/restaurants/spice-and-silk`, {
      headers: { "x-property-id": propAId.toString() }
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.ok(Array.isArray(body.data.buffets), "Buffets array must be present");
    assert.ok(body.data.buffets.length >= 3, "Should have Breakfast, Lunch, and Dinner buffets");

    const dinnerBuffet = body.data.buffets.find((b) => b.mealPeriod === "Dinner");
    assert.ok(dinnerBuffet, "International Dinner Buffet must exist");
    assert.ok(dinnerBuffet.adultPrice > 0, "Adult buffet price must be positive");
    assert.ok(dinnerBuffet.childPrice > 0, "Child buffet price must be positive");
  });

  it("5. Customer can view active restaurant offers and inclusions", async () => {
    const res = await fetch(`${BASE_URL}/restaurants/azure-tide/offers`, {
      headers: { "x-property-id": propAId.toString() }
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.ok(Array.isArray(body.data));
    assert.ok(body.data.length >= 1, "Should have at least 1 offer");

    const sunsetOffer = body.data.find((o) => o.slug === "seafood-sunset-experience");
    assert.ok(sunsetOffer, "Seafood Sunset Experience offer must exist");
    assert.ok(Array.isArray(sunsetOffer.inclusions) && sunsetOffer.inclusions.length > 0, "Inclusions checklist must exist");
  });

  it("6. External customer can reserve a table without hotel reservation", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const payload = {
      guestType: "Outside Guest",
      customerName: "Jane Doe",
      email: "jane.doe@example.com",
      phone: "+94 77 111 2233",
      date: "2026-10-15",
      time: "19:00",
      guestCount: 2,
      seatingPreference: "Window",
      diningType: "À la carte",
      occasion: "Anniversary",
      specialRequests: "Quiet table by the ocean window please"
    };

    const res = await fetch(`${BASE_URL}/restaurants/${azureTide._id}/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify(payload)
    });

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.ok(body.data.confirmationNumber.startsWith("RST-"), "Confirmation number must have RST- prefix");
    assert.strictEqual(body.data.customerName, "Jane Doe");
    assert.strictEqual(body.data.guestType, "Outside Guest");
    assert.strictEqual(body.data.status, "CONFIRMED");
  });

  it("7. Hotel guest can reserve a table with linked hotel reservation reference", async () => {
    const spiceSilk = await Restaurant.findOne({ property: propAId, slug: "spice-and-silk" });
    const payload = {
      guestType: "Hotel Guest",
      hotelReservationId: sampleHotelReservationId.toString(),
      customerName: "Arthur Pendelton",
      email: "arthur.pendelton@example.com",
      phone: "+94 77 987 6543",
      date: "2026-10-16",
      time: "20:00",
      guestCount: 4,
      seatingPreference: "Indoor",
      diningType: "Buffet",
      occasion: "Casual Dining"
    };

    const res = await fetch(`${BASE_URL}/restaurants/${spiceSilk._id}/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify(payload)
    });

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.data.guestType, "Hotel Guest");
    assert.ok(body.data.hotelReservation, "Hotel reservation must be linked");
  });

  it("8. Invalid restaurant / property combination is rejected", async () => {
    const azureTidePropA = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const payload = {
      customerName: "Intruder Guest",
      email: "intruder@example.com",
      phone: "+94 77 000 0000",
      date: "2026-10-20",
      time: "19:00",
      guestCount: 2
    };

    // Attempt to access Property A's restaurant using Property B's context
    const res = await fetch(`${BASE_URL}/restaurants/${azureTidePropA._id}/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-property-id": propBId.toString()
      },
      body: JSON.stringify(payload)
    });

    assert.strictEqual(res.status, 404, "Must return 404 for cross-property restaurant reservation attempt");
  });

  it("9. Table capacity validation: rejects negative or zero guests", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const payload = {
      customerName: "Invalid Guest",
      email: "invalid@example.com",
      phone: "+94 77 123 4567",
      date: "2026-10-22",
      time: "19:00",
      guestCount: 0
    };

    const res = await fetch(`${BASE_URL}/restaurants/${azureTide._id}/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify(payload)
    });

    assert.strictEqual(res.status, 400);
    const body = await res.json();
    assert.ok(body.error.includes("guest count") || body.error.includes("guestCount"));
  });

  it("10. Reservation conflict prevention: prevents conflicting double booking on same table", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    
    // Create Table for test with unique location
    const testTable = await RestaurantTable.create({
      property: propAId,
      restaurant: azureTide._id,
      tableNumber: "TEST-CONFLICT-01",
      capacity: 2,
      location: "Bar Counter",
      status: "AVAILABLE"
    });

    // Create First Reservation
    await RestaurantReservation.create({
      property: propAId,
      restaurant: azureTide._id,
      table: testTable._id,
      confirmationNumber: `RST-CONF-1-${Date.now()}`,
      customerName: "Party 1",
      email: "party1@example.com",
      phone: "+94 77 111 1111",
      date: "2026-10-25",
      time: "19:30",
      guestCount: 2,
      seatingPreference: "Bar Counter",
      status: "CONFIRMED"
    });

    // Check availability query for conflicting time window (+/- 90 mins)
    const availRes = await fetch(
      `${BASE_URL}/restaurants/${azureTide._id}/availability?date=2026-10-25&time=19:45&guestCount=2&seatingPreference=Bar Counter`,
      { headers: { "x-property-id": propAId.toString() } }
    );
    assert.strictEqual(availRes.status, 200);
    const availBody = await availRes.json();
    assert.strictEqual(availBody.availableTablesCount, 0, "No table should be free in Bar Counter at conflicting time");
  });

  it("11. A legacy guest can cancel after verifying the booking contact details", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const reservation = await RestaurantReservation.create({
      property: propAId,
      restaurant: azureTide._id,
      confirmationNumber: `RST-CANCEL-TEST-${Date.now()}`,
      customerName: "Cancel Guest",
      email: "cancel@example.com",
      phone: "+94 77 999 8888",
      date: "2026-10-28",
      time: "18:30",
      guestCount: 2,
      status: "CONFIRMED"
    });

    const cancel = (identity) => fetch(`${BASE_URL}/restaurants/reservations/${reservation.confirmationNumber}/cancel`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({ reason: "Change of travel plans", ...identity })
    });

    assert.strictEqual((await cancel({})).status, 404, "A confirmation reference is not sufficient");
    const res = await cancel({ email: reservation.email, phone: reservation.phone });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.data.status, "CANCELLED");
    assert.strictEqual(body.data.cancellationReason, "Change of travel plans");
  });

  it("12. Admin / Staff can access dashboard statistics via /api/restaurants/admin/dashboard-stats", async () => {
    const res = await fetch(`${BASE_URL}/restaurants/admin/dashboard-stats`, {
      headers: {
        Authorization: `Bearer ${propAStaffToken}`,
        "x-property-id": propAId.toString()
      }
    });

    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.ok(typeof body.data.todayReservationsCount === "number");
    assert.ok(typeof body.data.todayCovers === "number");
    assert.ok(typeof body.data.availableTables === "number");
    assert.ok(typeof body.data.upcomingBuffets === "number");
    assert.ok(typeof body.data.activeOffers === "number");
  });

  it("13. Unauthorized customer cannot perform admin operations", async () => {
    const payload = {
      name: "Rogue Bistro",
      cuisine: "Fast Food",
      location: "Basement",
      openingHours: "24/7"
    };

    const res = await fetch(`${BASE_URL}/restaurants/admin/restaurants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${customerToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify(payload)
    });

    assert.strictEqual(res.status, 403, "Customer role must be forbidden from admin restaurant endpoints");
  });

  it("14. Admin can create, update, and manage a restaurant", async () => {
    // Create
    const createRes = await fetch(`${BASE_URL}/restaurants/admin/restaurants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({
        name: "Sunset Beach Bar & Grill",
        cuisine: "Tropical Bar & Embers",
        restaurantType: "Bar & Grill",
        location: "Lagoon Deck",
        openingHours: "16:00 – 00:00"
      })
    });

    assert.strictEqual(createRes.status, 201);
    const created = await createRes.json();
    const createdId = created.data._id;
    assert.strictEqual(created.data.slug, "sunset-beach-bar-grill");

    // Update
    const updateRes = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${createdId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({
        tagline: "Sunset sips and wood-fired skewers"
      })
    });
    assert.strictEqual(updateRes.status, 200);
    const updated = await updateRes.json();
    assert.strictEqual(updated.data.tagline, "Sunset sips and wood-fired skewers");

    const preserveRes = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${createdId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({ description: "Updated venue description" })
    });
    assert.strictEqual(preserveRes.status, 200);
    assert.strictEqual((await preserveRes.json()).data.tagline, "Sunset sips and wood-fired skewers");

    for (const tagline of [42, "x".repeat(161)]) {
      const invalidRes = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${createdId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
          "x-property-id": propAId.toString()
        },
        body: JSON.stringify({ tagline })
      });
      assert.strictEqual(invalidRes.status, 400);
    }

    const readRes = await fetch(`${BASE_URL}/restaurants/${created.data.slug}`, {
      headers: { "x-property-id": propAId.toString() }
    });
    assert.strictEqual(readRes.status, 200);
    assert.strictEqual((await readRes.json()).data.tagline, "Sunset sips and wood-fired skewers");

    // Clean up
    await Restaurant.findByIdAndDelete(createdId);
  });

  it("15. Property Isolation: Restaurant data does not leak between Property A and Property B", async () => {
    // Seed one restaurant in Property B
    const propBRestaurant = await Restaurant.create({
      property: propBId,
      name: "Highland Spice Tea Lounge",
      slug: "highland-spice",
      cuisine: "Ceylon Tea & Pastries",
      location: "Misty Mountain Verandah",
      openingHours: "07:00 – 19:00"
    });

    // Query Property A
    const resA = await fetch(`${BASE_URL}/restaurants`, {
      headers: { "x-property-id": propAId.toString() }
    });
    const bodyA = await resA.json();
    const propASlugs = bodyA.data.map((r) => r.slug);
    assert.ok(!propASlugs.includes("highland-spice"), "Property B restaurant MUST NOT appear in Property A list");

    // Query Property B
    const resB = await fetch(`${BASE_URL}/restaurants`, {
      headers: { "x-property-id": propBId.toString() }
    });
    const bodyB = await resB.json();
    const propBSlugs = bodyB.data.map((r) => r.slug);
    assert.ok(propBSlugs.includes("highland-spice"), "Property B restaurant MUST appear in Property B list");
    assert.ok(!propBSlugs.includes("azure-tide"), "Property A restaurant MUST NOT appear in Property B list");
  });

  it("16. Folio integration: Staff can charge restaurant dining bill to staying hotel guest folio", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });

    // Create a hotel guest dining reservation
    const hotelReservation = await RestaurantReservation.create({
      property: propAId,
      restaurant: azureTide._id,
      guestType: "Hotel Guest",
      hotelReservation: sampleHotelReservationId,
      reservationTotalPrice: 32500,
      roomNumber: "Ocean Suite 301",
      confirmationNumber: `RST-FOLIO-TEST-${Date.now()}`,
      customerName: "Arthur Pendelton",
      email: "arthur.pendelton@example.com",
      phone: "+94 77 987 6543",
      date: "2026-10-18",
      time: "20:00",
      guestCount: 2,
      status: "SEATED"
    });

    // Staff posts dining bill to room/folio
    const chargeRes = await fetch(`${BASE_URL}/restaurants/admin/reservations/${hotelReservation._id}/charge-folio`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${propAStaffToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({
        amount: 32500,
        description: "Dinner at Azure Tide - Lobster & Champagne Tasting"
      })
    });

    assert.strictEqual(chargeRes.status, 200);
    const chargeBody = await chargeRes.json();
    assert.strictEqual(chargeBody.success, true);
    assert.strictEqual(chargeBody.data.reservation.billedToFolio, true);
    assert.strictEqual(chargeBody.data.reservation.reservationTotalPrice, 32500);

    // Verify GuestExpense was created in database
    const expense = await GuestExpense.findOne({
      _id: chargeBody.data.folioExpense._id,
      property: propAId
    });
    assert.ok(expense, "GuestExpense must be created in folio");
    assert.strictEqual(expense.category, "Restaurant");
    assert.strictEqual(expense.amount, 32500);
    assert.strictEqual(expense.paymentStatus, "Added to Bill");
    assert.strictEqual(expense.reservation.toString(), sampleHotelReservationId.toString());
  });

  it("17. Non-staying outside customer cannot charge to room folio", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });

    const outsideReservation = await RestaurantReservation.create({
      property: propAId,
      restaurant: azureTide._id,
      guestType: "Outside Guest",
      confirmationNumber: `RST-OUTSIDE-TEST-${Date.now()}`,
      customerName: "Outside Visitor",
      email: "visitor@example.com",
      phone: "+94 77 444 3333",
      date: "2026-10-19",
      time: "19:00",
      guestCount: 2,
      status: "SEATED"
    });

    const chargeRes = await fetch(`${BASE_URL}/restaurants/admin/reservations/${outsideReservation._id}/charge-folio`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${propAStaffToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({ amount: 15000 })
    });

    assert.strictEqual(chargeRes.status, 400, "Should reject folio charge for outside customer without hotel stay");
  });

  it("18. Customer books restaurant table and views it in /api/restaurants/my-reservations", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });

    // Customer books a table
    const bookRes = await fetch(`${BASE_URL}/restaurants/${azureTide._id}/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${customerToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({
        customerName: "Alice Customer",
        email: "customer@example.com",
        phone: "+94 77 111 2233",
        date: "2026-10-25",
        time: "20:00",
        guestCount: 2,
        seatingPreference: "Window",
        occasion: "Romantic Dinner"
      })
    });

    assert.strictEqual(bookRes.status, 201, "Should successfully book table");
    const bookData = await bookRes.json();
    assert.strictEqual(bookData.success, true);
    assert.ok(bookData.data.confirmationNumber, "Must have confirmation number");
    assert.strictEqual(bookData.data.customerName, "Alice Customer");

    // Fetch customer's reservations
    const myRes = await fetch(`${BASE_URL}/restaurants/my-reservations`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${customerToken}`,
        "x-property-id": propAId.toString()
      }
    });

    assert.strictEqual(myRes.status, 200, "Should successfully get customer reservations");
    const myData = await myRes.json();
    assert.strictEqual(myData.success, true);
    assert.ok(Array.isArray(myData.data), "Should return array of reservations");
    const found = myData.data.find((r) => r.confirmationNumber === bookData.data.confirmationNumber);
    assert.ok(found, "The booked table reservation must be in customer's reservations list");
    assert.strictEqual(found.status, "CONFIRMED");
    assert.strictEqual(found.restaurant.name, azureTide.name);
  });

  it("19. Customer can cancel their table reservation and status updates to CANCELLED", async () => {
    const azureTide = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });

    // Customer books a table to cancel
    const bookRes = await fetch(`${BASE_URL}/restaurants/${azureTide._id}/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${customerToken}`,
        "x-property-id": propAId.toString()
      },
      body: JSON.stringify({
        customerName: "Alice Customer",
        email: "customer@example.com",
        phone: "+94 77 111 2233",
        date: "2026-10-26",
        time: "19:30",
        guestCount: 4,
        seatingPreference: "Ocean Terrace"
      })
    });

    assert.strictEqual(bookRes.status, 201);
    const bookData = await bookRes.json();
    const ref = bookData.data.confirmationNumber;

    // Cancel reservation
    const cancelRes = await fetch(`${BASE_URL}/restaurants/reservations/${ref}/cancel`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({ reason: "Change of travel plans" })
    });

    assert.strictEqual(cancelRes.status, 200, "Should cancel reservation");
    const cancelData = await cancelRes.json();
    assert.strictEqual(cancelData.success, true);
    assert.strictEqual(cancelData.data.status, "CANCELLED");

    // Verify it shows up as CANCELLED in my-reservations
    const myRes = await fetch(`${BASE_URL}/restaurants/my-reservations`, {
      headers: {
        Authorization: `Bearer ${customerToken}`
      }
    });

    const myData = await myRes.json();
    const cancelledEntry = myData.data.find((r) => r.confirmationNumber === ref);
    assert.ok(cancelledEntry, "Cancelled reservation should still be in user's reservation history");
    assert.strictEqual(cancelledEntry.status, "CANCELLED");
  });

  it("allows non-overlapping intervals on one table and rejects overlapping intervals", async () => {
    const restaurant = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const table = await RestaurantTable.findOne({ property: propAId, restaurant: restaurant._id, active: true, capacity: { $gte: 2 }, status: { $in: ["AVAILABLE", "RESERVED"] } });
    assert.ok(table, "fixture table must exist");
    const date = "2027-08-01";
    async function book(time, suffix) {
      return fetch(`${BASE_URL}/restaurants/${restaurant._id}/reservations`, { method: "POST", headers: { "Content-Type": "application/json", "x-property-id": String(propAId) }, body: JSON.stringify({ customerName: `Schedule ${suffix}`, email: `schedule-${suffix}@example.test`, phone: "+94770000000", date, time, guestCount: 2, tableId: String(table._id), durationMinutes: 90 }) });
    }
    assert.equal((await book("10:00", "a")).status, 201);
    assert.equal((await book("11:30", "b")).status, 409, "turnaround buffer makes this overlap");
    assert.equal((await book("11:45", "c")).status, 201, "non-overlapping interval is accepted");
  });


  it("registers an authenticated walk-in as an arrived reservation", async () => {
    const restaurant = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const table = await RestaurantTable.findOne({ property: propAId, restaurant: restaurant._id, active: true, capacity: { $gte: 2 }, status: { $in: ["AVAILABLE", "RESERVED"] } });
    const response = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${restaurant._id}/walk-ins`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) }, body: JSON.stringify({ customerName: "Walk-in Test", email: "walkin-test@example.test", phone: "+94770000001", date: "2027-08-02", time: "18:00", guestCount: 2, tableId: String(table._id), specialRequests: "Near window" }) });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.data.arrivalStatus, "ARRIVED");
    assert.equal(result.data.status, "CONFIRMED");
  });


  it("allows authorized staff to reschedule a future reservation with a new guest count", async () => {
    const restaurant = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const largerTable = await RestaurantTable.findOne({ property: propAId, restaurant: restaurant._id, active: true, capacity: { $gte: 3 }, status: { $in: ["AVAILABLE", "RESERVED"] } });
    assert.ok(largerTable, "a table with enough capacity for the updated guest count must exist");
    const created = await fetch(`${BASE_URL}/restaurants/${restaurant._id}/reservations`, { method: "POST", headers: { "Content-Type": "application/json", "x-property-id": String(propAId) }, body: JSON.stringify({ customerName: "Reschedule Test", email: "reschedule-test@example.test", phone: "+94770000002", date: "2027-08-03", time: "17:00", guestCount: 2 }) });
    assert.equal(created.status, 201);
    const reservation = (await created.json()).data;
    const changed = await fetch(`${BASE_URL}/restaurants/admin/reservations/${reservation._id}/reschedule`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) }, body: JSON.stringify({ date: "2027-08-03", time: "18:00", guestCount: 3, tableId: String(largerTable._id), specialRequests: "Updated request" }) });
    const changedBody = await changed.json();
    assert.equal(changed.status, 200, JSON.stringify(changedBody));
    const result = changedBody.data;
    assert.equal(result.time, "18:00"); assert.equal(result.guestCount, 3); assert.equal(result.specialRequests, "Updated request");
    assert.ok(result.modificationHistory.length > 0);
  });


  it("does not complete or release a seated reservation with an unsettled dining session", async () => {
    const restaurant = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const table = await RestaurantTable.findOne({ property: propAId, restaurant: restaurant._id, active: true, capacity: { $gte: 2 }, status: { $in: ["AVAILABLE", "RESERVED"] } });
    const walkIn = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${restaurant._id}/walk-ins`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) }, body: JSON.stringify({ customerName: "Session Guard", email: "session-guard@example.test", phone: "+94770000003", date: "2027-08-04", time: "18:00", guestCount: 2, tableId: String(table._id) }) });
    assert.equal(walkIn.status, 201);
    const reservation = (await walkIn.json()).data;
    const seated = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/reservations/${reservation._id}/seat`, { method: "PUT", headers: { Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) } });
    assert.equal(seated.status, 200);
    const completed = await fetch(`${BASE_URL}/restaurants/admin/reservations/${reservation._id}/status`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) }, body: JSON.stringify({ status: "COMPLETED" }) });
    assert.equal(completed.status, 409);
    const sessions = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/sessions`, { headers: { Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) } });
    assert.equal(sessions.status, 200);
    const data = await sessions.json();
    assert.ok(data.data.some(session => String(session.reservation) === String(reservation._id) && session.status === "ACTIVE"));
  });

  it("creates KOTs atomically/idempotently and consolidates multi-round session payments and invoice totals", async () => {
    const restaurant = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const table = await RestaurantTable.findOne({ property: propAId, restaurant: restaurant._id, active: true, capacity: { $gte: 2 }, status: { $in: ["AVAILABLE", "RESERVED"] } });
    const menuItem = await RestaurantMenuItem.findOne({ property: propAId, restaurant: restaurant._id, available: true });
    assert.ok(table && menuItem, "restaurant table and menu fixture must exist");
    const walkInResponse = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${restaurant._id}/walk-ins`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) }, body: JSON.stringify({ customerName: "Split Bill Guest", email: "split-session@example.test", phone: "+94770000008", date: "2027-08-05", time: "18:00", guestCount: 2, tableId: String(table._id) }) });
    assert.equal(walkInResponse.status, 201);
    const reservation = (await walkInResponse.json()).data;
    const auth = { Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) };
    const seated = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/reservations/${reservation._id}/seat`, { method: "PUT", headers: auth });
    assert.equal(seated.status, 200);
    const orderPath = `${BASE_URL}/restaurants/admin/operations/${restaurant._id}/reservations/${reservation._id}/order`;
    const firstKey = `integration-order-${reservation._id}-1`;
    const createOrder = () => fetch(orderPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: firstKey, items: [{ menuItem: String(menuItem._id), quantity: 2 }] }) });
    const first = await createOrder(); const firstOrder = (await first.json()).data;
    const replay = await createOrder(); const replayOrder = (await replay.json()).data;
    assert.equal(String(firstOrder._id), String(replayOrder._id));
    assert.equal(await KitchenTicket.countDocuments({ property: propAId, order: firstOrder._id }), 1);
    const conflictingRetry = await fetch(orderPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: firstKey, items: [{ menuItem: String(menuItem._id), quantity: 1 }] }) });
    assert.equal(conflictingRetry.status, 409);
    const editBeforeKitchenAcceptance = await fetch(orderPath, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ items: [{ menuItem: String(menuItem._id), quantity: 2, specialInstructions: "No garnish" }] }) });
    assert.equal(editBeforeKitchenAcceptance.status, 200);
    assert.equal((await KitchenTicket.findOne({ property: propAId, order: firstOrder._id })).lines[0].specialInstructions, "No garnish");
    const second = await fetch(orderPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: `integration-order-${reservation._id}-2`, items: [{ menuItem: String(menuItem._id), quantity: 1 }] }) });
    assert.equal(second.status, 201);
    const secondOrder = (await second.json()).data;
    const diningSession = await DiningSession.findOne({ property: propAId, reservation: reservation._id });
    assert.ok(diningSession);
    const foreignSession = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/sessions/${diningSession._id}`, { headers: { Authorization: `Bearer ${propBStaffToken}`, "x-property-id": String(propBId) } });
    assert.equal(foreignSession.status, 404);
    const markBill = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/sessions/${diningSession._id}`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ action: "status", status: "AWAITING_BILL" }) });
    assert.equal(markBill.status, 200);
    const generated = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/sessions/${diningSession._id}/invoice`, { method: "POST", headers: auth });
    assert.equal(generated.status, 200);
    const invoice = (await generated.json()).data;
    assert.equal(invoice.diningSnapshot.orders.length, 2);
    const generatedAgain = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/sessions/${diningSession._id}/invoice`, { method: "POST", headers: auth });
    assert.equal(String((await generatedAgain.json()).data._id), String(invoice._id));
    const total = firstOrder.total + secondOrder.total;
    const firstPaymentAmount = Number((total / 2).toFixed(2));
    const payPath = `${BASE_URL}/restaurants/admin/operations/${restaurant._id}/sessions/${diningSession._id}/payment`;
    const overpay = await fetch(payPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ method: "CASH", amount: total + 1, idempotencyKey: `integration-session-overpay-${diningSession._id}` }) });
    assert.equal(overpay.status, 409);
    const payment1Response = await fetch(payPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ method: "CASH", amount: firstPaymentAmount, idempotencyKey: `integration-session-payment-${diningSession._id}-1` }) });
    assert.equal(payment1Response.status, 200);
    const payment1 = (await payment1Response.json()).data.payment;
    const paymentReplay = await fetch(payPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ method: "CASH", amount: firstPaymentAmount, idempotencyKey: `integration-session-payment-${diningSession._id}-1` }) });
    assert.equal(paymentReplay.status, 200);
    assert.equal(String((await paymentReplay.json()).data.payment._id), String(payment1._id));
    const conflictingPaymentReplay = await fetch(payPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ method: "CASH", amount: Number((firstPaymentAmount - 0.01).toFixed(2)), idempotencyKey: `integration-session-payment-${diningSession._id}-1` }) });
    assert.equal(conflictingPaymentReplay.status, 409);
    const remaining = Number((total - firstPaymentAmount).toFixed(2));
    const concurrentSettlements = await Promise.all([
      fetch(payPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ method: "CASH", amount: remaining, idempotencyKey: `integration-session-payment-${diningSession._id}-2a` }) }),
      fetch(payPath, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ method: "CASH", amount: remaining, idempotencyKey: `integration-session-payment-${diningSession._id}-2b` }) })
    ]);
    assert.equal(concurrentSettlements.filter(response => response.status === 200).length, 1);
    assert.ok(concurrentSettlements.every(response => [200, 404, 409].includes(response.status)));
    const savedInvoice = await Invoice.findOne({ property: propAId, diningSession: diningSession._id });
    const recordedSessionPayments = await Payment.find({ property: propAId, diningSession: diningSession._id, purpose: "restaurant_order" }).lean();
    assert.equal(savedInvoice.totalPaid, total, JSON.stringify({ invoice: { id: savedInvoice._id, total: savedInvoice.totalAmount, paid: savedInvoice.totalPaid }, orders: [firstOrder.total, secondOrder.total], payments: recordedSessionPayments.map(row => ({ status: row.paymentStatus, amount: row.amount, restaurantOrder: row.restaurantOrder, allocations: row.restaurantOrderAllocations })) }));
    assert.equal(savedInvoice.balanceDue, 0);
    const savedSession = await DiningSession.findById(diningSession._id);
    assert.equal(savedSession.status, "SETTLED");
    assert.equal(await Payment.countDocuments({ property: propAId, diningSession: diningSession._id, purpose: "restaurant_order" }), 2);
    const refundKey = `integration-refund-${payment1._id}`;
    const refundRequest = { amount: 1, reason: "Test partial refund", idempotencyKey: refundKey };
    const financeAuth = { Authorization: "Bearer " + propAFinanceToken, "x-property-id": String(propAId), "Content-Type": "application/json" };
    const refund = await fetch(`${BASE_URL}/payments/${payment1._id}/refund`, { method: "POST", headers: financeAuth, body: JSON.stringify(refundRequest) });
    assert.equal(refund.status, 200);
    const replayRefund = await fetch(`${BASE_URL}/payments/${payment1._id}/refund`, { method: "POST", headers: financeAuth, body: JSON.stringify(refundRequest) });
    assert.equal(replayRefund.status, 200);
    const conflictingRefundReplay = await fetch(`${BASE_URL}/payments/${payment1._id}/refund`, { method: "POST", headers: financeAuth, body: JSON.stringify({ ...refundRequest, amount: 0.5 }) });
    assert.equal(conflictingRefundReplay.status, 409);
    const refundedSession = await DiningSession.findById(diningSession._id);
    assert.equal(refundedSession.status, "AWAITING_PAYMENT");
    const refundedInvoice = await Invoice.findOne({ property: propAId, diningSession: diningSession._id });
    assert.equal(refundedInvoice.balanceDue, 1);
    assert.equal((await Payment.findById(payment1._id)).refundHistory.length, 1);
  });

  it("cancels prepared KOT food through the existing pending waste ledger without another stock deduction", async () => {
    const restaurant = await Restaurant.findOne({ property: propAId, slug: "azure-tide" });
    const table = await RestaurantTable.findOne({ property: propAId, restaurant: restaurant._id, active: true, capacity: { $gte: 2 }, status: { $in: ["AVAILABLE", "RESERVED"] } });
    const menuItem = await RestaurantMenuItem.findOne({ property: propAId, restaurant: restaurant._id, available: true });
    const walkInResponse = await fetch(`${BASE_URL}/restaurants/admin/restaurants/${restaurant._id}/walk-ins`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) }, body: JSON.stringify({ customerName: "Waste Test Guest", email: "waste-kot@example.test", phone: "+94770000009", date: "2027-08-06", time: "18:00", guestCount: 2, tableId: String(table._id) }) });
    const reservation = (await walkInResponse.json()).data;
    const auth = { Authorization: `Bearer ${propAStaffToken}`, "x-property-id": String(propAId) };
    await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/reservations/${reservation._id}/seat`, { method: "PUT", headers: auth });
    const orderResponse = await fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/reservations/${reservation._id}/order`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: `waste-kot-${reservation._id}`, items: [{ menuItem: String(menuItem._id), quantity: 1 }] }) });
    const order = (await orderResponse.json()).data;
    const ticket = await KitchenTicket.findOne({ property: propAId, order: order._id });
    const location = new mongoose.Types.ObjectId();
    const actor = await User.findOne({ property: propAId, role: "staff" });
    await FoodFulfillment.create({ property: propAId, restaurant: restaurant._id, order: order._id, reservation: reservation._id, lineId: order.items[0].lineId, menuItem: menuItem._id, preparedQuantity: 1, recipe: new mongoose.Types.ObjectId(), recipeVersion: 1, totalProductionCost: 12, location, status: "PREPARED", idempotencyKey: `prepared-${order._id}`, preparedBy: actor._id, confirmedBy: actor._id, confirmedAt: new Date() });
    const updateTicket = (status, reason) => fetch(`${BASE_URL}/restaurants/admin/operations/${restaurant._id}/kitchen/${ticket._id}`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ lineId: order.items[0].lineId, status, reason }) });
    assert.equal((await updateTicket("ACCEPTED")).status, 200);
    assert.equal((await updateTicket("PREPARING")).status, 200);
    const cancelled = await updateTicket("CANCELLED", "Guest changed their mind after preparation");
    assert.equal(cancelled.status, 200);
    const cancelledAgain = await updateTicket("CANCELLED", "Guest changed their mind after preparation");
    assert.equal(cancelledAgain.status, 200);
    assert.equal(await RestaurantWaste.countDocuments({ property: propAId, fulfillment: { $in: await FoodFulfillment.find({ order: order._id }).distinct("_id") } }), 1);
    assert.equal((await RestaurantWaste.findOne({ property: propAId, restaurant: restaurant._id, kind: "PREPARED_FOOD" })).status, "PENDING");
    const savedOrder = await RestaurantOrder.findById(order._id);
    assert.equal(savedOrder.total, 0);
    assert.equal(savedOrder.items[0].cancelledQuantity, 1);
  });

});

