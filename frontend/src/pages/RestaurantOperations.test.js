import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RestaurantOperations, { RestaurantSelection, operationErrorText, salesRange } from './RestaurantOperations';
import { restaurantOperationsAPI as operations } from '../services/api';

jest.mock('../services/api', () => ({
  restaurantOperationsAPI: {
    getRestaurants: jest.fn(), getReservations: jest.fn(), arrive: jest.fn(), seat: jest.fn(), complete: jest.fn(), createWalkIn: jest.fn(), rescheduleReservation: jest.fn(),
    getMenu: jest.fn(), saveOrder: jest.fn(), getBill: jest.fn(), pay: jest.fn(), getSales: jest.fn(),
    getSessions: jest.fn(), getStaff: jest.fn(), updateSession: jest.fn(), paySession: jest.fn(), generateSessionInvoice: jest.fn(),
    getKitchenQueue: jest.fn(), updateKitchenTicket: jest.fn(), getTables: jest.fn()
  },
  paymentAPI: { verifyPaymentStatus: jest.fn() }
}));

const reply = data => Promise.resolve({ data: { data } });
const today = '2026-11-26';
const venue = { _id: 'venue-1', name: 'Test venue', restaurantType: 'Bistro', totalOrders: 2 };
const row = {
  _id: 'reservation-1', confirmationNumber: 'DINE-1', customerName: 'Example guest',
  email: 'fixture@example.test', phone: '0770000000', status: 'CONFIRMED', arrivalStatus: 'EXPECTED',
  date: today, time: '18:00', guestCount: 2, paymentStatus: 'Unpaid'
};
let container, root;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.resetAllMocks();
  operations.getTables.mockImplementation(() => reply([]));
  operations.getSessions.mockImplementation(() => reply([]));
  operations.getStaff.mockImplementation(() => reply([]));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

const button = label => [...container.querySelectorAll('button')].find(element => element.textContent === label);
const click = element => act(async () => element.click());

test('operation failures identify server status and network errors instead of hiding them behind a generic alert', () => {
  expect(operationErrorText({ response: { data: { error: 'Table is unavailable' }, status: 409 } })).toBe('Table is unavailable');
  expect(operationErrorText({ response: { data: { error: 'Restaurant operation failed' }, status: 500 } })).toBe('Restaurant operation failed (HTTP 500).');
  expect(operationErrorText({ response: { data: { error: 'Failed to create reservation' }, status: 500 } })).toBe('Failed to create reservation (HTTP 500).');
  expect(operationErrorText({ request: {}, message: 'Network Error' })).toContain('Could not reach the restaurant service');
});

async function render(initialPath, children) {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[initialPath]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      {children}
    </MemoryRouter>
  ));
}

test('venue cards navigate with the selected restaurant and load its scoped reservations', async () => {
  operations.getRestaurants.mockImplementation(() => reply([venue]));
  operations.getReservations.mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [row] }));
  await render('/admin/restaurants/dashboard', <Routes>
    <Route path="/admin/restaurants/dashboard" element={<RestaurantSelection />} />
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  expect(container.textContent).toContain('Total orders');
  await click(container.querySelector('a.restaurant-venue-card'));
  expect(operations.getReservations).toHaveBeenCalledWith('venue-1', expect.objectContaining({ period: 'today' }));
  expect(container.textContent).toContain('DINE-1');
  const filter = container.querySelector('select[name="period"]');
  await act(async () => {
    filter.value = 'upcoming';
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(operations.getReservations).toHaveBeenLastCalledWith('venue-1', expect.objectContaining({ period: 'upcoming' }));
});

test('arrival requires an explicit seating action before the order editor is available', async () => {
  operations.getReservations
    .mockImplementationOnce(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [row] }))
    .mockImplementationOnce(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [
      { ...row, arrivalStatus: 'ARRIVED' }
    ] }))
    .mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [
      { ...row, status: 'SEATED', arrivalStatus: 'ARRIVED', seatedAt: '2026-11-26T10:00:00Z', seatedBy: { name: 'Staff' } }
    ] }));
  operations.arrive.mockImplementation(() => reply({ ...row, arrivalStatus: 'ARRIVED' }));
  operations.seat.mockImplementation(() => reply({ ...row, status: 'SEATED', arrivalStatus: 'ARRIVED' }));
  operations.getMenu.mockImplementation(() => reply([{ _id: 'item-1', name: 'Rice', price: 400, currency: 'LKR' }]));
  operations.saveOrder.mockImplementation(() => reply({ _id: 'order-1' }));
  operations.getBill.mockImplementation(() => reply({
    order: { orderNumber: 'ORD-1', currency: 'LKR', total: 400, subtotal: 400, items: [] },
    restaurant: venue, property: {}, payment: null
  }));
  await render('/admin/restaurants/operations/venue-1', <Routes>
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  expect(button('Create order')).toBeUndefined();
  await click(button('Mark as arrived'));
  expect(operations.arrive).toHaveBeenCalledWith('venue-1', 'reservation-1');
  expect(container.textContent).toContain('ARRIVED');
  expect(button('Create order')).toBeUndefined();
  await click(button('Seat Guest'));
  expect(operations.seat).toHaveBeenCalledWith('venue-1', 'reservation-1');
  await click(button('Create order'));
  const menu = [...container.querySelectorAll('select')].find(element => element.textContent.includes('Select an item'));
  await act(async () => {
    menu.value = 'item-1';
    menu.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(button('Add item'));
  await click(button('Save order'));
  expect(operations.saveOrder).toHaveBeenCalledWith('venue-1', 'reservation-1', [{ menuItem: 'item-1', quantity: 1, specialInstructions: '' }], false, expect.stringMatching(/^order-reservation-1-/));
  expect(container.textContent).toContain('Bill ORD-1');
});

test('walk-in form calls the registered operations API method with guest and table details', async () => {
  operations.getReservations.mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [] }));
  operations.getTables.mockImplementation(() => reply([{ _id: 'table-1', tableNumber: 'T1', capacity: 4, location: 'Indoor', status: 'AVAILABLE', active: true }]));
  operations.createWalkIn.mockImplementation(() => reply({ _id: 'walk-in-1' }));
  await render('/admin/restaurants/operations/venue-1', <Routes>
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  await click(button('New walk-in'));
  const setInput = async (name, value) => act(async () => {
    const input = container.querySelector(`[name="${name}"]`);
    const prototype = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  await setInput('customerName', 'Walk-in Test');
  await setInput('email', 'walkin@example.test');
  await setInput('phone', '0770000000');
  await setInput('tableId', 'table-1');
  await click(button('Register and mark arrived'));
  expect(operations.createWalkIn).toHaveBeenCalledWith('venue-1', expect.objectContaining({
    customerName: 'Walk-in Test', email: 'walkin@example.test', phone: '0770000000', guestCount: 2, tableId: 'table-1'
  }));
});

test('reservation update form calls the registered reschedule API method', async () => {
  operations.getReservations.mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [row] }));
  operations.getTables.mockImplementation(() => reply([]));
  operations.rescheduleReservation.mockImplementation(() => reply({ ...row, time: '19:00' }));
  await render('/admin/restaurants/operations/venue-1', <Routes>
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  await click(button('Details'));
  const time = container.querySelector('input[name="time"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(time, '19:00');
    time.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('Save reservation changes'));
  expect(operations.rescheduleReservation).toHaveBeenCalledWith('reservation-1', expect.objectContaining({
    date: today, time: '19:00', guestCount: 2, tableId: null
  }));
});

test('unsettled completion conflict opens Active sessions and exposes settlement details', async () => {
  operations.getReservations.mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [
    { ...row, status: 'SEATED', arrivalStatus: 'ARRIVED' }
  ] }));
  operations.getSessions.mockImplementation(() => reply([{
    _id: 'session-1', sessionReference: 'DIN-1', status: 'ACTIVE', guestName: row.customerName, guestCount: 2,
    startedAt: today, table: { tableNumber: 'T1' }, orders: 1,
    billByCurrency: { LKR: { total: 1000, amountPaid: 0, balanceDue: 1000 } }, paymentHistory: []
  }]));
  operations.complete.mockImplementation(() => Promise.reject({
    response: { status: 409, data: { error: 'Settle the dining session before completing the reservation or releasing its table' } }
  }));
  await render('/admin/restaurants/operations/venue-1', <Routes>
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  await click(button('Complete dining'));
  expect(operations.complete).toHaveBeenCalledWith('reservation-1');
  expect(container.textContent).toContain('Open the matching active session below to settle and close it.');
  expect(container.textContent).toContain('DIN-1');
  expect(container.textContent).toContain('Outstanding LKR');
});

test('sales presets use the property reporting date across month boundaries', () => {
  expect(salesRange('yesterday', '2026-11-01')).toEqual({ from: '2026-10-31', to: '2026-10-31' });
  expect(salesRange('week', '2026-11-01')).toEqual({ from: '2026-10-26', to: '2026-11-01' });
  expect(salesRange('month', today)).toEqual({ from: '2026-11-01', to: today });
});


test('terminal PayHere failure enables a fresh retry while reconciliation blocks it', async () => {
  const order = { _id: 'order-1', orderNumber: 'ORD-1', currency: 'LKR', total: 400, subtotal: 400, settlementStarted: true, items: [] };
  operations.getReservations.mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [
    { ...row, arrivalStatus: 'ARRIVED', order }
  ] }));
  operations.getBill
    .mockImplementationOnce(() => reply({
      order, restaurant: venue, property: {}, canRecoverPayment: true,
      payment: { paymentStatus: 'failed', paymentMethod: 'PayHere' }
    }))
    .mockImplementation(() => reply({
      order: { ...order, paymentReconciliationRequired: true },
      restaurant: venue, property: {}, canRecoverPayment: false,
      payment: { paymentStatus: 'pending', paymentMethod: 'PayHere' }
    }));
  operations.pay.mockImplementation(() => reply({}));
  await render('/admin/restaurants/operations/venue-1', <Routes>
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  await click(button('View bill'));
  const methods = container.querySelector('.restaurant-bill select');
  await act(async () => {
    methods.value = 'PAYHERE';
    methods.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(button('Retry PayHere'));
  expect(operations.pay).toHaveBeenCalledWith('venue-1', 'order-1', expect.objectContaining({ method: 'PAYHERE' }));
  expect(container.textContent).toContain('Payment reconciliation required');
  expect(button('Prepare PayHere checkout')).toBeUndefined();
});

test('active session panel uses property staff choices and submits a consolidated partial payment', async () => {
  operations.getReservations.mockImplementation(() => reply({ restaurant: venue, today, currency: 'LKR', reservations: [] }));
  operations.getSessions.mockImplementation(() => reply([{
    _id: 'session-1', sessionReference: 'DIN-1', status: 'AWAITING_BILL', guestName: 'Dining guest', guestCount: 3,
    guestType: 'Outside Guest', startedAt: today, table: { tableNumber: 'T2' }, waiter: null, orders: 2,
    billByCurrency: { LKR: { total: 1800, amountPaid: 300, balanceDue: 1500 } }, paymentHistory: []
  }]));
  operations.getStaff.mockImplementation(() => reply([{ _id: 'staff-1', name: 'Waiter One', role: 'staff' }]));
  operations.paySession.mockImplementation(() => reply({ payment: { paymentStatus: 'completed' } }));
  await render('/admin/restaurants/operations/venue-1', <Routes>
    <Route path="/admin/restaurants/operations/:restaurantId" element={<RestaurantOperations />} />
  </Routes>);
  await click(button('Active sessions'));
  expect(container.textContent).toContain('Outstanding LKR');
  expect(container.textContent).toContain('1,500.00');
  const waiter = [...container.querySelectorAll('select')].find(select => select.textContent.includes('Waiter One'));
  await act(async () => { waiter.value = 'staff-1'; waiter.dispatchEvent(new Event('change', { bubbles: true })); });
  await click(button('Assign waiter'));
  expect(operations.updateSession).toHaveBeenCalledWith('venue-1', 'session-1', { action: 'waiter', waiterId: 'staff-1' });
  await click(button('Record payment'));
  expect(operations.paySession).toHaveBeenCalledWith('venue-1', 'session-1', expect.objectContaining({ method: 'CASH', amount: 1500, idempotencyKey: expect.stringMatching(/^session-pay-session-1-/) }));
});
