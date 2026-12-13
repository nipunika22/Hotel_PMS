import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ReservationForm from './ReservationForm';
import { guestAPI, roomAPI, travelAgentAPI } from '../services/api';

jest.mock('../services/api', () => ({
  reservationAPI: {
    getReservation: jest.fn(),
    createReservation: jest.fn(),
    updateReservation: jest.fn()
  },
  guestAPI: { searchGuests: jest.fn() },
  roomAPI: { getAvailableRooms: jest.fn() },
  travelAgentAPI: { getActiveAgents: jest.fn() }
}));

jest.mock('react-toastify', () => ({
  toast: { error: jest.fn(), info: jest.fn(), success: jest.fn() }
}));

const setInputValue = async (input, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

const click = async (element) => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });
};

describe('ReservationForm', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    guestAPI.searchGuests.mockResolvedValue({ data: [{ _id: 'guest-1', firstName: 'Test', lastName: 'Guest' }] });
    roomAPI.getAvailableRooms.mockResolvedValue({ data: undefined });
    travelAgentAPI.getActiveAgents.mockResolvedValue({ data: undefined });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.clearAllMocks();
  });

  test('handles empty API arrays and numeric input without undefined-length errors or NaN values', async () => {
    await act(async () => {
      root.render(<MemoryRouter><ReservationForm /></MemoryRouter>);
      await Promise.resolve();
    });

    const searchInput = container.querySelector('input[placeholder^="Search by"]');
    await setInputValue(searchInput, 'Test');
    await click(container.querySelector('[aria-label="Search guests"]'));
    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent.trim() === 'Select'));
    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('Next: Dates & Room Type')));

    const roomCountInput = container.querySelector('input[type="number"]');
    await setInputValue(roomCountInput, '');
    expect(roomCountInput.value).toBe('');

    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('Check Availability')));
    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('Next: Final Details')));

    const rateInput = Array.from(container.querySelectorAll('input[type="number"]'))
      .find(input => input.getAttribute('min') === '0.01');
    await setInputValue(rateInput, '');
    expect(rateInput.value).toBe('');
    expect(Array.from(container.querySelectorAll('input[type="number"]'))
      .every(input => input.value === '' || Number.isFinite(Number(input.value)))).toBe(true);
    expect(container.textContent).toContain('Total Amount:');
  });
});
