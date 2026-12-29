// frontend/src/pages/FinancialDashboard.js
import React, { useState, useEffect } from 'react';
import { 
  FaDownload, 
  FaSync, 
  FaMoneyBillWave, 
  FaUndo, 
  FaFileInvoiceDollar,
  FaCheckCircle,
  FaClock,
  FaHotel,
  FaPrint
} from 'react-icons/fa';
import { financialAPI, propertyAPI, restaurantCostAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ArcElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Doughnut, Line } from 'react-chartjs-2';
import { toast } from 'react-toastify';
import '../components/PaymentModal.css';
import './FinancialDashboard.css';
import * as XLSX from 'xlsx';

ChartJS.register(ArcElement, CategoryScale, Legend, LinearScale, LineElement, PointElement, Tooltip);

const formatLkr = (amount) => `LKR ${(Number(amount) || 0).toLocaleString('en-LK', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})}`;

const formatExportCurrency = async (blob, format) => {
  const xlsxModule = await import('xlsx');
  const XLSX = xlsxModule.default || xlsxModule;
  const workbook = XLSX.read(await blob.arrayBuffer(), { type: 'array' });
  const worksheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!worksheet?.['!ref']) return blob;

  const range = XLSX.utils.decode_range(worksheet['!ref']);
  let currencyColumn = -1;
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const header = worksheet[XLSX.utils.encode_cell({ r: range.s.r, c: column })]?.v;
    if (String(header).toLowerCase() === 'currency') {
      currencyColumn = column;
      break;
    }
  }

  if (currencyColumn < 0) return blob;
  for (let row = range.s.r + 1; row <= range.e.r; row += 1) {
    const cell = XLSX.utils.encode_cell({ r: row, c: currencyColumn });
    worksheet[cell] = { t: 's', v: 'LKR' };
  }

  if (format === 'csv') {
    return new Blob([XLSX.write(workbook, { bookType: 'csv', type: 'string' })], {
      type: 'text/csv;charset=utf-8'
    });
  }
  return new Blob([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
};

const currencyTooltip = {
  callbacks: {
    label: (context) => {
      const amount = typeof context.parsed === 'object' ? context.parsed.y : context.parsed;
      const series = context.dataset.label ? `${context.dataset.label}: ` : '';
      return `${series}${formatLkr(amount)}`;
    }
  }
};

const createEmptyExpenseForm = () => ({
  title: '', description: '', category: 'Other', department: 'Other',
  quantity: 1, unitCost: '', expenseDate: new Date().toISOString().slice(0, 10),
  supplier: '', receiptReference: ''
});

const getExportErrorMessage = async (error) => {
  const data = error.response?.data;
  if (!(data instanceof Blob)) return data?.error || error.message || 'Failed to export financial report';
  const responseText = await data.text();
  if (!responseText) return `Failed to export financial report${error.response?.status ? ` (${error.response.status})` : ''}`;
  try {
    return JSON.parse(responseText).error || responseText;
  } catch {
    return responseText;
  }
};

const FinancialDashboard = () => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState(null);
  const [restaurantCostAnalytics, setRestaurantCostAnalytics] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [transactionPage, setTransactionPage] = useState(1);
  const [transactionPagination, setTransactionPagination] = useState(null);
  const [expenseModal, setExpenseModal] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState(null);
  const [expenseForm, setExpenseForm] = useState(createEmptyExpenseForm);
  const [savingExpense, setSavingExpense] = useState(false);
  const [expensePayMethod, setExpensePayMethod] = useState('Cash');
  const [properties, setProperties] = useState([]);
  const [selectedProperty, setSelectedProperty] = useState(() => {
    const assigned = [user?.property, ...(user?.allowedProperties || [])]
      .filter(Boolean).map((property) => String(property._id || property));
    const saved = localStorage.getItem('superAdminPropertyContext');
    const isGlobalAdmin = user?.role === 'super_admin' || (user?.role === 'admin' && !user?.departmentAdmin);
    if (isGlobalAdmin) return saved || 'ALL';
    if (saved && assigned.includes(saved)) return saved;
    if (user?.property || assigned.length === 1) return 'ALL';
    return assigned[0] || 'ALL';
  });
  
  // Quick date ranges
  const [dateRangeMode, setDateRangeMode] = useState('30days'); // 'today', '7days', '30days', 'custom'
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [transactionSearch, setTransactionSearch] = useState('');
  const userPropertyId = user?.property?._id || user?.property || user?.allowedProperties?.[0]?._id || user?.allowedProperties?.[0];
  const currentProperty = properties.find((property) => String(property._id) === String(selectedProperty !== 'ALL' ? selectedProperty : userPropertyId))
    || properties.find((property) => property.code === 'SL-MAIN')
    || properties[0];
  const propertyTimeZone = currentProperty?.timezone || 'UTC';
  const propertyDateFormatter = new Intl.DateTimeFormat(undefined, { timeZone: propertyTimeZone });

  useEffect(() => {
    fetchProperties();
  }, []);

  useEffect(() => {
    const assigned = [user?.property, ...(user?.allowedProperties || [])]
      .filter(Boolean).map((property) => String(property._id || property));
    const isGlobalAdmin = user?.role === 'super_admin' || (user?.role === 'admin' && !user?.departmentAdmin);
    if (selectedProperty === 'ALL') {
      localStorage.removeItem('superAdminPropertyContext');
      if (!isGlobalAdmin && !user?.property && assigned.length > 1) setSelectedProperty(assigned[0]);
    } else if (isGlobalAdmin || assigned.includes(selectedProperty)) {
      localStorage.setItem('superAdminPropertyContext', selectedProperty);
    }
  }, [selectedProperty, user]);

  useEffect(() => {
    fetchAnalytics();
  }, [selectedProperty, properties, user, dateRangeMode, startDate, endDate, departmentFilter, paymentMethodFilter, statusFilter, typeFilter, transactionSearch, transactionPage]);

  const fetchProperties = async () => {
    try {
      const res = await propertyAPI.getProperties();
      const allProperties = res.data || [];
      const isGlobalAdmin = user?.role === 'super_admin' || (user?.role === 'admin' && !user?.departmentAdmin);
      if (isGlobalAdmin) {
        setProperties(allProperties);
      } else {
        const assigned = [user?.property, ...(user?.allowedProperties || [])]
          .filter(Boolean).map((property) => String(property._id || property));
        setProperties(allProperties.filter((property) => assigned.includes(String(property._id))));
      }
    } catch (e) {
      toast.error(e.response?.data?.error || 'Failed to load properties');
    }
  };

  const getEffectiveDates = () => {
    const dateInTimeZone = (date) => {
      const values = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: propertyTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
      return `${values.year}-${values.month}-${values.day}`;
    };
    const shiftDate = (value, days) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const today = dateInTimeZone(new Date());
    let s = null;
    let e = today;

    if (dateRangeMode === 'today') {
      s = today;
    } else if (dateRangeMode === 'yesterday') {
      s = shiftDate(today, -1);
      e = s;
    } else if (dateRangeMode === '7days') {
      s = shiftDate(today, -6);
    } else if (dateRangeMode === '30days') {
      s = shiftDate(today, -29);
    } else if (dateRangeMode === 'thisMonth') {
      s = `${today.slice(0, 7)}-01`;
    } else if (dateRangeMode === 'lastMonth') {
      const firstOfThisMonth = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`);
      const lastOfLastMonth = new Date(firstOfThisMonth);
      lastOfLastMonth.setUTCDate(0);
      e = lastOfLastMonth.toISOString().slice(0, 10);
      const firstOfLastMonth = new Date(`${e.slice(0, 7)}-01T00:00:00.000Z`);
      s = firstOfLastMonth.toISOString().slice(0, 10);
    } else if (dateRangeMode === 'thisYear') {
      s = `${today.slice(0, 4)}-01-01`;
    } else if (dateRangeMode === 'custom') {
      s = startDate || null;
      e = endDate || null;
    }

    return { s, e };
  };

  const fetchAnalytics = async () => {
    try {
      setLoading(true);
      const { s, e } = getEffectiveDates();
      const params = {
        propertyId: selectedProperty !== 'ALL' ? selectedProperty : undefined,
        startDate: s || undefined,
        endDate: e || undefined,
        department: departmentFilter,
        paymentMethod: paymentMethodFilter,
        status: statusFilter,
        type: typeFilter,
        search: transactionSearch || undefined
      };

      const [res, transactionsRes] = await Promise.all([
        financialAPI.getOverview(params),
        financialAPI.getTransactions({ ...params, page: transactionPage, limit: 25 })
      ]);
      setAnalytics(res.data || null);
      setTransactions(transactionsRes.data?.transactions || []);
      setTransactionPagination(transactionsRes.data?.pagination || null);
      if (selectedProperty !== 'ALL') {
        try {
          const costResponse = await restaurantCostAPI.dashboard({ startDate: s || undefined, endDate: e || undefined });
          setRestaurantCostAnalytics(costResponse.data?.data || null);
        } catch {
          setRestaurantCostAnalytics(null);
        }
      } else {
        setRestaurantCostAnalytics(null);
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load financial analytics');
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async (format = 'csv') => {
    try {
      toast.info('Preparing export report...');
      const { s, e } = getEffectiveDates();
      const params = {
        propertyId: selectedProperty !== 'ALL' ? selectedProperty : undefined,
        startDate: s || undefined,
        endDate: e || undefined,
        department: departmentFilter,
        paymentMethod: paymentMethodFilter,
        status: statusFilter,
        type: typeFilter,
        search: transactionSearch || undefined,
      };
      const response = await financialAPI.exportTransactions({ ...params, format });
      const file = await formatExportCurrency(response.data, format);
      const url = window.URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `HotelPMS-Financial-Transactions-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      toast.success(`Financial ${format.toUpperCase()} export downloaded.`);
    } catch (err) {
      toast.error(await getExportErrorMessage(err));
    }
  };

  const saveExpense = async (event) => {
    event.preventDefault();
    try {
      setSavingExpense(true);
      const payload = {
        ...expenseForm,
        quantity: Number(expenseForm.quantity),
        unitCost: Number(expenseForm.unitCost)
      };
      if (editingExpenseId) {
        await financialAPI.updateExpense(editingExpenseId, payload);
      } else {
        await financialAPI.createExpense({
          ...payload,
          propertyId: selectedProperty !== 'ALL' ? selectedProperty : undefined
        });
      }
      setExpenseModal(false);
      setEditingExpenseId(null);
      setExpenseForm(createEmptyExpenseForm());
      toast.success('Expense recorded');
      await fetchAnalytics();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to record expense');
    } finally {
      setSavingExpense(false);
    }
  };

  const editExpense = async (expenseId) => {
    try {
      const response = await financialAPI.getExpense(expenseId);
      const expense = response.data?.expense;
      if (!expense) throw new Error('Expense record was not returned');
      setEditingExpenseId(expenseId);
      setExpenseForm({
        title: expense.title || '',
        description: expense.description || '',
        category: expense.category || 'Other',
        department: expense.department || 'Other',
        quantity: expense.quantity || 1,
        unitCost: expense.unitCost ?? '',
        expenseDate: expense.expenseDate ? new Date(expense.expenseDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
        supplier: expense.supplier || '',
        receiptReference: expense.receiptReference || ''
      });
      setExpenseModal(true);
    } catch (error) {
      toast.error(error.response?.data?.error || error.message || 'Failed to load expense');
    }
  };

  const markExpensePaid = async (expenseId) => {
    try {
      await financialAPI.markExpensePaid(expenseId, { paymentMethod: expensePayMethod });
      toast.success('Expense marked paid');
      await fetchAnalytics();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update expense');
    }
  };

  const summary = analytics?.summary || {};
  const totalRevenue = summary.grossRevenue || 0;
  const netRevenue = summary.netRevenue || 0;
  const totalRefunds = summary.totalRefunds || 0;
  const trends = analytics?.trends || [];
  const trendLabels = trends.map((item) => item.date);

  return (
    <div className="pms-page-container finance-dashboard-page" style={{ fontFamily: "'Poppins', sans-serif" }}>
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 600, color: 'var(--c-forest-deep, #162E24)', margin: 0 }}>
            Financial Management & Revenue Analytics
          </h1>
          <p style={{ color: '#64748B', fontSize: '0.875rem', margin: '0.25rem 0 0 0' }}>
            Property-scoped cash flow, invoicing, refunds, and operating expenses.
          </p>
        </div>

        <div className="no-print" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={fetchAnalytics}
            disabled={loading}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <FaSync className={loading ? 'fa-spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={() => window.print()}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <FaPrint />
            <span>Print Report</span>
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => handleExport('csv')}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <FaDownload />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={() => handleExport('xlsx')}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <FaDownload />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* Date & Property Controls Filter */}
        <div className="no-print finance-dashboard-filters" style={{
        background: '#FFFFFF', 
        borderRadius: '0.75rem', 
        border: '1px solid #E2E8F0', 
        padding: '1rem 1.25rem', 
        marginBottom: '1.75rem',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '1rem',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}>
        {/* Date presets */}
        <div className="finance-date-presets" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {[
            { id: 'today', label: 'Today' },
            { id: 'yesterday', label: 'Yesterday' },
            { id: '7days', label: 'Last 7 Days' },
            { id: '30days', label: 'Last 30 Days' },
            { id: 'thisMonth', label: 'This Month' },
            { id: 'lastMonth', label: 'Last Month' },
            { id: 'thisYear', label: 'This Year' },
            { id: 'custom', label: 'Custom Range' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`btn btn-sm ${dateRangeMode === tab.id ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setDateRangeMode(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Custom date range inputs */}
        {dateRangeMode === 'custom' && (
          <div className="finance-custom-date-range" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              style={{ padding: '0.4rem 0.6rem', borderRadius: '0.375rem', border: '1px solid #CBD5E1', fontSize: '0.85rem' }}
            />
            <span style={{ color: '#64748B' }}>to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              style={{ padding: '0.4rem 0.6rem', borderRadius: '0.375rem', border: '1px solid #CBD5E1', fontSize: '0.85rem' }}
            />
          </div>
        )}

        {/* Property Selector */}
        {properties.length > 1 && (
          <div className="finance-property-filter" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaHotel style={{ color: '#64748B' }} />
            <select
              value={selectedProperty}
              onChange={(e) => { setSelectedProperty(e.target.value); setTransactionPage(1); }}
              style={{ padding: '0.45rem 0.75rem', borderRadius: '0.375rem', border: '1px solid #CBD5E1', fontSize: '0.85rem' }}
            >
              <option value="ALL">Current property</option>
              {properties.map(p => (
                <option key={p._id} value={p._id}>{p.name} ({p.city})</option>
              ))}
            </select>
          </div>
        )}
        <div className="finance-transaction-filters" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <select aria-label="Filter by department" value={departmentFilter} onChange={(e) => { setDepartmentFilter(e.target.value); setTransactionPage(1); }}>
            {['ALL', 'Rooms', 'Events', 'Restaurant', 'Offers', 'Administration', 'Shared', 'Other'].map((value) =>
              <option key={value} value={value}>{value === 'ALL' ? 'All departments' : value}</option>
            )}
          </select>
          <select aria-label="Filter by payment method" value={paymentMethodFilter} onChange={(e) => { setPaymentMethodFilter(e.target.value); setTransactionPage(1); }}>
            {['ALL', 'Cash', 'Card', 'Bank Transfer', 'PayHere', 'Online', 'Other'].map((value) =>
              <option key={value} value={value}>{value === 'ALL' ? 'All methods' : value}</option>
            )}
          </select>
          <select aria-label="Filter by transaction status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setTransactionPage(1); }}>
            {['ALL', 'completed', 'partially_refunded', 'refunded', 'Paid', 'Pending'].map((value) =>
              <option key={value} value={value}>{value === 'ALL' ? 'All statuses' : value}</option>
            )}
          </select>
          <select aria-label="Filter by transaction type" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setTransactionPage(1); }}>
            {['ALL', 'Income', 'Expense', 'Refund'].map((value) =>
              <option key={value} value={value}>{value === 'ALL' ? 'All transaction types' : value}</option>
            )}
          </select>
          <input aria-label="Search transactions" type="search" placeholder="Search reference, title, supplier"
            value={transactionSearch} onChange={(e) => { setTransactionSearch(e.target.value); setTransactionPage(1); }} />
          <button type="button" className="btn btn-primary" onClick={() => { setEditingExpenseId(null); setExpenseForm(createEmptyExpenseForm()); setExpenseModal(true); }}>Record Expense</button>
        </div>
      </div>

      {/* Main KPI Cards */}
      <div style={{ 
        display: 'grid', 
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', 
        gap: '1.25rem', 
        marginBottom: '2rem' 
      }}>
        <div style={{ background: '#FFFFFF', padding: '1.5rem', borderRadius: '0.85rem', border: '1px solid #E2E8F0', borderLeft: '4px solid #059669', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#059669', textTransform: 'uppercase' }}>
              Gross Collected Revenue
            </span>
            <FaCheckCircle style={{ color: '#059669' }} />
          </div>
          <div className="pms-kpi-val" style={{ fontSize: '1.85rem', fontWeight: 800, color: '#162E24', marginTop: '0.5rem' }}>
            {formatLkr(totalRevenue)}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '0.25rem' }}>
            {summary.successfulTransactions || 0} successfully collected payments
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.5rem', borderRadius: '0.85rem', border: '1px solid #E2E8F0', borderLeft: '4px solid #B68C48', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#B68C48', textTransform: 'uppercase' }}>
              Net Collected Revenue
            </span>
            <FaMoneyBillWave style={{ color: '#B68C48' }} />
          </div>
          <div className="pms-kpi-val" style={{ fontSize: '1.85rem', fontWeight: 800, color: '#162E24', marginTop: '0.5rem' }}>
            {formatLkr(netRevenue)}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '0.25rem' }}>
            Gross less authorized refunds
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.5rem', borderRadius: '0.85rem', border: '1px solid #E2E8F0', borderLeft: '4px solid #DC2626', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#DC2626', textTransform: 'uppercase' }}>
              Total Reconciled Refunds
            </span>
            <FaUndo style={{ color: '#DC2626' }} />
          </div>
          <div className="pms-kpi-val" style={{ fontSize: '1.85rem', fontWeight: 800, color: '#991B1B', marginTop: '0.5rem' }}>
            {formatLkr(totalRefunds)}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '0.25rem' }}>
            {summary.totalRefundedCount || 0} refund transactions
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.5rem', borderRadius: '0.85rem', border: '1px solid #E2E8F0', borderLeft: '4px solid #D97706', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#D97706', textTransform: 'uppercase' }}>
              Pending Clearance
            </span>
            <FaClock style={{ color: '#D97706' }} />
          </div>
          <div style={{ fontSize: '1.85rem', fontWeight: 800, color: '#162E24', marginTop: '0.5rem' }}>
            {formatLkr(summary.pendingExpenses)}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '0.25rem' }}>
            {summary.pendingExpenseCount || 0} recorded unpaid expenses
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.5rem', borderRadius: '0.85rem', border: '1px solid #E2E8F0', borderLeft: '4px solid #4F46E5', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#4F46E5', textTransform: 'uppercase' }}>
              Total Outstanding Balance
            </span>
            <FaFileInvoiceDollar style={{ color: '#4F46E5' }} />
          </div>
          <div style={{ fontSize: '1.85rem', fontWeight: 800, color: '#162E24', marginTop: '0.5rem' }}>
            {formatLkr(summary.outstandingReceivables)}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '0.25rem' }}>
            Issued invoice balances only
          </div>
        </div>
        {[
          ['Total invoiced sales', summary.totalSales, '#0891B2'],
          ['Paid operating expenses', summary.totalPaidExpenses, '#DC2626'],
          ['Net cash income', summary.netIncome, '#345B4A'],
          ['Net income margin', `${Number(summary.netIncomeMargin || 0).toFixed(1)}%`, '#4F46E5']
        ].map(([label, amount, color]) => (
          <div key={label} style={{ background: '#FFFFFF', padding: '1.5rem', borderRadius: '0.85rem', border: '1px solid #E2E8F0', borderLeft: `4px solid ${color}`, boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color, textTransform: 'uppercase' }}>{label}</div>
            <div className="pms-kpi-val" style={{ fontSize: '1.65rem', fontWeight: 800, color: '#162E24', marginTop: '0.5rem' }}>
              {typeof amount === 'string' ? amount : formatLkr(amount)}
            </div>
          </div>
        ))}
      </div>

      {restaurantCostAnalytics && <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '0.85rem', padding: '1.25rem', margin: '0 0 2rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <div><h2 style={{ margin: 0, color: '#162E24', fontSize: '1.1rem' }}>Restaurant Cost and Margin</h2><p style={{ margin: '.35rem 0 0', color: '#64748B', fontSize: '.82rem' }}>Inventory consumption and restaurant-level operating expenses for the selected property.</p></div>
          <a href="/admin/restaurants/cost-management">Open cost management</a>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '.75rem', marginTop: '1rem' }}>
          {[
            ['Recognized restaurant sales', restaurantCostAnalytics.recognizedRevenue],
            ['Production COGS', restaurantCostAnalytics.foodCost],
            ['Gross profit', restaurantCostAnalytics.grossProfit],
            ['Restaurant operating expenses', restaurantCostAnalytics.operatingExpenses],
            ['Room folio charges (separate)', restaurantCostAnalytics.roomFolioCharges],
            ['Inventory valuation', restaurantCostAnalytics.inventoryValue]
          ].map(([label, amount]) => <div key={label} style={{ padding: '.85rem', borderRadius: '.6rem', background: '#F7F9F7' }}><small style={{ color: '#64748B' }}>{label}</small><strong style={{ display: 'block', marginTop: '.35rem', color: '#162E24' }}>{analytics?.currency || 'LKR'} {Number(amount || 0).toLocaleString()}</strong></div>)}
        </div>
        <p style={{ margin: '.8rem 0 0', color: '#64748B', fontSize: '.78rem' }}>{restaurantCostAnalytics.revenueRecognitionBasis} This panel is property-scoped and uses the selected financial date range.</p>
      </section>}

      {/* Grid: Revenue Breakdown by Purpose & Revenue by Property */}
      <div className="finance-analytics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '1.5rem', marginBottom: '2rem' }}>
        {/* Purpose Breakdown */}
        <div style={{ background: '#FFFFFF', borderRadius: '0.75rem', border: '1px solid #E2E8F0', padding: '1.5rem' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#162E24', margin: '0 0 1.25rem 0' }}>
            Revenue by Service Stream
          </h3>

          {!analytics?.revenueByDepartment?.length ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: '#64748B' }}>
              No confirmed revenue recorded in this period.
            </div>
          ) : (
            <div className="finance-revenue-breakdown" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {analytics.revenueByDepartment.map((item) => {
                const pct = netRevenue > 0 ? Math.round((item.amount / netRevenue) * 100) : 0;
                return (
                  <div key={item.department}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem', marginBottom: '0.35rem' }}>
                      <strong style={{ color: '#162E24' }}>{item.department}</strong>
                      <span>
                        {formatLkr(item.amount)} <span style={{ color: '#64748B' }}>({pct}%)</span>
                      </span>
                    </div>
                    <div style={{ width: '100%', height: '8px', background: '#F1F5F9', borderRadius: '4px', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: '#B68C48', borderRadius: '4px' }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Expense Breakdown */}
        <div style={{ background: '#FFFFFF', borderRadius: '0.75rem', border: '1px solid #E2E8F0', padding: '1.5rem' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#162E24', margin: '0 0 1.25rem 0' }}>Paid Expenses by Category</h3>
          {analytics?.expensesByCategory?.length ? (
            <div style={{ height: 280 }}>
              <Doughnut data={{
                labels: analytics.expensesByCategory.map((item) => item.category),
                datasets: [{ data: analytics.expensesByCategory.map((item) => item.amount), backgroundColor: ['#345B4A', '#B68C48', '#DC2626', '#4F46E5', '#0891B2', '#D97706', '#64748B'] }]
              }} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' }, tooltip: currencyTooltip } }} />
            </div>
          ) : <div style={{ textAlign: 'center', padding: '2rem', color: '#64748B' }}>No paid operational expenses recorded.</div>}
        </div>
      </div>

      {/* Payment Methods & Timeline */}
      <div className="finance-analytics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '1.5rem', marginBottom: '1.5rem' }}>
        <div style={{ background: '#FFFFFF', borderRadius: '0.75rem', border: '1px solid #E2E8F0', padding: '1.5rem' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#162E24', margin: '0 0 1.25rem 0' }}>
            {typeFilter === 'Refund' ? 'Refunds by Payment Method' : 'Gross Collected by Payment Method'}
          </h3>
          {!analytics?.paymentMethods?.length ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: '#64748B' }}>No payment methods recorded.</div>
          ) : (
            <>
              <div style={{ height: 250 }}>
                <Doughnut data={{
                  labels: analytics.paymentMethods.map((item) => item.method),
                  datasets: [{ data: analytics.paymentMethods.map((item) => item.amount), backgroundColor: ['#345B4A', '#B68C48', '#DC2626', '#4F46E5', '#0891B2', '#D97706', '#64748B'] }]
                }} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' }, tooltip: currencyTooltip } }} />
              </div>
              <div style={{ display: 'grid', gap: '0.5rem', marginTop: '1rem' }}>
                {analytics.paymentMethods.map((item) => (
                  <div key={item.method} style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #E2E8F0', padding: '0.5rem 0' }}>
                    <span>{item.method} ({item.count})</span>
                    <strong>{formatLkr(item.amount)}</strong>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div style={{ background: '#FFFFFF', borderRadius: '0.75rem', border: '1px solid #E2E8F0', padding: '1.5rem' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#162E24', margin: '0 0 1.25rem 0' }}>Daily Revenue Settlement Log</h3>
          {!trends.length ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: '#64748B' }}>No timeline settlements recorded in this period.</div>
          ) : (
            <div style={{ height: 280 }}>
              <Line data={{
                labels: trendLabels,
                datasets: [
                  { label: 'Net collected revenue (LKR)', data: trends.map((item) => item.revenue), borderColor: '#059669', tension: 0.25 },
                  { label: 'Paid expenses (LKR)', data: trends.map((item) => item.expenses), borderColor: '#DC2626', tension: 0.25 },
                  { label: 'Net cash income (LKR)', data: trends.map((item) => item.netIncome), borderColor: '#4F46E5', tension: 0.25 }
                ]
              }} options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' }, tooltip: currencyTooltip },
                scales: { y: { ticks: { callback: (value) => formatLkr(value) } } }
              }} />
            </div>
          )}
        </div>
      </div>

      <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '0.75rem', padding: '1.5rem', marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <h2 style={{ color: '#162E24', fontSize: '1.1rem', margin: 0 }}>Recent financial transactions</h2>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            Payment method for expense settlement
            <select value={expensePayMethod} onChange={(event) => setExpensePayMethod(event.target.value)}>
              {['Cash', 'Card', 'Bank Transfer', 'PayHere', 'Other'].map((method) => <option key={method}>{method}</option>)}
            </select>
          </label>
        </div>
        {loading ? <p>Loading transactions…</p> : transactions.length === 0 ? <p>No financial activity for this period.</p> : (
          <div className="finance-transactions-table-wrap" style={{ overflowX: 'auto', marginTop: '1rem' }}>
            <table className="finance-transactions-table" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 850, fontSize: '0.85rem' }}>
              <thead><tr style={{ textAlign: 'left', borderBottom: '1px solid #E2E8F0' }}>
                {['Reference', 'Date', 'Type', 'Department', 'Description', 'Method', 'Amount', 'Status', 'Action'].map((column) =>
                  <th key={column} style={{ padding: '0.65rem' }}>{column}</th>
                )}
              </tr></thead>
              <tbody>
                {transactions.map((row) => (
                  <tr key={row.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                    <td style={{ padding: '0.65rem' }}>{row.reference || '—'}</td>
                    <td style={{ padding: '0.65rem' }}>{row.date ? propertyDateFormatter.format(new Date(row.date)) : '—'}</td>
                    <td style={{ padding: '0.65rem' }}>{row.type}</td>
                    <td style={{ padding: '0.65rem' }}>{row.department}</td>
                    <td style={{ padding: '0.65rem' }}>{row.description}</td>
                    <td style={{ padding: '0.65rem' }}>{row.paymentMethod || '—'}</td>
                    <td style={{ padding: '0.65rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {row.type === 'Refund' ? '−' : ''}{formatLkr(row.amount)}
                    </td>
                    <td style={{ padding: '0.65rem' }}>{row.status}</td>
                    <td style={{ padding: '0.65rem' }}>
                      {row.type === 'Expense' && row.status === 'Pending' && (
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          <button className="btn btn-sm btn-outline-secondary" type="button" onClick={() => editExpense(row.id)}>Edit</button>
                          <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => markExpensePaid(row.id)}>Mark paid</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {transactionPagination && (
          <div className="finance-transactions-pagination" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem' }}>
            <span>Page {transactionPagination.page} of {transactionPagination.pages} · {transactionPagination.total} matching records</span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={transactionPage <= 1} onClick={() => setTransactionPage((current) => current - 1)}>Previous</button>
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={transactionPage >= transactionPagination.pages} onClick={() => setTransactionPage((current) => current + 1)}>Next</button>
            </div>
          </div>
        )}
      </section>

      {expenseModal && (
        <div role="dialog" aria-modal="true" aria-labelledby="financial-expense-title" style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, .45)', zIndex: 1200, display: 'grid', placeItems: 'center', padding: '1rem' }}>
          <form onSubmit={saveExpense} style={{ width: 'min(640px, 100%)', maxHeight: '90vh', overflowY: 'auto', background: '#FFFFFF', borderRadius: '0.75rem', padding: '1.5rem', display: 'grid', gap: '0.75rem' }}>
            <h2 id="financial-expense-title" style={{ margin: 0 }}>{editingExpenseId ? 'Edit operating expense' : 'Record operating expense'}</h2>
            <p style={{ margin: 0, color: '#64748B' }}>New expenses are recorded as pending. Mark them paid only after settlement.</p>
            <label>Title<input required maxLength="160" value={expenseForm.title} onChange={(event) => setExpenseForm({ ...expenseForm, title: event.target.value })} /></label>
            <label>Description<textarea maxLength="2000" value={expenseForm.description} onChange={(event) => setExpenseForm({ ...expenseForm, description: event.target.value })} /></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <label>Category<select value={expenseForm.category} onChange={(event) => setExpenseForm({ ...expenseForm, category: event.target.value })}>
                {['Staff', 'Food & Beverage', 'Maintenance', 'Housekeeping', 'Utilities', 'Marketing', 'Event Operations', 'Equipment & Inventory', 'Other'].map((value) => <option key={value}>{value}</option>)}
              </select></label>
              <label>Department<select value={expenseForm.department} onChange={(event) => setExpenseForm({ ...expenseForm, department: event.target.value })}>
                {['Rooms', 'Events', 'Restaurant', 'Offers', 'Administration', 'Shared', 'Other'].map((value) => <option key={value}>{value}</option>)}
              </select></label>
              <label>Quantity<input required type="number" min="0.0001" step="any" value={expenseForm.quantity} onChange={(event) => setExpenseForm({ ...expenseForm, quantity: event.target.value })} /></label>
              <label>Unit cost<input required type="number" min="0" step="0.01" value={expenseForm.unitCost} onChange={(event) => setExpenseForm({ ...expenseForm, unitCost: event.target.value })} /></label>
              <label>Expense date<input required type="date" value={expenseForm.expenseDate} onChange={(event) => setExpenseForm({ ...expenseForm, expenseDate: event.target.value })} /></label>
              <label>Supplier<input maxLength="160" value={expenseForm.supplier} onChange={(event) => setExpenseForm({ ...expenseForm, supplier: event.target.value })} /></label>
              <label>Receipt reference<input maxLength="160" value={expenseForm.receiptReference} onChange={(event) => setExpenseForm({ ...expenseForm, receiptReference: event.target.value })} /></label>
            </div>
            <p style={{ margin: 0, color: '#64748B' }}>
              Estimated amount: {formatLkr((Number(expenseForm.quantity) || 0) * (Number(expenseForm.unitCost) || 0))} · final amount is calculated by the server.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn btn-outline-secondary" onClick={() => { setExpenseModal(false); setEditingExpenseId(null); }}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={savingExpense}>{savingExpense ? 'Saving…' : editingExpenseId ? 'Save changes' : 'Save expense'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default FinancialDashboard;
