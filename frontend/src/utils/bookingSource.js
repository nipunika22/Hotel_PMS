const SOURCE_ALIASES = {
  direct: 'direct',
  'direct booking': 'direct',
  website: 'website',
  'hotel website': 'website',
  'walk-in': 'walk_in',
  'walk in': 'walk_in',
  walk_in: 'walk_in',
  'travel agent': 'travel_agent',
  travel_agent: 'travel_agent',
  other: 'other'
};

const SOURCE_LABELS = {
  direct: 'Direct Booking',
  website: 'Website',
  walk_in: 'Walk-in',
  travel_agent: 'Travel Agent',
  other: 'Other'
};

export function normalizeBookingSource(value) {
  if (typeof value !== 'string') return '';
  return SOURCE_ALIASES[value.trim().toLowerCase()] || value;
}

export function bookingSourceLabel(value) {
  const normalized = normalizeBookingSource(value);
  return SOURCE_LABELS[normalized] || normalized;
}
