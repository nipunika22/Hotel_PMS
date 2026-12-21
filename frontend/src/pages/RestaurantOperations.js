import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { restaurantOperationsAPI as operations, restaurantCostAPI, paymentAPI } from '../services/api';
import './RestaurantOperations.css';

const statusLabel = (status = 'unpaid') => ({
  completed: 'Paid',
  posted_to_folio: 'Posted to folio',
  pending: 'Pending confirmation'
}[status] || status.replaceAll('_', ' '));

const money = (amount, currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
export const currencyTotals = (amounts = {}) =>
  Object.entries(amounts).map(([currency, amount]) => money(amount, currency)).join(' · ') || '—';

export function salesRange(preset, today) {
  const date = new Date(`${today}T00:00:00Z`);
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  const offset = preset === 'yesterday' ? 1 : preset === 'week' ? 6 : 0;
  date.setUTCDate(date.getUTCDate() - offset);
  const from = date.toISOString().slice(0, 10);
  return { from, to: preset === 'yesterday' ? from : today };
}

export function operationErrorText(error) {
  const serverMessage = error.response?.data?.error;
  if (serverMessage && (error.response?.status < 500 || !error.response?.status)) return serverMessage;
  if (error.response?.status) {
    return `${serverMessage || 'The restaurant request failed'} (HTTP ${error.response.status}).`;
  }
  if (error.request) return 'Could not reach the restaurant service. Check the backend connection and try again.';
  return error.message || serverMessage || 'The restaurant operation could not be completed.';
}

const errorText = operationErrorText;
const dateTime = value => value ? new Date(value).toLocaleString() : '—';
const activeStatuses = ['PENDING', 'CONFIRMED', 'SEATED'];

function useRequest(loader) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let current = true;
    setState({ loading: true });
    loader().then(response => {
      if (current) setState({ data: response.data.data });
    }).catch(error => {
      if (current) setState({ error: errorText(error) });
    });
    return () => { current = false; };
  }, [loader]);
  return state;
}

export function RestaurantSelection() {
  const state = useRequest(useCallback(() => operations.getRestaurants(), []));
  return (
    <section className="management-dashboard-panel restaurant-selection">
      <div className="management-dashboard-panel-head"><h2>Open a restaurant</h2></div>
      {state.loading && <p className="management-dashboard-empty">Loading restaurants…</p>}
      {state.error && <p className="management-dashboard-error" role="alert">{state.error}</p>}
      {state.data?.length === 0 && <p className="management-dashboard-empty">No active restaurants at this property.</p>}
      <div className="restaurant-selection-grid">
        {state.data?.map(restaurant => (
          <Link className="restaurant-venue-card" key={restaurant._id} to={`/admin/restaurants/operations/${restaurant._id}`}>
            {restaurant.heroImage || restaurant.featuredImage
              ? <img src={restaurant.heroImage || restaurant.featuredImage} alt="" loading="lazy" />
              : <div className="restaurant-venue-placeholder" aria-hidden="true" />}
            <div className="restaurant-venue-content">
              <h3>{restaurant.name}</h3>
              <p>{restaurant.restaurantType}</p>
              <dl>
                <div><dt>Reservations today</dt><dd>{restaurant.reservationsToday}</dd></div>
                <div><dt>Arrived guests today</dt><dd>{restaurant.arrivedGuests}</dd></div>
                <div><dt>Total orders</dt><dd>{restaurant.totalOrders}</dd></div>
                <div><dt>Sales today</dt><dd>{currencyTotals(restaurant.sales)}</dd></div>
              </dl>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

const defaultFilters = { period: 'today', status: '', arrivalStatus: '', search: '' };

export default function RestaurantOperations() {
  const { restaurantId } = useParams();
  const [filters, setFilters] = useState(defaultFilters);
  const [tab, setTab] = useState('reservations');
  const [version, setVersion] = useState(0);
  const [selectedId, setSelectedId] = useState();
  const [editing, setEditing] = useState();
  const [billId, setBillId] = useState();
  const [fulfillmentOrder, setFulfillmentOrder] = useState();
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reservations = useRequest(useCallback(
    () => operations.getReservations(restaurantId, filters), [restaurantId, filters, version]
  ));
  const selected = reservations.data?.reservations.find(row => row._id === selectedId);
  const tableState = useRequest(useCallback(() => operations.getTables(restaurantId), [restaurantId, version]));
  const allReservations = useRequest(useCallback(() => tab === 'tables'
    ? operations.getReservations(restaurantId, { period: 'all' })
    : Promise.resolve({ data: { data: { reservations: [], today: null } } }), [restaurantId, version, tab]));
  const refresh = () => setVersion(current => current + 1);

  const run = async work => {
    setError('');
    setBusy(true);
    try {
      await work();
      refresh();
    } catch (failure) {
      const message = failure.response?.data?.error;
      if (failure.response?.status === 409 && /Settle the dining session before completing the reservation/.test(message || '')) {
        setTab('sessions');
        setError(`${message} Open the matching active session below to settle and close it.`);
      } else {
        setError(errorText(failure));
      }
    } finally {
      setBusy(false);
    }
  };

  const updateFilter = event => setFilters({ ...filters, [event.target.name]: event.target.value });

  return (
    <main className="management-dashboard content-wrapper restaurant-operations">
      <header className="management-dashboard-header">
        <div><Link to="/admin/restaurants/dashboard">← All restaurants</Link><h1>{reservations.data?.restaurant.name || 'Restaurant operations'}</h1></div>
        <button type="button" className="btn btn-secondary" onClick={refresh}>Refresh</button>
      </header>
      <div className="restaurant-toolbar restaurant-operations-tabs" role="group" aria-label="Restaurant operations sections">
        <button type="button" aria-pressed={tab === 'reservations'} className={`btn btn-${tab === 'reservations' ? 'primary' : 'secondary'}`} onClick={() => setTab('reservations')}>Reservations</button>
        <button type="button" aria-pressed={tab === 'tables'} className={`btn btn-${tab === 'tables' ? 'primary' : 'secondary'}`} onClick={() => setTab('tables')}>Table management</button>
        <button type="button" aria-pressed={tab === 'sessions'} className={`btn btn-${tab === 'sessions' ? 'primary' : 'secondary'}`} onClick={() => setTab('sessions')}>Active sessions</button>
        <button type="button" aria-pressed={tab === 'kitchen'} className={`btn btn-${tab === 'kitchen' ? 'primary' : 'secondary'}`} onClick={() => setTab('kitchen')}>Kitchen display</button>
        <button type="button" aria-pressed={tab === 'sales'} className={`btn btn-${tab === 'sales' ? 'primary' : 'secondary'}`} onClick={() => setTab('sales')}>Sales</button>
      </div>
      {error && <p className="management-dashboard-error" role="alert">{error}</p>}
      {reservations.error && <p className="management-dashboard-error" role="alert">{reservations.error}</p>}
      {tab === 'reservations' && <>
        <div className="restaurant-toolbar"><button className="btn btn-primary" type="button" onClick={() => setShowWalkIn(value => !value)}>New walk-in</button></div>
        {showWalkIn && <WalkInForm restaurantId={restaurantId} tables={tableState.data || []} busy={busy} onCancel={() => setShowWalkIn(false)} onSave={data => run(async () => { await operations.createWalkIn(restaurantId, data); setShowWalkIn(false); })} />}
        <section className="management-dashboard-panel">
          <div className="restaurant-toolbar">
            <label>Period<select name="period" value={filters.period} onChange={updateFilter}>
              <option value="today">Today</option><option value="upcoming">Upcoming</option>
              <option value="past">Past</option><option value="all">All</option>
            </select></label>
            <label>Reservation status<select name="status" value={filters.status} onChange={updateFilter}>
              <option value="">All statuses</option>{[...activeStatuses, 'COMPLETED', 'CANCELLED', 'NO_SHOW'].map(status => <option key={status}>{status}</option>)}
            </select></label>
            <label>Arrival status<select name="arrivalStatus" value={filters.arrivalStatus} onChange={updateFilter}>
              <option value="">All arrivals</option><option>EXPECTED</option><option>ARRIVED</option><option>NO_SHOW</option>
            </select></label>
            <label>Customer or confirmation<input name="search" maxLength={100} value={filters.search} onChange={updateFilter} /></label>
          </div>
          {reservations.loading && <p className="management-dashboard-empty">Loading reservations…</p>}
          {reservations.data?.reservations.length === 0 && <p className="management-dashboard-empty">No reservations match these filters.</p>}
          {!!reservations.data?.reservations.length && <div className="management-dashboard-table-wrap">
            <table>
              <thead><tr><th>Reservation</th><th>Customer</th><th>Slot</th><th>Guests / table</th><th>Status</th><th>Arrival</th><th>Reservation payment</th><th>Order</th><th>Actions</th></tr></thead>
              <tbody>{reservations.data.reservations.map(row => <tr key={row._id}>
                <td>{row.confirmationNumber}</td><td>{row.customerName}<br />{row.email}<br />{row.phone}<br />{row.guestType}</td>
                <td>{row.date}<br />{row.time}</td><td>{row.guestCount} / {row.table?.tableNumber || '—'}{row.orders?.length > 1 && <><br />{row.orders.length} order rounds</>}</td>
                <td>{row.status}</td><td><span className={`restaurant-badge ${row.arrivalStatus === 'ARRIVED' ? 'restaurant-arrived' : ''}`}>{row.arrivalStatus}</span></td>
                <td>{row.paymentStatus}{row.outstandingBalance > 0 && <><br />{money(row.outstandingBalance, row.savedReservationCurrency)} due</>}
                  {row.paymentReconciliationRequired && <><br />Reconciliation required</>}</td><td>{row.order ? statusLabel(row.orderPaymentStatus) : '—'}</td>
                <td className="restaurant-row-actions">
                  <button className="btn btn-sm btn-secondary" onClick={() => setSelectedId(row._id)}>Details</button>
                  {activeStatuses.includes(row.status) && row.arrivalStatus === 'EXPECTED' &&
                    <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => run(() => operations.arrive(restaurantId, row._id))}>Mark as arrived</button>}
                  {row.status !== 'SEATED' && row.arrivalStatus === 'ARRIVED' && ['PENDING', 'CONFIRMED'].includes(row.status) &&
                    <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => run(() => operations.seat(restaurantId, row._id))}>Seat Guest</button>}
                  {row.status === 'SEATED' && row.arrivalStatus === 'ARRIVED' &&
                    <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => { setBillId(undefined); setEditing({ ...row, order: undefined, idempotencyKey: `order-${row._id}-${Date.now()}` }); }}>{row.orders?.length ? 'Add order round' : 'Create order'}</button>}
                  {row.status === 'SEATED' && <button className="btn btn-sm btn-secondary" disabled={busy}
                    onClick={() => run(() => operations.complete(row._id))}>Complete dining</button>}
                  {row.order && <button className="btn btn-sm btn-secondary" onClick={() => { setEditing(undefined); setBillId(row.order._id); }}>View bill</button>}
                  {row.order && <button className="btn btn-sm btn-secondary" onClick={() => setFulfillmentOrder(row.order._id)}>Food preparation</button>}
                </td>
              </tr>)}</tbody>
            </table>
          </div>}
        </section>
        {selected && <section className="management-dashboard-panel restaurant-detail">
          <h2>{selected.customerName} · {selected.confirmationNumber}</h2>
          <p>{selected.guestType} · {selected.email} · {selected.phone}</p>
          <p>{selected.date} at {selected.time} · {selected.guestCount} guests · Table {selected.table?.tableNumber || 'unassigned'}</p>
          <p>{selected.arrivalStatus} {selected.arrivedAt && `at ${dateTime(selected.arrivedAt)} by ${selected.arrivedBy?.name || 'staff'}`}</p>
          {selected.status === 'SEATED' && <p>Seated at {dateTime(selected.seatedAt)} by {selected.seatedBy?.name || 'staff'}</p>}
          {selected.specialRequests && <p>Requests: {selected.specialRequests}</p>}
          {['PENDING', 'CONFIRMED'].includes(selected.status) && selected.arrivalStatus !== 'ARRIVED' && <RescheduleForm reservation={selected} tables={tableState.data || []} busy={busy} onSave={data => run(() => operations.rescheduleReservation(selected._id, data))} />}
          <button className="btn btn-secondary" onClick={() => setSelectedId(undefined)}>Close details</button>
        </section>}
        {editing && <OrderEditor key={editing._id} restaurantId={restaurantId} reservation={editing} currency={reservations.data?.currency}
          busy={busy} onClose={() => setEditing(undefined)}
          onSave={items => run(async () => {
            const response = await operations.saveOrder(restaurantId, editing._id, items, Boolean(editing.order), editing.idempotencyKey);
            setEditing(undefined);
            setBillId(response.data.data._id);
          })} />}
        {billId && <Bill key={billId} restaurantId={restaurantId} billId={billId} busy={busy} version={version}
          onClose={() => setBillId(undefined)} onRefresh={refresh} onPay={work => run(work)}
          onEdit={(order, reservation) => { setBillId(undefined); setEditing({ ...reservation, order }); }} />}
        {fulfillmentOrder && <FoodPreparation orderId={fulfillmentOrder} onClose={() => setFulfillmentOrder(undefined)} />}
      </>}
      {tab === 'tables' && <section className="restaurant-table-grid" aria-label="Restaurant tables">
        {tableState.loading && <p>Loading tables…</p>}{tableState.error && <p role="alert">{tableState.error}</p>}
        {(tableState.data || []).map(table => {
          const tableReservations = allReservations.data?.reservations || [];
          const active = tableReservations.find(row => String(row.table?._id || row.table) === String(table._id) && row.status === 'SEATED');
          const future = tableReservations.filter(row => String(row.table?._id || row.table) === String(table._id) && ['PENDING', 'CONFIRMED'].includes(row.status) && row.date >= (allReservations.data?.today || '')).sort((a,b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))[0];
          return <article key={table._id} className={`restaurant-table-card table-${String(table.status).toLowerCase()}`}><header><strong>Table {table.tableNumber}</strong><span className="restaurant-badge">{active ? 'OCCUPIED' : future && table.status !== 'OCCUPIED' ? 'RESERVED' : table.status}</span></header><p>Capacity: {table.capacity} · {table.location || 'Dining room'}</p>{active && <p>Guest: {active.customerName} · {active.guestCount} guests · seated {dateTime(active.seatedAt)}</p>}{future && <p>Upcoming: {future.customerName}, {future.date} at {future.time}</p>}{!active && !future && table.status === 'AVAILABLE' && <p>Available now</p>}<label>Physical status <select value={table.status} disabled={Boolean(active)} onChange={event => run(() => operations.updateTable(table._id, { status: event.target.value }))}>{['AVAILABLE','RESERVED','CLEANING','OUT_OF_SERVICE'].map(status => <option key={status}>{status}</option>)}</select></label></article>;
        })}
      </section>}
      {tab === 'sessions' && <SessionManagement restaurantId={restaurantId} tables={tableState.data || []} busy={busy} run={run} version={version} />}
      {tab === 'kitchen' && <KitchenDisplay restaurantId={restaurantId} busy={busy} run={run} version={version} />}
      {tab === 'sales' && reservations.data && <RestaurantSales restaurantId={restaurantId} today={reservations.data.today} version={version} />}
    </main>
  );
}

function WalkInForm({ restaurantId, tables, busy, onCancel, onSave }) {
  const today = new Date().toLocaleDateString('en-CA');
  const [form, setForm] = useState({ customerName: '', email: '', phone: '', date: today, time: new Date().toTimeString().slice(0, 5), guestCount: 2, specialRequests: '', guestType: 'Outside Guest', hotelReservationId: '', roomNumber: '', tableId: '' });
  const set = event => setForm({ ...form, [event.target.name]: event.target.value });
  return <form className="management-dashboard-panel restaurant-detail" onSubmit={event => { event.preventDefault(); onSave({ ...form, guestCount: Number(form.guestCount), tableId: form.tableId || undefined }); }}>
    <h2>Register walk-in</h2><div className="restaurant-form-grid"><label>Customer name<input name="customerName" value={form.customerName} onChange={set} placeholder="Walk-in Guest" required /></label><label>Email<input type="email" name="email" value={form.email} onChange={set} required /></label><label>Phone<input name="phone" value={form.phone} onChange={set} required /></label><label>Guests<input type="number" min="1" name="guestCount" value={form.guestCount} onChange={set} required /></label><label>Date<input type="date" name="date" value={form.date} onChange={set} required /></label><label>Arrival time<input type="time" name="time" value={form.time} onChange={set} required /></label><label>Hotel reservation ID<input name="hotelReservationId" value={form.hotelReservationId} onChange={set} required={form.guestType === 'Hotel Guest'} disabled={form.guestType !== 'Hotel Guest'} /></label><label>Room number<input name="roomNumber" value={form.roomNumber} onChange={set} disabled={form.guestType !== 'Hotel Guest'} /></label><label>Table<select name="tableId" value={form.tableId} onChange={set} required><option value="">Choose available table</option>{tables.filter(table => table.active && ['AVAILABLE','RESERVED'].includes(table.status) && table.capacity >= Number(form.guestCount)).map(table => <option key={table._id} value={table._id}>{table.tableNumber} · {table.capacity} seats · {table.location}</option>)}</select></label><label>Guest type<select name="guestType" value={form.guestType} onChange={set}><option>Outside Guest</option><option>Hotel Guest</option></select></label><label className="wide">Special requests<textarea name="specialRequests" maxLength="1000" value={form.specialRequests} onChange={set} /></label></div><div className="restaurant-toolbar"><button className="btn btn-primary" disabled={busy}>Register and mark arrived</button><button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function RescheduleForm({ reservation, tables, busy, onSave }) {
  const [form, setForm] = useState({ date: reservation.date, time: reservation.time, guestCount: reservation.guestCount, tableId: reservation.table?._id || reservation.table || '', specialRequests: reservation.specialRequests || '' });
  const set = event => setForm({ ...form, [event.target.name]: event.target.value });
  return <form className="restaurant-detail" onSubmit={event => { event.preventDefault(); onSave({ ...form, guestCount: Number(form.guestCount), tableId: form.tableId || null }); }}><h3>Reschedule / update guests</h3><div className="restaurant-form-grid"><label>Date<input type="date" name="date" value={form.date} onChange={set} required /></label><label>Time<input type="time" name="time" value={form.time} onChange={set} required /></label><label>Guests<input type="number" min="1" name="guestCount" value={form.guestCount} onChange={set} required /></label><label>Table<select name="tableId" value={form.tableId} onChange={set}><option value="">Unassigned</option>{tables.filter(table => table.active && !['CLEANING','OUT_OF_SERVICE'].includes(table.status)).map(table => <option key={table._id} value={table._id}>{table.tableNumber} · {table.capacity} seats</option>)}</select></label><label className="wide">Special requests<textarea name="specialRequests" value={form.specialRequests} maxLength="1000" onChange={set} /></label></div><button className="btn btn-secondary" disabled={busy}>Save reservation changes</button></form>;
}

function SessionManagement({ restaurantId, tables, busy, run, version }) {
  const navigate = useNavigate();
  const state = useRequest(useCallback(() => operations.getSessions(restaurantId), [restaurantId, version]));
  const staff = useRequest(useCallback(() => operations.getStaff(restaurantId), [restaurantId]));
  const [waiters, setWaiters] = useState({});
  const [settlements, setSettlements] = useState({});
  const paymentKeys = useRef({});
  const updateSettlement = (sessionId, patch) => setSettlements(current => ({ ...current, [sessionId]: { method: 'CASH', ...(current[sessionId] || {}), ...patch } }));
  return <section className="management-dashboard-panel"><h2>Active dining sessions</h2>{state.loading && <p>Loading sessions…</p>}{state.error && <p role="alert">{state.error}</p>}{staff.error && <p role="alert">{staff.error}</p>}{state.data?.length === 0 && <p>No dining sessions are active.</p>}<div className="restaurant-table-grid">{state.data?.map(session => {
    const currencies = Object.entries(session.billByCurrency || {});
    const bill = currencies.length === 1 ? currencies[0] : null;
    const billing = settlements[session._id] || {};
    const checkout = billing.checkout;
    const hasPendingGateway = (session.gatewayAttempts || []).some(attempt => ['pending', 'processing'].includes(attempt.paymentStatus));
    const canSettle = bill && bill[1].balanceDue > 0 && !hasPendingGateway && ['ACTIVE', 'AWAITING_BILL', 'AWAITING_PAYMENT', 'COMPLETED'].includes(session.status);
    const submitPayment = event => {
      event.preventDefault();
      run(async () => {
        const key = paymentKeys.current[session._id] || (paymentKeys.current[session._id] = `session-pay-${session._id}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        const response = await operations.paySession(restaurantId, session._id, {
          method: billing.method || 'CASH', amount: Number(billing.amount || bill[1].balanceDue),
          transactionReference: billing.reference || undefined, idempotencyKey: key
        });
        updateSettlement(session._id, { checkout: response.data.data.checkout });
        if (response.data.data.payment?.paymentStatus !== 'pending') paymentKeys.current[session._id] = null;
      });
    };
    return <article className="restaurant-table-card" key={session._id}><header><strong>{session.sessionReference}</strong><span className="restaurant-badge">{session.status}</span></header><p>{session.guestName} · {session.guestCount} guests · Table {session.table?.tableNumber}</p><p>Started {dateTime(session.startedAt)} · Waiter {session.waiter?.name || 'Unassigned'}</p>
      {currencies.length > 1 && <p role="alert">This session contains multiple currencies and must be settled order by order.</p>}
      {bill && <p>{bill[0]} · {session.orders} order round(s) · Outstanding {money(bill[1].balanceDue, bill[0])}</p>}
      {!!session.paymentHistory?.length && <div className="restaurant-session-payment-history"><h3>Payment history</h3>{session.paymentHistory.map(payment => <p key={payment._id}>{payment.paymentReference} · {payment.paymentMethod} · {payment.paymentStatus} · {money(payment.amount, payment.currency)}{payment.refundAmount > 0 ? ` · Refunded ${money(payment.refundAmount, payment.currency)}` : ''} · {dateTime(payment.paymentDate)}</p>)}</div>}
      {(session.gatewayAttempts || []).map(attempt => <p key={attempt._id} role={['pending', 'processing'].includes(attempt.paymentStatus) ? 'status' : undefined}>PayHere {attempt.paymentStatus} · {attempt.paymentReference} · {money(attempt.amount, attempt.currency)} <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => run(async () => { const response = await paymentAPI.verifyPaymentStatus(attempt.paymentReference); if (!['pending','processing'].includes(response.data.paymentStatus)) { paymentKeys.current[session._id] = null; updateSettlement(session._id, { checkout: null }); } })}>Refresh gateway status</button></p>)}
      <label>Transfer table<select disabled={busy || session.status !== 'ACTIVE'} value="" onChange={event => { if (event.target.value) run(() => operations.updateSession(restaurantId, session._id, { action: 'transfer', tableId: event.target.value })); }}><option value="">Choose destination</option>{tables.filter(table => table._id !== session.table?._id && table.active && ['AVAILABLE','RESERVED'].includes(table.status) && table.capacity >= session.guestCount).map(table => <option key={table._id} value={table._id}>{table.tableNumber} · {table.capacity}</option>)}</select></label>
      <label>Assigned waiter<select value={waiters[session._id] ?? session.waiter?._id ?? ''} onChange={event => setWaiters({ ...waiters, [session._id]: event.target.value })}><option value="">Unassigned</option>{staff.data?.map(person => <option key={person._id} value={person._id}>{person.name} · {person.role}</option>)}</select></label>
      <button className="btn btn-secondary" disabled={busy || !waiters[session._id]} onClick={() => run(() => operations.updateSession(restaurantId, session._id, { action: 'waiter', waiterId: waiters[session._id] }))}>Assign waiter</button>
      {session.status === 'ACTIVE' && <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => operations.updateSession(restaurantId, session._id, { action: 'status', status: 'AWAITING_BILL' }))}>Request final bill</button>}
      {['AWAITING_BILL','AWAITING_PAYMENT','SETTLED'].includes(session.status) || (session.status === 'COMPLETED' && bill?.[1].balanceDue > 0) ? <button className="btn btn-secondary" disabled={busy} onClick={() => run(async () => { const response = await operations.generateSessionInvoice(restaurantId, session._id); navigate(`/invoices/${response.data.data._id}`); })}>Open session invoice</button> : null}
      {canSettle && !checkout && <form className="restaurant-session-payment" onSubmit={submitPayment}><label>Payment method<select value={billing.method || 'CASH'} onChange={event => updateSettlement(session._id, { method: event.target.value })}><option value="CASH">Cash</option><option value="CARD">Card terminal</option><option value="PAYHERE">PayHere</option>{session.guestType === 'Hotel Guest' && session.hotelReservation && <option value="ROOM_FOLIO">Room folio</option>}</select></label><label>Amount<input type="number" min="0.01" step="0.01" max={bill[1].balanceDue} required value={billing.amount ?? bill[1].balanceDue} onChange={event => updateSettlement(session._id, { amount: event.target.value })} /></label>{billing.method === 'CARD' && <label>Terminal reference<input required maxLength="120" value={billing.reference || ''} onChange={event => updateSettlement(session._id, { reference: event.target.value })} /></label>}<button className="btn btn-primary" disabled={busy}>Record payment</button></form>}
      {checkout && <form className="restaurant-toolbar restaurant-no-print" method="POST" target="_blank" action={checkout.checkoutUrl}>{Object.entries(checkout.payHereParams).filter(([key]) => key !== 'sandbox').map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}<button className="btn btn-primary">Open PayHere checkout</button><span>Refresh sessions after gateway confirmation.</span></form>}
      {session.status === 'AWAITING_BILL' && !session.orders && <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => operations.updateSession(restaurantId, session._id, { action: 'status', status: 'SETTLED' }))}>Settle no-charge session</button>}
      {session.status === 'SETTLED' && <button className="btn btn-primary" disabled={busy} onClick={() => run(() => operations.updateSession(restaurantId, session._id, { action: 'status', status: 'COMPLETED' }))}>Close session</button>}
    </article>;
  })}</div></section>;
}

function KitchenDisplay({ restaurantId, busy, run, version }) {
  const queue = useRequest(useCallback(() => operations.getKitchenQueue(restaurantId), [restaurantId, version]));
  const nextStatus = { NEW: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY', READY: 'SERVED' };
  return <section className="management-dashboard-panel"><h2>Kitchen order tickets</h2>{queue.loading && <p>Loading kitchen queue…</p>}{queue.error && <p role="alert">{queue.error}</p>}{queue.data?.length === 0 && <p>No kitchen tickets are waiting.</p>}<div className="restaurant-table-grid">{queue.data?.map(ticket => <article className="restaurant-table-card" key={ticket._id}><header><strong>{ticket.ticketNumber}</strong><span className="restaurant-badge">{ticket.status}</span></header><p>Table {ticket.tableNumber || '—'} · {ticket.reservation?.customerName || 'Guest'} · {ticket.reservation?.guestCount || '—'} guests</p><p>Submitted {dateTime(ticket.submittedAt)}</p>{ticket.lines.map(line => <div key={line.lineId} className="restaurant-kitchen-line"><strong>{line.quantity} × {line.name}</strong><span>{line.status}</span>{line.specialInstructions && <p>Instructions: {line.specialInstructions}</p>}{nextStatus[line.status] && <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => operations.updateKitchenTicket(restaurantId, ticket._id, { lineId: line.lineId, status: nextStatus[line.status] }))}>Mark {nextStatus[line.status].toLowerCase()}</button>}{['NEW','ACCEPTED','PREPARING','READY'].includes(line.status) && <button className="btn btn-secondary" disabled={busy} onClick={() => { const reason = window.prompt('Reason for cancelling this item. Fulfilled portions will be sent for wastage approval.'); if (reason?.trim()) run(() => operations.updateKitchenTicket(restaurantId, ticket._id, { lineId: line.lineId, status: 'CANCELLED', reason })); }}>Cancel item</button>}</div>)}</article>)}</div></section>;
}

function FoodPreparation({ orderId, onClose }) {
  const [requirements, setRequirements] = useState();
  const [locations, setLocations] = useState([]);
  const [location, setLocation] = useState('');
  const [amounts, setAmounts] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setError('');
    const requests = [restaurantCostAPI.locations()];
    if (location) requests.push(restaurantCostAPI.requirements(orderId, { location }));
    Promise.all(requests)
      .then(([locs, reqs]) => { if (current) { setLocations(locs.data.data); setRequirements(reqs?.data?.data); } })
      .catch(failure => { if (current) setError(failure.response?.data?.error || 'Cost access or preparation data is unavailable.'); });
    return () => { current = false; };
  }, [orderId, location, refresh]);
  const prepare = async line => {
    setBusy(true); setError('');
    try {
      await restaurantCostAPI.fulfillLine(orderId, { lineId: line.lineId, preparedQuantity: Number(amounts[line.lineId] || line.remaining), location, idempotencyKey: `prep-${orderId}-${line.lineId}-${Date.now()}` });
      setRefresh(value => value + 1);
    } catch (failure) { setError(failure.response?.data?.error || 'Preparation confirmation failed.'); }
    finally { setBusy(false); }
  };
  return <section className="management-dashboard-panel restaurant-detail"><header className="restaurant-toolbar"><div><h2>Food preparation and inventory consumption</h2><p>Stock is consumed when prepared portions are confirmed. Payment does not consume stock.</p></div><button className="btn btn-secondary" onClick={onClose}>Close</button></header>
    {error && <p role="alert">{error}</p>}<label>Stock location <select value={location} onChange={event => setLocation(event.target.value)}><option value="">Select a location</option>{locations.map(row => <option key={row._id} value={row._id}>{row.name}</option>)}</select></label>
    {requirements?.lines.map(line => <article className="management-dashboard-panel" key={line.lineId}><h3>{line.name} · {line.prepared}/{line.ordered} prepared</h3>{line.recipeMissing ? <p>No approved recipe; preparation costing is blocked.</p> : <><p>Remaining {line.remaining} portions · estimated remaining cost {line.estimatedCostRemaining?.toFixed(2)}</p>{line.ingredients.map(item => <p key={item.ingredient}>{item.ingredient}: required {item.requiredForRemaining.toFixed(3)}, available {item.available.toFixed(3)} {item.short && <strong> · shortage</strong>}</p>)}<div className="restaurant-toolbar"><label>Confirm prepared portions<input type="number" min="0.000001" step="any" max={line.remaining} value={amounts[line.lineId] ?? line.remaining} onChange={event => setAmounts({ ...amounts, [line.lineId]: event.target.value })} /></label><button className="btn btn-primary" disabled={busy || !location || !line.remaining || line.ingredients.some(item => item.short)} onClick={() => prepare(line)}>Confirm food prepared</button></div></>}</article>)}
    {requirements?.lines.length === 0 && <p>No order lines found.</p>}
  </section>;
}

function OrderEditor({ restaurantId, reservation, currency, busy, onClose, onSave }) {
  const menu = useRequest(useCallback(() => operations.getMenu(restaurantId), [restaurantId]));
  const [lines, setLines] = useState(() => reservation.order?.items.map(item => ({
    menuItem: String(item.menuItem), quantity: item.quantity, specialInstructions: item.specialInstructions || ''
  })) || []);
  const [choice, setChoice] = useState('');
  const [editError, setEditError] = useState('');
  const choices = new Map((menu.data || []).map(item => [item._id, item]));
  for (const item of reservation.order?.items || []) {
    choices.set(String(item.menuItem), { ...item, price: item.unitPrice, currency: reservation.order.currency });
  }
  const orderCurrency = reservation.order?.currency || currency;
  const previewTotal = lines.reduce((total, line) =>
    total + (choices.get(line.menuItem)?.price || 0) * (line.quantity || 0), 0);
  const add = () => {
    setEditError('');
    if (lines.some(line => line.menuItem === choice)) {
      setEditError('Change the quantity on the existing line.');
      return;
    }
    setLines([...lines, { menuItem: choice, quantity: 1, specialInstructions: '' }]);
    setChoice('');
  };
  return <section className="management-dashboard-panel restaurant-detail">
    <h2>{reservation.order ? 'Edit order' : 'Create order'} · {reservation.confirmationNumber}</h2>
    <p>{reservation.customerName} · Table {reservation.table?.tableNumber || reservation.order?.tableNumber || 'unassigned'}</p>
    {menu.loading && <p>Loading available menu items…</p>}
    {menu.error && <p role="alert">{menu.error}</p>}
    {editError && <p role="alert">{editError}</p>}
    <form onSubmit={event => { event.preventDefault(); onSave(lines); }}>
      <div className="restaurant-toolbar">
        <label>Menu item<select value={choice} onChange={event => setChoice(event.target.value)}>
          <option value="">Select an item</option>
          {menu.data?.filter(item => item.currency === orderCurrency).map(item => <option key={item._id} value={item._id}>{item.name} · {money(item.price, item.currency)}</option>)}
        </select></label>
        <button type="button" className="btn btn-secondary" disabled={!choice || busy} onClick={add}>Add item</button>
      </div>
      {lines.map((line, index) => {
        const item = choices.get(line.menuItem);
        return <div className="restaurant-toolbar" key={line.menuItem}>
          <span>{item?.name || 'Menu item'} {item && money(item.price, item.currency)}</span>
          <label>Quantity<input type="number" min="1" max="100" required value={line.quantity}
            onChange={event => setLines(lines.map((value, i) => i === index ? { ...value, quantity: event.target.valueAsNumber || '' } : value))} /></label>
          <label>Kitchen instructions<input maxLength="500" value={line.specialInstructions || ''} onChange={event => setLines(lines.map((value, i) => i === index ? { ...value, specialInstructions: event.target.value } : value))} /></label>
          {item && <strong>{money(item.price * (line.quantity || 0), item.currency)}</strong>}
          <button type="button" className="btn btn-secondary" onClick={() => setLines(lines.filter((_, i) => i !== index))}>Remove</button>
        </div>;
      })}
      {!!lines.length && orderCurrency && <p>Estimated total {money(previewTotal, orderCurrency)}</p>}
      <div className="restaurant-toolbar">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!lines.length || busy || menu.loading}>Save order</button>
      </div>
    </form>
  </section>;
}

function Bill({ restaurantId, billId, busy, version, onClose, onRefresh, onPay, onEdit }) {
  const state = useRequest(useCallback(() => operations.getBill(restaurantId, billId), [restaurantId, billId, version]));
  const [method, setMethod] = useState('CASH');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [checkout, setCheckout] = useState();
  const paymentKey = useRef(null);
  if (state.loading) return <p>Loading bill…</p>;
  if (state.error) return <p role="alert">{state.error}</p>;
  const { order, restaurant, property, payment, payments = [], amountPaid = 0, balanceDue = order.total, reservation, canRecoverPayment } = state.data;
  const availableCheckout = checkout || state.data.checkout;
  const gatewayCheckout = !order.paymentReconciliationRequired && payment?.paymentStatus === 'pending' &&
    availableCheckout?.paymentReference === payment.paymentReference ? availableCheckout : null;
  const canChooseMethod = balanceDue > 0 && (!payment || !['pending','processing'].includes(payment.paymentStatus) || canRecoverPayment);
  const settlementMethod = payment?.paymentStatus === 'pending' ? 'PAYHERE' : method;

  const submit = event => {
    event.preventDefault();
    onPay(async () => {
      const response = await operations.pay(restaurantId, billId, {
        method: settlementMethod, amount: Number(amount || balanceDue), transactionReference: reference,
        idempotencyKey: paymentKey.current || (paymentKey.current = `dining-pay-${billId}-${Date.now()}-${Math.random().toString(36).slice(2)}`)
      });
      setCheckout(response.data.data.checkout);
      paymentKey.current = null;
    });
  };

  return <section className="management-dashboard-panel restaurant-detail restaurant-bill">
    <h2>{restaurant.name} · {payment?.paymentStatus === 'completed' ? 'Receipt' : 'Bill'} {order.orderNumber}</h2>
    <p>{property.name} · {restaurant.location || property.address} {restaurant.phone}</p>
    <p>{order.confirmationNumber} · {order.customerName} · Table {order.tableNumber || 'unassigned'}</p>
    <p>{dateTime(order.createdAt)} · Entered by {order.createdBy?.name || 'staff'}</p>
    <div className="management-dashboard-table-wrap"><table>
      <thead><tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>Line total</th></tr></thead>
      <tbody>{order.items.map(item => <tr key={item.menuItem}><td>{item.name}</td><td>{item.quantity}</td>
        <td>{money(item.unitPrice, order.currency)}</td><td>{money(item.lineTotal, order.currency)}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan="3">Subtotal</th><td>{money(order.subtotal, order.currency)}</td></tr>
        <tr><th colSpan="3">Grand total</th><td>{money(order.total, order.currency)}</td></tr><tr><th colSpan="3">Paid / posted</th><td>{money(amountPaid, order.currency)}</td></tr><tr><th colSpan="3">Outstanding</th><td>{money(balanceDue, order.currency)}</td></tr></tfoot>
    </table></div>
    {payments.length > 0 && <section><h3>Payment history</h3><div className="management-dashboard-table-wrap"><table><thead><tr><th>Reference</th><th>Method</th><th>Status</th><th>Amount</th><th>Date</th></tr></thead><tbody>{payments.map(row => <tr key={row._id}><td>{row.paymentReference}</td><td>{row.paymentMethod}</td><td>{row.paymentStatus}</td><td>{money(row.amount, row.currency)}</td><td>{dateTime(row.paymentDate)}</td></tr>)}</tbody></table></div></section>}
    <p>{statusLabel(payment?.paymentStatus)} {payment?.paymentMethod && `· ${payment.paymentMethod} · ${payment.paymentReference}`}</p>
    <div className="restaurant-toolbar restaurant-no-print">
      <button className="btn btn-secondary" onClick={() => window.print()}>Print</button>
      <button className="btn btn-secondary" onClick={onClose}>Close bill</button>
      {!order.settlementStarted && reservation && activeStatuses.includes(reservation.status) &&
        <button className="btn btn-secondary" onClick={() => onEdit(order, reservation)}>Edit items</button>}
      {payment?.paymentMethod === 'PayHere' && <button className="btn btn-secondary" onClick={onRefresh}>Refresh payment status</button>}
    </div>
    {order.paymentReconciliationRequired && <p role="alert">Payment reconciliation required. Review the gateway records before taking another payment.</p>}
    {canRecoverPayment && <p>The gateway closed the previous attempt. Retry PayHere or choose another payment method.</p>}
    {payment && ['pending', 'processing'].includes(payment.paymentStatus) && !gatewayCheckout && <p role="status">Gateway payment is awaiting confirmation. Refresh after the callback arrives.</p>}
    {!order.paymentReconciliationRequired && canChooseMethod && !gatewayCheckout &&
      <form className="restaurant-toolbar restaurant-no-print" onSubmit={submit}>
        {canChooseMethod && <>
          <label>Payment method<select value={method} onChange={event => setMethod(event.target.value)}>
            <option value="CASH">Cash</option><option value="CARD">External card terminal</option>
            <option value="PAYHERE">PayHere</option>
            {reservation?.guestType === 'Hotel Guest' && reservation.hotelReservation && <option value="ROOM_FOLIO">Room folio</option>}
          </select></label>
          <label>Amount to settle<input type="number" step="0.01" min="0.01" max={balanceDue} required value={amount || balanceDue} onChange={event => setAmount(event.target.value)} /></label>
          {method === 'CARD' && <label>Terminal reference<input required maxLength={120} value={reference} onChange={event => setReference(event.target.value)} /></label>}
        </>}
        <button className="btn btn-primary" disabled={busy}>{settlementMethod === 'PAYHERE' ? (canRecoverPayment ? 'Retry PayHere' : 'Prepare PayHere checkout') : 'Confirm settlement'}</button>
      </form>}
    {gatewayCheckout && <form className="restaurant-toolbar restaurant-no-print" method="POST" target="_blank" action={gatewayCheckout.checkoutUrl}>
      {Object.entries(gatewayCheckout.payHereParams).filter(([key]) => key !== 'sandbox').map(([key, value]) =>
        <input key={key} type="hidden" name={key} value={value} />)}
      <button className="btn btn-primary">Open PayHere</button>
      <span>Refresh payment status after the gateway confirms.</span>
    </form>}
  </section>;
}

function RestaurantSales({ restaurantId, today, version }) {
  const [preset, setPreset] = useState('today');
  const [custom, setCustom] = useState({ from: today, to: today });
  const range = preset === 'custom' ? custom : salesRange(preset, today);
  const { from, to } = range;
  const state = useRequest(useCallback(() => operations.getSales(restaurantId, { from, to }), [restaurantId, from, to, version]));
  const sales = state.data;
  const exportReport = () => {
    if (!sales) return;
    const rows = [
      ['Report', 'Restaurant operations'], ['From', from], ['To', to], [],
      ['Daily revenue', 'Date', 'Currency', 'Gross', 'Refunds', 'Net'],
      ...(sales.revenueByDay || []).flatMap(day => Object.keys(day.net || {}).map(currency => ['Revenue', day.date, currency, day.gross[currency], day.refunds[currency], day.net[currency]])),
      [], ['Menu performance', 'Item', 'Quantity', 'Revenue', 'Currency'],
      ...(sales.menuPerformance || []).map(row => ['Menu', row.name, row.quantity, row.revenue, row.currency]),
      [], ['Table utilization', 'Table', 'Sessions', 'Covers', 'Occupied minutes'],
      ...(sales.tableUtilization || []).map(row => ['Table', row.table, row.sessions, row.covers, row.occupiedMinutes]),
      [], ['Order history', 'Order', 'Customer', 'Reservation', 'Date', 'Total', 'Paid', 'Outstanding', 'Method', 'Status'],
      ...(sales.history || []).map(row => ['Order', row.orderNumber, row.customerName, row.confirmationNumber, row.createdAt, row.total, row.amountPaid, row.balanceDue, row.payment?.paymentMethod || '', row.balanceDue === 0 ? 'Settled' : 'Outstanding'])
    ];
    const csv = rows.map(row => row.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `restaurant-report-${from}-${to}.csv`; link.click(); URL.revokeObjectURL(url);
  };
  return <>
    <section className="management-dashboard-panel restaurant-detail">
      <div className="restaurant-toolbar"><h2>Restaurant sales</h2><button className="btn btn-secondary" disabled={!sales} onClick={exportReport}>Export report CSV</button></div>
      <div className="restaurant-toolbar">
        <label>Sales period<select value={preset} onChange={event => setPreset(event.target.value)}>
          <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">Last 7 days</option>
          <option value="month">This month</option><option value="custom">Custom range</option>
        </select></label>
        {preset === 'custom' && <><label>From<input type="date" value={custom.from} onChange={event => setCustom({ ...custom, from: event.target.value })} /></label>
          <label>To<input type="date" value={custom.to} onChange={event => setCustom({ ...custom, to: event.target.value })} /></label></>}
      </div>
      <small>Sales use collection dates. Order counts use order dates. History includes orders placed or settled in this period.</small>
      {state.loading && <p>Loading sales…</p>}
      {state.error && <p role="alert">{state.error}</p>}
      {sales && <div className="management-dashboard-cards">
        {[
          ['Collected sales', currencyTotals(sales.collectedSales)], ['Orders', sales.orders], ['Paid orders', sales.paidOrders],
          ['Unpaid orders', sales.unpaidOrders], ['Folio orders', sales.folioOrders], ['Outstanding balance', currencyTotals(sales.outstandingSales)], ['Refunds', currencyTotals(sales.refunds)], ['Average order value', currencyTotals(sales.averageOrderValue)],
          ['Cash', currencyTotals(sales.cash)], ['Card', currencyTotals(sales.card)], ['PayHere', currencyTotals(sales.payHere)],
          ['Posted to folio', currencyTotals(sales.folioPosted)]
        ].map(([label, value]) => <article className="management-dashboard-card" key={label}><span>{label}</span><strong>{value}</strong></article>)}
      </div>}
    </section>
    {sales && <section className="management-dashboard-panel"><h2>Revenue by payment date</h2>{!sales.revenueByDay?.length ? <p>No collections in the selected period.</p> : <div className="restaurant-report-bars">{sales.revenueByDay.map(day => <article key={day.date}><strong>{day.date}</strong>{Object.entries(day.net).map(([currency, amount]) => { const max = Math.max(...sales.revenueByDay.flatMap(row => Object.values(row.net || {}).map(Number)), 1); return <div key={currency} className="restaurant-report-bar-row"><span>{currency}</span><div><i style={{ width: `${Math.max(2, Number(amount) / max * 100)}%` }} /></div><b>{money(amount, currency)}</b></div>; })}</article>)}</div>}</section>}
    {sales && <section className="management-dashboard-panel"><h2>Menu performance</h2>{!sales.menuPerformance?.length ? <p>No order lines in the selected period.</p> : <div className="management-dashboard-table-wrap"><table><thead><tr><th>Menu item</th><th>Sold quantity</th><th>Gross value</th><th>Currency</th></tr></thead><tbody>{sales.menuPerformance.map(row => <tr key={row.menuItem}><td>{row.name}</td><td>{row.quantity}</td><td>{money(row.revenue, row.currency)}</td><td>{row.currency}</td></tr>)}</tbody></table></div>}<h3>Kitchen performance</h3><p>{sales.kitchenPerformance.tickets} tickets · {sales.kitchenPerformance.itemsServed} served items · {sales.kitchenPerformance.cancelled} cancelled tickets · Average service {sales.kitchenPerformance.averageMinutesToServe ?? '—'} min</p></section>}
    {sales && <section className="management-dashboard-panel"><h2>Table utilization</h2>{!sales.tableUtilization?.length ? <p>No dining sessions in the selected period.</p> : <div className="management-dashboard-table-wrap"><table><thead><tr><th>Table</th><th>Sessions</th><th>Covers</th><th>Occupied minutes</th></tr></thead><tbody>{sales.tableUtilization.map(row => <tr key={row.table}><td>{row.table}</td><td>{row.sessions}</td><td>{row.covers}</td><td>{Math.round(row.occupiedMinutes)}</td></tr>)}</tbody></table></div>}</section>}
    {sales && <section className="management-dashboard-panel">
      <div className="management-dashboard-panel-head"><h2>Order history</h2></div>
      {!sales.history.length ? <p className="management-dashboard-empty">No orders in this period.</p> : <div className="management-dashboard-table-wrap">
        <table><thead><tr><th>Order</th><th>Customer</th><th>Reservation</th><th>Order date</th><th>Total</th><th>Payments</th><th>Method</th><th>Status</th></tr></thead>
          <tbody>{sales.history.map(order => <tr key={order._id}><td>{order.orderNumber}</td><td>{order.customerName}</td>
            <td>{order.confirmationNumber}</td><td>{dateTime(order.createdAt)}</td><td>{money(order.total, order.currency)}</td>
            <td>{money(order.amountPaid, order.currency)} paid · {money(order.balanceDue, order.currency)} due</td><td>{order.payment?.paymentMethod || '—'}</td><td>{order.balanceDue === 0 ? 'Settled' : order.amountPaid > 0 ? 'Partially paid' : statusLabel(order.payment?.paymentStatus)}</td></tr>)}</tbody></table>
      </div>}
    </section>}
  </>;
}
