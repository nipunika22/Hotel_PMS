// frontend/src/pages/Invoices.js
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaEye, FaSearch, FaFileInvoiceDollar, FaCheckCircle, FaHourglassHalf, FaMoneyBillWave, FaWallet, FaUndoAlt } from 'react-icons/fa';
import { invoiceAPI } from '../services/api';
import { toast } from 'react-toastify';
import { format } from 'date-fns';
import StatusBadge from '../components/ui/StatusBadge';
import EmptyState from '../components/ui/EmptyState';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import './Invoices.css';

const formatLkr = (value) => `LKR ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const Invoices = () => {
  const navigate = useNavigate();
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  useEffect(() => {
    fetchInvoices();
  }, []);

  const fetchInvoices = async () => {
    setLoading(true);
    setFetchError('');
    try {
      const response = await invoiceAPI.getInvoices();
      setInvoices(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      const message = error.response?.data?.error || 'Failed to load invoices';
      setFetchError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const filteredInvoices = invoices.filter(inv => {
    const matchesSearch = !searchTerm || 
      inv.invoiceNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inv.guest?.firstName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inv.guest?.lastName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inv.eventSnapshot?.customerName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inv.reservation?.reservationNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inv.eventSnapshot?.confirmationNumber?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || inv.paymentStatus === statusFilter;
    const matchesInvoiceStatus = invoiceStatusFilter === 'all' || inv.status === invoiceStatusFilter;
    const invoiceDay = inv.invoiceDate && !Number.isNaN(new Date(inv.invoiceDate).getTime())
      ? format(new Date(inv.invoiceDate), 'yyyy-MM-dd')
      : '';
    const matchesDateFrom = !dateFrom || (invoiceDay && invoiceDay >= dateFrom);
    const matchesDateTo = !dateTo || (invoiceDay && invoiceDay <= dateTo);
    return matchesSearch && matchesStatus && matchesInvoiceStatus && matchesDateFrom && matchesDateTo;
  });
  const hasActiveFilters = Boolean(searchTerm || statusFilter !== 'all' || invoiceStatusFilter !== 'all' || dateFrom || dateTo);
  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setInvoiceStatusFilter('all');
    setDateFrom('');
    setDateTo('');
  };
  const paidInvoices = invoices.filter(invoice => invoice.paymentStatus === 'Paid');
  const pendingInvoices = invoices.filter(invoice => ['Unpaid', 'Partial'].includes(invoice.paymentStatus));
  const totalInvoiced = invoices.reduce((sum, invoice) => sum + (Number(invoice.totalAmount) || 0), 0);
  const totalOutstanding = invoices.reduce((sum, invoice) => sum + (Number(invoice.balanceDue) || 0), 0);

  return (
    <div className="invoice-list-page">
      <div className="content-wrapper invoice-list-content">
        <header className="invoice-list-header">
          <div className="invoice-list-heading"><span><FaFileInvoiceDollar aria-hidden="true" /></span><div><h1>Invoices</h1><p>Manage guest invoices, billing records, and payment information.</p></div></div>
        </header>

        {!loading && !fetchError && <section className="invoice-summary-grid" aria-label="Invoice overview">
          <article className="invoice-summary-card"><span><FaFileInvoiceDollar aria-hidden="true" /></span><div><small>Total Invoices</small><strong>{invoices.length}</strong><em>Invoice records</em></div></article>
          <article className="invoice-summary-card"><span className="is-paid"><FaCheckCircle aria-hidden="true" /></span><div><small>Paid Invoices</small><strong>{paidInvoices.length}</strong><em>Fully paid</em></div></article>
          <article className="invoice-summary-card"><span className="is-pending"><FaHourglassHalf aria-hidden="true" /></span><div><small>Pending Invoices</small><strong>{pendingInvoices.length}</strong><em>Unpaid or partial</em></div></article>
          <article className="invoice-summary-card"><span className="is-total"><FaMoneyBillWave aria-hidden="true" /></span><div><small>Total Invoiced</small><strong>{formatLkr(totalInvoiced)}</strong><em>From loaded invoices</em></div></article>
          <article className="invoice-summary-card"><span className="is-outstanding"><FaWallet aria-hidden="true" /></span><div><small>Outstanding</small><strong>{formatLkr(totalOutstanding)}</strong><em>Recorded balances</em></div></article>
        </section>}

        {/* Filters */}
        <div className="filters invoice-list-filters">
          <div className="filter-row invoice-filter-row">
            <div className="search-box">
              <FaSearch aria-hidden="true" />
              <input
                type="text"
                placeholder="Search invoice number, guest or reservation ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <select
              className="form-control"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by payment status"
            >
              <option value="all">All Status</option>
              <option value="Paid">Paid</option>
              <option value="Partial">Partially Paid</option>
              <option value="Unpaid">Unpaid</option>
              <option value="Refunded">Refunded</option>
            </select>
            <select className="form-control" value={invoiceStatusFilter} onChange={(e) => setInvoiceStatusFilter(e.target.value)} aria-label="Filter by invoice status">
              <option value="all">All Invoice Statuses</option>
              <option value="Draft">Draft</option><option value="Issued">Issued</option><option value="Paid">Paid</option><option value="Cancelled">Cancelled</option><option value="Refunded">Refunded</option>
            </select>
            <label className="invoice-date-filter"><span>From</span><input type="date" className="form-control" value={dateFrom} max={dateTo || undefined} onChange={(e) => setDateFrom(e.target.value)} aria-label="Filter invoices from date" /></label>
            <label className="invoice-date-filter"><span>To</span><input type="date" className="form-control" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} aria-label="Filter invoices through date" /></label>
            {hasActiveFilters && <button type="button" className="btn btn-ghost invoice-clear-filters" onClick={clearFilters}><FaUndoAlt aria-hidden="true" /> Clear</button>}
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={6} cols={12} />
        ) : fetchError ? (
          <div className="invoice-list-error" role="alert"><p>{fetchError}</p><button type="button" onClick={fetchInvoices} className="btn btn-secondary">Retry</button></div>
        ) : filteredInvoices.length === 0 ? (
          <EmptyState 
            icon={FaFileInvoiceDollar}
            title="No invoices found"
            message={hasActiveFilters ? "Try adjusting your search or filters." : "Invoices are generated when guests check out or event bills are paid."}
          />
        ) : (
          <div className="card invoice-list-table-card">
            <div className="table-container">
              <table className="table invoice-list-table">
                <thead>
                  <tr>
                    <th>Invoice Number</th>
                    <th>Guest</th>
                    <th>Reservation</th>
                    <th>Invoice Date</th>
                    <th>Subtotal</th>
                    <th>Tax</th>
                    <th>Total Amount</th>
                    <th>Paid Amount</th>
                    <th>Balance Due</th>
                    <th>Invoice Status</th>
                    <th>Payment Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.map((invoice) => (
                    <tr key={invoice._id}>
                      <td><strong className="invoice-number-cell">{invoice.invoiceNumber}</strong></td>
                      <td>
                        <div className="invoice-list-guest-name">
                          {invoice.eventSnapshot?.customerName || `${invoice.guest?.firstName || ''} ${invoice.guest?.lastName || ''}`.trim()}
                        </div>
                        <div className="table-cell-sub">{invoice.eventSnapshot?.phone || invoice.guest?.phone}</div>
                      </td>
                      <td>{invoice.eventSnapshot?.confirmationNumber || invoice.reservation?.reservationNumber || '—'}</td>
                      <td>{format(new Date(invoice.invoiceDate), 'MMM dd, yyyy')}</td>
                      <td className="invoice-money-cell">{formatLkr(invoice.subtotal)}</td>
                      <td className="invoice-money-cell">{formatLkr(invoice.taxAmount)}</td>
                      <td className="invoice-money-cell"><strong>{formatLkr(invoice.totalAmount)}</strong></td>
                      <td className="invoice-money-cell is-paid">{formatLkr(invoice.totalPaid ?? invoice.advancePaid)}</td>
                      <td className={`invoice-money-cell ${Number(invoice.balanceDue) > 0 ? 'is-due' : 'is-paid'}`}>{formatLkr(invoice.balanceDue)}</td>
                      <td><StatusBadge status={invoice.status || 'Issued'} /></td>
                      <td><StatusBadge status={invoice.paymentStatus} /></td>
                      <td>
                        <div className="table-actions">
                          <button
                            onClick={() => navigate(`/invoices/${invoice._id}`)}
                            className="btn btn-icon btn-ghost btn-sm"
                            title="View Invoice"
                            aria-label="View invoice details"
                          >
                            <FaEye />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Invoices;
