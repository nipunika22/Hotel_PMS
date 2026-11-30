// frontend/src/pages/InvoiceDetails.js
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { FaArrowLeft, FaPrint, FaDownload, FaMoneyBillWave, FaTimes, FaFileInvoiceDollar } from 'react-icons/fa';
import { eventAPI, invoiceAPI } from '../services/api';
import { toast } from 'react-toastify';
import { format } from 'date-fns';
import './Invoices.css';

const formatLkr = (value) => `LKR ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const InvoiceDetails = ({ eventInvoice = false }) => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentData, setPaymentData] = useState({
    amount: 0,
    paymentMethod: 'Cash',
    transactionReference: '',
    notes: ''
  });
  const paymentKeyRef = useRef(null);

  useEffect(() => {
    fetchInvoice();
  }, [id]);

  const fetchInvoice = async () => {
    try {
      const response = eventInvoice
        ? await eventAPI.getMyEventInvoice(id)
        : await invoiceAPI.getInvoice(id);
      const invoiceData = eventInvoice ? response.data.invoice : response.data;
      setInvoice(invoiceData);
      setPaymentData(prev => ({
        ...prev,
        amount: Math.max(0, Number(invoiceData.totalAmount || 0) - Number(invoiceData.totalPaid ?? invoiceData.advancePaid ?? 0))
      }));
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to load invoice');
      navigate(eventInvoice ? '/my-bookings' : '/invoices');
    } finally {
      setLoading(false);
    }
  };

  const openPaymentForm = () => {
    paymentKeyRef.current = `INV-PAY-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setPaymentData({
      amount: Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.totalPaid ?? invoice.advancePaid ?? 0)),
      paymentMethod: 'Cash',
      transactionReference: '',
      notes: ''
    });
    setShowPaymentForm(true);
  };

  const closePaymentForm = () => {
    if (submittingPayment) return;
    setShowPaymentForm(false);
    paymentKeyRef.current = null;
  };

  const handlePayment = async (e) => {
    e.preventDefault();
    const balanceDue = Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.totalPaid ?? invoice.advancePaid ?? 0));

    if (!Number.isFinite(Number(paymentData.amount)) || Number(paymentData.amount) <= 0) {
      toast.error('Payment amount must be greater than 0');
      return;
    }

    if (Number(paymentData.amount) > balanceDue) {
      toast.error('Payment amount cannot exceed balance due');
      return;
    }

    try {
      setSubmittingPayment(true);
      await invoiceAPI.addPayment(id, {
        amount: Number(paymentData.amount),
        paymentMethod: paymentData.paymentMethod,
        transactionReference: paymentData.transactionReference.trim() || undefined,
        notes: paymentData.notes.trim() || undefined,
        idempotencyKey: paymentKeyRef.current
      });
      toast.success('Payment added successfully');
      setShowPaymentForm(false);
      paymentKeyRef.current = null;
      await fetchInvoice();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to add payment');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const getStatusBadge = (status) => {
    const classes = {
      'Draft': 'badge-secondary',
      'Issued': 'badge-info',
      'Cancelled': 'badge-secondary',
      'Unpaid': 'badge-danger',
      'Partial': 'badge-warning',
      'Paid': 'badge-success',
      'Refunded': 'badge-secondary'
    };
    return <span className={`badge ${classes[status]}`}>{status === 'Paid' ? 'Fully Paid' : status}</span>;
  };

  if (loading) {
    return <div className="loading"><div className="spinner"></div></div>;
  }

  if (!invoice) {
    return <div className="empty-state"><h3>Invoice not found</h3></div>;
  }

  const balanceDue = Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.totalPaid ?? invoice.advancePaid ?? 0));

  return (
    <div className="invoice-details-page">
      <div className="topbar invoice-detail-toolbar no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button onClick={() => navigate('/invoices')} className="btn btn-outline">
            <FaArrowLeft /> Back
          </button>
          <h1 className="topbar-title">Invoice Details</h1>
        </div>
        <div className="topbar-actions">
          {!eventInvoice && balanceDue > 0 && invoice.paymentStatus !== 'Refunded' && (
            <button onClick={openPaymentForm} className="btn btn-success">
              <FaMoneyBillWave /> Record Balance Payment
            </button>
          )}
          <button onClick={handlePrint} className="btn btn-primary">
            <FaPrint /> Print
          </button>
          <button onClick={handlePrint} className="btn btn-outline">
            <FaDownload /> Save as PDF
          </button>
        </div>
      </div>

      <div className="content-wrapper invoice-details-content">
        {/* Balance payment modal */}
        {showPaymentForm && (
          <div
            className="no-print invoice-payment-overlay"
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) closePaymentForm();
            }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1000,
              background: 'rgba(15, 23, 42, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem'
            }}
          >
            <div className="card invoice-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="balance-payment-title">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                <h3 id="balance-payment-title" style={{ margin: 0 }}>Record Balance Payment</h3>
                <button type="button" className="btn btn-outline" onClick={closePaymentForm} disabled={submittingPayment} aria-label="Close payment dialog">
                  <FaTimes />
                </button>
              </div>
              <form onSubmit={handlePayment}>
                <div className="invoice-payment-balance">
                  <strong>Current Outstanding Balance</strong>
                  <strong>{formatLkr(balanceDue)}</strong>
                </div>
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label required">Amount (LKR)</label>
                  <input
                    type="number"
                    className="form-control"
                    value={paymentData.amount}
                    onChange={(e) => setPaymentData({ ...paymentData, amount: e.target.value })}
                    max={balanceDue}
                    min="0.01"
                    step="0.01"
                    required
                  />
                  <div className="form-help">Maximum: {formatLkr(balanceDue)}</div>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ marginTop: '0.5rem' }}
                    onClick={() => setPaymentData({ ...paymentData, amount: balanceDue })}
                  >
                    Pay Full Balance
                  </button>
                </div>

                <div className="form-group">
                  <label className="form-label required">Payment Method</label>
                  <select
                    className="form-control"
                    value={paymentData.paymentMethod}
                    onChange={(e) => setPaymentData({ ...paymentData, paymentMethod: e.target.value })}
                    required
                  >
                    <option value="Cash">Cash</option>
                    <option value="Card">Card</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Transaction Reference</label>
                  <input
                    type="text"
                    className="form-control"
                    value={paymentData.transactionReference}
                    onChange={(e) => setPaymentData({ ...paymentData, transactionReference: e.target.value })}
                    placeholder="Optional"
                  />
                </div>

                <div className="form-group full-width">
                  <label className="form-label">Notes</label>
                  <textarea
                    className="form-control"
                    value={paymentData.notes}
                    onChange={(e) => setPaymentData({ ...paymentData, notes: e.target.value })}
                    rows="2"
                    placeholder="Payment notes"
                  />
                </div>
              </div>

              <div className="invoice-payment-actions">
                <button type="submit" className="btn btn-success" disabled={submittingPayment}>
                  {submittingPayment ? 'Recording...' : 'Confirm Payment'}
                </button>
                <button type="button" onClick={closePaymentForm} className="btn btn-secondary" disabled={submittingPayment}>
                  Cancel
                </button>
              </div>
              </form>
            </div>
          </div>
        )}

        {/* Invoice */}
        <div className="card invoice-print-card" id="invoice-content">
          {invoice.eventSnapshot && (
            <div className="invoice-document-header">
              <div className="invoice-document-header-row">
                <div className="invoice-hotel-brand">
                  {invoice.eventSnapshot.propertyLogo
                    ? <img src={invoice.eventSnapshot.propertyLogo} alt="" style={{ width: 52, height: 52, objectFit: 'contain' }} />
                    : <span className="invoice-brand-mark"><FaFileInvoiceDollar aria-hidden="true" /></span>}
                  <div>
                    <h1>{invoice.eventSnapshot.propertyName || 'HotelPMS'}</h1>
                    <div>{invoice.eventSnapshot.propertyAddress}</div>
                    {invoice.eventSnapshot.propertyPhone && <div>{invoice.eventSnapshot.propertyPhone}</div>}
                  </div>
                </div>
              </div>
            </div>
          )}
          {/* Header */}
          {!invoice.eventSnapshot && (
            <div className="invoice-document-header">
              <div className="invoice-document-header-row">
                <div className="invoice-hotel-brand">
                  <span className="invoice-brand-mark"><FaFileInvoiceDollar aria-hidden="true" /></span>
                  <div><h1>HotelPMS</h1><div>Hotel Management System</div></div>
                </div>
                <div className="invoice-document-meta">
                  <h2>INVOICE</h2>
                  <div><strong>Invoice #:</strong> {invoice.invoiceNumber}</div>
                  <div><strong>Invoice Date:</strong> {format(new Date(invoice.invoiceDate), 'MMM dd, yyyy')}</div>
                  <div className="invoice-status-pair"><span>Invoice Status</span>{getStatusBadge(invoice.status || 'Issued')}</div>
                  <div className="invoice-status-pair"><span>Payment Status</span>{getStatusBadge(invoice.paymentStatus)}</div>
                </div>
              </div>
            </div>
          )}

          {/* Guest & Reservation Info */}
          <div className="invoice-parties-grid">
            <div className="invoice-party-card">
              <h3>Bill To</h3>
              <div>
                <strong>{invoice.eventSnapshot?.customerName || `${invoice.guest?.firstName || ''} ${invoice.guest?.lastName || ''}`.trim()}</strong><br />
                {invoice.billingAddress?.name && invoice.billingAddress.name !== `${invoice.guest?.firstName} ${invoice.guest?.lastName}` && (
                  <>{invoice.billingAddress.name}<br /></>
                )}
                {invoice.eventSnapshot?.email || invoice.guest?.email}<br />
                {invoice.eventSnapshot?.phone || invoice.guest?.phone}<br />
                {invoice.billingAddress?.street && (
                  <>
                    {invoice.billingAddress.street}<br />
                    {invoice.billingAddress.city}, {invoice.billingAddress.state} {invoice.billingAddress.zipCode}
                  </>
                )}
              </div>
            </div>

            <div className="invoice-party-card">
              <h3>{invoice.eventSnapshot ? 'Event Details' : 'Reservation Details'}</h3>
              <div>
                {invoice.eventSnapshot ? (
                  <>
                    <strong>Booking #:</strong> {invoice.eventSnapshot.confirmationNumber}<br />
                    <strong>Event:</strong> {invoice.eventSnapshot.eventType}<br />
                    <strong>Venue:</strong> {invoice.eventSnapshot.venueName}{invoice.eventSnapshot.venueLocation ? ` · ${invoice.eventSnapshot.venueLocation}` : ''}<br />
                    <strong>Date &amp; Time:</strong> {invoice.eventSnapshot.eventDate} · {invoice.eventSnapshot.startTime}–{invoice.eventSnapshot.endTime}<br />
                    <strong>Actual Guests:</strong> {invoice.eventSnapshot.actualGuestCount}<br />
                  </>
                ) : (
                  <>
                    <strong>Reservation #:</strong> {invoice.reservation?.reservationNumber}<br />
                    <strong>Check-In:</strong> {format(new Date(invoice.checkInDate), 'MMM dd, yyyy')}<br />
                    <strong>Check-Out:</strong> {format(new Date(invoice.checkOutDate), 'MMM dd, yyyy')}<br />
                    <strong>Number of Nights:</strong> {invoice.numberOfNights}<br />
                  </>
                )}
                {invoice.travelAgent && (
                  <>
                    <strong>Travel Agent:</strong> {invoice.travelAgent.companyName} ({invoice.travelAgent.agentCode})
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Room Charges */}
          <div className="invoice-detail-section">
            <h3>{invoice.eventSnapshot ? 'Event Charges' : 'Room Charges'}</h3>
            <div className="table-container">
              <table className="table invoice-breakdown-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th style={{ textAlign: 'right' }}>{invoice.eventSnapshot ? 'Quantity' : 'Nights'}</th>
                    <th style={{ textAlign: 'right' }}>Rate</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.eventSnapshot ? (
                    <>
                      <tr><td>Venue rental — {invoice.eventSnapshot.venueName}</td><td style={{ textAlign: 'right' }}>1</td><td className="invoice-money">{formatLkr(invoice.eventSnapshot.venueRentalFee)}</td><td className="invoice-money">{formatLkr(invoice.eventSnapshot.venueRentalFee)}</td></tr>
                      <tr><td>{invoice.eventSnapshot.foodPackageName} — {invoice.eventSnapshot.actualGuestCount} guests</td><td style={{ textAlign: 'right' }}>{invoice.eventSnapshot.actualGuestCount}</td><td className="invoice-money">{formatLkr(invoice.eventSnapshot.foodPricePerPerson)}</td><td className="invoice-money">{formatLkr(invoice.eventSnapshot.foodCost)}</td></tr>
                      {(invoice.eventSnapshot.additionalServices || []).map((item, index) => <tr key={`service-${index}`}><td>Additional service: {item.description}</td><td style={{ textAlign: 'right' }}>{item.quantity || 1}</td><td className="invoice-money">{formatLkr(item.unitPrice ?? item.amount)}</td><td className="invoice-money">{formatLkr(item.amount)}</td></tr>)}
                      {(invoice.eventSnapshot.additionalExpenses || []).map((item, index) => <tr key={`expense-${index}`}><td>Additional expense: {item.description}</td><td style={{ textAlign: 'right' }}>{item.quantity || 1}</td><td className="invoice-money">{formatLkr(item.unitPrice ?? item.amount)}</td><td className="invoice-money">{formatLkr(item.amount)}</td></tr>)}
                    </>
                  ) : (
                    <tr>
                      <td>Room Accommodation</td>
                      <td style={{ textAlign: 'right' }}>{invoice.numberOfNights}</td>
                      <td className="invoice-money">{formatLkr(invoice.roomCharges / invoice.numberOfNights)}</td>
                      <td className="invoice-money"><strong>{formatLkr(invoice.roomCharges)}</strong></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Extra Expenses */}
          {!invoice.eventSnapshot && invoice.extraExpenses && invoice.extraExpenses.length > 0 && (
            <div className="invoice-detail-section">
              <h3>Additional Charges</h3>
              <div className="table-container">
                <table className="table invoice-breakdown-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Category</th>
                      <th>Description</th>
                      <th className="invoice-money">Quantity</th>
                      <th className="invoice-money">Unit Price</th>
                      <th className="invoice-money">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.extraExpenses.map((expense, index) => (
                      <tr key={index}>
                        <td>{format(new Date(expense.date), 'MMM dd')}</td>
                        <td>{expense.category}</td>
                        <td>{expense.description}</td>
                        <td className="invoice-money">{expense.quantity ?? '—'}</td>
                        <td className="invoice-money">{expense.unitPrice != null ? formatLkr(expense.unitPrice) : '—'}</td>
                        <td className="invoice-money">{formatLkr(expense.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ fontWeight: 'bold' }}>
                      <td colSpan="5" className="invoice-money">Total Extra Charges:</td>
                      <td className="invoice-money">{formatLkr(invoice.totalExtraExpenses)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Totals */}
          <div className="invoice-totals-section">
            <div className="invoice-totals">
              <div className="invoice-total-row">
                <span>Subtotal:</span>
                <span>{formatLkr(invoice.subtotal)}</span>
              </div>

              {invoice.taxAmount > 0 && (
                <div className="invoice-total-row">
                  <span>Tax ({invoice.taxPercentage}%):</span>
                  <span>{formatLkr(invoice.taxAmount)}</span>
                </div>
              )}

              {invoice.discountAmount > 0 && (
                <div className="invoice-total-row is-discount">
                  <span>Discount {invoice.discountReason && `(${invoice.discountReason})`}:</span>
                  <span>- {formatLkr(invoice.discountAmount)}</span>
                </div>
              )}

              {invoice.commissionAmount > 0 && (
                <div className="invoice-total-row is-muted">
                  <span>Agent Commission:</span>
                  <span>{formatLkr(invoice.commissionAmount)}</span>
                </div>
              )}

              <div className="invoice-total-row grand-total">
                <span>Total Amount:</span>
                <span>{formatLkr(invoice.totalAmount)}</span>
              </div>

              {invoice.advancePaid > 0 && (
                <div className="invoice-total-row is-paid">
                  <span>Advance Paid:</span>
                  <span>{formatLkr(invoice.advancePaid)}</span>
                </div>
              )}

              <div className="invoice-total-row is-paid">
                <span>Total Paid:</span>
                <span>{formatLkr(invoice.totalPaid ?? invoice.advancePaid)}</span>
              </div>

              <div className={`invoice-total-row balance-due${balanceDue > 0 ? ' has-balance' : ''}`}>
                <span>Balance Due:</span>
                <span>{formatLkr(balanceDue)}</span>
              </div>
            </div>
          </div>

          {/* Payment History */}
          {invoice.payments && invoice.payments.length > 0 && (
            <div className="invoice-detail-section invoice-payment-history">
              <h3>Payment History</h3>
              <div className="table-container">
                <table className="table invoice-breakdown-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Method</th>
                      <th>Transaction ID</th>
                      <th>Notes</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.payments.map((payment, index) => (
                      <tr key={index}>
                        <td>{format(new Date(payment.paymentDate), 'MMM dd, yyyy HH:mm')}</td>
                        <td>{payment.paymentMethod}</td>
                        <td>{payment.transactionId || '-'}</td>
                        <td>{payment.notes || '-'}</td>
                        <td className="invoice-money"><strong>{formatLkr(payment.amount)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="invoice-document-footer">
            <p>Thank you for choosing our hotel!</p>
            <p>For any queries, please contact us at {invoice.eventSnapshot?.propertyEmail || 'the hotel contact listed above'}.</p>
          </div>
        </div>
      </div>

      <style>{`
        @media print {
          .no-print {
            display: none !important;
          }
          .sidebar {
            display: none !important;
          }
          .main-content {
            margin-left: 0 !important;
          }
          body {
            background: white !important;
          }
        }
      `}</style>
    </div>
  );
};

export default InvoiceDetails;
