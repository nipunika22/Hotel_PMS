import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdminPayments from './AdminPayments';
import { paymentAPI, propertyAPI } from '../services/api';

jest.mock('../services/api', () => ({
  paymentAPI: { getPayments: jest.fn(), getFinancialAnalytics: jest.fn(), processRefund: jest.fn() },
  propertyAPI: { getProperties: jest.fn() }
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'finance' } }) }));
jest.mock('react-toastify', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

let root;
let container;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.resetAllMocks();
  propertyAPI.getProperties.mockResolvedValue({ data: [] });
  paymentAPI.getPayments.mockResolvedValue({ data: {
    payments: [{ _id: 'payment-1', paymentReference: 'DINING-PAY-1', paymentStatus: 'completed', paymentMethod: 'Cash', amount: 2400, currency: 'LKR', createdAt: '2026-12-21T10:00:00.000Z', user: { name: 'Dining Guest', email: 'guest@example.test' } }],
    pagination: { page: 1, limit: 15, total: 1, pages: 1 }
  } });
  paymentAPI.getFinancialAnalytics.mockResolvedValue({ data: { summary: { totalConfirmedRevenue: 2400, netRevenue: 2400, pendingAmount: 0, totalRefundedAmount: 0 } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

test('payment ledger shows one reference and opens an accessible transaction dialog', async () => {
  await act(async () => root.render(<AdminPayments />));
  expect(container.textContent.match(/DINING-PAY-1/g)).toHaveLength(1);

  const view = [...container.querySelectorAll('button')].find(button => button.textContent.includes('View'));
  await act(async () => view.click());

  const dialog = container.querySelector('[role="dialog"][aria-labelledby="payment-detail-title"]');
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain('DINING-PAY-1');
  expect(dialog.querySelector('[aria-label="Close transaction details"]')).not.toBeNull();
});
