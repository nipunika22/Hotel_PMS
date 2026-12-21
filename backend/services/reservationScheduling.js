function wallClockToUtc(date, time, timezone = "UTC") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !/^\d{2}:\d{2}$/.test(String(time))) return null;
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59) return null;
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const represented = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute));
    guess += target - represented;
  }
  return guess;
}

function reservationInterval(row, policy = {}) {
  const start = row.startsAt ? new Date(row.startsAt).getTime() : wallClockToUtc(row.date, row.time, row.schedulingTimezone || policy.timezone || "UTC");
  if (!Number.isFinite(start)) return null;
  const duration = Number(row.durationMinutes || policy.durationMinutes || 90);
  const buffer = Number(row.turnaroundMinutes ?? policy.turnaroundMinutes ?? 15);
  return { start, end: start + duration * 60000, buffer: buffer * 60000 };
}

function intervalsOverlap(aRow, bRow, policy = {}) {
  if (["CANCELLED", "NO_SHOW", "COMPLETED"].includes(aRow.status) || ["CANCELLED", "NO_SHOW", "COMPLETED"].includes(bRow.status)) return false;
  const a = reservationInterval(aRow, policy); const b = reservationInterval(bRow, policy);
  if (!a || !b) return false;
  return a.start < b.end + b.buffer && b.start < a.end + a.buffer;
}

module.exports = { wallClockToUtc, reservationInterval, intervalsOverlap };
