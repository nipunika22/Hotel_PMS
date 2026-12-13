export function toFiniteNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function calculateReservationTotals({
  checkInDate,
  checkOutDate,
  ratePerNight,
  numberOfRooms,
  taxAmount,
  discountAmount,
  advancePayment
}) {
  const checkIn = checkInDate === null || checkInDate === undefined || checkInDate === ''
    ? NaN
    : new Date(checkInDate).getTime();
  const checkOut = checkOutDate === null || checkOutDate === undefined || checkOutDate === ''
    ? NaN
    : new Date(checkOutDate).getTime();
  const nights = Number.isFinite(checkIn) && Number.isFinite(checkOut) && checkOut > checkIn
    ? Math.ceil((checkOut - checkIn) / (1000 * 60 * 60 * 24))
    : 0;

  const rate = toFiniteNumber(ratePerNight);
  const rooms = toFiniteNumber(numberOfRooms);
  const tax = taxAmount === '' || taxAmount === null || taxAmount === undefined
    ? 0
    : toFiniteNumber(taxAmount);
  const discount = discountAmount === '' || discountAmount === null || discountAmount === undefined
    ? 0
    : toFiniteNumber(discountAmount);
  const advance = advancePayment === '' || advancePayment === null || advancePayment === undefined
    ? 0
    : toFiniteNumber(advancePayment);

  if (nights < 1 || rate === null || rooms === null || tax === null || discount === null || advance === null) {
    return { nights, roomCharges: null, total: null, balanceDue: null };
  }

  const roomCharges = rate * nights * rooms;
  const total = roomCharges + tax - discount;
  if (!Number.isFinite(roomCharges) || !Number.isFinite(total)) {
    return { nights, roomCharges: null, total: null, balanceDue: null };
  }

  const balanceDue = total - advance;
  return {
    nights,
    roomCharges,
    total,
    balanceDue: Number.isFinite(balanceDue) ? balanceDue : null
  };
}
