import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import RestaurantCostManagement from './RestaurantCostManagement';
import { restaurantAPI, restaurantCostAPI } from '../services/api';

jest.mock('../services/api', () => ({
  restaurantAPI: { getAdminRestaurants: jest.fn(), getAdminMenuItems: jest.fn() },
  restaurantCostAPI: {
    dashboard: jest.fn(), reconciliation: jest.fn(), ingredients: jest.fn(), locations: jest.fn(),
    balances: jest.fn(), movements: jest.fn(), suppliers: jest.fn(), purchaseOrders: jest.fn(),
    receipts: jest.fn(), recipes: jest.fn(), waste: jest.fn(), adjustments: jest.fn(),
    transfers: jest.fn(), budgets: jest.fn(), operatingExpenses: jest.fn()
  }
}));

const emptyReply = { data: { data: [] } };
const dashboardReply = { data: { data: { currency: 'LKR', recognizedSales: 1500 } } };
let container;
let root;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  Object.values(restaurantCostAPI).forEach((method) => method.mockResolvedValue(emptyReply));
  restaurantCostAPI.dashboard.mockResolvedValue(dashboardReply);
  restaurantAPI.getAdminRestaurants.mockResolvedValue(emptyReply);
  restaurantAPI.getAdminMenuItems.mockResolvedValue(emptyReply);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

async function renderPage() {
  await act(async () => root.render(<MemoryRouter><RestaurantCostManagement /></MemoryRouter>));
}

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

test('Refresh Report reloads using the selected date filters and blocks duplicate requests while loading', async () => {
  await renderPage();
  const startDate = container.querySelector('[aria-label="Report start date"]');
  const endDate = container.querySelector('[aria-label="Report end date"]');
  await act(async () => {
    Simulate.change(startDate, { target: { value: '2026-12-02' } });
    Simulate.change(endDate, { target: { value: '2026-12-18' } });
  });
  await flush();
  expect(startDate.value).toBe('2026-12-02');
  expect(endDate.value).toBe('2026-12-18');
  expect(restaurantCostAPI.dashboard).toHaveBeenLastCalledWith({ startDate: '2026-12-02', endDate: '2026-12-18' });

  let finishRefresh;
  restaurantCostAPI.dashboard.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
  const button = container.querySelector('.restaurant-cost-report-toolbar .restaurant-cost-refresh');
  const callsBeforeRefresh = restaurantCostAPI.dashboard.mock.calls.length;
  await act(async () => {
    button.click();
    button.click();
    await Promise.resolve();
  });

  expect(button.disabled).toBe(true);
  expect(button.textContent).toContain('Refreshing...');
  expect(button.querySelector('.restaurant-cost-refresh-icon').classList.contains('is-spinning')).toBe(true);
  expect(restaurantCostAPI.dashboard).toHaveBeenCalledTimes(callsBeforeRefresh + 1);
  expect(restaurantCostAPI.dashboard).toHaveBeenLastCalledWith({ startDate: '2026-12-02', endDate: '2026-12-18' });

  await act(async () => {
    finishRefresh(dashboardReply);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(button.disabled).toBe(false);
  expect(button.textContent).toContain('Refresh Report');
  expect(container.querySelector('[aria-label="Report start date"]').value).toBe('2026-12-02');
  expect(container.querySelector('[aria-label="Report end date"]').value).toBe('2026-12-18');
});

test('Refresh Report shows API failures through the existing alert and restores the button', async () => {
  await renderPage();
  restaurantCostAPI.dashboard.mockRejectedValueOnce(new Error('Report refresh unavailable'));
  const button = container.querySelector('.restaurant-cost-report-toolbar .restaurant-cost-refresh');

  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(container.querySelector('[role="alert"]').textContent).toContain('Report refresh unavailable');
  expect(button.disabled).toBe(false);
  expect(button.textContent).toContain('Refresh Report');
});
