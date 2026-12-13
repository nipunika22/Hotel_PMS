import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaArrowLeft, FaChartPie, FaClock, FaMoneyBillWave, FaRedo, FaWallet } from 'react-icons/fa';
import { toast } from 'react-toastify';
import { travelAgentAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import PageHeader from '../components/ui/PageHeader';
import StatusBadge from '../components/ui/StatusBadge';
import EmptyState from '../components/ui/EmptyState';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { bookingSourceLabel } from '../utils/bookingSource';
import './TravelAgentCommissions.css';

const money = new Intl.NumberFormat('en-LK', {
  style: 'currency',
  currency: 'LKR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const dateValue = () => new Date().toISOString().slice(0, 10);

const TravelAgentCommissions = () => {
  const { user } = useAuth();
  const [overview, setOverview] = useState({
    agents: [],
    commissions: [],
    payments: [],
    summary: {}
  });
  const [loading, setLoading] = useState(true);
  const [agentId, setAgentId] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [paymentMethod, setPaymentMethod] = useState('Bank Transfer');
  const [paymentDate, setPaymentDate] = useState(dateValue());
  const [externalReference, setExternalReference] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const response = await travelAgentAPI.getCommissions({
        ...(agentId ? { agentId } : {}),
        ...(status ? { status } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {})
      });
      setOverview(response.data);
      setSelectedIds([]);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to load partner commissions');
    } finally {
      setLoading(false);
    }
  }, [agentId, status, from, to]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const agents = useMemo(
    () => (overview.agents || []).map(item => item.travelAgent).filter(Boolean),
    [overview.agents]
  );
  const commissions = overview.commissions || [];
  const selectedRows = commissions.filter(item => selectedIds.includes(item._id));
  const canManagePayouts = user?.role === 'admin' || user?.role === 'super_admin';
  const selectedAgentId = selectedRows[0]?.travelAgent?._id;
  const payoutAgentId = agentId || selectedAgentId;
  const selectionHasOneAgent = selectedRows.every(
    item => item.travelAgent?._id === selectedAgentId
  );

  const toggleCommission = (commission) => {
    if (commission.status !== 'Unpaid' || !canManagePayouts) return;
    if (selectedIds.includes(commission._id)) {
      setSelectedIds(selectedIds.filter(id => id !== commission._id));
      return;
    }
    if (selectedAgentId && commission.travelAgent?._id !== selectedAgentId) {
      toast.info('Settle commissions for one travel partner at a time');
      return;
    }
    setSelectedIds([...selectedIds, commission._id]);
  };

  const recordPayment = async (event) => {
    event.preventDefault();
    if (!payoutAgentId || !selectedIds.length || !selectionHasOneAgent) {
      toast.error('Select unpaid commissions for one travel partner');
      return;
    }
    setSavingPayment(true);
    try {
      const response = await travelAgentAPI.createCommissionPayment({
        agentId: payoutAgentId,
        commissionIds: selectedIds,
        paymentMethod,
        paymentDate,
        externalReference,
        notes: paymentNotes
      });
      toast.success(
        response.data.amount > 0
          ? `Commission payment of ${money.format(response.data.amount)} recorded`
          : 'Commission settled using partner credit'
      );
      setPaymentNotes('');
      setExternalReference('');
      await loadOverview();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to record commission payment');
    } finally {
      setSavingPayment(false);
    }
  };

  const confirmRate = async (commission) => {
    if (!window.confirm(
      `Confirm the suggested historical commission rate of ${commission.rateSnapshot}% for reservation ${commission.reservation?.reservationNumber || ''}?`
    )) return;
    try {
      await travelAgentAPI.confirmCommissionRate(commission._id, commission.rateSnapshot);
      toast.success('Commission rate confirmed');
      await loadOverview();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to confirm commission rate');
    }
  };

  const toggleAllVisible = (checked) => {
    const visible = commissions.filter(item => (
      item.status === 'Unpaid' &&
      Number(item.commissionAmount || 0) > Number(item.settledAmount || 0)
    ));
    if (!checked) {
      setSelectedIds([]);
      return;
    }
    const partnerIds = [...new Set(visible.map(item => item.travelAgent?._id).filter(Boolean))];
    if (partnerIds.length > 1) {
      toast.info('Filter to one travel partner before selecting multiple commissions');
      return;
    }
    setSelectedIds(visible.map(item => item._id));
  };

  const selectedDue = selectedRows.reduce((sum, item) => (
    sum + Math.max(0, Number(item.commissionAmount || 0) - Number(item.settledAmount || 0))
  ), 0);

  return (
    <div className="travel-commission-page">
      <div className="content-wrapper">
        <PageHeader
          title="Partner Commissions & Performance"
          subtitle="Reconcile eligible room reservations, review partner performance, and record commission settlements."
        >
          <Link to="/travel-agents" className="btn btn-secondary">
            <FaArrowLeft /> Travel Partners
          </Link>
          <button type="button" onClick={loadOverview} className="btn btn-ghost" disabled={loading}>
            <FaRedo /> Refresh
          </button>
        </PageHeader>

        <div className="travel-commission-notice">
          Pending commissions are recorded when an eligible reservation is created and become payable after checkout and full invoice settlement.
          Settlements require full commission selection; refunds are allocated proportionally to the invoice total.
        </div>

        <div className="stats-grid travel-commission-summary">
          <article className="stat-card">
            <div className="stat-icon blue"><FaChartPie /></div>
            <div><span className="travel-commission-stat-label">Commissionable room amount</span>
              <strong>{money.format(overview.summary?.totalCommissionableAmount || 0)}</strong></div>
          </article>
          <article className="stat-card">
            <div className="stat-icon yellow"><FaClock /></div>
            <div><span className="travel-commission-stat-label">Pending commissions</span>
              <strong>{overview.summary?.pendingCommissions || 0}</strong></div>
          </article>
          <article className="stat-card">
            <div className="stat-icon green"><FaMoneyBillWave /></div>
            <div><span className="travel-commission-stat-label">Commission earned</span>
              <strong>{money.format(overview.summary?.totalEarned || 0)}</strong></div>
          </article>
          <article className="stat-card">
            <div className="stat-icon yellow"><FaWallet /></div>
            <div><span className="travel-commission-stat-label">Commission paid</span>
              <strong>{money.format(overview.summary?.totalPaid || 0)}</strong></div>
          </article>
          <article className="stat-card">
            <div className="stat-icon red"><FaMoneyBillWave /></div>
            <div><span className="travel-commission-stat-label">Net outstanding</span>
              <strong>{money.format(overview.summary?.totalPayable || 0)}</strong></div>
          </article>
        </div>

        {(overview.summary?.needsReview || 0) > 0 && (
          <div className="travel-commission-review-notice" role="status">
            {overview.summary.needsReview} commission record(s) need rate verification. Existing historical rate changes cannot be reconstructed automatically.
          </div>
        )}

        <section className="card travel-commission-filter-card">
          <div className="travel-commission-filters">
            <label>
              Travel partner
              <select className="form-control" value={agentId} onChange={event => setAgentId(event.target.value)}>
                <option value="">All partners</option>
                {agents.map(agent => (
                  <option value={agent._id} key={agent._id}>
                    {agent.companyName} ({agent.agentCode})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select className="form-control" value={status} onChange={event => setStatus(event.target.value)}>
                <option value="">All statuses</option>
                <option value="Pending">Pending</option>
                <option value="Unpaid">Unpaid</option>
                <option value="Paid">Paid</option>
                <option value="Cancelled">Cancelled</option>
                <option value="Needs Review">Needs review</option>
              </select>
            </label>
            <label>
              Check-out from
              <input className="form-control" type="date" value={from} onChange={event => setFrom(event.target.value)} />
            </label>
            <label>
              Check-out to
              <input className="form-control" type="date" value={to} onChange={event => setTo(event.target.value)} />
            </label>
          </div>
        </section>

        <section className="card travel-commission-table-card">
          <div className="travel-commission-section-heading">
            <div>
              <h2>Reservation commissions</h2>
              <p>Commission is based on room charges after reservation discount, before tax and excluding folio extras.</p>
            </div>
            {canManagePayouts && agentId && selectedIds.length > 0 && (
              <span className="travel-commission-selected-total">
                Selected: {money.format(selectedDue)}
              </span>
            )}
          </div>
          {loading ? (
            <TableSkeleton rows={5} cols={8} />
          ) : commissions.length === 0 ? (
            <EmptyState title="No commission records" message="An eligible travel-agent reservation creates a Pending commission; it becomes payable after checkout and full invoice settlement." />
          ) : (
            <div className="table-container">
              <table className="table travel-commission-table">
                <thead>
                  <tr>
                    {canManagePayouts && <th><input
                      type="checkbox"
                      aria-label="Select all unpaid commissions"
                      checked={selectedIds.length > 0 && commissions.filter(item => item.status === 'Unpaid').every(item => selectedIds.includes(item._id))}
                      onChange={event => toggleAllVisible(event.target.checked)}
                    /></th>}
                    <th>Partner / Reservation</th>
                    <th>Check-out / Invoice</th>
                    <th>Commissionable</th>
                    <th>Rate</th>
                    <th>Commission</th>
                    <th>Settled</th>
                    <th>Balance</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {commissions.map(item => {
                    const balance = Number(item.commissionAmount || 0) - Number(item.settledAmount || 0);
                    return (
                      <tr key={item._id}>
                        {canManagePayouts && <td>
                          <input
                            type="checkbox"
                            aria-label={`Select reservation ${item.reservation?.reservationNumber || ''}`}
                            checked={selectedIds.includes(item._id)}
                            disabled={item.status !== 'Unpaid' || balance <= 0}
                            onChange={() => toggleCommission(item)}
                          />
                        </td>}
                        <td>
                          <strong>{item.travelAgent?.companyName || 'Partner unavailable'}</strong>
                          <span className="travel-commission-subline">
                            {item.reservation?.reservationNumber || 'Reservation unavailable'}
                          </span>
                          <span className="travel-commission-subline">
                            {bookingSourceLabel(item.reservation?.bookingSource || 'travel_agent')}
                            {' · Entered by '}
                            {item.reservation?.createdBy?.name || 'Not recorded'}
                          </span>
                        </td>
                        <td>
                          {item.checkoutDate ? new Date(item.checkoutDate).toLocaleDateString() : '—'}
                          <span className="travel-commission-subline">{item.invoice?.invoiceNumber || 'No invoice reference'}</span>
                        </td>
                        <td>{money.format(item.commissionableAmount || 0)}</td>
                        <td>
                          {Number(item.rateSnapshot || 0).toFixed(2)}%
                          {item.status === 'Needs Review' && !item.rateSnapshotVerified && canManagePayouts && (
                            <button type="button" className="travel-commission-inline-action" onClick={() => confirmRate(item)}>
                              Confirm suggested rate
                            </button>
                          )}
                        </td>
                        <td>
                          {money.format(item.commissionAmount || 0)}
                          {!!item.adjustments?.length && (
                            <span
                              className="travel-commission-subline"
                              title={item.adjustments.map(adjustment => adjustment.reason).join('; ')}
                            >
                              {item.adjustments.length} adjustment(s)
                            </span>
                          )}
                        </td>
                        <td>{money.format(item.settledAmount || 0)}</td>
                        <td className={balance < 0 ? 'travel-commission-credit' : ''}>{money.format(balance)}</td>
                        <td>
                          {item.status === 'Needs Review'
                            ? <span className="badge badge-warning">Needs Review</span>
                            : <StatusBadge status={item.status} />}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {canManagePayouts && selectedIds.length > 0 && (
          <form className="card travel-commission-payment-form" onSubmit={recordPayment}>
            <div>
              <h2>Record full commission settlement</h2>
              <p>Selected commission entries are settled in full. Any available partner credit is applied before cash payment.</p>
            </div>
            <div className="travel-commission-payment-fields">
              <label>
                Payment method
                <select className="form-control" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cash">Cash</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Other">Other</option>
                </select>
              </label>
              <label>
                Payment date
                <input className="form-control" type="date" value={paymentDate} onChange={event => setPaymentDate(event.target.value)} required />
              </label>
              <label>
                External reference
                <input className="form-control" type="text" value={externalReference} onChange={event => setExternalReference(event.target.value)} maxLength={120} />
              </label>
              <label>
                Notes
                <input className="form-control" type="text" value={paymentNotes} onChange={event => setPaymentNotes(event.target.value)} maxLength={300} />
              </label>
              <button className="btn btn-primary" type="submit" disabled={savingPayment || !selectionHasOneAgent}>
                {savingPayment ? 'Saving...' : 'Record Payment'}
              </button>
            </div>
          </form>
        )}

        <section className="card travel-commission-performance-card">
          <div className="travel-commission-section-heading">
            <div>
              <h2>Partner performance</h2>
              <p>Booking and room revenue figures are derived from reservation records, not legacy counters.</p>
            </div>
          </div>
          <div className="table-container">
            <table className="table">
              <thead>
                <tr><th>Partner</th><th>Bookings</th><th>Checked out</th><th>Room revenue</th><th>Commission earned</th><th>Paid</th><th>Net outstanding</th></tr>
              </thead>
              <tbody>
                {agents.map(agent => {
                  const stats = overview.agents.find(item => item.travelAgent?._id === agent._id);
                  return (
                    <tr key={agent._id}>
                      <td><strong>{agent.companyName}</strong><span className="travel-commission-subline">{agent.agentCode}</span></td>
                      <td>{stats?.totalBookings || 0}</td>
                      <td>{stats?.checkedOutBookings || 0}</td>
                      <td>{money.format(stats?.roomRevenue || 0)}</td>
                      <td>{money.format(stats?.commissionEarned || 0)}</td>
                      <td>{money.format(stats?.commissionPaid || 0)}</td>
                      <td>{money.format(stats?.commissionPayable || 0)}</td>
                    </tr>
                  );
                })}
                {agents.length === 0 && <tr><td colSpan="7">No partner performance data available.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card travel-commission-performance-card">
          <div className="travel-commission-section-heading">
            <div><h2>Commission payment history</h2><p>Payment and credit-offset records are retained for audit.</p></div>
          </div>
          <div className="table-container">
            <table className="table">
              <thead>
                <tr><th>Reference</th><th>Partner</th><th>Date</th><th>Method</th><th>Cash paid</th><th>Credit applied</th><th>Recorded by</th></tr>
              </thead>
              <tbody>
                {(overview.payments || []).map(payment => (
                  <tr key={payment._id}>
                    <td>{payment.paymentReference}<span className="travel-commission-subline">{payment.externalReference || ''}</span></td>
                    <td>{payment.travelAgent?.companyName || 'Partner unavailable'}</td>
                    <td>{new Date(payment.paymentDate).toLocaleDateString()}</td>
                    <td>{payment.paymentMethod}</td>
                    <td>{money.format(payment.amount || 0)}</td>
                    <td>{money.format(payment.creditApplied || 0)}</td>
                    <td>{payment.paidBy?.name || '—'}</td>
                  </tr>
                ))}
                {!(overview.payments || []).length && <tr><td colSpan="7">No commission payments recorded.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};

export default TravelAgentCommissions;
