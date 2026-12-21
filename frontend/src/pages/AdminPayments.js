// frontend/src/pages/AdminPayments.js
import React, { useState, useEffect, useRef } from 'react';
import { 
  FaCreditCard, 
  FaSearch, 
  FaFilter, 
  FaSync, 
  FaCheckCircle, 
  FaClock, 
  FaTimesCircle, 
  FaTimes,
  FaUndo, 
  FaEye, 
  FaPrint, 
  FaShieldAlt,
  FaFileInvoiceDollar,
  FaBed,
  FaUtensils,
  FaGlassCheers,
  FaMoneyBillWave,
  FaExclamationTriangle
} from 'react-icons/fa';
import { paymentAPI, propertyAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { toast } from 'react-toastify';
import '../components/PaymentModal.css';
import './AdminPayments.css';

const AdminPayments = () => {
  const { user } = useAuth();
  const [payments, setPayments] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, pages: 1 });

  // Filters
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [purposeFilter, setPurposeFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [properties, setProperties] = useState([]);
  const [selectedProperty, setSelectedProperty] = useState('ALL');

  // Modal details
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [refundModalPayment, setRefundModalPayment] = useState(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const refundKeyRef = useRef(null);
  const [processingRefund, setProcessingRefund] = useState(false);

  useEffect(() => {
    fetchProperties();
  }, []);

  useEffect(() => {
    fetchData();
  }, [pagination.page, statusFilter, purposeFilter, selectedProperty]);

  const fetchProperties = async () => {
    try {
      const res = await propertyAPI.getProperties();
      setProperties(res.data || []);
    } catch (e) {
      console.warn('Failed to fetch properties:', e);
    }
  };

  const fetchData = async () => {
    try {
      setLoading(true);
      const params = {
        page: pagination.page,
        limit: pagination.limit,
        status: statusFilter,
        purpose: purposeFilter,
        search: searchQuery || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        propertyId: selectedProperty !== 'ALL' ? selectedProperty : undefined
      };

      const [paymentsRes, analyticsRes] = await Promise.all([
        paymentAPI.getPayments(params),
        paymentAPI.getFinancialAnalytics({
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          propertyId: selectedProperty !== 'ALL' ? selectedProperty : undefined
        })
      ]);

      setPayments(paymentsRes.data?.payments || []);
      setPagination(paymentsRes.data?.pagination || { page: 1, limit: 15, total: 0, pages: 1 });
      setAnalytics(analyticsRes.data || null);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load payments data');
    } finally {
      setLoading(false);
    }
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPagination(prev => ({ ...prev, page: 1 }));
    fetchData();
  };

  const handleResetFilters = () => {
    setStatusFilter('ALL');
    setPurposeFilter('ALL');
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setSelectedProperty('ALL');
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const handleOpenRefund = (payment) => {
    setRefundModalPayment(payment);
    const maxRefundable = payment.amount - (payment.refundAmount || 0);
    setRefundAmount(maxRefundable);
    setRefundReason('');
    setRefundReference('');
    refundKeyRef.current = `refund-${payment._id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  };

  const handleSubmitRefund = async (e) => {
    e.preventDefault();
    if (!refundModalPayment) return;

    const num = Number(refundAmount);
    const max = refundModalPayment.amount - (refundModalPayment.refundAmount || 0);
    if (isNaN(num) || num <= 0 || num > max) {
      toast.error(`Please enter a valid refund amount up to Rs. ${max.toLocaleString()}`);
      return;
    }

    try {
      setProcessingRefund(true);
      const res = await paymentAPI.processRefund(refundModalPayment._id, {
        amount: num,
        reason: refundReason || 'Guest cancellation refund',
        reference: refundReference.trim() || undefined,
        idempotencyKey: refundKeyRef.current
      });

      toast.success(res.data?.message || 'Refund successfully processed');
      setRefundModalPayment(null);
      refundKeyRef.current = null;
      if (selectedPayment?._id === refundModalPayment._id) {
        setSelectedPayment(res.data?.payment || null);
      }
      fetchData();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to process refund');
    } finally {
      setProcessingRefund(false);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'completed':
        return (
          <span className="dining-payment-status is-success">
            <FaCheckCircle size={11} /> Completed
          </span>
        );
      case 'pending':
      case 'processing':
        return (
          <span className="dining-payment-status is-pending">
            <FaClock size={11} /> Pending
          </span>
        );
      case 'posted_to_folio':
        return <span className="dining-payment-status is-info">Posted to folio</span>;
      case 'partially_refunded':
        return (
          <span className="dining-payment-status is-partial">
            <FaUndo size={11} /> Partial Refund
          </span>
        );
      case 'refunded':
        return (
          <span className="dining-payment-status is-refunded">
            <FaUndo size={11} /> Refunded
          </span>
        );
      case 'cancelled':
      case 'failed':
      default:
        return (
          <span className="dining-payment-status is-failed">
            <FaTimesCircle size={11} /> {status}
          </span>
        );
    }
  };

  const getPurposeIcon = (purpose) => {
    switch (purpose) {
      case 'room_booking': return <FaBed className="dining-purpose-icon is-room" />;
      case 'restaurant_order':
      case 'restaurant_dining': return <FaUtensils className="dining-purpose-icon is-dining" />;
      case 'event_booking': return <FaGlassCheers className="dining-purpose-icon is-event" />;
      case 'invoice_settlement': return <FaFileInvoiceDollar className="dining-purpose-icon is-invoice" />;
      default: return <FaCreditCard className="dining-purpose-icon" />;
    }
  };

  const formatPurposeName = (purpose) => {
    switch (purpose) {
      case 'room_booking': return 'Room Reservation';
      case 'restaurant_dining': return 'Dining Reservation';
      case 'restaurant_order': return 'Restaurant Food Order';
      case 'event_booking': return 'Event & Banquet';
      case 'invoice_settlement': return 'Invoice Settlement';
      default: return purpose?.replace('_', ' ');
    }
  };

  const canRefund = ['admin', 'finance', 'super_admin'].includes(user?.role);

  return (
    <main className="pms-page-container dining-payments-page">
      {/* Page Title & Topbar */}
      <header className="dining-payments-header">
        <div>
          <h1>
            Payment Transactions & Settlement
          </h1>
          <p>
            Authoritative financial records verified with PayHere Payment Gateway.
          </p>
        </div>

        <div className="dining-payments-header-actions">
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={fetchData}
            disabled={loading}
          >
            <FaSync className={loading ? 'fa-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {/* KPI Overview Cards */}
      {analytics?.summary && (
        <section className="dining-payment-kpis" aria-label="Payment summary">
          {/* Confirmed Revenue */}
          <article className="dining-payment-kpi is-confirmed">
            <div className="dining-payment-kpi-label">
              Confirmed Revenue (Gross)
            </div>
            <div className="dining-payment-kpi-value">
              Rs. {Number(analytics.summary.totalConfirmedRevenue || 0).toLocaleString()}
            </div>
            <div className="dining-payment-kpi-note">
              {analytics.summary.totalConfirmedCount} confirmed transactions
            </div>
          </article>

          {/* Net Revenue */}
          <article className="dining-payment-kpi is-net">
            <div className="dining-payment-kpi-label">
              Net Hospitality Revenue
            </div>
            <div className="dining-payment-kpi-value">
              Rs. {Number(analytics.summary.netRevenue || 0).toLocaleString()}
            </div>
            <div className="dining-payment-kpi-note">
              After deducting refunds
            </div>
          </article>

          {/* Pending Volume */}
          <article className="dining-payment-kpi is-pending">
            <div className="dining-payment-kpi-label">
              Pending Settlements
            </div>
            <div className="dining-payment-kpi-value">
              Rs. {Number(analytics.summary.pendingAmount || 0).toLocaleString()}
            </div>
            <div className="dining-payment-kpi-note">
              {analytics.summary.pendingCount} checkout sessions
            </div>
          </article>

          {/* Total Refunds */}
          <article className="dining-payment-kpi is-refunded">
            <div className="dining-payment-kpi-label">
              Total Refunds
            </div>
            <div className="dining-payment-kpi-value">
              Rs. {Number(analytics.summary.totalRefundedAmount || 0).toLocaleString()}
            </div>
            <div className="dining-payment-kpi-note">
              {analytics.summary.totalRefundedCount} processed refunds
            </div>
          </article>
        </section>
      )}

      {/* Filter & Search Bar */}
      <section className="dining-payment-filters" aria-label="Search and filter payment transactions">
        <form onSubmit={handleSearchSubmit} className="dining-payment-search">
          <div className="dining-payment-search-field">
            <FaSearch aria-hidden="true" />
            <input
              type="text"
              placeholder="Search reference, customer, or gateway ID..."
              aria-label="Search payment reference, customer, or gateway ID"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary">
            Search
          </button>
        </form>

        {/* Status Dropdown */}
        <label className="dining-payment-filter">
            Payment Status
          <select
            aria-label="Payment status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPagination(prev => ({ ...prev, page: 1 }));
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="pending">Pending</option>
            <option value="partially_refunded">Partially Refunded</option>
            <option value="posted_to_folio">Posted to Folio</option>
            <option value="refunded">Refunded</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>

        {/* Service Purpose Dropdown */}
        <label className="dining-payment-filter">
            Service Purpose
          <select
            aria-label="Service purpose"
            value={purposeFilter}
            onChange={(e) => {
              setPurposeFilter(e.target.value);
              setPagination(prev => ({ ...prev, page: 1 }));
            }}
          >
            <option value="ALL">All Services</option>
            <option value="room_booking">Room Reservations</option>
            <option value="restaurant_dining">Dining Reservations</option>
            <option value="restaurant_order">Restaurant Food Orders</option>
            <option value="event_booking">Event & Banquets</option>
            <option value="invoice_settlement">Invoices</option>
          </select>
        </label>

        {/* Property Filter */}
        {properties.length > 1 && (
          <label className="dining-payment-filter">
              Property
            <select
              aria-label="Property"
              value={selectedProperty}
              onChange={(e) => {
                setSelectedProperty(e.target.value);
                setPagination(prev => ({ ...prev, page: 1 }));
              }}
            >
              <option value="ALL">All Properties</option>
              {properties.map(p => (
                <option key={p._id} value={p._id}>{p.name}</option>
              ))}
            </select>
          </label>
        )}

        <button
          type="button"
          className="btn btn-outline-secondary"
          onClick={handleResetFilters}
        >
          Reset Filters
        </button>
      </section>

      {/* Transactions Table */}
      <section className="dining-payment-ledger">
        {loading ? (
          <div className="dining-payment-state" role="status">
            <div className="spinner" />
            <p>Loading verified transaction records...</p>
          </div>
        ) : payments.length === 0 ? (
          <div className="dining-payment-state">
            <FaCreditCard aria-hidden="true" />
            <h3>No Transactions Found</h3>
            <p>
              No payments match your selected search or filter parameters.
            </p>
          </div>
        ) : (
          <div className="dining-payment-table-wrap">
            <table className="pms-table dining-payment-table">
              <thead>
                <tr>
                  <th>Reference / ID</th>
                  <th>Customer</th>
                  <th>Service / Purpose</th>
                  <th>Gateway / Method</th>
                  <th>Amount (LKR)</th>
                  <th>Status</th>
                  <th>Date & Time</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const dateStr = new Date(p.paymentDate || p.createdAt).toLocaleString([], {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  });

                  return (
                    <tr key={p._id}>
                      <td>
                        <div className="dining-payment-reference">
                          {p.paymentReference}
                        </div>
                        {p.gatewayTransactionId && (
                          <div className="dining-payment-meta dining-payment-code">
                            {p.gatewayTransactionId}
                          </div>
                        )}
                      </td>

                      <td>
                        <div className="dining-payment-customer">
                          {p.user?.name || 'Customer'}
                        </div>
                        <div className="dining-payment-meta">
                          {p.user?.email || p.user?.phone}
                        </div>
                      </td>

                      <td>
                        <div className="dining-payment-purpose">
                          {getPurposeIcon(p.purpose)}
                          <span>{formatPurposeName(p.purpose)}</span>
                        </div>
                        <div className="dining-payment-meta">
                          {p.booking?.room ? `Room ${p.booking.room.roomNumber} (${p.booking.room.roomType})` : ''}
                          {p.restaurantReservation ? `Table Ref: ${p.restaurantReservation.confirmationNumber}` : ''}
                          {p.eventBooking ? `${p.eventBooking.venueName || 'Event Hall'}` : ''}
                          {p.invoice ? `Invoice #${p.invoice.invoiceNumber}` : ''}
                        </div>
                      </td>

                      <td>
                        <div className="dining-payment-customer">{p.gatewayMethod || p.paymentMethod || 'Online'}</div>
                        <div className="dining-payment-meta">{p.gateway || 'PayHere'}</div>
                      </td>

                      <td className="dining-payment-amount">
                        <div className="dining-payment-reference">
                          Rs. {Number(p.amount || 0).toLocaleString()}
                        </div>
                        {p.refundAmount > 0 && (
                          <div className="dining-payment-refund-note">
                            Refunded: Rs. {Number(p.refundAmount).toLocaleString()}
                          </div>
                        )}
                      </td>

                      <td>
                        {getStatusBadge(p.paymentStatus)}
                        {p.reconciliationRequired && <div>Reconciliation required</div>}
                      </td>

                      <td className="dining-payment-date">
                        {dateStr}
                      </td>

                      <td>
                        <div className="dining-payment-row-actions">
                          <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm"
                            onClick={() => setSelectedPayment(p)}
                            title="View Full Payment Record & Audit Trail"
                          >
                            <FaEye /> View
                          </button>

                          {canRefund && p.paymentMethod !== 'Room Folio' && ['completed', 'partially_refunded'].includes(p.paymentStatus) && (
                            <button
                              type="button"
                              className="btn btn-outline-danger btn-sm"
                              onClick={() => handleOpenRefund(p)}
                              title="Process Verified Refund"
                            >
                              <FaUndo /> Refund
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Bar */}
        {pagination.pages > 1 && (
          <div className="dining-payment-pagination">
            <span>
              Showing {((pagination.page - 1) * pagination.limit) + 1} to {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} records
            </span>
            <div className="dining-payment-pagination-actions">
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm"
                disabled={pagination.page <= 1}
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm"
                disabled={pagination.page >= pagination.pages}
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Detail Modal */}
      {selectedPayment && (
        <div className="serendib-pay-backdrop" role="presentation" onClick={() => setSelectedPayment(null)}>
          <div className="serendib-pay-modal dining-payment-detail-modal" role="dialog" aria-modal="true" aria-labelledby="payment-detail-title" onClick={(e) => e.stopPropagation()}>
            <div className="serendib-pay-header">
              <div className="serendib-pay-header-left">
                <div className="serendib-pay-badge-icon">
                  <FaShieldAlt />
                </div>
                <div>
                  <h3 className="serendib-pay-title" id="payment-detail-title">Transaction Details</h3>
                  <p className="serendib-pay-subtitle">Ref: {selectedPayment.paymentReference}</p>
                </div>
              </div>
              <button
                type="button"
                className="serendib-pay-close-btn"
                autoFocus
                onClick={() => setSelectedPayment(null)}
                aria-label="Close transaction details"
              >
                <FaTimes />
              </button>
            </div>

            <div className="serendib-pay-body">
              <div className="dining-payment-detail-grid">
                <div>
                  <span className="dining-payment-detail-label">Payment Reference:</span><br />
                  <strong>{selectedPayment.paymentReference}</strong>
                </div>
                <div>
                  <span className="dining-payment-detail-label">Status:</span><br />
                  <div className="dining-payment-detail-status">{getStatusBadge(selectedPayment.paymentStatus)}</div>
                  {selectedPayment.reconciliationRequired && <p role="status">{selectedPayment.reconciliationReason || "Payment reconciliation required"}</p>}
                </div>
                <div>
                  <span className="dining-payment-detail-label">Customer:</span><br />
                  <strong>{selectedPayment.user?.name}</strong><br />
                  <span className="dining-payment-detail-label">{selectedPayment.user?.email}</span>
                </div>
                <div>
                  <span className="dining-payment-detail-label">Authoritative Amount:</span><br />
                  <strong className="dining-payment-detail-amount">
                    Rs. {Number(selectedPayment.amount || 0).toLocaleString()} {selectedPayment.currency}
                  </strong>
                </div>
                <div>
                  <span className="dining-payment-detail-label">Gateway Transaction ID:</span><br />
                  <code className="dining-payment-detail-code">
                    {selectedPayment.gatewayTransactionId || selectedPayment.transactionId || 'Pending'}
                  </code>
                </div>
                <div>
                  <span className="dining-payment-detail-label">Gateway Method:</span><br />
                  <strong>{selectedPayment.gatewayMethod || selectedPayment.paymentMethod || 'Online'}</strong>
                </div>
                <div>
                  <span className="dining-payment-detail-label">Payment Purpose:</span><br />
                  <strong className="dining-payment-detail-purpose">{selectedPayment.purpose?.replace('_', ' ')}</strong>
                </div>
                <div>
                  <span className="dining-payment-detail-label">Confirmation Date:</span><br />
                  <strong>{selectedPayment.confirmedAt ? new Date(selectedPayment.confirmedAt).toLocaleString() : 'Pending confirmation'}</strong>
                </div>
              </div>

              {/* Refund Info if exists */}
              {selectedPayment.refundAmount > 0 && (
                <div className="dining-payment-refund-summary">
                  <strong>Refund Processed:</strong> Rs. {Number(selectedPayment.refundAmount).toLocaleString()}<br />
                  <strong>Reason:</strong> {selectedPayment.refundReason || 'N/A'}<br />
                  <strong>Processed By:</strong> {selectedPayment.refundedBy?.name || 'Staff'}<br />
                  <strong>Date:</strong> {selectedPayment.refundDate ? new Date(selectedPayment.refundDate).toLocaleString() : 'N/A'}
                </div>
              )}
              {!!selectedPayment.refundHistory?.length && <div><h4>Refund and reversal history</h4><ul>{selectedPayment.refundHistory.map((refund, index) => <li key={`${refund.idempotencyKey}-${index}`}>{new Date(refund.refundedAt).toLocaleString()} · Rs. {Number(refund.amount).toLocaleString()} · {refund.reason}{refund.reference ? ` · Ref ${refund.reference}` : ''}</li>)}</ul></div>}

              {/* Audit History Log */}
              {selectedPayment.auditLog && selectedPayment.auditLog.length > 0 && (
                <div>
                  <h4 className="dining-payment-audit-title">
                    Audit History & Lifecycle
                  </h4>
                  <div className="dining-payment-audit-list">
                    {selectedPayment.auditLog.map((log, index) => (
                      <div key={index} className={`dining-payment-audit-row${index === selectedPayment.auditLog.length - 1 ? ' is-last' : ''}`}>
                        <div>
                          <strong>{log.action}</strong>
                          <span>{new Date(log.timestamp).toLocaleString()}</span>
                        </div>
                        {log.notes && <div className="dining-payment-audit-notes">{log.notes}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="dining-payment-modal-actions">
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  onClick={() => setSelectedPayment(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Refund Processing Modal */}
      {refundModalPayment && (
        <div className="serendib-pay-backdrop" role="presentation" onClick={() => !processingRefund && setRefundModalPayment(null)}>
          <div className="serendib-pay-modal dining-payment-refund-modal" role="dialog" aria-modal="true" aria-labelledby="payment-refund-title" onClick={(e) => e.stopPropagation()}>
            <div className="serendib-pay-header">
              <div className="serendib-pay-header-left">
                <div className="serendib-pay-badge-icon dining-payment-refund-icon">
                  <FaUndo />
                </div>
                <div>
                  <h3 className="serendib-pay-title" id="payment-refund-title">Process Payment Refund</h3>
                  <p className="serendib-pay-subtitle">Ref: {refundModalPayment.paymentReference}</p>
                </div>
              </div>
              <button
                type="button"
                className="serendib-pay-close-btn"
                autoFocus
                onClick={() => setRefundModalPayment(null)}
                disabled={processingRefund}
                aria-label="Close refund dialog"
              >
                <FaTimes />
              </button>
            </div>

            <form onSubmit={handleSubmitRefund} className="serendib-pay-body">
              <div className="dining-payment-refund-warning">
                <FaExclamationTriangle aria-hidden="true" />
                Refunds deduct directly from verified hospitality revenue and update linked booking and folio records.
              </div>

              <div>
                <label htmlFor="dining-refund-amount" className="dining-payment-form-label">
                  Refund Amount (LKR)
                </label>
                <input
                  id="dining-refund-amount"
                  type="number"
                  step="0.01"
                  max={refundModalPayment.amount - (refundModalPayment.refundAmount || 0)}
                  min="1"
                  required
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                />
                <span className="dining-payment-form-help">
                  Maximum refundable: Rs. {(refundModalPayment.amount - (refundModalPayment.refundAmount || 0)).toLocaleString()}
                </span>
              </div>

              <div>
                <label htmlFor="dining-refund-reason" className="dining-payment-form-label">
                  Reason for Refund
                </label>
                <textarea
                  id="dining-refund-reason"
                  rows="3"
                  required
                  placeholder="State the customer or managerial justification for this refund..."
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                />
              </div>

              {['Card', 'PayHere'].includes(refundModalPayment.paymentMethod) && <div>
                <label htmlFor="dining-refund-reference" className="dining-payment-form-label">External refund confirmation reference</label>
                <input id="dining-refund-reference" required maxLength="120" value={refundReference} onChange={event => setRefundReference(event.target.value)} />
              </div>}

              <div className="dining-payment-modal-actions">
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  onClick={() => setRefundModalPayment(null)}
                  disabled={processingRefund}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={processingRefund}
                >
                  <FaUndo />
                  <span>{processingRefund ? 'Processing Refund...' : 'Authorize Refund'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
};

export default AdminPayments;
