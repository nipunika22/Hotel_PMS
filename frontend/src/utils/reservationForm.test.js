import { calculateReservationTotals, toFiniteNumber } from './reservationForm';

describe('reservation form numeric handling', () => {
  test('treats blank and invalid input as invalid instead of producing NaN', () => {
    expect(toFiniteNumber('')).toBeNull();
    expect(toFiniteNumber('not-a-number')).toBeNull();
    expect(toFiniteNumber('125.50')).toBe(125.5);
  });

  test('calculates totals from valid amounts and does not render invalid totals', () => {
    const dates = {
      checkInDate: new Date('2026-12-20T00:00:00.000Z'),
      checkOutDate: new Date('2026-12-22T00:00:00.000Z')
    };
    expect(calculateReservationTotals({
      ...dates,
      ratePerNight: '100',
      numberOfRooms: '1',
      taxAmount: '50',
      discountAmount: '20',
      advancePayment: '40'
    })).toEqual({
      nights: 2,
      roomCharges: 200,
      total: 230,
      balanceDue: 190
    });

    expect(calculateReservationTotals({
      ...dates,
      ratePerNight: '',
      numberOfRooms: '1',
      taxAmount: 0,
      discountAmount: 0,
      advancePayment: 0
    })).toEqual({
      nights: 2,
      roomCharges: null,
      total: null,
      balanceDue: null
    });
  });
});
