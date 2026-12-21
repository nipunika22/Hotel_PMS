// Non-destructive schedule reconciliation. Dry-run is the default; use --apply
// only against an explicitly selected non-production database after review.
const mongoose = require("mongoose");
const Reservation = require("../models/RestaurantReservation");
const Restaurant = require("../models/Restaurant");
const { wallClockToUtc } = require("../services/reservationScheduling");

async function main() {
  const apply = process.argv.includes("--apply");
  if (!process.env.MONGODB_URI || (apply && !["development", "test"].includes(String(process.env.NODE_ENV).toLowerCase()))) throw new Error("Set an isolated MONGODB_URI; --apply requires NODE_ENV=development or test");
  if (apply && !/mongodb(?:\+srv)?:\/\/(?:[^/@]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(process.env.MONGODB_URI)) throw new Error("Applying this migration requires an explicitly isolated local MongoDB URI");
  // A dry run must not create any schema indexes as a side effect of connect.
  mongoose.set("autoIndex", false);
  await mongoose.connect(process.env.MONGODB_URI);
  const cursor = Reservation.find({ $or: [{ startsAt: { $exists: false } }, { endsAt: { $exists: false } }] }).cursor();
  let scanned = 0; let ambiguous = 0; let updated = 0;
  for await (const row of cursor) {
    scanned += 1;
    const restaurant = await Restaurant.findOne({ _id: row.restaurant, property: row.property }).select("reservationDurationMinutes reservationTurnaroundMinutes").lean();
    const timezone = row.schedulingTimezone || "Asia/Colombo";
    const start = wallClockToUtc(row.date, row.time, timezone);
    if (!restaurant || !Number.isFinite(start)) { ambiguous += 1; continue; }
    if (apply) {
      row.durationMinutes ||= restaurant.reservationDurationMinutes || 90;
      row.turnaroundMinutes ??= restaurant.reservationTurnaroundMinutes ?? 15;
      row.startsAt = new Date(start);
      row.endsAt = new Date(start + row.durationMinutes * 60000);
      row.schedulingTimezone = timezone;
      await row.save(); updated += 1;
    }
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", scanned, ambiguous, updated }));
  await mongoose.disconnect();
}
main().catch(async error => { console.error(error.message); await mongoose.disconnect().catch(() => {}); process.exitCode = 1; });
