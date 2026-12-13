import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ReservationDetails from './ReservationDetails';
import { invoiceAPI, paymentAPI, reservationAPI, guestExpenseAPI } from '../services/api';

jest.mock('../services/api', () => ({
  reservationAPI: { getReservation: jest.fn(), getPayments: jest.fn() },
  guestExpenseAPI: { getExpensesByReservation: jest.fn() },
  invoiceAPI: { getInvoicesByReservation: jest.fn() },
  paymentAPI: { recordPayment: jest.fn() }
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' } })
}));

jest.mock('react-toastify', () => ({
  toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() }
}));

const reservation = {
  _id: 'reservation-1',
  reservationNumber: 'R-100',
  status: 'Confirmed',
  paymentMethod: 'Cash',
  totalAmount: 2000,
  advancePayment: 0,
  checkInDate: '2026-05-01T00:00:00.000Z',
  checkOutDate: '2026-05-03T00:00:00.000Z',
  numberOfNights: 2,
  numberOfAdults: 1,
  numberOfChildren: 0,
  roomType: 'Standard',
  guest: { firstName: 'Test', lastName: 'Guest' }
};

const payment = {
  _id: 'payment-1',
  amount: 500,
  paymentStatus: 'completed',
  paymentMethod: 'Cash',
  paymentDate: '2026-04-20T10:00:00.000Z',
  auditLog: [{ performedBy: { name: 'Front Desk' } }]
};

describe('ReservationDetails payment recording', () => {
  let container;
  let root;
  let paid;

  const renderPage = async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/reservations/reservation-1']}>
          <Routes>
            <Route path="/reservations/:id" element={<ReservationDetails />} />
          </Routes>
        </MemoryRouter>
      );
    });
  };

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    paid = 500;
    reservationAPI.getReservation.mockResolvedValue({ data: reservation });
    reservationAPI.getPayments.mockImplementation(() => Promise.resolve({
      data: paid > 500 ? [payment, { ...payment, _id: 'payment-2', amount: paid - 500 }] : [payment]
    }));
    guestExpenseAPI.getExpensesByReservation.mockResolvedValue({ data: { expenses: [] } });
    invoiceAPI.getInvoicesByReservation.mockImplementation(() => Promise.resolve({
      data: [{ _id: 'invoice-1', totalAmount: 2000, totalPaid: paid, paymentStatus: paid === 2000 ? 'Paid' : 'Partially Paid', payments: [] }]
    }));
    paymentAPI.recordPayment.mockImplementation(async ({ amount }) => {
      paid += amount;
      return { data: { success: true } };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete global.IS_REACT_ACT_ENVIRONMENT;
    jest.clearAllMocks();
  });

  test('records a partial payment and refreshes the summary and payment history', async () => {
    await renderPage();
    expect(container.textContent).toContain('LKR 1,500.00');
    expect(container.textContent).toContain('Front Desk');

    await act(async () => {
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent.includes('Record Payment'))
        .click();
    });
    expect(container.textContent).toContain('Reservation ID');
    expect(container.textContent).toContain('reservation-1');
    expect(container.textContent).toContain('Previously Paid');

    const amountInput = container.querySelector('input[type="number"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(amountInput, '300');
      amountInput.dispatchEvent(new Event('input', { bubbles: true }));
      amountInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(paymentAPI.recordPayment).toHaveBeenCalledWith(expect.objectContaining({
      reservationId: 'reservation-1',
      amount: 300,
      paymentMethod: 'Cash'
    }));
    expect(container.textContent).toContain('LKR 800.00');
    expect(container.textContent).toContain('LKR 1,200.00');
  });

  test('shows fully paid status and does not offer payment recording when settled', async () => {
    paid = 2000;
    await renderPage();

    expect(container.textContent).toContain('Fully Paid');
    expect([...container.querySelectorAll('button')].some((button) => button.textContent.includes('Record Payment'))).toBe(false);
  });
});
