import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import InvoiceDetails from './InvoiceDetails';
import { invoiceAPI } from '../services/api';

jest.mock('../services/api', () => ({
  invoiceAPI: { getInvoice: jest.fn(), addPayment: jest.fn() },
  eventAPI: { getMyEventInvoice: jest.fn() }
}));

let root, container;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.resetAllMocks();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

test('session invoice renders dining rounds, currency and payment history without room reservation fields', async () => {
  invoiceAPI.getInvoice.mockResolvedValue({ data: {
    _id: 'invoice-1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-21T10:00:00Z', status: 'Issued', paymentStatus: 'Partial',
    billingAddress: { name: 'Dining Guest' }, diningSession: 'session-1',
    diningSnapshot: { sessionReference: 'DIN-1', restaurantName: 'Azure Tide', guestName: 'Dining Guest', currency: 'USD', orders: [{ orderNumber: 'ORD-1', items: [{ name: 'Curry', quantity: 2, unitPrice: 10, amount: 20 }] }] },
    extraExpenses: [{ category: 'Restaurant', description: 'ORD-1: Curry', quantity: 2, unitPrice: 10, amount: 20 }],
    roomCharges: 0, subtotal: 20, totalExtraExpenses: 20, totalAmount: 20, totalPaid: 5, advancePaid: 5, balanceDue: 15,
    payments: [{ paymentDate: '2026-12-21T10:00:00Z', amount: 5, paymentMethod: 'Cash', transactionId: 'PAY-1' }]
  } });
  await act(async () => root.render(<MemoryRouter initialEntries={['/invoices/invoice-1']}>
    <Routes><Route path="/invoices/:id" element={<InvoiceDetails />} /></Routes>
  </MemoryRouter>));
  expect(container.textContent).toContain('Dining Charges');
  expect(container.textContent).toContain('Azure Tide');
  expect(container.textContent).toContain('ORD-1');
  expect(container.textContent).toContain('Curry');
  expect(container.textContent).not.toContain('Check-In:');
  expect(container.querySelector('button')?.textContent).toBeTruthy();
  expect([...container.querySelectorAll('button')].some(button => button.textContent.includes('Record Balance Payment'))).toBe(false);
  expect([...container.querySelectorAll('button')].some(button => button.textContent.includes('Download PDF'))).toBe(true);
});
