import { bookingSourceLabel, normalizeBookingSource } from './bookingSource';

test.each([
  ['Direct Booking', 'direct', 'Direct Booking'],
  ['Hotel Website', 'website', 'Website'],
  ['Walk-in', 'walk_in', 'Walk-in'],
  ['Travel Agent', 'travel_agent', 'Travel Agent'],
  ['Other', 'other', 'Other']
])('normalizes and labels legacy booking source %s', (source, normalized, label) => {
  expect(normalizeBookingSource(source)).toBe(normalized);
  expect(bookingSourceLabel(normalized)).toBe(label);
});
