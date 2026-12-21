const DEPARTMENTS = Object.freeze(["rooms", "reservations", "dining", "events"]);
const PERMISSIONS = Object.freeze([
  ...DEPARTMENTS,
  "offers.dining",
  "dining.costs"
]);

const DEPARTMENT_LABELS = Object.freeze({
  rooms: "Rooms",
  reservations: "Reservations",
  dining: "Dining",
  "dining.costs": "Restaurant cost management",
  events: "Events and Banquets"
});

module.exports = { DEPARTMENTS, PERMISSIONS, DEPARTMENT_LABELS };
