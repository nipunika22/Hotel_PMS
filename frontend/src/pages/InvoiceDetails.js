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

  const handleDownloadPdf = () => {
    const { jsPDF } = require('jspdf');
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const left = 44;
    const right = 551;
    let y = 52;
    const write = (value, options = {}) => {
      const text = String(value ?? '');
      const lines = doc.splitTextToSize(text, options.width || right - left);
      doc.setFont('helvetica', options.bold ? 'bold' : 'normal');
      doc.setFontSize(options.size || 10);
      doc.text(lines, options.x || left, y);
      y += lines.length * (options.leading || 14);
    };
    const ensureSpace = height => {
      if (y + height > 790) { doc.addPage(); y = 48; }
    };
    const currency = invoice.diningSnapshot?.currency || 'LKR';
    const amount = value => `${currency} ${Number(value || 0).toFixed(2)}`;
    write(invoice.diningSnapshot ? 'DINING INVOICE' : 'INVOICE', { bold: true, size: 18, leading: 25 });
    write(invoice.diningSnapshot?.restaurantName || invoice.property?.name || 'Hotel invoice', { bold: true, size: 12, leading: 19 });
    write(`Invoice ${invoice.invoiceNumber || invoice._id}  |  Date ${new Date(invoice.invoiceDate).toLocaleDateString()}`);
    write(`Guest: ${invoice.diningSnapshot?.guestName || invoice.billingAddress?.name || invoice.guest?.name || 'Guest'}`);
    if (invoice.diningSnapshot?.guestEmail) write(`Email: ${invoice.diningSnapshot.guestEmail}`);
    if (invoice.diningSnapshot?.guestPhone) write(`Phone: ${invoice.diningSnapshot.guestPhone}`);
    if (invoice.diningSnapshot?.sessionReference) write(`Dining session: ${invoice.diningSnapshot.sessionReference}`);
    y += 12;
    if (invoice.diningSnapshot?.orders?.length) {
      write('DINING CHARGES', { bold: true, size: 11, leading: 18 });
      invoice.diningSnapshot.orders.forEach(order => {
        ensureSpace(34);
        write(order.orderNumber, { bold: true });
        (order.items || []).forEach(item => {
          ensureSpace(42);
          write(`${item.quantity} x ${item.name}  -  ${amount(item.amount ?? item.unitPrice * item.quantity)}`, { x: left + 8, width: right - left - 8 });
          if (item.specialInstructions) write(`Note: ${item.specialInstructions}`, { x: left + 16, width: right - left - 16, size: 9 });
        });
      });
    } else {
      write(`Subtotal: ${amount(invoice.subtotal)}`);
      write(`Room charges: ${amount(invoice.roomCharges)}`);
      write(`Other charges: ${amount(invoice.totalExtraExpenses)}`);
    }
    y += 10;
    doc.setDrawColor(165);
    doc.line(left, y, right, y);
    y += 20;
    write(`Invoice total: ${amount(invoice.totalAmount)}`, { bold: true, size: 11, leading: 18 });
    write(`Payments recorded: ${amount(invoice.totalPaid ?? invoice.advancePaid)}`);
    write(`Balance due: ${amount(Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.totalPaid ?? invoice.advancePaid ?? 0)))}`, { bold: true });
    if (invoice.payments?.length) {
      y += 10;
      ensureSpace(35);
      write('PAYMENT HISTORY', { bold: true, size: 11, leading: 18 });
      invoice.payments.forEach(payment => {
        ensureSpace(25);
        write(`${new Date(payment.paymentDate).toLocaleDateString()}  |  ${payment.paymentMethod || 'Payment'}  |  ${amount(payment.amount)}${payment.transactionId ? `  |  ${payment.transactionId}` : ''}`, { size: 9 });
      });
    }
    const safeName = String(invoice.invoiceNumber || invoice._id || 'invoice').replace(/[^a-z0-9-_]/gi, '-');
    doc.save(`${safeName}.pdf`);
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
  const formatInvoiceMoney = value => invoice.diningSnapshot?.currency
    ? new Intl.NumberFormat(undefined, { style: 'currency', currency: invoice.diningSnapshot.currency }).format(Number(value || 0))
    : formatLkr(value);

  return (
    <div className="invoice-details-page">
      <div className="topbar invoice-detail-toolbar no-print">
        <div className="invoice-toolbar-back">
          <button onClick={() => navigate('/invoices')} className="btn btn-outline">
            <FaArrowLeft /> Back
          </button>
          <h1 className="topbar-title">Invoice Details</h1>
        </div>
        <div className="topbar-actions">
          {!eventInvoice && !invoice.diningSession && balanceDue > 0 && invoice.paymentStatus !== 'Refunded' && (
            <button onClick={openPaymentForm} className="btn btn-success">
              <FaMoneyBillWave /> Record Balance Payment
            </button>
          )}
          <button onClick={handlePrint} className="btn btn-primary">
            <FaPrint /> Print
          </button>
          <button onClick={handleDownloadPdf} className="btn btn-outline">
            <FaDownload /> Download PDF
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
          >
            <div className="card invoice-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="balance-payment-title">
              <div className="invoice-payment-dialog-header">
                <h3 id="balance-payment-title">Record Balance Payment</h3>
                <button type="button" className="btn btn-outline" onClick={closePaymentForm} disabled={submittingPayment} aria-label="Close payment dialog" autoFocus>
                  <FaTimes />
                </button>
              </div>
              <form onSubmit={handlePayment}>
                <div className="invoice-payment-balance">
                  <strong>Current Outstanding Balance</strong>
                  <strong>{formatInvoiceMoney(balanceDue)}</strong>
                </div>
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label required" htmlFor="invoice-payment-amount">Amount (LKR)</label>
                  <input
                    id="invoice-payment-amount"
                    type="number"
                    className="form-control"
                    value={paymentData.amount}
                    onChange={(e) => setPaymentData({ ...paymentData, amount: e.target.value })}
                    max={balanceDue}
                    min="0.01"
                    step="0.01"
                    required
                  />
                  <div className="form-help">Maximum: {formatInvoiceMoney(balanceDue)}</div>
                  <button
                    type="button"
                    className="btn btn-outline invoice-pay-full-balance"
                    onClick={() => setPaymentData({ ...paymentData, amount: balanceDue })}
                  >
                    Pay Full Balance
                  </button>
                </div>

                <div className="form-group">
                  <label className="form-label required" htmlFor="invoice-payment-method">Payment Method</label>
                  <select
                    id="invoice-payment-method"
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
                  <label className="form-label" htmlFor="invoice-payment-reference">Transaction Reference</label>
                  <input
                    id="invoice-payment-reference"
                    type="text"
                    className="form-control"
                    value={paymentData.transactionReference}
                    onChange={(e) => setPaymentData({ ...paymentData, transactionReference: e.target.value })}
                    placeholder="Optional"
                  />
                </div>

                <div className="form-group full-width">
                  <label className="form-label" htmlFor="invoice-payment-notes">Notes</label>
                  <textarea
                    id="invoice-payment-notes"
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
                    ? <img className="invoice-property-logo" src={invoice.eventSnapshot.propertyLogo} alt="" />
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
                <strong>{invoice.diningSnapshot?.guestName || invoice.eventSnapshot?.customerName || `${invoice.guest?.firstName || ''} ${invoice.guest?.lastName || ''}`.trim() || invoice.billingAddress?.name}</strong><br />
                {invoice.billingAddress?.name && invoice.billingAddress.name !== `${invoice.guest?.firstName} ${invoice.guest?.lastName}` && (
                  <>{invoice.billingAddress.name}<br /></>
                )}
                {invoice.diningSnapshot?.guestEmail || invoice.eventSnapshot?.email || invoice.guest?.email}<br />
                {invoice.diningSnapshot?.guestPhone || invoice.eventSnapshot?.phone || invoice.guest?.phone}<br />
                {invoice.billingAddress?.street && (
                  <>
                    {invoice.billingAddress.street}<br />
                    {invoice.billingAddress.city}, {invoice.billingAddress.state} {invoice.billingAddress.zipCode}
                  </>
                )}
              </div>
            </div>

            <div className="invoice-party-card">
              <h3>{invoice.diningSnapshot ? 'Dining Details' : invoice.eventSnapshot ? 'Event Details' : 'Reservation Details'}</h3>
              <div>
                {invoice.diningSnapshot ? (
                  <><strong>Session:</strong> {invoice.diningSnapshot.sessionReference}<br /><strong>Restaurant:</strong> {invoice.diningSnapshot.restaurantName}<br /><strong>Currency:</strong> {invoice.diningSnapshot.currency}</>
                ) : invoice.eventSnapshot ? (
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
            <h3>{invoice.diningSnapshot ? 'Dining Charges' : invoice.eventSnapshot ? 'Event Charges' : 'Room Charges'}</h3>
            <div className="table-container">
              <table className="table invoice-breakdown-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th className="invoice-money">{invoice.eventSnapshot ? 'Quantity' : 'Nights'}</th>
                    <th className="invoice-money">Rate</th>
                    <th className="invoice-money">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.diningSnapshot ? (
                    (invoice.diningSnapshot.orders || []).flatMap(order => (order.items || []).map((item, index) => <tr key={`${order.orderNumber}-${index}`}><td>{order.orderNumber} · {item.name}{item.specialInstructions ? ` — ${item.specialInstructions}` : ''}</td><td className="invoice-money">{item.quantity}</td><td className="invoice-money">{formatInvoiceMoney(item.unitPrice)}</td><td className="invoice-money">{formatInvoiceMoney(item.amount)}</td></tr>))
                  ) : invoice.eventSnapshot ? (
                    <>
                      <tr><td>Venue rental — {invoice.eventSnapshot.venueName}</td><td className="invoice-money">1</td><td className="invoice-money">{formatInvoiceMoney(invoice.eventSnapshot.venueRentalFee)}</td><td className="invoice-money">{formatInvoiceMoney(invoice.eventSnapshot.venueRentalFee)}</td></tr>
                      <tr><td>{invoice.eventSnapshot.foodPackageName} — {invoice.eventSnapshot.actualGuestCount} guests</td><td className="invoice-money">{invoice.eventSnapshot.actualGuestCount}</td><td className="invoice-money">{formatInvoiceMoney(invoice.eventSnapshot.foodPricePerPerson)}</td><td className="invoice-money">{formatInvoiceMoney(invoice.eventSnapshot.foodCost)}</td></tr>
                      {(invoice.eventSnapshot.additionalServices || []).map((item, index) => <tr key={`service-${index}`}><td>Additional service: {item.description}</td><td className="invoice-money">{item.quantity || 1}</td><td className="invoice-money">{formatInvoiceMoney(item.unitPrice ?? item.amount)}</td><td className="invoice-money">{formatInvoiceMoney(item.amount)}</td></tr>)}
                      {(invoice.eventSnapshot.additionalExpenses || []).map((item, index) => <tr key={`expense-${index}`}><td>Additional expense: {item.description}</td><td className="invoice-money">{item.quantity || 1}</td><td className="invoice-money">{formatInvoiceMoney(item.unitPrice ?? item.amount)}</td><td className="invoice-money">{formatInvoiceMoney(item.amount)}</td></tr>)}
                    </>
                  ) : (
                    <tr>
                      <td>Room Accommodation</td>
                      <td className="invoice-money">{invoice.numberOfNights}</td>
                      <td className="invoice-money">{formatInvoiceMoney(invoice.roomCharges / invoice.numberOfNights)}</td>
                      <td className="invoice-money"><strong>{formatInvoiceMoney(invoice.roomCharges)}</strong></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Extra Expenses */}
          {!invoice.eventSnapshot && !invoice.diningSnapshot && invoice.extraExpenses && invoice.extraExpenses.length > 0 && (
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
                        <td className="invoice-money">{expense.unitPrice != null ? formatInvoiceMoney(expense.unitPrice) : '—'}</td>
                        <td className="invoice-money">{formatInvoiceMoney(expense.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="invoice-extra-total-row">
                      <td colSpan="5" className="invoice-money">Total Extra Charges:</td>
                      <td className="invoice-money">{formatInvoiceMoney(invoice.totalExtraExpenses)}</td>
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
                <span>{formatInvoiceMoney(invoice.subtotal)}</span>
              </div>

              {invoice.taxAmount > 0 && (
                <div className="invoice-total-row">
                  <span>Tax ({invoice.taxPercentage}%):</span>
                  <span>{formatInvoiceMoney(invoice.taxAmount)}</span>
                </div>
              )}

              {invoice.discountAmount > 0 && (
                <div className="invoice-total-row is-discount">
                  <span>Discount {invoice.discountReason && `(${invoice.discountReason})`}:</span>
                  <span>- {formatInvoiceMoney(invoice.discountAmount)}</span>
                </div>
              )}

              {invoice.commissionAmount > 0 && (
                <div className="invoice-total-row is-muted">
                  <span>Agent Commission:</span>
                  <span>{formatInvoiceMoney(invoice.commissionAmount)}</span>
                </div>
              )}

              <div className="invoice-total-row grand-total">
                <span>Total Amount:</span>
                <span>{formatInvoiceMoney(invoice.totalAmount)}</span>
              </div>

              {invoice.advancePaid > 0 && (
                <div className="invoice-total-row is-paid">
                  <span>Advance Paid:</span>
                  <span>{formatInvoiceMoney(invoice.advancePaid)}</span>
                </div>
              )}

              <div className="invoice-total-row is-paid">
                <span>Total Paid:</span>
                <span>{formatInvoiceMoney(invoice.totalPaid ?? invoice.advancePaid)}</span>
              </div>

              <div className={`invoice-total-row balance-due${balanceDue > 0 ? ' has-balance' : ''}`}>
                <span>Balance Due:</span>
                <span>{formatInvoiceMoney(balanceDue)}</span>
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
                      <th className="invoice-money">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.payments.map((payment, index) => (
                      <tr key={index}>
                        <td>{format(new Date(payment.paymentDate), 'MMM dd, yyyy HH:mm')}</td>
                        <td>{payment.paymentMethod}</td>
                        <td>{payment.transactionId || '-'}</td>
                        <td>{payment.notes || '-'}</td>
                        <td className="invoice-money"><strong>{formatInvoiceMoney(payment.amount)}</strong></td>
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
