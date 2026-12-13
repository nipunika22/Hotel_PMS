// frontend/src/pages/ReservationDetails.js
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { 
  FaArrowLeft,
  FaBed,
  FaCalendarAlt,
  FaCheckCircle,
  FaClock,
  FaCreditCard,
  FaEdit,
  FaEnvelope,
  FaFileInvoiceDollar,
  FaGlobe,
  FaMoneyBillWave,
  FaMoon,
  FaPhone,
  FaReceipt,
  FaTimes,
  FaUser,
  FaUsers,
  FaWallet
} from 'react-icons/fa';
import { reservationAPI, guestExpenseAPI, invoiceAPI, paymentAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { toast } from 'react-toastify';
import { format } from 'date-fns';
import { bookingSourceLabel } from '../utils/bookingSource';
import '../components/PaymentModal.css';
import './ReservationDetails.css';

const getLocalDateTimeValue = (date = new Date()) => {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
};

const formatLkr = (amount) => {
  const value = amount === null || amount === undefined || amount === '' ? 0 : Number(amount);
  return Number.isFinite(value)
    ? `LKR ${value.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : 'LKR —';
};

const ReservationDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [reservation, setReservation] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [expenses, setExpenses] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentHistoryError, setPaymentHistoryError] = useState('');

  // Payment Recording Modal State
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    paymentMethod: 'Cash',
    paymentDate: getLocalDateTimeValue(),
    transactionReference: '',
    notes: ''
  });
  const paymentKeyRef = useRef(null);

  const staffRoles = ['admin', 'staff', 'finance', 'manager', 'super_admin'];
  const isAuthorizedStaff = user && staffRoles.includes((user.role || '').toLowerCase());

  useEffect(() => {
    fetchReservation();
    fetchInvoice();
    fetchExpenses();
    fetchPayments();
  }, [id]);

  const fetchReservation = async () => {
    try {
      const response = await reservationAPI.getReservation(id);
      setReservation(response.data);
    } catch (error) {
      toast.error('Failed to load reservation');
      navigate('/reservations');
    } finally {
      setLoading(false);
    }
  };

  const fetchInvoice = async () => {
    try {
      const response = await invoiceAPI.getInvoicesByReservation(id);
      setInvoice(Array.isArray(response?.data) ? response.data[0] || null : null);
    } catch (error) {
      console.warn('Failed to load reservation invoice:', error);
      setInvoice(null);
    }
  };

  const fetchExpenses = async () => {
    try {
      const response = await guestExpenseAPI.getExpensesByReservation(id);
      setExpenses(response.data.expenses || []);
    } catch (error) {
      console.error('Failed to load expenses');
      setExpenses([]);
    }
  };

  const fetchPayments = async () => {
    try {
      setPaymentsLoading(true);
      setPaymentHistoryError('');
      const response = await reservationAPI.getPayments(id);
      setPayments(Array.isArray(response?.data) ? response.data : []);
    } catch (error) {
      console.warn('Failed to load reservation payment ledger:', error);
      setPaymentHistoryError(error.response?.data?.error || 'Payment history could not be loaded.');
      setPayments([]);
    } finally {
      setPaymentsLoading(false);
    }
  };

  // Financial calculations
  const totalAmount = Number(invoice?.totalAmount ?? reservation?.totalAmount ?? 0);
  const paymentRecords = Array.isArray(payments) ? payments : [];
  const validPayments = paymentRecords.filter((p) => (
    p.paymentStatus === 'completed' || p.paymentStatus === 'partially_refunded'
  ));
  const ledgerPaid = validPayments.reduce((sum, p) => (
    sum + Math.max(0, Number(p.amount || 0) - Number(p.refundAmount || 0))
  ), 0);
  const totalPaid = invoice
    ? Number(invoice.totalPaid ?? invoice.advancePaid ?? 0)
    : ledgerPaid > 0 ? ledgerPaid : Number(reservation?.advancePayment || 0);
  const outstandingBalance = Math.max(0, totalAmount - totalPaid);
  const isFullyPaid = totalAmount > 0 && outstandingBalance <= 0;
  const paidPercentage = totalAmount > 0
    ? Math.min(100, Math.max(0, (totalPaid / totalAmount) * 100))
    : 0;
  const invoiceHistoryOnly = (Array.isArray(invoice?.payments) ? invoice.payments : [])
    .filter((invoicePayment) => !paymentRecords.some((payment) => {
      const paymentReferences = [payment.paymentReference, payment.transactionId].filter(Boolean).map(String);
      if (invoicePayment.transactionId && paymentReferences.includes(String(invoicePayment.transactionId))) return true;
      return Number(payment.amount) === Number(invoicePayment.amount) &&
        payment.paymentDate &&
        invoicePayment.paymentDate &&
        Math.abs(new Date(payment.paymentDate).getTime() - new Date(invoicePayment.paymentDate).getTime()) < 60000;
    }))
    .map((payment, index) => ({
      ...payment,
      _id: payment._id || `invoice-history-${index}`,
      paymentReference: payment.transactionId || '',
      isInvoicePayment: true,
      auditLog: []
    }));
  const paymentHistory = [...paymentRecords, ...invoiceHistoryOnly]
    .sort((left, right) => new Date(right.paymentDate || right.createdAt || 0) - new Date(left.paymentDate || left.createdAt || 0));
  const recordedPaymentStatus = String(invoice?.paymentStatus || reservation?.paymentStatus || '').toLowerCase();
  const paymentStatus = recordedPaymentStatus === 'refunded'
    ? 'Refunded'
    : isFullyPaid
      ? 'Fully Paid'
      : totalPaid > 0
        ? 'Partially Paid'
        : 'Unpaid';

  const handleOpenPaymentModal = () => {
    setPaymentForm({
      amount: outstandingBalance > 0 ? outstandingBalance : '',
      paymentMethod: reservation?.paymentMethod && reservation.paymentMethod !== 'Unspecified' ? reservation.paymentMethod : 'Cash',
      paymentDate: getLocalDateTimeValue(),
      transactionReference: '',
      notes: ''
    });
    paymentKeyRef.current = `RES-PAY-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setShowPaymentModal(true);
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    const enteredAmount = Number(paymentForm.amount);

    if (!Number.isFinite(enteredAmount) || enteredAmount <= 0) {
      toast.error('Payment amount must be greater than zero');
      return;
    }

    if (enteredAmount > outstandingBalance) {
      toast.error(`Payment amount cannot exceed outstanding balance of ${formatLkr(outstandingBalance)}`);
      return;
    }
    if (!paymentForm.paymentMethod) {
      toast.error('Select a payment method');
      return;
    }
    const parsedPaymentDate = new Date(paymentForm.paymentDate);
    if (!paymentForm.paymentDate || !Number.isFinite(parsedPaymentDate.getTime())) {
      toast.error('Enter a valid payment date and time');
      return;
    }

    try {
      setSubmittingPayment(true);
      await paymentAPI.recordPayment({
        reservationId: id,
        ...(invoice ? { invoiceId: invoice._id } : {}),
        amount: enteredAmount,
        paymentMethod: paymentForm.paymentMethod,
        paymentDate: parsedPaymentDate,
        transactionReference: paymentForm.transactionReference.trim() || undefined,
        notes: paymentForm.notes.trim() || undefined,
        idempotencyKey: paymentKeyRef.current
      });

      toast.success(`Payment of ${formatLkr(enteredAmount)} recorded successfully!`);
      setShowPaymentModal(false);
      paymentKeyRef.current = null;
      setPaymentForm({
        amount: '',
        paymentMethod: 'Cash',
        paymentDate: getLocalDateTimeValue(),
        transactionReference: '',
        notes: ''
      });

      // Refresh reservation and payment history concurrently
      await Promise.all([fetchReservation(), fetchInvoice(), fetchPayments()]);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to record payment');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleMarkAsPaid = async (expenseId) => {
    try {
      await guestExpenseAPI.updateExpense(expenseId, { paymentStatus: 'Paid' });
      toast.success('Expense marked as paid');
      fetchExpenses();
    } catch (error) {
      toast.error('Failed to update expense');
    }
  };

  const handleAddToBill = async (expenseId) => {
    try {
      await guestExpenseAPI.updateExpense(expenseId, { paymentStatus: 'Added to Bill' });
      toast.success('Expense added to bill');
      fetchExpenses();
    } catch (error) {
      toast.error('Failed to update expense');
    }
  };

  const handleCheckIn = async () => {
    try {
      await reservationAPI.checkIn(id);
      toast.success('Guest checked in successfully');
      fetchReservation();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to check in');
    }
  };

  const handleCheckOut = async () => {
    try {
      await reservationAPI.checkOut(id);
      toast.success('Guest checked out successfully');
      fetchReservation();
      const invoiceRes = await invoiceAPI.getInvoicesByReservation(id);
      if (invoiceRes.data && invoiceRes.data.length > 0) {
        navigate(`/invoices/${invoiceRes.data[0]._id}`);
      }
    } catch (error) {
      const { error: message, invoiceId } = error.response?.data || {};
      if (invoiceId) {
        toast.warning(message);
        navigate(`/invoices/${invoiceId}`);
      } else {
        toast.error(message || 'Failed to check out');
      }
    }
  };

  const handleCancel = async () => {
    if (!window.confirm('Are you sure you want to cancel this reservation?')) return;
    try {
      await reservationAPI.cancelReservation(id);
      toast.success('Reservation cancelled');
      navigate('/reservations');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to cancel');
    }
  };

  const getStatusBadge = (status) => {
    const classes = {
      'Confirmed': 'rd-badge--blue',
      'Checked-In': 'rd-badge--green',
      'Checked-Out': 'rd-badge--neutral',
      'Cancelled': 'rd-badge--red',
      'No-Show': 'rd-badge--neutral'
    };
    return <span className={`rd-badge ${classes[status] || 'rd-badge--neutral'}`}>{status}</span>;
  };

  const getPaymentStatusBadge = (status) => {
    const classes = {
      'Pending': 'rd-badge--amber',
      'Partial': 'rd-badge--amber',
      'Unpaid': 'rd-badge--red',
      'Partially Paid': 'rd-badge--amber',
      'Fully Paid': 'rd-badge--green',
      'Paid': 'rd-badge--green',
      'Refunded': 'rd-badge--neutral'
    };
    return <span className={`rd-badge ${classes[status] || 'rd-badge--amber'}`}>{status}</span>;
  };

  const getTotalExpenses = () => {
    if (!Array.isArray(expenses)) return 0;
    return expenses.reduce((sum, exp) => sum + Number(exp.totalAmount || 0), 0);
  };

  if (loading) {
    return <div className="loading"><div className="spinner"></div></div>;
  }

  if (!reservation) {
    return <div className="empty-state"><h3>Reservation not found</h3></div>;
  }

  return (
    <div className="reservation-details-page">
      {/* Topbar */}
      <div className="rd-page-header">
        <div className="rd-heading-group">
          <button type="button" onClick={() => navigate('/reservations')} className="rd-back-button">
            <FaArrowLeft /> <span>Reservations</span>
          </button>
          <div className="rd-heading-copy">
            <span className="rd-eyebrow">STAYS / RESERVATIONS</span>
            <h1>Reservation Details</h1>
            <div className="rd-header-meta">
              <span className="rd-reservation-reference">#{reservation.reservationNumber || reservation._id}</span>
              {getStatusBadge(reservation.status)}
              {getPaymentStatusBadge(paymentStatus)}
            </div>
          </div>
        </div>
        <div className="rd-header-actions">
          {isAuthorizedStaff && reservation.status !== 'Cancelled' && outstandingBalance > 0 && paymentStatus !== 'Refunded' && (
            <button onClick={handleOpenPaymentModal} className="rd-primary-action">
              <FaMoneyBillWave /> Record Payment
            </button>
          )}

          {reservation.status === 'Confirmed' && (
            <button onClick={handleCheckIn} className="btn btn-primary rd-action-button">
              Check In
            </button>
          )}
          {reservation.status === 'Checked-In' && (
            <>
              <button onClick={() => navigate('/expenses/new')} className="btn btn-primary rd-action-button">
                <FaReceipt /> Add Expense
              </button>
              <button onClick={handleCheckOut} className="btn btn-warning rd-action-button">
                Check Out
              </button>
            </>
          )}
          {reservation.status !== 'Checked-Out' && reservation.status !== 'Cancelled' && (
            <>
              <button onClick={() => navigate(`/reservations/${id}/edit`)} className="btn btn-outline rd-action-button">
                <FaEdit /> Edit
              </button>
              <button onClick={handleCancel} className="btn btn-danger rd-action-button">
                Cancel
              </button>
            </>
          )}
          {invoice && (
            <button type="button" onClick={() => navigate(`/invoices/${invoice._id}`)} className="rd-action-button rd-invoice-action">
              <FaFileInvoiceDollar /> Invoice
            </button>
          )}
        </div>
      </div>

      <div className="content-wrapper">
        {/* 1. Primary Reservation Summary */}
        <div className="card rd-card rd-overview-card">
          <div className="rd-section-heading">
            <div>
              <span className="rd-eyebrow">GUEST & STAY</span>
              <h2>Reservation overview</h2>
            </div>
            <span className="rd-created-date">
              <FaClock />
              Created {reservation.createdAt ? format(new Date(reservation.createdAt), 'MMM dd, yyyy') : 'Date not recorded'}
            </span>
          </div>
          <div className="form-grid rd-info-grid">
            <h4><FaGlobe /> Booking & attribution</h4>
            <div>
              <label className="form-label"><FaGlobe /> Booking Source</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b', fontWeight: '600' }}>
                {bookingSourceLabel(reservation.bookingSource || 'direct')}
              </div>
            </div>
            {reservation.travelAgent && (
              <>
                <div>
                  <label className="form-label"><FaUser /> Travel Agent</label>
                  <div style={{ padding: '0.625rem 0', color: '#1e293b', fontWeight: '600' }}>
                    {reservation.travelAgent.companyName || reservation.travelAgent.agentName || 'Registered travel agent'}
                  </div>
                </div>
                <div>
                  <label className="form-label">Agent Code</label>
                  <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                    {reservation.travelAgent.agentCode || 'Not recorded'}
                  </div>
                </div>
                <div>
                  <label className="form-label">Commission Rate Snapshot</label>
                  <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                    {reservation.commissionRateSnapshot !== null && reservation.commissionRateSnapshot !== undefined
                      ? `${Number(reservation.commissionRateSnapshot).toFixed(2)}%`
                      : 'Not recorded'}
                  </div>
                </div>
              </>
            )}
            <div>
              <label className="form-label"><FaClock /> Created By</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                {reservation.createdBy?.name || reservation.createdBy?.email || 'Not recorded'}
              </div>
            </div>
            <h4><FaUser /> Guest information</h4>
            <div>
              <label className="form-label"><FaUser /> Guest Name</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b', fontWeight: '600' }}>
                {reservation.guest?.firstName} {reservation.guest?.lastName}
              </div>
            </div>
            <div>
              <label className="form-label"><FaPhone /> Phone</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                {reservation.guest?.phone || 'Not provided'}
              </div>
            </div>
            <div>
              <label className="form-label"><FaEnvelope /> Email</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                {reservation.guest?.email || 'Not provided'}
              </div>
            </div>
            <h4><FaBed /> Room & stay</h4>
            <div>
              <label className="form-label"><FaBed /> Room</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b', fontWeight: '600' }}>
                {reservation.room?.roomNumber ? `Room ${reservation.room.roomNumber} (${reservation.roomType})` : reservation.roomType}
              </div>
            </div>
            <div>
              <label className="form-label"><FaCalendarAlt /> Check-In Date</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                {format(new Date(reservation.checkInDate), 'MMM dd, yyyy')}
              </div>
            </div>
            <div>
              <label className="form-label"><FaCalendarAlt /> Check-Out Date</label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                {format(new Date(reservation.checkOutDate), 'MMM dd, yyyy')}
              </div>
            </div>
            <div>
              <label className="form-label"><FaMoon /> Stay & guest count <FaUsers /></label>
              <div style={{ padding: '0.625rem 0', color: '#1e293b' }}>
                {reservation.numberOfNights} nights · {reservation.numberOfAdults} adult{Number(reservation.numberOfAdults) === 1 ? '' : 's'} · {reservation.numberOfChildren} child{Number(reservation.numberOfChildren) === 1 ? '' : 'ren'}
              </div>
            </div>
          </div>
        </div>

        {/* 2. Payment Information */}
        <div className="card rd-card rd-payment-card">
          <div className="rd-section-heading rd-payment-heading">
            <div>
              <span className="rd-eyebrow">FINANCIAL SUMMARY</span>
              <h2><FaWallet /> Payment overview</h2>
              <p>Reservation collections and remaining balance</p>
            </div>
            {isAuthorizedStaff && reservation.status !== 'Cancelled' && paymentStatus !== 'Refunded' && (
              <button
                type="button"
                onClick={handleOpenPaymentModal}
                disabled={isFullyPaid || outstandingBalance <= 0}
                className={`rd-primary-action ${isFullyPaid ? 'rd-action-settled' : ''}`}
              >
                <FaMoneyBillWave /> {isFullyPaid ? 'Fully Paid' : 'Record Payment'}
              </button>
            )}
          </div>

          {/* Balance Breakdown Grid */}
          <div className="rd-payment-metrics">
            <div className="rd-metric rd-metric--total">
              <span className="rd-metric-label"><FaReceipt /> Total reservation</span>
              <div className="rd-metric-value">
                {formatLkr(totalAmount)}
              </div>
              <span className="rd-metric-note">Full amount payable</span>
            </div>

            <div className="rd-metric rd-metric--paid">
              <span className="rd-metric-label"><FaCheckCircle /> Total paid</span>
              <div className="rd-metric-value">
                {formatLkr(totalPaid)}
              </div>
              <span className="rd-metric-note">Successfully recorded</span>
            </div>

            <div className={`rd-metric ${outstandingBalance > 0 ? 'rd-metric--balance' : 'rd-metric--paid'}`}>
              <span className="rd-metric-label"><FaWallet /> Outstanding balance</span>
              <div className="rd-metric-value">
                {formatLkr(outstandingBalance)}
              </div>
              <span className="rd-metric-note">
                {outstandingBalance === 0 ? 'Fully settled' : 'Payment required before checkout'}
              </span>
            </div>

            <div className={`rd-metric rd-metric--status ${paymentStatus === 'Fully Paid' ? 'rd-metric--paid' : paymentStatus === 'Partially Paid' ? 'rd-metric--balance' : paymentStatus === 'Unpaid' ? 'rd-metric--unpaid' : ''}`}>
              <span className="rd-metric-label"><FaCreditCard /> Payment status</span>
              <div className="rd-metric-status">
                {getPaymentStatusBadge(paymentStatus)}
              </div>
              <span className="rd-metric-note">
                Method: <strong>{reservation.paymentMethod || 'Unspecified'}</strong>
              </span>
            </div>
          </div>

          <div className="rd-payment-progress" aria-label={`${paidPercentage.toFixed(0)}% of reservation paid`}>
            <div className="rd-progress-copy">
              <span>Payment progress</span>
              <strong>{paidPercentage.toFixed(0)}% paid</strong>
            </div>
            <div className="rd-progress-track" role="progressbar" aria-valuenow={paidPercentage} aria-valuemin="0" aria-valuemax="100">
              <span style={{ width: `${paidPercentage}%` }} />
            </div>
            <div className="rd-progress-foot">
              <span>Paid {formatLkr(totalPaid)}</span>
              <strong>{formatLkr(outstandingBalance)} remaining</strong>
            </div>
          </div>
        </div>

        {/* 3. Payment History */}
        <div className="card rd-card rd-history-card">
          <div className="rd-section-heading">
            <div>
              <span className="rd-eyebrow">TRANSACTION LEDGER</span>
              <h2>Payment history</h2>
              <p>Recorded transactions, newest first</p>
            </div>
            {!paymentsLoading && !paymentHistoryError && (
              <span className="rd-history-count">{paymentHistory.length} {paymentHistory.length === 1 ? 'transaction' : 'transactions'}</span>
            )}
          </div>

          {paymentHistoryError ? (
            <div role="alert" className="rd-history-error">
              <span>{paymentHistoryError}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={fetchPayments} disabled={paymentsLoading}>
                Retry
              </button>
            </div>
          ) : paymentsLoading ? (
            <div className="rd-history-loading">
              <div className="spinner" style={{ width: '24px', height: '24px', margin: '0 auto 0.5rem' }}></div>
              Loading payment history...
            </div>
          ) : paymentHistory.length === 0 ? (
            <div className="rd-empty-history">
              <span className="rd-empty-icon"><FaReceipt /></span>
              <p>No payment transactions yet</p>
              <span>
                {reservation.advancePayment > 0 
                  ? `An initial advance of ${formatLkr(reservation.advancePayment)} is recorded on the booking.`
                  : 'Click "Record Payment" to log front-desk cash, card, or transfer settlements.'}
              </span>
            </div>
          ) : (
            <div className="table-container rd-table-scroll">
              <table className="table rd-payment-table">
                <thead>
                  <tr>
                    <th>Date & Time</th>
                    <th>Payment Reference</th>
                    <th>Method</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Recorded By</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentHistory.map((p) => {
                    const staffUser = p.auditLog?.find((a) => a.performedBy)?.performedBy;
                    return (
                      <tr key={p._id}>
                        <td>
                          {p.paymentDate ? format(new Date(p.paymentDate), 'MMM dd, yyyy HH:mm') : format(new Date(p.createdAt), 'MMM dd, yyyy')}
                        </td>
                        <td>
                          <strong>{p.paymentReference || p.transactionId || 'Not recorded'}</strong>
                        </td>
                        <td>
                          <span className="rd-method-label"><FaCreditCard /> {p.paymentMethod || 'Not recorded'}</span>
                        </td>
                        <td>
                          <strong style={{ color: '#10b981' }}>
                            {formatLkr(p.amount)}
                          </strong>
                          {Number(p.refundAmount || 0) > 0 && (
                            <div style={{ fontSize: '0.75rem', color: '#ef4444' }}>
                              Refunded: -{formatLkr(p.refundAmount)}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`rd-badge ${p.paymentStatus === 'completed' ? 'rd-badge--green' : p.paymentStatus === 'refunded' ? 'rd-badge--red' : p.paymentStatus === 'partially_refunded' ? 'rd-badge--amber' : 'rd-badge--neutral'}`}>
                            {p.paymentStatus || 'Status not recorded'}
                          </span>
                        </td>
                        <td>
                          {staffUser?.name || staffUser?.email || 'Not recorded'}
                        </td>
                        <td style={{ fontSize: '0.85rem', color: '#64748b' }}>
                          {p.notes || 'Not recorded'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 4. Booking & Pricing Information */}
        <div className="card rd-card rd-pricing-card">
          <div className="rd-section-heading">
            <div>
              <span className="rd-eyebrow">CHARGES & ADJUSTMENTS</span>
              <h2>Booking price breakdown</h2>
            </div>
          </div>
          <div className="rd-price-lines">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Rate per night <small>× {reservation.numberOfNights || 0} nights</small></span>
              <strong>{formatLkr(reservation.ratePerNight)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Accommodation charges</span>
              <strong>{formatLkr(reservation.roomCharges)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Taxes & charges</span>
              <strong>{formatLkr(reservation.taxAmount)}</strong>
            </div>
            {reservation.discountAmount > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#10b981' }}>
                <span>Discount {reservation.discountReason && `(${reservation.discountReason})`}:</span>
                <strong>- {formatLkr(reservation.discountAmount)}</strong>
              </div>
            )}
            <div className="rd-price-total">
              <span><strong>Reservation total</strong></span>
              <strong>{formatLkr(totalAmount)}</strong>
            </div>
          </div>
        </div>

        {/* 4. Additional Expenses Card */}
        {reservation.status === 'Checked-In' && (
          <div className="card rd-card rd-extra-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
              <h3>Additional Expenses</h3>
              <button onClick={() => navigate('/expenses/new')} className="btn btn-sm btn-primary">
                <FaReceipt /> Add Expense
              </button>
            </div>

            {!Array.isArray(expenses) || expenses.length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
                No expenses added yet
              </div>
            ) : (
              <div className="table-container rd-expense-table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Category</th>
                      <th>Description</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.map((expense) => (
                      <tr key={expense._id}>
                        <td>{format(new Date(expense.expenseDate), 'MMM dd, yyyy')}</td>
                        <td>{expense.category}</td>
                        <td>{expense.description}</td>
                        <td><strong>{formatLkr(expense.totalAmount)}</strong></td>
                        <td>
                          {expense.paymentStatus === 'Paid' && <span className="badge badge-success">Paid</span>}
                          {expense.paymentStatus === 'Pending' && <span className="badge badge-warning">Pending</span>}
                          {expense.paymentStatus === 'Added to Bill' && <span className="badge badge-info">Added to Bill</span>}
                        </td>
                        <td>
                          {expense.paymentStatus === 'Pending' && (
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                              <button
                                onClick={() => handleMarkAsPaid(expense._id)}
                                className="btn btn-sm btn-success"
                                title="Mark as Paid"
                              >
                                <FaMoneyBillWave /> Paid
                              </button>
                              <button
                                onClick={() => handleAddToBill(expense._id)}
                                className="btn btn-sm btn-info"
                                title="Add to Bill"
                              >
                                Add to Bill
                              </button>
                            </div>
                          )}
                          {expense.paymentStatus !== 'Pending' && (
                            <span style={{ color: '#64748b', fontSize: '0.875rem' }}>
                              {expense.paymentStatus}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ fontWeight: 'bold', background: '#f8fafc' }}>
                      <td colSpan="3" style={{ textAlign: 'right' }}>Total Expenses:</td>
                      <td>{formatLkr(getTotalExpenses())}</td>
                      <td colSpan="2"></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 5. Special Requests */}
        {reservation.specialRequests && (
          <div className="card rd-card rd-special-card">
            <h3 style={{ marginBottom: '1rem' }}>Special Requests</h3>
            <div style={{ padding: '0.625rem 0', color: '#1e293b', whiteSpace: 'pre-wrap' }}>
              {reservation.specialRequests}
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* RECORD PAYMENT MODAL                                              */}
      {/* ------------------------------------------------------------------ */}
      {showPaymentModal && (
        <div className="serendib-pay-backdrop rd-modal-backdrop" onClick={(e) => {
          if (e.target === e.currentTarget && !submittingPayment) setShowPaymentModal(false);
        }}>
          <div className="serendib-pay-modal rd-payment-modal" role="dialog" aria-modal="true" aria-labelledby="rd-payment-modal-title">
            <div className="serendib-pay-header">
              <div className="serendib-pay-header-left">
                <div className="serendib-pay-badge-icon">
                  <FaMoneyBillWave />
                </div>
                <div>
                  <h3 className="serendib-pay-title" id="rd-payment-modal-title">Record Payment</h3>
                  <p className="serendib-pay-subtitle">
                    Reservation #{reservation.reservationNumber} · {reservation.guest?.firstName} {reservation.guest?.lastName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="serendib-pay-close-btn"
                onClick={() => setShowPaymentModal(false)}
                disabled={submittingPayment}
                aria-label="Close modal"
              >
                <FaTimes />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="rd-payment-form">
              <div className="rd-form-section-heading">
                <span>Reservation payment context</span>
                <small>Confirm the booking and balance before recording.</small>
              </div>
              <div className="payment-context-grid">
                <div><span>Reservation ID</span><strong>{reservation._id}</strong></div>
                <div><span>Guest Name</span><strong>{`${reservation.guest?.firstName || ''} ${reservation.guest?.lastName || ''}`.trim() || 'Not recorded'}</strong></div>
                <div><span>Total Reservation Amount</span><strong>{formatLkr(totalAmount)}</strong></div>
                <div><span>Previously Paid</span><strong>{formatLkr(totalPaid)}</strong></div>
                <div className="payment-context-balance"><span>Remaining Balance</span><strong>{formatLkr(outstandingBalance)}</strong></div>
              </div>

              <div className="rd-form-section-heading">
                <span>New payment details</span>
                <small>Fields marked with <strong>*</strong> are required.</small>
              </div>
              <div className="payment-quick-actions">
                <span>Quick select amount</span>
                <div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPaymentForm({ ...paymentForm, amount: outstandingBalance })}
                    disabled={submittingPayment || outstandingBalance <= 0}
                  >
                    Pay Full
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPaymentForm({ ...paymentForm, amount: Number((outstandingBalance / 2).toFixed(2)) })}
                    disabled={submittingPayment || outstandingBalance <= 0}
                  >
                    50%
                  </button>
                </div>
              </div>

              {/* Amount Input */}
              <div className="form-group">
                <label className="form-label required">
                  Payment amount (LKR) *
                </label>
                <input
                  type="number"
                  className="form-control"
                  placeholder="0.00"
                  min="0.01"
                  max={outstandingBalance}
                  step="0.01"
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
                  required
                  disabled={submittingPayment}
                  aria-describedby="rd-amount-help"
                />
                <div id="rd-amount-help" className="rd-field-help">
                  Maximum payable amount is {formatLkr(outstandingBalance)}
                </div>
                {Number(paymentForm.amount) > outstandingBalance && (
                  <div className="rd-field-error" role="alert">
                    Amount cannot exceed the remaining balance of {formatLkr(outstandingBalance)}.
                  </div>
                )}
              </div>

              {/* Payment Method */}
              <div className="form-group">
                <label className="form-label required">
                  Payment method *
                </label>
                <select
                  className="form-control"
                  value={paymentForm.paymentMethod}
                  onChange={(e) => setPaymentForm({ ...paymentForm, paymentMethod: e.target.value })}
                  required
                  disabled={submittingPayment}
                >
                  <option value="Cash">Cash (Front Desk)</option>
                  <option value="Card">Credit / Debit Card (POS)</option>
                  <option value="Bank Transfer">Bank Transfer / Cheque</option>
                </select>
              </div>

              {/* Payment Date & Reference */}
              <div className="payment-form-grid">
                <div className="form-group">
                  <label className="form-label required">
                    Payment date & time *
                  </label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    value={paymentForm.paymentDate}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })}
                    required
                    disabled={submittingPayment}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">
                    Transaction / reference number <span className="rd-optional-label">Optional</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. POS-9841 / Slip #"
                    value={paymentForm.transactionReference}
                    onChange={(e) => setPaymentForm({ ...paymentForm, transactionReference: e.target.value })}
                    disabled={submittingPayment}
                  />
                </div>
              </div>

              {/* Notes */}
              <div className="form-group">
                <label className="form-label">
                  Payment notes <span className="rd-optional-label">Optional</span>
                </label>
                <textarea
                  className="form-control"
                  rows="2"
                  placeholder="Additional notes for accounting ledger"
                  value={paymentForm.notes}
                  onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                  disabled={submittingPayment}
                />
              </div>

              {/* Live Balance Preview */}
              {Number(paymentForm.amount) > 0 && (
                <div style={{
                  background: Number(paymentForm.amount) > outstandingBalance ? '#fef2f2' : '#f0fdf4',
                  border: `1px solid ${Number(paymentForm.amount) > outstandingBalance ? '#fca5a5' : '#86efac'}`,
                  borderRadius: '0.5rem',
                  padding: '0.75rem 1rem',
                  fontSize: '0.875rem'
                }}>
                  {Number(paymentForm.amount) > outstandingBalance ? (
                    <span style={{ color: '#b91c1c', fontWeight: '600' }}>
                      Amount exceeds outstanding balance by {formatLkr(Number(paymentForm.amount) - outstandingBalance)}!
                    </span>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ color: '#166534' }}>Remaining Balance After Payment:</span>
                      <strong style={{ color: '#166534', fontSize: '1rem' }}>
                        {formatLkr(Math.max(0, outstandingBalance - Number(paymentForm.amount)))}
                      </strong>
                    </div>
                  )}
                </div>
              )}

              {/* Footer Actions */}
              <div className="rd-form-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowPaymentModal(false)}
                  disabled={submittingPayment}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rd-primary-action rd-submit-payment"
                  disabled={
                    submittingPayment ||
                    !paymentForm.amount ||
                    Number(paymentForm.amount) <= 0 ||
                    Number(paymentForm.amount) > outstandingBalance
                  }
                  aria-live="polite"
                >
                  {submittingPayment ? (
                    <>
                      <div className="spinner" style={{ width: '16px', height: '16px', borderWidth: '2px' }} />
                      Recording Payment...
                    </>
                  ) : (
                    <>
                      <FaCheckCircle /> Confirm & Record Payment
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReservationDetails;
