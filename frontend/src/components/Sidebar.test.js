import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', name: 'Dining Manager' }, logout: jest.fn() })
}));

function NavigationHarness() {
  const navigate = useNavigate();
  const location = useLocation();
  return <>
    <Sidebar isOpen onClose={() => {}} />
    <output data-testid="pathname">{location.pathname}{location.search}{location.hash}</output>
    <button type="button" onClick={() => navigate('/admin-dashboard')}>Go to admin dashboard</button>
    <button type="button" onClick={() => navigate('/admin/restaurants/dashboard')}>Go to restaurant dashboard</button>
    <button type="button" onClick={() => navigate('/admin/restaurants/operations/restaurant-1')}>Go to restaurant operations</button>
    <button type="button" onClick={() => navigate('/admin/restaurants/cost-management?period=month#report')}>Go to cost report with query</button>
    <button type="button" onClick={() => navigate('/admin/events/dashboard')}>Go to event dashboard</button>
    <button type="button" onClick={() => navigate('/admin/events')}>Go to events</button>
    <button type="button" onClick={() => navigate('/reservations/booking-1/edit')}>Go to nested reservation</button>
    <button type="button" onClick={() => navigate('/travel-agents/commissions')}>Go to partner commissions</button>
    <button type="button" onClick={() => navigate('/travel-agents/agent-1/edit')}>Go to travel agent edit</button>
    <button type="button" onClick={() => navigate(-1)}>Back</button>
    <button type="button" onClick={() => navigate(1)}>Forward</button>
  </>;
}

let container;
let root;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

async function renderAt(path) {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><NavigationHarness /></MemoryRouter>));
}

function activeLabels() {
  return [...container.querySelectorAll('.sidebar-link.active')].map((link) => link.textContent.trim());
}

async function click(label) {
  await act(async () => container.querySelectorAll('button').forEach((button) => {
    if (button.textContent.trim() === label) button.click();
  }));
}

test('cost management is exclusive from the broad restaurants link and follows browser-style history', async () => {
  await renderAt('/admin/restaurants/cost-management');
  expect(activeLabels()).toEqual(['Restaurant Cost Management']);

  await click('Go to admin dashboard');
  expect(activeLabels()).toEqual(['Operations Dashboard']);

  await click('Back');
  expect(activeLabels()).toEqual(['Restaurant Cost Management']);
  await click('Forward');
  expect(activeLabels()).toEqual(['Operations Dashboard']);

  await click('Go to cost report with query');
  expect(container.querySelector('[data-testid="pathname"]').textContent).toBe('/admin/restaurants/cost-management?period=month#report');
  expect(activeLabels()).toEqual(['Restaurant Cost Management']);
});

test('nested operational destinations select their parent and never leave cost management active', async () => {
  await renderAt('/admin/restaurants/cost-management');
  await click('Go to restaurant operations');
  expect(activeLabels()).toEqual(['Restaurants & Dining']);

  await click('Go to nested reservation');
  expect(activeLabels()).toEqual(['Reservations']);
});

test('restaurant dashboard sibling does not inherit the cost-management highlight', async () => {
  await renderAt('/admin/restaurants/cost-management');
  await click('Go to restaurant dashboard');
  expect(activeLabels()).toEqual(['Restaurant Dashboard']);
});

test('partner commissions remains available and distinct from travel partner detail routes', async () => {
  await renderAt('/travel-agents/commissions');
  expect(activeLabels()).toEqual(['Partner Commissions']);

  await click('Go to travel agent edit');
  expect(activeLabels()).toEqual(['Travel Partners']);

  await click('Go to partner commissions');
  expect(activeLabels()).toEqual(['Partner Commissions']);
});

test('event dashboard and events pages have exclusive active navigation items', async () => {
  await renderAt('/admin/events/dashboard');
  expect(activeLabels()).toEqual(['Event Dashboard']);

  await click('Go to events');
  expect(activeLabels()).toEqual(['Events, Halls & Enquiries']);

  await click('Go to event dashboard');
  expect(activeLabels()).toEqual(['Event Dashboard']);
});
