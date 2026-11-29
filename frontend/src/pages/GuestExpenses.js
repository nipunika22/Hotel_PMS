// frontend/src/pages/GuestExpenses.js
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaPlus, FaEdit, FaTrash, FaSearch, FaReceipt, FaMoneyBillWave, FaCheckCircle, FaHourglassHalf } from 'react-icons/fa';
import { guestExpenseAPI } from '../services/api';
import { toast } from 'react-toastify';
import { format } from 'date-fns';
import StatusBadge from '../components/ui/StatusBadge';
import EmptyState from '../components/ui/EmptyState';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';

const formatLkr = (value) => `LKR ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const GuestExpenses = () => {
  const navigate = useNavigate();
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  useEffect(() => {
    fetchExpenses();
  }, []);

  const fetchExpenses = async () => {
    setLoading(true);
    setFetchError('');
    try {
      const response = await guestExpenseAPI.getExpenses();
      setExpenses(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      const message = error.response?.data?.error || 'Failed to load expenses';
      setFetchError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (deletingId || !window.confirm('Are you sure you want to delete this expense?')) return;
    setDeletingId(id);
    try {
      await guestExpenseAPI.deleteExpense(id);
      toast.success('Expense deleted successfully');
      fetchExpenses();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to delete expense');
    } finally {
      setDeletingId(null);
    }
  };

  const categories = [...new Set(expenses.map(e => e.category))];
  const paymentStatuses = [...new Set(expenses.map(expense => expense.paymentStatus).filter(Boolean))];
  const paidExpenses = expenses.filter(expense => expense.paymentStatus === 'Paid');
  const pendingExpenses = expenses.filter(expense => expense.paymentStatus === 'Pending');
  const paidAmount = paidExpenses.reduce((sum, expense) => sum + (Number(expense.totalAmount) || 0), 0);
  const pendingAmount = pendingExpenses.reduce((sum, expense) => sum + (Number(expense.totalAmount) || 0), 0);
  const totalExpenseAmount = expenses.reduce((sum, expense) => sum + (Number(expense.totalAmount) || 0), 0);

  const filteredExpenses = expenses.filter(exp => {
    const matchesSearch = !searchTerm || 
      exp.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      exp.guest?.firstName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      exp.guest?.lastName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      exp.reservation?.reservationNumber?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = categoryFilter === 'all' || exp.category === categoryFilter;
    const matchesPaymentStatus = paymentStatusFilter === 'all' || exp.paymentStatus === paymentStatusFilter;
    const expenseDay = exp.expenseDate && !Number.isNaN(new Date(exp.expenseDate).getTime())
      ? format(new Date(exp.expenseDate), 'yyyy-MM-dd')
      : '';
    const matchesStartDate = !startDate || (expenseDay && expenseDay >= startDate);
    const matchesEndDate = !endDate || (expenseDay && expenseDay <= endDate);
    return matchesSearch && matchesCategory && matchesPaymentStatus && matchesStartDate && matchesEndDate;
  });
  const hasActiveFilters = Boolean(searchTerm || categoryFilter !== 'all' || paymentStatusFilter !== 'all' || startDate || endDate);
  const clearFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setPaymentStatusFilter('all');
    setStartDate('');
    setEndDate('');
  };

  return (
    <div className="guest-expenses-page">
      <div className="content-wrapper guest-expenses-content">
        <header className="guest-expenses-header">
          <div className="guest-expenses-title-group">
            <span className="guest-expenses-title-icon"><FaReceipt aria-hidden="true" /></span>
            <div><h1>Guest Expenses</h1><p>Manage and track additional guest expenses and charges.</p></div>
          </div>
          <button onClick={() => navigate('/expenses/new')} className="btn btn-primary">
            <FaPlus aria-hidden="true" /> Add New Expense
          </button>
        </header>

        {!loading && !fetchError && <section className="guest-expense-summary" aria-label="Expense overview">
          <article className="guest-expense-stat">
            <span className="guest-expense-stat-icon"><FaReceipt aria-hidden="true" /></span>
            <div><span className="guest-expense-stat-label">Total Expenses</span><strong>{expenses.length}</strong><small>Recorded entries</small></div>
          </article>
          <article className="guest-expense-stat">
            <span className="guest-expense-stat-icon is-paid"><FaCheckCircle aria-hidden="true" /></span>
            <div><span className="guest-expense-stat-label">Paid Expenses</span><strong>{formatLkr(paidAmount)}</strong><small>{paidExpenses.length} entries</small></div>
          </article>
          <article className="guest-expense-stat">
            <span className="guest-expense-stat-icon is-pending"><FaHourglassHalf aria-hidden="true" /></span>
            <div><span className="guest-expense-stat-label">Pending Expenses</span><strong>{formatLkr(pendingAmount)}</strong><small>{pendingExpenses.length} entries</small></div>
          </article>
          <article className="guest-expense-stat guest-expense-stat-total">
            <span className="guest-expense-stat-icon is-total"><FaMoneyBillWave aria-hidden="true" /></span>
            <div><span className="guest-expense-stat-label">Total Expense Amount</span><strong>{formatLkr(totalExpenseAmount)}</strong><small>Across all recorded expenses</small></div>
          </article>
        </section>}

        {/* Filters */}
        <div className="filters guest-expense-filters">
          <div className="filter-row guest-expense-filter-row">
            <div className="search-box">
              <FaSearch aria-hidden="true" />
              <input
                type="text"
                placeholder="Search guest, reservation ID or description..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <div className="guest-expense-filter-controls">
              <select className="form-control" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Filter by expense category">
                <option value="all">All Categories</option>
                {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
              </select>
              <select className="form-control" value={paymentStatusFilter} onChange={(e) => setPaymentStatusFilter(e.target.value)} aria-label="Filter by payment status">
                <option value="all">All Payment Statuses</option>
                {paymentStatuses.map(status => <option key={status} value={status}>{status}</option>)}
              </select>
              <label className="guest-expense-date-filter"><span>From</span><input className="form-control" type="date" value={startDate} max={endDate || undefined} onChange={(e) => setStartDate(e.target.value)} aria-label="Filter expenses from date" /></label>
              <label className="guest-expense-date-filter"><span>To</span><input className="form-control" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} aria-label="Filter expenses through date" /></label>
              {hasActiveFilters && <button type="button" className="btn btn-ghost guest-expense-clear-filters" onClick={clearFilters}>Clear filters</button>}
            </div>
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={6} cols={10} />
        ) : fetchError ? (
          <div className="admin-inline-empty guest-expense-error" role="alert">
            <p>{fetchError}</p>
            <button type="button" onClick={fetchExpenses} className="btn btn-secondary">Retry</button>
          </div>
        ) : filteredExpenses.length === 0 ? (
          <div className="guest-expense-empty"><EmptyState
              icon={FaReceipt}
              title="No expenses found"
            message={hasActiveFilters ? "Try adjusting your filters." : "Record guest charges during their stay."}
              action={
                !hasActiveFilters && (
                  <button onClick={() => navigate('/expenses/new')} className="btn btn-primary">
                    <FaPlus /> Add Expense
                  </button>
                )
              }
            /></div>
        ) : (
          <div className="card guest-expenses-table-card">
            <div className="table-container">
              <table className="table guest-expenses-table">
                <thead>
                  <tr>
                    <th>Expense Date</th>
                    <th>Guest</th>
                    <th>Reservation ID</th>
                    <th>Category</th>
                    <th>Expense Description</th>
                    <th>Quantity</th>
                    <th>Unit Price</th>
                    <th>Total Amount</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExpenses.map((expense) => (
                    <tr key={expense._id}>
                      <td className="guest-expense-date">{format(new Date(expense.expenseDate), 'MMM dd, yyyy')}</td>
                      <td>
                        <div className="guest-expense-guest-name">
                          {expense.guest?.firstName} {expense.guest?.lastName}
                        </div>
                      </td>
                      <td>{expense.reservation?.reservationNumber || '—'}</td>
                      <td><StatusBadge status={expense.category} /></td>
                      <td className="guest-expense-description">{expense.description}</td>
                      <td>{expense.quantity}</td>
                      <td className="guest-expense-money">{formatLkr(expense.unitPrice)}</td>
                      <td className="guest-expense-money"><strong>{formatLkr(expense.totalAmount)}</strong></td>
                      <td><StatusBadge status={expense.paymentStatus} /></td>
                      <td>
                        <div className="table-actions">
                          <button
                            onClick={() => navigate(`/expenses/${expense._id}/edit`)}
                            className="btn btn-icon btn-ghost btn-sm"
                            title="Edit"
                            aria-label="Edit expense"
                          >
                            <FaEdit />
                          </button>
                          <button
                            onClick={() => handleDelete(expense._id)}
                            className="btn btn-icon btn-ghost btn-sm"
                            title="Delete"
                            aria-label="Delete expense"
                            style={{ color: 'var(--color-danger)' }}
                            disabled={deletingId === expense._id}
                          >
                            <FaTrash />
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

export default GuestExpenses;
