// frontend/src/pages/AdminEvents.js
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  FaCalendarAlt, 
  FaUsers, 
  FaPlus, 
  FaEdit, 
  FaTrash, 
  FaCheck, 
  FaTimes, 
  FaSearch, 
  FaEye, 
  FaGlassCheers,
  FaMapMarkerAlt,
  FaClock,
  FaTag,
  FaExclamationTriangle,
  FaExternalLinkAlt,
  FaCheckCircle,
  FaInfoCircle,
  FaHistory,
  FaCalendarCheck,
  FaChevronLeft,
  FaChevronRight,
  FaToggleOn,
  FaToggleOff,
  FaUtensils,
  FaSync,
  FaSave,
  FaShieldAlt,
  FaListUl,
  FaChartLine,
  FaMoneyBillWave,
  FaFileInvoiceDollar,
  FaBroom,
} from 'react-icons/fa';
import { eventAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { filterVenueBookings, getBookingDateKey, getVenueCalendarDates } from '../utils/venueSchedule';
import { toast } from 'react-toastify';
import { format, startOfMonth, endOfMonth, startOfWeek, endOfWeek, isSameMonth, isToday } from 'date-fns';
import { Chart, registerables } from 'chart.js';
import './AdminEvents.css';
import './AdminPMS.css';
import './RestaurantExperience.css';

Chart.register(...registerables);

const EventDashboardCharts = ({ stats }) => {
  const monthlyRef = useRef(null);
  const bookingStatusRef = useRef(null);
  const eventTypeRef = useRef(null);
  const venueRef = useRef(null);

  useEffect(() => {
    const instances = [];
    const palette = ['#B68C48', '#244436', '#2563EB', '#9333EA', '#DC2626', '#0891B2'];
    const createChart = (ref, type, labels, values, label) => {
      if (!ref.current) return;
      instances.push(new Chart(ref.current, {
        type,
        data: {
          labels,
          datasets: [{
            label,
            data: values,
            backgroundColor: type === 'line' ? 'rgba(182, 140, 72, 0.18)' : palette,
            borderColor: type === 'line' ? '#B68C48' : '#FFFFFF',
            borderWidth: type === 'line' ? 2 : 1,
            fill: type === 'line',
            tension: 0.3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: type !== 'bar', position: 'bottom' } },
          scales: type === 'doughnut' ? {} : {
            y: { beginAtZero: true, ticks: { callback: (value) => `${Number(value).toLocaleString()}` } }
          }
        }
      }));
    };

    const monthly = stats?.monthlyEventRevenue || [];
    createChart(monthlyRef, 'line', monthly.map((item) => item._id), monthly.map((item) => item.revenue), 'LKR received');
    const statuses = stats?.bookingStatusDistribution || [];
    createChart(bookingStatusRef, 'doughnut', statuses.map((item) => item._id), statuses.map((item) => item.count), 'Bookings');
    const types = stats?.revenueByEventType || [];
    createChart(eventTypeRef, 'bar', types.map((item) => item._id || 'Other'), types.map((item) => item.revenue), 'Finalized sales (LKR)');
    const venues = stats?.revenueByVenue || [];
    createChart(venueRef, 'bar', venues.map((item) => item._id || 'Unspecified'), venues.map((item) => item.revenue), 'Finalized sales (LKR)');
    return () => instances.forEach((instance) => instance.destroy());
  }, [stats]);

  return (
    <div className="evt-dashboard-chart-grid">
      <section className="evt-dashboard-chart-card"><h3>Monthly Event Revenue Received</h3>{stats?.monthlyEventRevenue?.length ? <div className="evt-dashboard-canvas"><canvas ref={monthlyRef} /></div> : <p>No completed event payments in this period.</p>}</section>
      <section className="evt-dashboard-chart-card"><h3>Booking Status Distribution</h3>{stats?.bookingStatusDistribution?.length ? <div className="evt-dashboard-canvas"><canvas ref={bookingStatusRef} /></div> : <p>No event bookings in this period.</p>}</section>
      <section className="evt-dashboard-chart-card"><h3>Finalized Sales by Event Type</h3>{stats?.revenueByEventType?.length ? <div className="evt-dashboard-canvas"><canvas ref={eventTypeRef} /></div> : <p>No finalized event bills in this period.</p>}</section>
      <section className="evt-dashboard-chart-card"><h3>Finalized Sales by Venue</h3>{stats?.revenueByVenue?.length ? <div className="evt-dashboard-canvas"><canvas ref={venueRef} /></div> : <p>No finalized event bills in this period.</p>}</section>
    </div>
  );
};

const AdminEvents = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const userRole = (user?.role || '').toLowerCase().trim();
  const canManage = ['super_admin', 'admin', 'manager', 'staff'].includes(userRole);
  const canDelete = ['super_admin', 'admin', 'manager'].includes(userRole);
  const canFinalizeEvent = ['super_admin', 'admin', 'manager'].includes(userRole);
  const canManageFoodPackages = ['super_admin', 'admin', 'manager'].includes(userRole);

  const [activeTab, setActiveTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return ['bookings', 'schedule', 'events', 'venues', 'food-packages'].includes(requested) ? requested : 'bookings';
  });
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState('');
  const [statsLoading, setStatsLoading] = useState(false);
  const [dashboardDateFrom, setDashboardDateFrom] = useState('');
  const [dashboardDateTo, setDashboardDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // ---------------------------------------------------------------------------
  // TAB 1: BOOKINGS & ENQUIRIES STATE
  // ---------------------------------------------------------------------------
  const [bookings, setBookings] = useState([]);
  const [bookingStatusFilter, setBookingStatusFilter] = useState('ALL');
  const [bookingBillingFilter, setBookingBillingFilter] = useState('ALL');
  const [bookingPaymentFilter, setBookingPaymentFilter] = useState('ALL');
  const [bookingVenueFilter, setBookingVenueFilter] = useState('ALL');
  const [bookingTypeFilter, setBookingTypeFilter] = useState('ALL');
  const [bookingDateFilter, setBookingDateFilter] = useState('');
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingPage, setBookingPage] = useState(1);
  const itemsPerPage = 10;

  // Booking details & status modal
  const [selectedBookingModal, setSelectedBookingModal] = useState(null);
  const [statusUpdateNotes, setStatusUpdateNotes] = useState('');
  const [statusActionLoading, setStatusActionLoading] = useState(false);
  const [conflictErrorNotice, setConflictErrorNotice] = useState(null);
  const [finalBillModal, setFinalBillModal] = useState(null);
  const [finalBillForm, setFinalBillForm] = useState({ actualGuestCount: '', additionalExpenses: [] });
  const [finalBillSaving, setFinalBillSaving] = useState(false);
  const [eventPaymentModal, setEventPaymentModal] = useState(null);
  const [eventPaymentForm, setEventPaymentForm] = useState({
    amount: '',
    paymentMethod: 'Cash',
    paymentDate: format(new Date(), 'yyyy-MM-dd'),
    transactionReference: '',
    notes: ''
  });
  const [eventPaymentSaving, setEventPaymentSaving] = useState(false);
  const [eventPaymentConfirmed, setEventPaymentConfirmed] = useState(false);
  const [eventInvoiceLoading, setEventInvoiceLoading] = useState(false);
  const [housekeepingRetryLoading, setHousekeepingRetryLoading] = useState(false);

  // Consequential confirmation modal (for CONFIRMED or COMPLETED)
  const [confirmActionModal, setConfirmActionModal] = useState(null); // { type: 'CONFIRMED' | 'COMPLETED', booking: {...} }

  // Rejection / Cancellation prompt dialog
  const [actionPromptModal, setActionPromptModal] = useState(null); // { type: 'REJECT' | 'CANCEL', booking: {...}, reason: '' }

  // Universal destructive confirmation modal (for Event Archive or Venue Delete)
  const [destructiveModal, setDestructiveModal] = useState(null); // { type: 'EVENT' | 'VENUE', item: {...}, title: '', description: '' }
  const [destructiveLoading, setDestructiveLoading] = useState(false);

  // ---------------------------------------------------------------------------
  // TAB 2: VENUE SCHEDULE & AVAILABILITY STATE (INDEPENDENT DATASET)
  // ---------------------------------------------------------------------------
  const [scheduleDate, setScheduleDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const scheduleViewMode = 'month';
  const [scheduleBookings, setScheduleBookings] = useState([]);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleStatusFilter, setScheduleStatusFilter] = useState('ALL');
  const [scheduleTypeFilter, setScheduleTypeFilter] = useState('ALL');
  const [scheduleSearch, setScheduleSearch] = useState('');
  const [scheduleDateFrom, setScheduleDateFrom] = useState('');
  const [scheduleDateTo, setScheduleDateTo] = useState('');

  // Live conflict / availability check tool
  const [availCheckForm, setAvailCheckForm] = useState({
    venueId: '',
    date: format(new Date(), 'yyyy-MM-dd'),
    startTime: '10:00',
    endTime: '15:00'
  });
  const [availCheckResult, setAvailCheckResult] = useState(null);
  const [availabilityConflicts, setAvailabilityConflicts] = useState([]);
  const [availCheckLoading, setAvailCheckLoading] = useState(false);

  // ---------------------------------------------------------------------------
  // TAB 3: EVENTS CATALOG STATE
  // ---------------------------------------------------------------------------
  const [events, setEvents] = useState([]);
  const [eventStatusFilter, setEventStatusFilter] = useState('ALL');
  const [eventTypeFilter, setEventTypeFilter] = useState('ALL');
  const [eventSearch, setEventSearch] = useState('');
  const [showEventModal, setShowEventModal] = useState(false);
  const [editingEventId, setEditingEventId] = useState(null);
  const [selectedEventDetailsModal, setSelectedEventDetailsModal] = useState(null);
  const [savingEvent, setSavingEvent] = useState(false);

  const [eventForm, setEventForm] = useState({
    title: '',
    slug: '',
    eventType: 'weddings',
    shortDescription: '',
    description: '',
    venue: '',
    startDate: '',
    endDate: '',
    startTime: '09:00',
    endTime: '17:00',
    minCapacity: 20,
    maxCapacity: 250,
    expectedGuestCount: 100,
    pricingModel: 'Fixed Package',
    basePrice: '',
    currency: 'LKR',
    status: 'PUBLISHED',
    featured: false,
    coverImage: '',
    galleryText: '',
    termsAndConditions: '',
    contactEmail: '',
    contactPhone: ''
  });

  // ---------------------------------------------------------------------------
  // TAB 4: VENUES & SPACES INVENTORY STATE
  // ---------------------------------------------------------------------------
  const [venues, setVenues] = useState([]);
  const [showVenueModal, setShowVenueModal] = useState(false);
  const [editingVenueId, setEditingVenueId] = useState(null);
  const [selectedVenueDetailsModal, setSelectedVenueDetailsModal] = useState(null);
  const [savingVenue, setSavingVenue] = useState(false);

  // ---------------------------------------------------------------------------
  // FOOD PACKAGES: PROPERTY-WIDE CATERING CATALOG
  // ---------------------------------------------------------------------------
  const [foodPackages, setFoodPackages] = useState([]);
  const [foodPackagesLoading, setFoodPackagesLoading] = useState(false);
  const [foodPackagesError, setFoodPackagesError] = useState('');
  const [showFoodPackageModal, setShowFoodPackageModal] = useState(false);
  const [editingFoodPackageId, setEditingFoodPackageId] = useState(null);
  const [foodPackageError, setFoodPackageError] = useState('');
  const [foodPackageForm, setFoodPackageForm] = useState({
    name: '',
    description: '',
    pricePerPerson: '',
    foodItems: [''],
    isActive: true
  });
  const [foodPackageErrors, setFoodPackageErrors] = useState({});
  const [savingFoodPackage, setSavingFoodPackage] = useState(false);
  const [updatingFoodPackageId, setUpdatingFoodPackageId] = useState(null);

  const [newPackageInput, setNewPackageInput] = useState({
    name: '',
    event: 'Weddings & occasions',
    includes: '',
    price: '',
    currency: 'LKR'
  });
  const [newAdditionalServiceInput, setNewAdditionalServiceInput] = useState({
    name: '',
    price: '',
    currency: 'LKR',
    isActive: true
  });

  const [venueForm, setVenueForm] = useState({
    name: '',
    slug: '',
    hotel: 'Serendib Sanctuary · Flagship Property',
    type: 'Indoor',
    area: 250,
    min: 20,
    max: 200,
    location: 'Colombo, Sri Lanka',
    description: '',
    image: '',
    galleryText: '',
    facilitiesText: 'Air conditioning, Sound system, Stage & lighting, Wi-Fi, Dedicated parking',
    seatingText: 'Banquet, Theatre, Classroom, Reception, U-Shape',
    packages: [],
    basePrice: 0,
    currency: 'LKR',
    termsAndConditions: '',
    additionalServices: [],
    isActive: true
  });

  // ---------------------------------------------------------------------------
  // KEYBOARD ACCESSIBILITY: ESCAPE KEY DISMISSES ACTIVE MODAL
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (destructiveModal) setDestructiveModal(null);
        else if (confirmActionModal) setConfirmActionModal(null);
        else if (actionPromptModal) setActionPromptModal(null);
        else if (eventPaymentModal) setEventPaymentModal(null);
        else if (finalBillModal) setFinalBillModal(null);
        else if (selectedBookingModal) setSelectedBookingModal(null);
        else if (showEventModal) setShowEventModal(false);
        else if (selectedEventDetailsModal) setSelectedEventDetailsModal(null);
        else if (showVenueModal) setShowVenueModal(false);
        else if (selectedVenueDetailsModal) setSelectedVenueDetailsModal(null);
        else if (showFoodPackageModal) setShowFoodPackageModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    destructiveModal,
    confirmActionModal,
    actionPromptModal,
    eventPaymentModal,
    finalBillModal,
    selectedBookingModal,
    showEventModal,
    selectedEventDetailsModal,
    showVenueModal,
    selectedVenueDetailsModal,
    showFoodPackageModal
  ]);

  // ---------------------------------------------------------------------------
  // INITIALIZATION & TAB SWITCHING
  // ---------------------------------------------------------------------------
  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (activeTab === 'bookings') {
      loadBookings();
    } else if (activeTab === 'schedule') {
      loadScheduleBookings(scheduleDate, scheduleViewMode);
    } else if (activeTab === 'events') {
      loadEvents();
    } else if (activeTab === 'venues') {
      loadVenues();
    } else if (activeTab === 'food-packages') {
      loadFoodPackages();
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'schedule') {
      loadScheduleBookings(scheduleDate, scheduleViewMode);
    }
  }, [scheduleDate, scheduleViewMode]);

  const loadInitialData = async () => {
    try {
      setLoading(true);
      await Promise.all([
        loadStats(), 
        loadBookings(), 
        loadVenues(), 
        loadEvents(),
        loadScheduleBookings(scheduleDate, scheduleViewMode),
        loadFoodPackages()
      ]);
    } catch (err) {
      console.error('Failed to load initial event data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadStats(), 
        loadBookings(), 
        loadVenues(), 
        loadEvents(),
        loadScheduleBookings(scheduleDate, scheduleViewMode),
        loadFoodPackages()
      ]);
      toast.success('All Events & Banquets data refreshed');
    } catch (err) {
      toast.error('Failed to refresh data');
    } finally {
      setRefreshing(false);
    }
  };

  const loadStats = async (dateOverrides = {}) => {
    setStatsLoading(true);
    setStatsError('');
    try {
      const params = {};
      const dateFrom = dateOverrides.dateFrom !== undefined ? dateOverrides.dateFrom : dashboardDateFrom;
      const dateTo = dateOverrides.dateTo !== undefined ? dateOverrides.dateTo : dashboardDateTo;
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo) params.dateTo = dateTo;
      const res = await eventAPI.getDashboardStats(params);
      setStats(res.data);
    } catch (err) {
      const message = err.response?.data?.error || 'Failed to load event dashboard data';
      setStatsError(message);
      toast.error(message);
    } finally {
      setStatsLoading(false);
    }
  };

  const loadBookings = async (overrides = {}) => {
    try {
      const status = overrides.status !== undefined ? overrides.status : bookingStatusFilter;
      const billingStatus = overrides.billingStatus !== undefined ? overrides.billingStatus : bookingBillingFilter;
      const paymentStatus = overrides.paymentStatus !== undefined ? overrides.paymentStatus : bookingPaymentFilter;
      const venue = overrides.venue !== undefined ? overrides.venue : bookingVenueFilter;
      const eventType = overrides.eventType !== undefined ? overrides.eventType : bookingTypeFilter;
      const date = overrides.date !== undefined ? overrides.date : bookingDateFilter;
      const search = overrides.search !== undefined ? overrides.search : bookingSearch;

      const params = {};
      if (status !== 'ALL') params.status = status;
      if (billingStatus !== 'ALL') params.billingStatus = billingStatus;
      if (paymentStatus !== 'ALL') params.paymentStatus = paymentStatus;
      if (venue !== 'ALL') params.venue = venue;
      if (eventType !== 'ALL') params.eventType = eventType;
      if (date) params.date = date;
      if (search && search.trim()) params.search = search.trim();

      const res = await eventAPI.getAdminBookings(params);
      setBookings(res.data || []);
      setBookingPage(1);
    } catch (err) {
      toast.error('Failed to load event bookings & enquiries');
    }
  };

  const loadScheduleBookings = async (targetDate, viewMode = scheduleViewMode) => {
    try {
      setScheduleLoading(true);
      const focusDate = new Date(`${targetDate}T00:00:00`);
      const rangeStart = viewMode === 'month'
        ? startOfWeek(startOfMonth(focusDate), { weekStartsOn: 1 })
        : viewMode === 'week' ? startOfWeek(focusDate, { weekStartsOn: 1 }) : focusDate;
      const rangeEnd = viewMode === 'month'
        ? endOfWeek(endOfMonth(focusDate), { weekStartsOn: 1 })
        : viewMode === 'week' ? endOfWeek(focusDate, { weekStartsOn: 1 }) : focusDate;
      const res = await eventAPI.getAdminBookings({
        dateFrom: format(rangeStart, 'yyyy-MM-dd'),
        dateTo: format(rangeEnd, 'yyyy-MM-dd')
      });
      setScheduleBookings(res.data || []);
    } catch (err) {
      console.warn('Failed to load schedule bookings for date:', targetDate);
    } finally {
      setScheduleLoading(false);
    }
  };

  const loadEvents = async (overrides = {}) => {
    try {
      const status = overrides.status !== undefined ? overrides.status : eventStatusFilter;
      const eventType = overrides.eventType !== undefined ? overrides.eventType : eventTypeFilter;
      const search = overrides.search !== undefined ? overrides.search : eventSearch;

      const params = {};
      if (status !== 'ALL') params.status = status;
      if (eventType !== 'ALL') params.eventType = eventType;
      if (search && search.trim()) params.search = search.trim();

      const res = await eventAPI.getAdminEvents(params);
      setEvents(res.data || []);
    } catch (err) {
      toast.error('Failed to load events catalog');
    }
  };

  const loadVenues = async () => {
    try {
      const res = await eventAPI.getAdminVenues();
      setVenues(res.data || []);
    } catch (err) {
      toast.error('Failed to load venues');
    }
  };

  const loadFoodPackages = async () => {
    try {
      setFoodPackagesLoading(true);
      setFoodPackagesError('');
      const res = await eventAPI.getAdminFoodPackages();
      setFoodPackages(res.data || []);
    } catch (err) {
      const message = err.response?.data?.error || 'Failed to load food packages';
      setFoodPackagesError(message);
      toast.error(message);
    } finally {
      setFoodPackagesLoading(false);
    }
  };

  const openFoodPackageForm = (foodPackage = null) => {
    setEditingFoodPackageId(foodPackage?._id || null);
    setFoodPackageForm(foodPackage ? {
      name: foodPackage.name || '',
      description: foodPackage.description || '',
      pricePerPerson: String(foodPackage.pricePerPerson ?? ''),
      foodItems: foodPackage.foodItems?.length ? [...foodPackage.foodItems] : [''],
      isActive: foodPackage.isActive !== false
    } : {
      name: '',
      description: '',
      pricePerPerson: '',
      foodItems: [''],
      isActive: true
    });
    setFoodPackageErrors({});
    setFoodPackageError('');
    setShowFoodPackageModal(true);
  };

  const validateFoodPackageForm = () => {
    const errors = {};
    if (!foodPackageForm.name.trim()) errors.name = 'Package name is required.';
    const price = Number(foodPackageForm.pricePerPerson);
    if (!foodPackageForm.pricePerPerson || !Number.isFinite(price) || price <= 0) {
      errors.pricePerPerson = 'Enter a price greater than zero.';
    }
    if (!foodPackageForm.foodItems.some((item) => item.trim())) {
      errors.foodItems = 'Add at least one food item.';
    }
    setFoodPackageErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmitFoodPackage = async (event) => {
    event.preventDefault();
    if (!validateFoodPackageForm()) return;

    const payload = {
      name: foodPackageForm.name.trim(),
      description: foodPackageForm.description.trim(),
      pricePerPerson: Number(foodPackageForm.pricePerPerson),
      foodItems: foodPackageForm.foodItems.map((item) => item.trim()).filter(Boolean)
    };

    try {
      setSavingFoodPackage(true);
      setFoodPackageError('');
      if (editingFoodPackageId) {
        await eventAPI.updateFoodPackage(editingFoodPackageId, payload);
        toast.success('Food package updated successfully');
      } else {
        await eventAPI.createFoodPackage({ ...payload, isActive: foodPackageForm.isActive });
        toast.success('Food package created successfully');
      }
      setShowFoodPackageModal(false);
      await loadFoodPackages();
    } catch (err) {
      const message = err.response?.data?.error || 'Failed to save food package';
      setFoodPackageError(message);
      toast.error(message);
    } finally {
      setSavingFoodPackage(false);
    }
  };

  const handleFoodPackageStatusChange = async (foodPackage) => {
    const nextStatus = !foodPackage.isActive;
    const action = nextStatus ? 'activate' : 'deactivate';
    if (!window.confirm(`Are you sure you want to ${action} "${foodPackage.name}"?`)) return;

    try {
      setUpdatingFoodPackageId(foodPackage._id);
      setFoodPackageError('');
      await eventAPI.updateFoodPackageStatus(foodPackage._id, nextStatus);
      toast.success(`Food package ${nextStatus ? 'activated' : 'deactivated'} successfully`);
      await loadFoodPackages();
    } catch (err) {
      const message = err.response?.data?.error || `Failed to ${action} food package`;
      setFoodPackageError(message);
      toast.error(message);
    } finally {
      setUpdatingFoodPackageId(null);
    }
  };

  // ---------------------------------------------------------------------------
  // BOOKINGS: STATUS WORKFLOW & CONFLICT RESOLUTION
  // ---------------------------------------------------------------------------
  const handleUpdateBookingStatus = async (bookingId, newStatus, reasonText = '') => {
    setConflictErrorNotice(null);
    try {
      setStatusActionLoading(true);
      const payload = {
        status: newStatus,
        notes: statusUpdateNotes
      };
      if (newStatus === 'REJECTED') payload.rejectionReason = reasonText;
      if (newStatus === 'CANCELLED') payload.cancellationReason = reasonText;

      const res = await eventAPI.updateBookingStatus(bookingId, payload);
      toast.success(res.data?.message || `Booking status updated to ${newStatus}`);
      setSelectedBookingModal(null);
      setActionPromptModal(null);
      setConfirmActionModal(null);
      setStatusUpdateNotes('');
      await Promise.all([loadBookings(), loadStats(), loadScheduleBookings(scheduleDate)]);
    } catch (err) {
      if (err.response?.status === 409) {
        const conflictData = err.response.data;
        const confBooking = conflictData?.conflictingBooking;
        const notice = {
          message: conflictData?.error || 'Conflicting confirmed booking exists for this venue & slot.',
          details: confBooking 
            ? `Conflicting booking #${confBooking.confirmationNumber} (${confBooking.date} ${confBooking.startTime}–${confBooking.endTime}) — ${confBooking.customerName || 'Reserved'}`
            : null
        };
        setConflictErrorNotice(notice);
        toast.error('Schedule Conflict: This venue already has a confirmed booking for this slot.');
      } else {
        const msg = err.response?.data?.error || 'Failed to update booking status';
        toast.error(msg);
      }
    } finally {
      setStatusActionLoading(false);
    }
  };

  const handleSaveInternalNotesOnly = async () => {
    if (!selectedBookingModal) return;
    try {
      setStatusActionLoading(true);
      const res = await eventAPI.updateBookingStatus(selectedBookingModal._id, {
        status: selectedBookingModal.status,
        notes: statusUpdateNotes
      });
      toast.success('Internal staff notes saved successfully');
      setSelectedBookingModal(res.data?.booking || { ...selectedBookingModal, internalNotes: statusUpdateNotes });
      loadBookings();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update notes');
    } finally {
      setStatusActionLoading(false);
    }
  };

  const openFinalBillModal = (booking, mode = 'finalize') => {
    setFinalBillForm({
      actualGuestCount: booking.actualGuestCount ?? booking.guestCount ?? '',
      correctionReason: '',
      additionalExpenses: (booking.additionalExpenses || []).map((expense) => ({
        name: expense.name || '',
        quantity: expense.quantity ?? 1,
        unitPrice: expense.unitPrice ?? '',
        notes: expense.notes || ''
      }))
    });
    setFinalBillModal({ booking, mode });
  };

  const updateFinalBillExpense = (index, field, value) => {
    setFinalBillForm((previous) => ({
      ...previous,
      additionalExpenses: previous.additionalExpenses.map((expense, rowIndex) =>
        rowIndex === index ? { ...expense, [field]: value } : expense
      )
    }));
  };

  const finalBillActualGuests = Number(finalBillForm.actualGuestCount || 0);
  const finalBillFoodCost = finalBillModal
    ? finalBillActualGuests * Number(finalBillModal.booking.foodPricePerPersonSnapshot || 0)
    : 0;
  const finalBillAdditionalExpenses = finalBillForm.additionalExpenses.reduce(
    (sum, expense) => sum + (Number(expense.quantity || 0) * Number(expense.unitPrice || 0)),
    0
  );
  const finalBillTotal = finalBillModal
    ? Number(finalBillModal.booking.basePriceSnapshot || 0)
      + Number(finalBillModal.booking.packagePriceSnapshot || 0)
      + finalBillFoodCost
      + Number(finalBillModal.booking.additionalServiceTotal || 0)
      + finalBillAdditionalExpenses
    : 0;

  const submitFinalBill = async (event) => {
    event.preventDefault();
    if (!finalBillModal) return;
    try {
      setFinalBillSaving(true);
      const payload = {
        actualGuestCount: Number(finalBillForm.actualGuestCount),
        additionalExpenses: finalBillForm.additionalExpenses
      };
      const response = finalBillModal.mode === 'correct'
        ? await eventAPI.correctFinalBill(finalBillModal.booking._id, {
            ...payload,
            correctionReason: finalBillForm.correctionReason
          })
        : await eventAPI.finalizeBooking(finalBillModal.booking._id, payload);
      const updatedBooking = response.data?.booking;
      if (updatedBooking) setSelectedBookingModal(updatedBooking);
      setFinalBillModal(null);
      toast.success(response.data?.message || 'Final bill saved');
      await Promise.all([loadBookings(), loadStats()]);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save the final event bill');
    } finally {
      setFinalBillSaving(false);
    }
  };

  const openEventPaymentModal = (booking) => {
    const paidAmount = Number(booking.paidAmount || 0);
    setEventPaymentForm({
      amount: Math.max(0, Number(booking.finalPrice || 0) - paidAmount),
      paymentMethod: 'Cash',
      paymentDate: format(new Date(), 'yyyy-MM-dd'),
      transactionReference: '',
      notes: ''
    });
    setEventPaymentConfirmed(false);
    setEventPaymentModal(booking);
  };

  const submitEventPayment = async (event) => {
    event.preventDefault();
    if (!eventPaymentModal || eventPaymentSaving) return;
    setEventPaymentSaving(true);
    try {
      const response = await eventAPI.recordEventPayment(eventPaymentModal._id, {
        amount: Number(eventPaymentForm.amount),
        paymentMethod: eventPaymentForm.paymentMethod,
        paymentDate: eventPaymentForm.paymentDate,
        transactionReference: eventPaymentForm.transactionReference.trim() || undefined,
        notes: eventPaymentForm.notes.trim() || undefined
      });
      if (response.data?.booking) setSelectedBookingModal(response.data.booking);
      setEventPaymentModal(null);
      const warnings = response.data?.followUpErrors || [];
      if (warnings.length) toast.warning(`Payment recorded. ${warnings.join(' ')}`);
      else toast.success('Full event payment recorded');
      await Promise.all([loadBookings(), loadStats()]);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to record event payment');
    } finally {
      setEventPaymentSaving(false);
    }
  };

  const openEventInvoice = async (booking) => {
    if (eventInvoiceLoading) return;
    setEventInvoiceLoading(true);
    try {
      const response = await eventAPI.getAdminEventInvoice(booking._id);
      navigate(`/invoices/${response.data.invoice._id}`);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to load the paid event invoice');
    } finally {
      setEventInvoiceLoading(false);
    }
  };

  const retryEventHousekeeping = async (booking) => {
    if (housekeepingRetryLoading) return;
    setHousekeepingRetryLoading(true);
    try {
      const response = await eventAPI.retryEventHousekeeping(booking._id);
      const task = response.data.task;
      const housekeepingStatus = {
        Assigned: 'ASSIGNED',
        'In Progress': 'IN_PROGRESS',
        Completed: 'COMPLETED',
        Inspected: 'COMPLETED'
      }[task.status] || 'PENDING';
      setSelectedBookingModal((previous) => previous?._id === booking._id
        ? { ...previous, housekeepingTask: task._id, housekeepingStatus }
        : previous);
      toast.success('Venue cleaning task is available in Housekeeping');
      await loadBookings();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to create venue cleaning task');
    } finally {
      setHousekeepingRetryLoading(false);
    }
  };

  const handleOpenReasonPrompt = (type, booking) => {
    setActionPromptModal({
      type, // 'REJECT' | 'CANCEL'
      booking,
      reason: ''
    });
  };

  const handleSubmitReasonAction = () => {
    if (!actionPromptModal) return;
    const { type, booking, reason } = actionPromptModal;
    if (!reason.trim()) {
      toast.error(`Please provide a reason for ${type === 'REJECT' ? 'rejecting' : 'cancelling'} this booking`);
      return;
    }
    const newStatus = type === 'REJECT' ? 'REJECTED' : 'CANCELLED';
    handleUpdateBookingStatus(booking._id, newStatus, reason.trim());
  };

  // ---------------------------------------------------------------------------
  // EVENT CATALOG MANAGEMENT
  // ---------------------------------------------------------------------------
  const handleOpenCreateEvent = () => {
    setEditingEventId(null);
    setEventForm({
      title: '',
      slug: '',
      eventType: 'weddings',
      shortDescription: '',
      description: '',
      venue: venues.find(v => v.isActive)?._id || venues[0]?._id || '',
      startDate: format(new Date(), 'yyyy-MM-dd'),
      endDate: format(new Date(), 'yyyy-MM-dd'),
      startTime: '09:00',
      endTime: '17:00',
      minCapacity: 20,
      maxCapacity: 250,
      expectedGuestCount: 100,
      pricingModel: 'Fixed Package',
      basePrice: '',
      currency: 'LKR',
      status: 'PUBLISHED',
      featured: false,
      coverImage: 'https://images.unsplash.com/photo-1519167758481-83f550bb49b3?auto=format&fit=crop&w=1200&q=85',
      galleryText: '',
      termsAndConditions: 'Reservations require a 30% advance deposit. Final guest counts must be confirmed 7 days prior.',
      contactEmail: 'events@serendibsanctuary.lk',
      contactPhone: '+94 11 234 5685'
    });
    setShowEventModal(true);
  };

  const handleOpenEditEvent = (evt) => {
    setEditingEventId(evt._id);
    setEventForm({
      title: evt.title || '',
      slug: evt.slug || '',
      eventType: evt.eventType || 'weddings',
      shortDescription: evt.shortDescription || '',
      description: evt.description || '',
      venue: evt.venue?._id || evt.venue || '',
      startDate: evt.startDate || '',
      endDate: evt.endDate || '',
      startTime: evt.startTime || '09:00',
      endTime: evt.endTime || '17:00',
      minCapacity: evt.minCapacity || 10,
      maxCapacity: evt.maxCapacity || 200,
      expectedGuestCount: evt.expectedGuestCount || 50,
      pricingModel: evt.pricingModel || 'Fixed Package',
      basePrice: evt.basePrice || '',
      currency: evt.currency || 'LKR',
      status: evt.status || 'PUBLISHED',
      featured: Boolean(evt.featured),
      coverImage: evt.coverImage || '',
      galleryText: (evt.gallery || []).join('\n'),
      termsAndConditions: evt.termsAndConditions || '',
      contactEmail: evt.contactEmail || '',
      contactPhone: evt.contactPhone || ''
    });
    setShowEventModal(true);
  };

  const handleSaveEvent = async (e) => {
    e.preventDefault();
    if (!eventForm.title.trim()) {
      toast.error('Event title is required');
      return;
    }
    if (!eventForm.startDate) {
      toast.error('Event start date is required');
      return;
    }
    if (eventForm.endDate && eventForm.endDate < eventForm.startDate) {
      toast.error('End date cannot precede start date');
      return;
    }
    if (Number(eventForm.minCapacity) < 1 || Number(eventForm.maxCapacity) < 1) {
      toast.error('Capacities must be positive numbers');
      return;
    }
    if (Number(eventForm.minCapacity) > Number(eventForm.maxCapacity)) {
      toast.error('Minimum capacity cannot exceed maximum capacity');
      return;
    }
    if (Number(eventForm.basePrice) < 0) {
      toast.error('Price cannot be negative');
      return;
    }

    const payload = {
      ...eventForm,
      minCapacity: Number(eventForm.minCapacity),
      maxCapacity: Number(eventForm.maxCapacity),
      expectedGuestCount: Number(eventForm.expectedGuestCount),
      basePrice: Number(eventForm.basePrice) || 0,
      gallery: eventForm.galleryText
        ? eventForm.galleryText.split('\n').map(s => s.trim()).filter(Boolean)
        : []
    };

    try {
      setSavingEvent(true);
      if (editingEventId) {
        await eventAPI.updateEvent(editingEventId, payload);
        toast.success('Event updated successfully');
      } else {
        await eventAPI.createEvent(payload);
        toast.success('Event created successfully');
      }
      setShowEventModal(false);
      await Promise.all([loadEvents(), loadStats()]);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save event');
    } finally {
      setSavingEvent(false);
    }
  };

  const handleTogglePublish = async (evtId) => {
    try {
      const res = await eventAPI.togglePublish(evtId);
      toast.success(res.data?.message || 'Event publish status updated');
      await Promise.all([loadEvents(), loadStats()]);
    } catch (err) {
      toast.error('Failed to update publish status');
    }
  };

  const handlePromptArchiveEvent = (evt) => {
    const isArchived = evt.status === 'ARCHIVED';
    setDestructiveModal({
      type: 'EVENT',
      item: evt,
      title: isArchived ? 'Delete Archived Event' : 'Archive Hotel Event',
      description: isArchived
        ? `Are you sure you want to permanently remove event "${evt.title}"?`
        : `Are you sure you want to archive event "${evt.title}"? Historical customer booking records referencing this event will remain completely intact.`
    });
  };

  // ---------------------------------------------------------------------------
  // VENUE AND HALL MANAGEMENT
  // ---------------------------------------------------------------------------
  const handleOpenCreateVenue = () => {
    setEditingVenueId(null);
    setVenueForm({
      name: '',
      slug: '',
      hotel: 'Serendib Sanctuary · Flagship Property',
      type: 'Indoor',
      area: 250,
      min: 20,
      max: 200,
      location: 'Colombo, Sri Lanka',
      description: '',
      image: 'https://images.unsplash.com/photo-1519167758481-83f550bb49b3?auto=format&fit=crop&w=1200&q=85',
      galleryText: '',
      facilitiesText: 'Air conditioning, Sound system, Stage & lighting, Wi-Fi, Dedicated parking',
      seatingText: 'Banquet, Theatre, Classroom, Reception, U-Shape',
      packages: [],
      basePrice: 0,
      currency: 'LKR',
      termsAndConditions: '',
      additionalServices: [],
      isActive: true
    });
    setNewPackageInput({
      name: '',
      event: 'Weddings & occasions',
      includes: '',
      price: '',
      currency: 'LKR'
    });
    setNewAdditionalServiceInput({ name: '', price: '', currency: 'LKR', isActive: true });
    setShowVenueModal(true);
  };

  const handleOpenEditVenue = (v) => {
    setEditingVenueId(v._id);
    setVenueForm({
      name: v.name || '',
      slug: v.slug || '',
      hotel: v.hotel || 'Serendib Sanctuary · Flagship Property',
      type: v.type || 'Indoor',
      area: v.area || 100,
      min: v.min || 10,
      max: v.max || 100,
      location: v.location || 'Colombo, Sri Lanka',
      description: v.description || '',
      image: v.image || '',
      galleryText: (v.gallery || []).join('\n'),
      facilitiesText: (v.facilities || []).join(', '),
      seatingText: (v.seating || []).join(', '),
      packages: v.packages ? [...v.packages] : [],
      basePrice: v.basePrice ?? 0,
      currency: v.currency || 'LKR',
      termsAndConditions: v.termsAndConditions || '',
      additionalServices: v.additionalServices ? [...v.additionalServices] : [],
      isActive: v.isActive !== false
    });
    setNewPackageInput({
      name: '',
      event: 'Weddings & occasions',
      includes: '',
      price: '',
      currency: 'LKR'
    });
    setNewAdditionalServiceInput({ name: '', price: '', currency: 'LKR', isActive: true });
    setShowVenueModal(true);
  };

  const handleAddVenuePackage = () => {
    if (!newPackageInput.name.trim()) {
      toast.error('Package name is required');
      return;
    }
    if (newPackageInput.price && Number(newPackageInput.price) < 0) {
      toast.error('Package price cannot be negative');
      return;
    }
    const pkg = {
      name: newPackageInput.name.trim(),
      event: newPackageInput.event.trim() || 'Weddings & occasions',
      includes: newPackageInput.includes.trim(),
      price: Number(newPackageInput.price) || 0,
      currency: newPackageInput.currency || 'LKR',
      isActive: true
    };
    setVenueForm(prev => ({
      ...prev,
      packages: [...prev.packages, pkg]
    }));
    setNewPackageInput({
      name: '',
      event: 'Weddings & occasions',
      includes: '',
      price: '',
      currency: 'LKR'
    });
  };

  const handleRemoveVenuePackage = (index) => {
    setVenueForm(prev => ({
      ...prev,
      packages: prev.packages.filter((_, i) => i !== index)
    }));
  };

  const handleAddAdditionalService = () => {
    if (!newAdditionalServiceInput.name.trim()) {
      toast.error('Additional service name is required');
      return;
    }
    if (Number(newAdditionalServiceInput.price) < 0) {
      toast.error('Additional service price cannot be negative');
      return;
    }
    setVenueForm((previous) => ({
      ...previous,
      additionalServices: [
        ...(previous.additionalServices || []),
        {
          name: newAdditionalServiceInput.name.trim(),
          price: Number(newAdditionalServiceInput.price) || 0,
          currency: newAdditionalServiceInput.currency || 'LKR',
          isActive: true
        }
      ]
    }));
    setNewAdditionalServiceInput({ name: '', price: '', currency: 'LKR', isActive: true });
  };

  const handleRemoveAdditionalService = (index) => {
    setVenueForm((previous) => ({
      ...previous,
      additionalServices: (previous.additionalServices || []).filter((_, i) => i !== index)
    }));
  };

  const handleSaveVenue = async (e) => {
    e.preventDefault();
    if (!venueForm.name.trim()) {
      toast.error('Venue name is required');
      return;
    }
    if (!venueForm.max || Number(venueForm.max) <= 0) {
      toast.error('Valid maximum capacity is required');
      return;
    }
    if (venueForm.min && Number(venueForm.min) > Number(venueForm.max)) {
      toast.error('Minimum capacity cannot exceed maximum capacity');
      return;
    }

    const payload = {
      ...venueForm,
      area: Number(venueForm.area) || 100,
      min: Number(venueForm.min) || 1,
      max: Number(venueForm.max),
      basePrice: Number(venueForm.basePrice) || 0,
      currency: venueForm.currency || 'LKR',
      termsAndConditions: venueForm.termsAndConditions || '',
      additionalServices: venueForm.additionalServices || [],
      facilities: venueForm.facilitiesText.split(',').map((s) => s.trim()).filter(Boolean),
      seating: venueForm.seatingText.split(',').map((s) => s.trim()).filter(Boolean),
      gallery: venueForm.galleryText
        ? venueForm.galleryText.split('\n').map((s) => s.trim()).filter(Boolean)
        : []
    };

    try {
      setSavingVenue(true);
      if (editingVenueId) {
        await eventAPI.updateVenue(editingVenueId, payload);
        toast.success('Venue updated successfully');
      } else {
        await eventAPI.createVenue(payload);
        toast.success('Venue created successfully');
      }
      setShowVenueModal(false);
      await Promise.all([loadVenues(), loadStats()]);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save venue');
    } finally {
      setSavingVenue(false);
    }
  };

  const handleToggleVenueActive = async (v) => {
    if (!canManage) {
      toast.error('You do not have permission to modify venue status');
      return;
    }
    try {
      const newActive = !v.isActive;
      await eventAPI.updateVenue(v._id, { isActive: newActive });
      toast.success(`Venue "${v.name}" is now ${newActive ? 'Active' : 'Deactivated'}`);
      await Promise.all([loadVenues(), loadStats()]);
    } catch (err) {
      toast.error('Failed to change venue active state');
    }
  };

  const handlePromptDeleteVenue = (v) => {
    setDestructiveModal({
      type: 'VENUE',
      item: v,
      title: 'Deactivate / Remove Venue',
      description: `Are you sure you want to delete or deactivate "${v.name}"? Historical bookings referencing this venue will remain completely intact.`
    });
  };

  // Universal destructive execution
  const handleExecuteDestructiveAction = async () => {
    if (!destructiveModal) return;
    const { type, item } = destructiveModal;
    try {
      setDestructiveLoading(true);
      if (type === 'EVENT') {
        const res = await eventAPI.deleteEvent(item._id);
        toast.success(res.data?.message || 'Event status updated');
        await Promise.all([loadEvents(), loadStats()]);
      } else if (type === 'VENUE') {
        const res = await eventAPI.deleteVenue(item._id);
        toast.success(res.data?.message || 'Venue updated');
        await Promise.all([loadVenues(), loadStats()]);
      }
      setDestructiveModal(null);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to complete destructive action');
    } finally {
      setDestructiveLoading(false);
    }
  };

  // ---------------------------------------------------------------------------
  // TAB 2: SCHEDULE & LIVE AVAILABILITY CHECKER
  // ---------------------------------------------------------------------------
  const handleCheckLiveAvailability = async (e) => {
    e.preventDefault();
    if (!availCheckForm.date || !availCheckForm.startTime || !availCheckForm.endTime) {
      toast.error('Date, start time, and end time are required');
      return;
    }
    try {
      setAvailCheckLoading(true);
      setAvailCheckResult(null);
      setAvailabilityConflicts([]);
      const res = await eventAPI.checkAvailability({
        venueId: availCheckForm.venueId || undefined,
        date: availCheckForm.date,
        startTime: availCheckForm.startTime,
        endTime: availCheckForm.endTime
      });
      setAvailCheckResult(res.data);
      if (!res.data.available) {
        const details = await eventAPI.getAdminBookings({ date: availCheckForm.date, venue: availCheckForm.venueId });
        setAvailabilityConflicts((details.data || []).filter((booking) => booking.status === 'CONFIRMED' && booking.startTime < availCheckForm.endTime && booking.endTime > availCheckForm.startTime));
      }
    } catch (err) {
      const message = err.response?.data?.error || 'Availability query failed';
      setAvailCheckResult({ available: false, unavailable: true, message });
      setAvailabilityConflicts([]);
      toast.error(message);
    } finally {
      setAvailCheckLoading(false);
    }
  };

  const calendarDates = useMemo(() => {
    return getVenueCalendarDates(scheduleDate, scheduleViewMode);
  }, [scheduleDate, scheduleViewMode]);

  const visibleScheduleBookings = useMemo(() => filterVenueBookings(scheduleBookings, {
    status: scheduleStatusFilter,
    eventType: scheduleTypeFilter,
    dateFrom: scheduleDateFrom,
    dateTo: scheduleDateTo,
    search: scheduleSearch
  }), [scheduleBookings, scheduleStatusFilter, scheduleTypeFilter, scheduleDateFrom, scheduleDateTo, scheduleSearch]);

  const bookingsForDate = (date) => visibleScheduleBookings
    .filter((booking) => booking.date === getBookingDateKey(date))
    .sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || '')));

  // Derived: venue schedule map used to surface overlaps already present in saved bookings.
  const venueScheduleData = useMemo(() => {
    return venues.map(venue => {
      const venueBookings = visibleScheduleBookings.filter(b => {
        const matchVenue = (b.venue?._id === venue._id || b.venue === venue._id || b.venueName === venue.name);
        return matchVenue && b.date === scheduleDate;
      }).sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

      // Detect conflicts among confirmed bookings for this venue
      const conflicts = [];
      const confirmed = venueBookings.filter(b => b.status === 'CONFIRMED');
      for (let i = 0; i < confirmed.length; i++) {
        for (let j = i + 1; j < confirmed.length; j++) {
          const b1 = confirmed[i];
          const b2 = confirmed[j];
          if (b1.startTime < b2.endTime && b1.endTime > b2.startTime) {
            conflicts.push({ b1, b2 });
          }
        }
      }

      return {
        venue,
        bookings: venueBookings,
        conflicts
      };
    });
  }, [venues, visibleScheduleBookings, scheduleDate]);

  // Derived: Pagination for bookings
  const paginatedBookings = useMemo(() => {
    const startIndex = (bookingPage - 1) * itemsPerPage;
    return bookings.slice(startIndex, startIndex + itemsPerPage);
  }, [bookings, bookingPage]);

  const totalBookingPages = Math.ceil(bookings.length / itemsPerPage) || 1;

  // ---------------------------------------------------------------------------
  // STATUS BADGE RENDERER
  // ---------------------------------------------------------------------------
  const getStatusBadge = (status) => {
    const s = (status || '').toUpperCase();
    switch (s) {
      case 'CONFIRMED':
        return <span className="pms-pill pms-pill-success"><FaCheck size={10} /> Confirmed</span>;
      case 'PENDING':
        return <span className="pms-pill pms-pill-warning"><FaClock size={10} /> Pending Review</span>;
      case 'CANCELLED':
        return <span className="pms-pill pms-pill-danger"><FaTimes size={10} /> Cancelled</span>;
      case 'REJECTED':
        return <span className="pms-pill pms-pill-danger"><FaTimes size={10} /> Rejected</span>;
      case 'COMPLETED':
        return <span className="pms-pill pms-pill-info"><FaCheckCircle size={10} /> Completed</span>;
      case 'PUBLISHED':
        return <span className="pms-pill pms-pill-success"><FaCheck size={10} /> Published</span>;
      case 'DRAFT':
        return <span className="pms-pill pms-pill-warning">Draft</span>;
      case 'ARCHIVED':
        return <span className="pms-pill pms-pill-secondary">Archived</span>;
      default:
        return <span className="pms-pill pms-pill-secondary">{status}</span>;
    }
  };

  return (
    <div className="pms-content-wrapper">
      {/* ===================================================================== */}
      {/* 1. PAGE HEADER */}
      {/* ===================================================================== */}
      <div className="pms-page-header">
        <div>
          <span className="pms-page-eyebrow">HOTEL BANQUET & BANQUET SUITE OPERATIONS</span>
          <h1 className="pms-page-title">Events & Banquets</h1>
          <p className="pms-page-subtitle">
            Manage hotel events, venues, customer enquiries, bookings, and event schedules from one place.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button 
            type="button"
            className="pms-btn pms-btn-secondary"
            onClick={handleManualRefresh}
            disabled={refreshing}
            title="Refresh All Event Data"
          >
            <FaSync className={refreshing ? 'fa-spin' : ''} /> {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
          <button 
            type="button"
            className="pms-btn pms-btn-secondary"
            onClick={() => window.open('/events', '_blank')}
            title="Preview Customer Events Portal"
          >
            <FaExternalLinkAlt /> Customer View
          </button>
          {canManage && activeTab === 'events' && (
            <button type="button" className="pms-btn pms-btn-primary" onClick={handleOpenCreateEvent}>
              <FaPlus /> New Hotel Event
            </button>
          )}
          {canManage && activeTab === 'venues' && (
            <button type="button" className="pms-btn pms-btn-primary" onClick={handleOpenCreateVenue}>
              <FaPlus /> Add Venue / Hall
            </button>
          )}
          {canManageFoodPackages && activeTab === 'food-packages' && (
            <button type="button" className="pms-btn pms-btn-primary" onClick={() => openFoodPackageForm()}>
              <FaPlus /> Add Food Package
            </button>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 2. LIVE DASHBOARD STATISTICS (6 INTERACTIVE KPI CARDS) */}
      {/* ===================================================================== */}
      <div className="pms-stats-grid">
        {/* Card 1: Pending Enquiries */}
        <div 
          className={`pms-stat-card ${activeTab === 'bookings' && bookingStatusFilter === 'PENDING' ? 'active-filter' : ''}`}
          onClick={() => {
            setActiveTab('bookings');
            setBookingStatusFilter('PENDING');
            loadBookings({ status: 'PENDING' });
          }}
          title="Click to view all pending customer requests"
        >
          <div className="pms-stat-header">
            <span className="pms-stat-label">Pending Enquiries</span>
            <div className="pms-stat-icon pms-stat-icon-amber">
              <FaClock />
            </div>
          </div>
          <div className="pms-stat-value">{stats?.pendingBookings ?? 0}</div>
          <div className="pms-stat-footer">Awaiting staff review</div>
        </div>

        {/* Card 2: Confirmed Bookings */}
        <div 
          className={`pms-stat-card ${activeTab === 'bookings' && bookingStatusFilter === 'CONFIRMED' ? 'active-filter' : ''}`}
          onClick={() => {
            setActiveTab('bookings');
            setBookingStatusFilter('CONFIRMED');
            loadBookings({ status: 'CONFIRMED' });
          }}
          title="Click to view confirmed bookings"
        >
          <div className="pms-stat-header">
            <span className="pms-stat-label">Confirmed Bookings</span>
            <div className="pms-stat-icon pms-stat-icon-emerald">
              <FaCheckCircle />
            </div>
          </div>
          <div className="pms-stat-value">{stats?.confirmedBookings ?? 0}</div>
          <div className="pms-stat-footer">Locked on venue schedule</div>
        </div>

        {/* Card 3: Total Events */}
        <div 
          className={`pms-stat-card ${activeTab === 'events' && eventStatusFilter === 'ALL' ? 'active-filter' : ''}`}
          onClick={() => {
            setActiveTab('events');
            setEventStatusFilter('ALL');
            loadEvents({ status: 'ALL' });
          }}
          title="Click to open events catalog"
        >
          <div className="pms-stat-header">
            <span className="pms-stat-label">Total Events</span>
            <div className="pms-stat-icon pms-stat-icon-blue">
              <FaGlassCheers />
            </div>
          </div>
          <div className="pms-stat-value">{stats?.totalEvents ?? 0}</div>
          <div className="pms-stat-footer">Catalog items in hotel database</div>
        </div>

        {/* Card 4: Published Events */}
        <div 
          className={`pms-stat-card ${activeTab === 'events' && eventStatusFilter === 'PUBLISHED' ? 'active-filter' : ''}`}
          onClick={() => {
            setActiveTab('events');
            setEventStatusFilter('PUBLISHED');
            loadEvents({ status: 'PUBLISHED' });
          }}
          title="Click to view published events"
        >
          <div className="pms-stat-header">
            <span className="pms-stat-label">Published Events</span>
            <div className="pms-stat-icon pms-stat-icon-emerald">
              <FaCheck />
            </div>
          </div>
          <div className="pms-stat-value">{stats?.publishedEvents ?? 0}</div>
          <div className="pms-stat-footer">Visible to prospective guests</div>
        </div>

        {/* Card 5: Upcoming Events */}
        <div 
          className="pms-stat-card"
          onClick={() => {
            setActiveTab('events');
            setEventStatusFilter('PUBLISHED');
            loadEvents({ status: 'PUBLISHED' });
          }}
          title="Click to view upcoming events"
        >
          <div className="pms-stat-header">
            <span className="pms-stat-label">Upcoming Events</span>
            <div className="pms-stat-icon pms-stat-icon-indigo">
              <FaCalendarAlt />
            </div>
          </div>
          <div className="pms-stat-value">{stats?.upcomingEvents ?? 0}</div>
          <div className="pms-stat-footer">Scheduled from today onward</div>
        </div>

        {/* Card 6: Active Venues */}
        <div 
          className={`pms-stat-card ${activeTab === 'venues' ? 'active-filter' : ''}`}
          onClick={() => {
            setActiveTab('venues');
          }}
          title="Click to view venue inventory"
        >
          <div className="pms-stat-header">
            <span className="pms-stat-label">Active Venues</span>
            <div className="pms-stat-icon pms-stat-icon-indigo">
              <FaMapMarkerAlt />
            </div>
          </div>
          <div className="pms-stat-value">{stats?.totalVenues ?? 0}</div>
          <div className="pms-stat-footer">Available halls & banquet spaces</div>
        </div>
      </div>

      <h2 className="evt-dashboard-section-title">Booking & Billing Overview</h2>
      <div className="pms-stats-grid evt-billing-stats-grid">
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Total Bookings</span><div className="pms-stat-icon pms-stat-icon-blue"><FaUsers /></div></div>
          <div className="pms-stat-value">{stats?.totalEventBookings ?? 0}</div>
          <div className="pms-stat-footer">All event booking requests</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Completed Events</span><div className="pms-stat-icon pms-stat-icon-emerald"><FaCheckCircle /></div></div>
          <div className="pms-stat-value">{stats?.completedBookings ?? 0}</div>
          <div className="pms-stat-footer">Events marked complete</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Cancelled Bookings</span><div className="pms-stat-icon pms-stat-icon-amber"><FaTimes /></div></div>
          <div className="pms-stat-value">{stats?.cancelledBookings ?? 0}</div>
          <div className="pms-stat-footer">Cancelled event reservations</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Finalized Event Sales</span><div className="pms-stat-icon pms-stat-icon-indigo"><FaChartLine /></div></div>
          <div className="pms-stat-value evt-kpi-currency">LKR {Number(stats?.totalEventSales ?? 0).toLocaleString()}</div>
          <div className="pms-stat-footer">Finalized bills, excluding cancelled events</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Outstanding Event Balance</span><div className="pms-stat-icon pms-stat-icon-amber"><FaClock /></div></div>
          <div className="pms-stat-value evt-kpi-currency">LKR {Number(stats?.outstandingEventPayments ?? 0).toLocaleString()}</div>
          <div className="pms-stat-footer">Unpaid balances on finalized bills</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Received Event Revenue</span><div className="pms-stat-icon pms-stat-icon-emerald"><FaMoneyBillWave /></div></div>
          <div className="pms-stat-value evt-kpi-currency">LKR {Number(stats?.receivedEventRevenue ?? 0).toLocaleString()}</div>
          <div className="pms-stat-footer">Completed ledger payments, net of refunds</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Fully Paid Events</span><div className="pms-stat-icon pms-stat-icon-emerald"><FaCheckCircle /></div></div>
          <div className="pms-stat-value">{stats?.paidEvents ?? 0}</div>
          <div className="pms-stat-footer">Finalized bills paid in full</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Unpaid Finalized Bills</span><div className="pms-stat-icon pms-stat-icon-amber"><FaExclamationTriangle /></div></div>
          <div className="pms-stat-value">{stats?.unpaidEvents ?? 0}</div>
          <div className="pms-stat-footer">Awaiting event payment</div>
        </div>
        <div className="pms-stat-card evt-static-kpi">
          <div className="pms-stat-header"><span className="pms-stat-label">Pending Venue Cleaning</span><div className="pms-stat-icon pms-stat-icon-indigo"><FaBroom /></div></div>
          <div className="pms-stat-value">{stats?.pendingVenueCleaningTasks ?? 0}</div>
          <div className="pms-stat-footer">Post-event housekeeping tasks</div>
        </div>
      </div>

      <div className="evt-dashboard-report-toolbar">
        <h2 className="evt-dashboard-section-title">Event Revenue &amp; Operations</h2>
        <div className="evt-dashboard-date-filters">
          <label>From <input type="date" value={dashboardDateFrom} max={dashboardDateTo || undefined} onChange={(event) => setDashboardDateFrom(event.target.value)} /></label>
          <label>To <input type="date" value={dashboardDateTo} min={dashboardDateFrom || undefined} onChange={(event) => setDashboardDateTo(event.target.value)} /></label>
          <button type="button" className="pms-btn pms-btn-secondary" disabled={statsLoading} onClick={() => loadStats()}>{statsLoading ? 'Loading...' : 'Apply Dates'}</button>
          {(dashboardDateFrom || dashboardDateTo) && <button type="button" className="pms-btn pms-btn-secondary" disabled={statsLoading} onClick={() => { setDashboardDateFrom(''); setDashboardDateTo(''); loadStats({ dateFrom: '', dateTo: '' }); }}>Clear</button>}
        </div>
      </div>
      {statsError && <div className="evt-dashboard-error" role="alert">{statsError} <button type="button" onClick={() => loadStats()}>Retry</button></div>}
      {stats && <EventDashboardCharts stats={stats} />}
      <div className="evt-dashboard-chart-card evt-recent-payments">
        <h3>Recent Event Payments</h3>
        {stats?.recentEventPayments?.length ? (
          <div className="table-container">
            <table className="table">
              <thead><tr><th>Payment</th><th>Booking</th><th>Date</th><th>Method</th><th>Status</th><th style={{ textAlign: 'right' }}>Net received</th></tr></thead>
              <tbody>{stats.recentEventPayments.map((payment) => (
                <tr key={payment._id}>
                  <td>{payment.paymentReference}</td>
                  <td>{payment.eventBooking?.confirmationNumber || 'Event booking'}</td>
                  <td>{payment.paymentDate ? format(new Date(payment.paymentDate), 'MMM d, yyyy') : '—'}</td>
                  <td>{payment.paymentMethod || '—'}</td>
                  <td>{payment.paymentStatus}</td>
                  <td style={{ textAlign: 'right' }}>{payment.currency || 'LKR'} {Math.max(0, Number(payment.amount || 0) - Number(payment.refundAmount || 0)).toLocaleString()}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p>No event payments recorded in this period.</p>}
      </div>

      {/* ===================================================================== */}
      {/* 3. NAVIGATION TABS BAR */}
      {/* ===================================================================== */}
      <div className="pms-tabs-bar">
        <button
          type="button"
          className={`pms-tab-btn ${activeTab === 'bookings' ? 'active' : ''}`}
          onClick={() => setActiveTab('bookings')}
        >
          <FaUsers /> Customer Requests & Bookings ({bookings.length})
        </button>

        <button
          type="button"
          className={`pms-tab-btn ${activeTab === 'schedule' ? 'active' : ''}`}
          onClick={() => setActiveTab('schedule')}
        >
          <FaCalendarCheck /> Venue Schedule & Availability
        </button>

        <button
          type="button"
          className={`pms-tab-btn ${activeTab === 'events' ? 'active' : ''}`}
          onClick={() => setActiveTab('events')}
        >
          <FaGlassCheers /> Events Catalog ({events.length})
        </button>

        <button
          type="button"
          className={`pms-tab-btn ${activeTab === 'venues' ? 'active' : ''}`}
          onClick={() => setActiveTab('venues')}
        >
          <FaMapMarkerAlt /> Venues & Spaces ({venues.length})
        </button>

        <button
          type="button"
          className={`pms-tab-btn ${activeTab === 'food-packages' ? 'active' : ''}`}
          onClick={() => setActiveTab('food-packages')}
        >
          <FaUtensils /> Food Packages ({foodPackages.length})
        </button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: CUSTOMER ENQUIRIES & BOOKING MANAGEMENT */}
      {/* ===================================================================== */}
      {activeTab === 'bookings' && (
        <div className="pms-card">
          {/* Multi-Parameter Filters Toolbar */}
          <div className="pms-card-header">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flex: '1 1 320px' }}>
                <div className="pms-search-box" style={{ width: '100%' }}>
                  <FaSearch className="pms-search-icon" />
                  <input
                    type="text"
                    placeholder="Search customer name, email, phone, reference..."
                    value={bookingSearch}
                    onChange={(e) => setBookingSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') loadBookings({ search: e.target.value });
                    }}
                  />
                </div>
                <button 
                  type="button" 
                  className="pms-btn pms-btn-secondary" 
                  onClick={() => loadBookings({ search: bookingSearch })}
                >
                  Search
                </button>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                {/* Status Filter */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Status:</span>
                  <select
                    className="pms-select"
                    value={bookingStatusFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBookingStatusFilter(val);
                      loadBookings({ status: val });
                    }}
                    style={{ minWidth: '130px' }}
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="PENDING">Pending Review</option>
                    <option value="CONFIRMED">Confirmed</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="CANCELLED">Cancelled</option>
                    <option value="REJECTED">Rejected</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Billing:</span>
                  <select
                    className="pms-select"
                    value={bookingBillingFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBookingBillingFilter(val);
                      loadBookings({ billingStatus: val });
                    }}
                  >
                    <option value="ALL">All Billing</option>
                    <option value="NOT_FINALIZED">Not Finalized</option>
                    <option value="FINALIZED">Finalized</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Payment:</span>
                  <select
                    className="pms-select"
                    value={bookingPaymentFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBookingPaymentFilter(val);
                      loadBookings({ paymentStatus: val });
                    }}
                  >
                    <option value="ALL">All Payments</option>
                    <option value="UNPAID">Unpaid</option>
                    <option value="PAID">Paid</option>
                    <option value="PENDING">Pending</option>
                    <option value="FAILED">Failed</option>
                    <option value="PARTIALLY_PAID">Partially Paid</option>
                    <option value="REFUNDED">Refunded</option>
                  </select>
                </div>

                {/* Venue Filter */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Venue:</span>
                  <select
                    className="pms-select"
                    value={bookingVenueFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBookingVenueFilter(val);
                      loadBookings({ venue: val });
                    }}
                    style={{ minWidth: '140px' }}
                  >
                    <option value="ALL">All Venues</option>
                    {venues.map(v => (
                      <option key={v._id} value={v._id}>{v.name}</option>
                    ))}
                  </select>
                </div>

                {/* Category Filter */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Type:</span>
                  <select
                    className="pms-select"
                    value={bookingTypeFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBookingTypeFilter(val);
                      loadBookings({ eventType: val });
                    }}
                    style={{ minWidth: '130px' }}
                  >
                    <option value="ALL">All Types</option>
                    <option value="weddings">Weddings</option>
                    <option value="corporate">Corporate</option>
                    <option value="office-parties">Office Parties</option>
                    <option value="private-celebrations">Celebrations</option>
                    <option value="banquet">Banquet & Gala</option>
                    <option value="entertainment">Entertainment</option>
                  </select>
                </div>

                {/* Date Filter */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Date:</span>
                  <input
                    type="date"
                    className="pms-input"
                    value={bookingDateFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBookingDateFilter(val);
                      loadBookings({ date: val });
                    }}
                    style={{ padding: '0.35rem 0.5rem', fontSize: '0.85rem' }}
                  />
                </div>

                {(bookingStatusFilter !== 'ALL' || bookingBillingFilter !== 'ALL' || bookingPaymentFilter !== 'ALL' || bookingVenueFilter !== 'ALL' || bookingTypeFilter !== 'ALL' || bookingDateFilter || bookingSearch) && (
                  <button
                    type="button"
                    className="pms-btn pms-btn-sm pms-btn-secondary"
                    onClick={() => {
                      setBookingStatusFilter('ALL');
                      setBookingBillingFilter('ALL');
                      setBookingPaymentFilter('ALL');
                      setBookingVenueFilter('ALL');
                      setBookingTypeFilter('ALL');
                      setBookingDateFilter('');
                      setBookingSearch('');
                      loadBookings({ status: 'ALL', billingStatus: 'ALL', paymentStatus: 'ALL', venue: 'ALL', eventType: 'ALL', date: '', search: '' });
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Bookings Table */}
          <div className="pms-table-container">
            <table className="pms-table">
              <thead>
                <tr>
                  <th>Confirmation Ref</th>
                  <th>Customer</th>
                  <th>Event Type</th>
                  <th>Venue</th>
                  <th>Requested Date & Slot</th>
                  <th>Guests</th>
                  <th>Food Package / Estimate</th>
                  <th>Status</th>
                  <th>Billing / Payment</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {bookings.length === 0 ? (
                  <tr>
                    <td colSpan="10" style={{ textAlign: 'center', padding: '3.5rem', color: '#64748B' }}>
                      <FaInfoCircle size={28} style={{ marginBottom: '0.5rem', color: '#94A3B8' }} />
                      <div>No booking requests or enquiries match the specified filters.</div>
                    </td>
                  </tr>
                ) : (
                  paginatedBookings.map((b) => (
                    <tr key={b._id}>
                      <td>
                        <strong style={{ color: 'var(--evt-brass)', letterSpacing: '0.02em' }}>
                          {b.confirmationNumber}
                        </strong>
                        <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>
                          {format(new Date(b.createdAt), 'MMM d, yyyy')}
                        </div>
                      </td>
                      <td>
                        <strong style={{ color: '#0F172A' }}>{b.customerName}</strong>
                        <div style={{ fontSize: '0.8rem', color: '#64748B' }}>{b.email}</div>
                        <div style={{ fontSize: '0.8rem', color: '#64748B' }}>{b.phone}</div>
                      </td>
                      <td>
                        <span style={{ textTransform: 'capitalize', fontWeight: 500 }}>
                          {b.eventType?.replace('-', ' ')}
                        </span>
                        {b.event?.title && (
                          <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                            Ref: {b.event.title}
                          </div>
                        )}
                      </td>
                      <td>
                        <strong>{b.venue?.name || b.venueName || 'Unassigned'}</strong>
                        {b.venue?.isActive === false && (
                          <div style={{ fontSize: '0.7rem', color: '#DC2626' }}>⚠️ Inactive Venue</div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.date}</div>
                        <small style={{ color: '#64748B' }}>
                          {b.startTime} – {b.endTime}
                        </small>
                      </td>
                      <td>
                        <strong>{b.guestCount}</strong>
                      </td>
                      <td>
                        {b.foodPackageName && (
                          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155' }}>
                            <FaUtensils size={10} style={{ marginRight: '3px' }} /> {b.foodPackageName}
                          </div>
                        )}
                        {b.selectedPackage && (
                          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155' }}>
                            <FaTag size={10} style={{ marginRight: '3px' }} /> Venue: {b.selectedPackage}
                          </div>
                        )}
                        {b.estimatedPrice > 0 ? (
                          <div style={{ fontSize: '0.8rem', color: '#16A34A', fontWeight: 600 }}>
                            Rs. {Number(b.estimatedPrice).toLocaleString()}
                          </div>
                        ) : (
                          <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Price upon quotation</div>
                        )}
                      </td>
                      <td>{getStatusBadge(b.status)}</td>
                      <td>
                        <div style={{ fontSize: '0.78rem', fontWeight: 600 }}>{b.billingStatus || 'NOT_FINALIZED'}</div>
                        <div style={{ fontSize: '0.75rem', color: b.paymentStatus === 'PAID' ? '#15803D' : '#64748B' }}>
                          {b.paymentStatus || 'UNPAID'}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          className="pms-btn pms-btn-sm pms-btn-secondary"
                          onClick={() => {
                            setSelectedBookingModal(b);
                            setStatusUpdateNotes(b.internalNotes || '');
                            setConflictErrorNotice(null);
                          }}
                          title="View booking details and manage status"
                          style={{ marginRight: '0.35rem' }}
                        >
                          <FaEye /> View Details
                        </button>
                        {canManage && b.status === 'PENDING' && (
                          <>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-primary"
                              onClick={() => {
                                setConflictErrorNotice(null);
                                setConfirmActionModal({ type: 'CONFIRMED', booking: b });
                              }}
                              title="Confirm Request & Lock Venue"
                              style={{ marginRight: '0.35rem' }}
                            >
                              <FaCheck /> Confirm
                            </button>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-danger"
                              onClick={() => handleOpenReasonPrompt('REJECT', b)}
                              title="Reject Request"
                            >
                              <FaTimes />
                            </button>
                          </>
                        )}
                        {canManage && b.status === 'CONFIRMED' && (
                          <button
                            type="button"
                            className="pms-btn pms-btn-sm pms-btn-primary"
                            onClick={() => {
                              setConflictErrorNotice(null);
                              setConfirmActionModal({ type: 'COMPLETED', booking: b });
                            }}
                            title="Mark Completed"
                          >
                            <FaCheckCircle /> Complete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          {totalBookingPages > 1 && (
            <div 
              style={{ 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center', 
                padding: '0.75rem 1.5rem', 
                borderTop: '1px solid #E2E8F0',
                background: '#F8FAFC'
              }}
            >
              <span style={{ fontSize: '0.85rem', color: '#64748B' }}>
                Showing {(bookingPage - 1) * itemsPerPage + 1}–{Math.min(bookingPage * itemsPerPage, bookings.length)} of {bookings.length} requests
              </span>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <button
                  type="button"
                  className="pms-btn pms-btn-sm pms-btn-secondary"
                  disabled={bookingPage <= 1}
                  onClick={() => setBookingPage(prev => Math.max(1, prev - 1))}
                >
                  <FaChevronLeft size={10} /> Previous
                </button>
                <span style={{ fontSize: '0.85rem', fontWeight: 600, padding: '0 0.5rem' }}>
                  {bookingPage} / {totalBookingPages}
                </span>
                <button
                  type="button"
                  className="pms-btn pms-btn-sm pms-btn-secondary"
                  disabled={bookingPage >= totalBookingPages}
                  onClick={() => setBookingPage(prev => Math.min(totalBookingPages, prev + 1))}
                >
                  Next <FaChevronRight size={10} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: VENUE SCHEDULE & AVAILABILITY VISIBILITY */}
      {/* ===================================================================== */}
      {activeTab === 'schedule' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="pms-card" style={{ padding: '1rem 1.25rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ flex: '1 1 220px' }}>Search customer, event, reference or venue
              <input className="pms-input" value={scheduleSearch} onChange={(e) => setScheduleSearch(e.target.value)} placeholder="Search schedule..." />
            </label>
            <label>From date<input type="date" className="pms-input" value={scheduleDateFrom} onChange={(e) => setScheduleDateFrom(e.target.value)} /></label>
            <label>To date<input type="date" className="pms-input" value={scheduleDateTo} onChange={(e) => setScheduleDateTo(e.target.value)} /></label>
            <label>Status<select className="pms-select" value={scheduleStatusFilter} onChange={(e) => setScheduleStatusFilter(e.target.value)}>
              <option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="CONFIRMED">Confirmed</option><option value="REJECTED">Rejected</option><option value="CANCELLED">Cancelled</option><option value="COMPLETED">Completed</option>
            </select></label>
            <label>Event type<select className="pms-select" value={scheduleTypeFilter} onChange={(e) => setScheduleTypeFilter(e.target.value)}>
              <option value="ALL">All event types</option>{[...new Set(scheduleBookings.map((booking) => booking.eventType).filter(Boolean))].sort().map((type) => <option key={type} value={type}>{type}</option>)}
            </select></label>
            <button type="button" className="pms-btn pms-btn-secondary" onClick={() => { setScheduleSearch(''); setScheduleDateFrom(''); setScheduleDateTo(''); setScheduleStatusFilter('ALL'); setScheduleTypeFilter('ALL'); }}>Clear filters</button>
          </div>

          {/* Interactive Live Conflict / Availability Checker Tool */}
          <div className="pms-card" style={{ padding: '1.25rem 1.5rem', background: '#F8FAFC', border: '1px solid #CBD5E1' }}>
            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.95rem', color: '#1E293B', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <FaClock style={{ color: 'var(--evt-brass)' }} /> Instant Venue Conflict & Availability Verification
            </h4>
            <form onSubmit={handleCheckLiveAvailability} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ flex: '1 1 200px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748B' }}>Venue</label>
                <select
                  className="pms-select"
                  value={availCheckForm.venueId}
                  onChange={(e) => setAvailCheckForm({ ...availCheckForm, venueId: e.target.value })}
                  required
                >
                  <option value="">Select a venue...</option>
                  {venues.map(v => (
                    <option key={v._id} value={v._id}>{v.name} ({v.type}) {!v.isActive ? '(Inactive)' : ''}</option>
                  ))}
                </select>
              </div>

              <div style={{ flex: '1 1 140px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748B' }}>Date</label>
                <input
                  type="date"
                  className="pms-input"
                  value={availCheckForm.date}
                  onChange={(e) => setAvailCheckForm({ ...availCheckForm, date: e.target.value })}
                  required
                />
              </div>

              <div style={{ flex: '1 1 110px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748B' }}>Start Time</label>
                <input
                  type="time"
                  className="pms-input"
                  value={availCheckForm.startTime}
                  onChange={(e) => setAvailCheckForm({ ...availCheckForm, startTime: e.target.value })}
                  required
                />
              </div>

              <div style={{ flex: '1 1 110px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748B' }}>End Time</label>
                <input
                  type="time"
                  className="pms-input"
                  value={availCheckForm.endTime}
                  onChange={(e) => setAvailCheckForm({ ...availCheckForm, endTime: e.target.value })}
                  required
                />
              </div>

              <button
                type="submit"
                className="pms-btn pms-btn-primary"
                disabled={availCheckLoading}
                style={{ height: '38px', padding: '0 1.25rem' }}
              >
                {availCheckLoading ? 'Verifying...' : 'Check Availability'}
              </button>
            </form>

            {availCheckResult && (
              <div 
                style={{ 
                  marginTop: '1rem', 
                  padding: '0.85rem 1.15rem', 
                  borderRadius: '6px',
                  background: availCheckResult.available ? '#DCFCE7' : '#FEE2E2',
                  border: `1px solid ${availCheckResult.available ? '#86EFAC' : '#FCA5A5'}`,
                  color: availCheckResult.available ? '#166534' : '#991B1B',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem'
                }}
              >
                {availCheckResult.available ? (
                  <FaCheckCircle size={18} />
                ) : (
                  <FaExclamationTriangle size={18} />
                )}
                <div>
                  <strong>{availCheckResult.available ? 'Available' : availCheckResult.unavailable ? 'Venue Unavailable' : availabilityConflicts.length && availabilityConflicts.some((booking) => booking.startTime <= availCheckForm.startTime && booking.endTime >= availCheckForm.endTime) ? 'Already booked for this time' : availabilityConflicts.length ? 'Partially occupied' : 'Conflict detected'}</strong>
                  <div style={{ fontSize: '0.85rem' }}>{availCheckResult.message}</div>
                  {availabilityConflicts.map((booking) => <div key={booking._id} style={{ fontSize: '0.82rem', marginTop: 4 }}>Conflicts with {booking.confirmationNumber} · {booking.customerName} · {booking.startTime}–{booking.endTime}</div>)}
                </div>
              </div>
            )}
          </div>

          {/* Month, week, and day calendar */}
          <section className="pms-card" aria-label={`${scheduleViewMode} venue calendar`}>
            <div className="pms-card-header" style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <div><strong>{scheduleViewMode === 'month' ? format(new Date(`${scheduleDate}T00:00:00`), 'MMMM yyyy') : scheduleViewMode === 'week' ? `${format(calendarDates[0], 'MMM d')} – ${format(calendarDates[6], 'MMM d, yyyy')}` : format(calendarDates[0], 'EEEE, MMMM d, yyyy')}</strong>
                <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 3 }}>Schedule data is retrieved from saved event bookings in the selected property.</div></div>
              <span style={{ fontSize: '0.8rem', color: '#64748B' }}>{visibleScheduleBookings.length} matching booking{visibleScheduleBookings.length === 1 ? '' : 's'}</span>
            </div>
            {scheduleLoading ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#64748B' }}>Loading venue calendar...</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: scheduleViewMode === 'day' ? '1fr' : 'repeat(7, minmax(110px, 1fr))', overflowX: 'auto' }}>
                {scheduleViewMode !== 'day' && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((name) => <div key={name} style={{ padding: '0.65rem', fontSize: '0.75rem', fontWeight: 700, color: '#64748B', borderBottom: '1px solid #E2E8F0' }}>{name}</div>)}
                {calendarDates.map((date) => {
                  const dateBookings = bookingsForDate(date);
                  return <div key={format(date, 'yyyy-MM-dd')} style={{ minHeight: scheduleViewMode === 'month' ? 130 : 260, padding: '0.55rem', borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0', background: scheduleViewMode === 'month' && !isSameMonth(date, new Date(`${scheduleDate}T00:00:00`)) ? '#F8FAFC' : '#FFF' }}>
                    <button type="button" onClick={() => setScheduleDate(format(date, 'yyyy-MM-dd'))} aria-label={`Select ${format(date, 'MMMM d, yyyy')}`} style={{ border: 0, background: 'transparent', padding: '0.15rem 0.35rem', borderRadius: 20, fontWeight: isToday(date) ? 700 : 500, color: isToday(date) ? '#FFF' : '#334155', backgroundColor: isToday(date) ? 'var(--evt-forest)' : 'transparent', cursor: 'pointer' }}>{format(date, scheduleViewMode === 'day' ? 'EEEE, MMMM d' : 'd')}</button>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 6 }}>
                      {dateBookings.map((booking) => {
                        const statusColors = { CONFIRMED: ['#ECFDF5', '#047857', '#A7F3D0'], PENDING: ['#FFFBEB', '#B45309', '#FDE68A'], REJECTED: ['#FEF2F2', '#B91C1C', '#FECACA'], CANCELLED: ['#F1F5F9', '#475569', '#CBD5E1'], COMPLETED: ['#EFF6FF', '#1D4ED8', '#BFDBFE'] };
                        const [background, color, border] = statusColors[booking.status] || statusColors.PENDING;
                        return <button key={booking._id} type="button" onClick={() => { setSelectedBookingModal(booking); setStatusUpdateNotes(booking.internalNotes || ''); setConflictErrorNotice(null); }} style={{ textAlign: 'left', width: '100%', padding: '0.45rem 0.5rem', borderRadius: 6, border: `1px solid ${border}`, background, color, cursor: 'pointer', fontSize: '0.75rem' }} title={`${booking.event?.title || booking.eventType} · ${booking.venue?.name || booking.venueName || 'Venue not specified'} · ${booking.customerName}`}>
                          <strong>{booking.startTime}–{booking.endTime}</strong><div style={{ fontWeight: 700 }}>{booking.event?.title || booking.eventType || 'Event booking'}</div><div>{booking.venue?.name || booking.venueName || 'Venue not specified'}</div><div>{booking.customerName} · {booking.status}</div>
                        </button>;
                      })}
                      {dateBookings.length === 0 && scheduleViewMode !== 'month' && <span style={{ color: '#94A3B8', fontSize: '0.8rem', padding: '0.5rem 0' }}>No bookings</span>}
                    </div>
                  </div>;
                })}
                {visibleScheduleBookings.length === 0 && <div style={{ padding: '1.25rem', color: '#64748B', gridColumn: '1 / -1' }}>No saved bookings match this view and its filters.</div>}
              </div>
            )}
          </section>

          {/* Selected-day venue details and existing overlap warnings */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {scheduleLoading ? (
              <div className="pms-card" style={{ padding: '3rem', textAlign: 'center', color: '#64748B' }}>
                <div style={{ display: 'inline-block', marginBottom: '0.5rem' }}>Loading venue schedule...</div>
              </div>
            ) : venueScheduleData.length === 0 ? (
              <div className="pms-card" style={{ padding: '3rem', textAlign: 'center', color: '#64748B' }}>
                No venues configured matching the criteria.
              </div>
            ) : (
              venueScheduleData.map(({ venue, bookings: vBookings, conflicts }) => (
                <div key={venue._id} className="pms-card" style={{ padding: '1.25rem 1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.75rem', marginBottom: '1rem' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <button type="button" onClick={() => setSelectedVenueDetailsModal(venue)} style={{ margin: 0, padding: 0, border: 0, background: 'transparent', font: 'inherit', fontWeight: 700, fontSize: '1.1rem', color: '#0F172A', cursor: 'pointer', textDecoration: 'underline' }}>{venue.name}</button>
                        <span className="pms-pill pms-pill-secondary">{venue.type}</span>
                        {venue.isActive ? (
                          <span className="pms-pill pms-pill-success">Active</span>
                        ) : (
                          <span className="pms-pill pms-pill-danger">Inactive</span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#64748B', marginTop: '0.2rem' }}>
                        Max Capacity: {venue.max} guests &bull; {venue.location}
                      </div>
                    </div>

                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#475569' }}>
                      {vBookings.length} {vBookings.length === 1 ? 'Slot' : 'Slots'} Scheduled on {scheduleDate}
                    </div>
                  </div>

                  {/* Conflict Banner if any overlapping confirmed bookings */}
                  {conflicts.length > 0 && (
                    <div 
                      style={{ 
                        marginBottom: '1rem', 
                        padding: '0.75rem 1rem', 
                        background: '#FEF2F2', 
                        border: '1px solid #F87171', 
                        borderRadius: '6px', 
                        color: '#991B1B',
                        fontSize: '0.85rem'
                      }}
                    >
                      <strong style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <FaExclamationTriangle /> Critical Schedule Warning: Confirmed Overlap Detected!
                      </strong>
                      {conflicts.map((c, i) => (
                        <div key={i} style={{ marginTop: '0.25rem' }}>
                          Overlap between <strong>{c.b1.confirmationNumber}</strong> ({c.b1.startTime}–{c.b1.endTime}) and <strong>{c.b2.confirmationNumber}</strong> ({c.b2.startTime}–{c.b2.endTime})
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Scheduled Slots for Venue */}
                  {vBookings.length === 0 ? (
                    <div style={{ padding: '1.5rem', background: '#F8FAFC', borderRadius: '6px', textAlign: 'center', color: '#94A3B8', fontSize: '0.9rem' }}>
                      No banquet bookings or enquiries scheduled for {venue.name} on {scheduleDate}.
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.85rem' }}>
                      {vBookings.map(b => (
                        <div 
                          key={b._id}
                          style={{
                            border: `1px solid ${b.status === 'CONFIRMED' ? '#86EFAC' : '#CBD5E1'}`,
                            borderRadius: '8px',
                            background: b.status === 'CONFIRMED' ? '#F0FDF4' : '#FFFFFF',
                            padding: '0.85rem 1rem',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: '0.5rem'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                            <div>
                              <strong style={{ color: 'var(--evt-brass)', fontSize: '0.85rem' }}>
                                {b.confirmationNumber}
                              </strong>
                              <div style={{ fontWeight: 600, fontSize: '0.95rem', color: '#0F172A' }}>
                                {b.customerName}
                              </div>
                              <div style={{ fontSize: '0.8rem', color: '#64748B', textTransform: 'capitalize' }}>
                                {b.eventType} &bull; {b.guestCount} guests
                              </div>
                            </div>
                            <div>{getStatusBadge(b.status)}</div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', fontWeight: 600, color: '#334155' }}>
                            <FaClock size={12} style={{ color: 'var(--evt-brass)' }} />
                            <span>{b.startTime} – {b.endTime}</span>
                          </div>

                          <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '0.5rem', display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-secondary"
                              onClick={() => {
                                setSelectedBookingModal(b);
                                setStatusUpdateNotes(b.internalNotes || '');
                                setConflictErrorNotice(null);
                              }}
                            >
                              <FaEye /> View Request
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: HOTEL EVENTS CATALOG */}
      {/* ===================================================================== */}
      {activeTab === 'events' && (
        <div className="pms-card">
          <div className="pms-card-header" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flex: '1 1 300px' }}>
              <div className="pms-search-box" style={{ width: '100%' }}>
                <FaSearch className="pms-search-icon" />
                <input
                  type="text"
                  placeholder="Search events by title or description..."
                  value={eventSearch}
                  onChange={(e) => setEventSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') loadEvents({ search: e.target.value });
                  }}
                />
              </div>
              <button 
                type="button" 
                className="pms-btn pms-btn-secondary" 
                onClick={() => loadEvents({ search: eventSearch })}
              >
                Search
              </button>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Status:</span>
                <select
                  className="pms-select"
                  value={eventStatusFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEventStatusFilter(val);
                    loadEvents({ status: val });
                  }}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PUBLISHED">Published</option>
                  <option value="DRAFT">Draft</option>
                  <option value="CANCELLED">Cancelled</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Category:</span>
                <select
                  className="pms-select"
                  value={eventTypeFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEventTypeFilter(val);
                    loadEvents({ eventType: val });
                  }}
                >
                  <option value="ALL">All Categories</option>
                  <option value="weddings">Weddings</option>
                  <option value="corporate">Corporate</option>
                  <option value="office-parties">Office Parties</option>
                  <option value="private-celebrations">Celebrations</option>
                  <option value="banquet">Banquet & Gala</option>
                  <option value="entertainment">Entertainment</option>
                </select>
              </div>
            </div>
          </div>

          <div className="pms-table-container">
            <table className="pms-table">
              <thead>
                <tr>
                  <th>Event Title & Preview</th>
                  <th>Category</th>
                  <th>Venue</th>
                  <th>Date & Timings</th>
                  <th>Capacity</th>
                  <th>Pricing</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {events.length === 0 ? (
                  <tr>
                    <td colSpan="8" style={{ textAlign: 'center', padding: '3.5rem', color: '#64748B' }}>
                      <FaInfoCircle size={28} style={{ marginBottom: '0.5rem', color: '#94A3B8' }} />
                      <div>No events found matching filters. Click "+ New Hotel Event" to create one.</div>
                    </td>
                  </tr>
                ) : (
                  events.map((evt) => (
                    <tr key={evt._id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                          {evt.coverImage && (
                            <img 
                              src={evt.coverImage} 
                              alt="" 
                              style={{ width: '44px', height: '44px', borderRadius: '6px', objectFit: 'cover' }} 
                            />
                          )}
                          <div>
                            <strong>{evt.title}</strong>
                            {evt.featured && (
                              <span style={{ marginLeft: '0.5rem', fontSize: '0.68rem', fontWeight: 700, padding: '0.1rem 0.4rem', background: '#FEF3C7', color: '#92400E', borderRadius: '4px' }}>
                                FEATURED
                              </span>
                            )}
                            <div style={{ fontSize: '0.8rem', color: '#64748B', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {evt.shortDescription || evt.description}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span style={{ textTransform: 'capitalize', fontWeight: 500 }}>{evt.eventType}</span>
                      </td>
                      <td>{evt.venue?.name || 'General Space'}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{evt.startDate}</div>
                        <small style={{ color: '#64748B' }}>{evt.startTime} – {evt.endTime}</small>
                      </td>
                      <td>
                        <div>{evt.minCapacity}–{evt.maxCapacity} guests</div>
                        <small style={{ color: '#64748B' }}>Exp: {evt.expectedGuestCount}</small>
                      </td>
                      <td>
                        {evt.basePrice > 0 ? (
                          <div>
                            <strong>Rs. {Number(evt.basePrice).toLocaleString()}</strong>
                            <div style={{ fontSize: '0.75rem', color: '#64748B' }}>{evt.pricingModel}</div>
                          </div>
                        ) : (
                          <span style={{ color: '#16A34A', fontWeight: 600 }}>Complimentary / Free</span>
                        )}
                      </td>
                      <td>{getStatusBadge(evt.status)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          className="pms-btn pms-btn-sm pms-btn-secondary"
                          onClick={() => setSelectedEventDetailsModal(evt)}
                          title="View Full Event Details"
                          style={{ marginRight: '0.35rem' }}
                        >
                          <FaEye />
                        </button>
                        <button
                          type="button"
                          className="pms-btn pms-btn-sm pms-btn-secondary"
                          onClick={() => window.open('/events', '_blank')}
                          title="Preview Customer Page"
                          style={{ marginRight: '0.35rem' }}
                        >
                          <FaExternalLinkAlt />
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-secondary"
                              onClick={() => handleTogglePublish(evt._id)}
                              title="Toggle Draft/Publish"
                              style={{ marginRight: '0.35rem' }}
                            >
                              {evt.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                            </button>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-secondary"
                              onClick={() => handleOpenEditEvent(evt)}
                              title="Edit Event Details"
                              style={{ marginRight: '0.35rem' }}
                            >
                              <FaEdit />
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            className="pms-btn pms-btn-sm pms-btn-danger"
                            onClick={() => handlePromptArchiveEvent(evt)}
                            title="Archive/Delete Event"
                          >
                            <FaTrash />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PROPERTY-WIDE FOOD PACKAGE CATALOG */}
      {activeTab === 'food-packages' && (
        <div className="pms-card">
          <div className="pms-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ margin: 0, color: 'var(--evt-forest)', fontSize: '1.1rem' }}>Food Packages</h2>
              <p style={{ margin: '0.25rem 0 0', color: '#64748B', fontSize: '0.85rem' }}>
                Shared across event venues for this property. Prices are per person.
              </p>
            </div>
            <button type="button" className="pms-btn pms-btn-secondary" onClick={loadFoodPackages} disabled={foodPackagesLoading}>
              <FaSync className={foodPackagesLoading ? 'fa-spin' : ''} /> Refresh
            </button>
          </div>

          {foodPackagesError && (
            <div role="alert" style={{ margin: '1rem', padding: '0.75rem 1rem', background: '#FEE2E2', border: '1px solid #F87171', borderRadius: '6px', color: '#991B1B' }}>
              {foodPackagesError}
            </div>
          )}

          {foodPackagesLoading ? (
            <div role="status" style={{ padding: '3rem', textAlign: 'center', color: '#64748B' }}>
              <div className="spinner" style={{ margin: '0 auto 0.75rem' }} />
              Loading food packages...
            </div>
          ) : (
            <div className="pms-table-container">
              <table className="pms-table">
                <thead>
                  <tr>
                    <th>Package</th>
                    <th>Description</th>
                    <th>Price per person</th>
                    <th>Included food items</th>
                    <th>Status</th>
                    {canManageFoodPackages && <th style={{ textAlign: 'right' }}>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {foodPackages.length === 0 ? (
                    <tr>
                      <td colSpan={canManageFoodPackages ? 6 : 5} style={{ textAlign: 'center', padding: '3.5rem', color: '#64748B' }}>
                        <FaInfoCircle size={28} style={{ marginBottom: '0.5rem', color: '#94A3B8' }} />
                        <div>No food packages found for this property.</div>
                        {canManageFoodPackages && (
                          <button type="button" className="pms-btn pms-btn-primary" style={{ marginTop: '1rem' }} onClick={() => openFoodPackageForm()}>
                            <FaPlus /> Add Food Package
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    foodPackages.map((foodPackage) => (
                      <tr key={foodPackage._id}>
                        <td><strong>{foodPackage.name}</strong></td>
                        <td style={{ minWidth: '180px', whiteSpace: 'normal' }}>{foodPackage.description || '—'}</td>
                        <td>
                          <strong>{foodPackage.currency || 'LKR'} {Number(foodPackage.pricePerPerson).toLocaleString()}</strong>
                        </td>
                        <td style={{ minWidth: '200px', whiteSpace: 'normal' }}>
                          {(foodPackage.foodItems || []).join(', ')}
                        </td>
                        <td>
                          {foodPackage.isActive
                            ? <span className="pms-pill pms-pill-success">Active</span>
                            : <span className="pms-pill pms-pill-secondary">Inactive</span>}
                        </td>
                        {canManageFoodPackages && (
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-secondary"
                              onClick={() => openFoodPackageForm(foodPackage)}
                              title="Edit food package"
                              style={{ marginRight: '0.35rem' }}
                            >
                              <FaEdit /> Edit
                            </button>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-secondary"
                              onClick={() => handleFoodPackageStatusChange(foodPackage)}
                              disabled={updatingFoodPackageId === foodPackage._id}
                              title={foodPackage.isActive ? 'Deactivate food package' : 'Reactivate food package'}
                            >
                              {foodPackage.isActive ? <FaToggleOff /> : <FaToggleOn />}
                              {updatingFoodPackageId === foodPackage._id
                                ? 'Saving...'
                                : foodPackage.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: VENUES & SPACES INVENTORY */}
      {/* ===================================================================== */}
      {activeTab === 'venues' && (
        <div className="pms-card">
          <div className="pms-table-container">
            <table className="pms-table">
              <thead>
                <tr>
                  <th>Venue Name & Property</th>
                  <th>Type</th>
                  <th>Floor Area</th>
                  <th>Capacity (Min - Max)</th>
                  <th>Facilities</th>
                  <th>Seating Styles</th>
                  <th>Upcoming Bookings</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {venues.length === 0 ? (
                  <tr>
                    <td colSpan="9" style={{ textAlign: 'center', padding: '3.5rem', color: '#64748B' }}>
                      <FaInfoCircle size={28} style={{ marginBottom: '0.5rem', color: '#94A3B8' }} />
                      <div>No banquet halls or event venues found. Click "+ Add Venue / Hall" to create one.</div>
                    </td>
                  </tr>
                ) : (
                  venues.map((v) => {
                    const upcomingCount = bookings.filter(b => 
                      (b.venue?._id === v._id || b.venue === v._id || b.venueName === v.name) && 
                      b.status === 'CONFIRMED'
                    ).length;

                    return (
                      <tr key={v._id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            {v.image && (
                              <img 
                                src={v.image} 
                                alt="" 
                                style={{ width: '44px', height: '44px', borderRadius: '6px', objectFit: 'cover' }} 
                              />
                            )}
                            <div>
                              <strong>{v.name}</strong>
                              <div style={{ fontSize: '0.75rem', color: '#64748B' }}>{v.hotel || 'Flagship Hotel'}</div>
                              <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>{v.location}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="pms-pill pms-pill-secondary">{v.type}</span>
                        </td>
                        <td>{v.area} m²</td>
                        <td>
                          <strong>{v.min}–{v.max}</strong> guests
                        </td>
                        <td>
                          <div style={{ maxWidth: '200px', fontSize: '0.8rem', color: '#475569' }}>
                            {(v.facilities || []).slice(0, 3).join(', ')}
                            {(v.facilities || []).length > 3 && '...'}
                          </div>
                        </td>
                        <td>
                          <div style={{ maxWidth: '180px', fontSize: '0.8rem', color: '#475569' }}>
                            {(v.seating || []).slice(0, 3).join(', ')}
                          </div>
                        </td>
                        <td>
                          <span style={{ fontWeight: 600, color: upcomingCount > 0 ? '#16A34A' : '#64748B' }}>
                            {upcomingCount} confirmed
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            onClick={() => handleToggleVenueActive(v)}
                            disabled={!canManage}
                            style={{ 
                              background: 'none', 
                              border: 'none', 
                              cursor: canManage ? 'pointer' : 'default', 
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem'
                            }}
                            title={canManage ? "Click to toggle active status" : "Staff with management permissions can toggle status"}
                          >
                            {v.isActive ? (
                              <span className="pms-pill pms-pill-success">
                                <FaToggleOn size={14} /> Active
                              </span>
                            ) : (
                              <span className="pms-pill pms-pill-secondary">
                                <FaToggleOff size={14} /> Inactive
                              </span>
                            )}
                          </button>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="pms-btn pms-btn-sm pms-btn-secondary"
                            onClick={() => setSelectedVenueDetailsModal(v)}
                            title="View Venue Details & Upcoming Bookings"
                            style={{ marginRight: '0.35rem' }}
                          >
                            <FaEye />
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-secondary"
                              onClick={() => handleOpenEditVenue(v)}
                              title="Edit Venue"
                              style={{ marginRight: '0.35rem' }}
                            >
                              <FaEdit />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-danger"
                              onClick={() => handlePromptDeleteVenue(v)}
                              title="Deactivate / Delete Venue"
                            >
                              <FaTrash />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 1: BOOKING REVIEW, REQUIREMENTS & AUDIT TRAIL */}
      {/* ===================================================================== */}
      {selectedBookingModal && (
        <div 
          className="pms-modal-backdrop" 
          onClick={(e) => {
            if (e.target === e.currentTarget && !statusActionLoading) {
              setSelectedBookingModal(null);
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="pms-modal-dialog" style={{ maxWidth: '750px' }}>
            <div className="pms-modal-header">
              <div>
                <h3 style={{ margin: 0 }}>
                  Event Request Details &bull; {selectedBookingModal.confirmationNumber}
                </h3>
                <small style={{ color: '#64748B' }}>
                  Received on {format(new Date(selectedBookingModal.createdAt), 'MMMM d, yyyy · HH:mm')}
                </small>
              </div>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setSelectedBookingModal(null)}
              >
                &times;
              </button>
            </div>

            <div className="pms-modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              {/* Conflict Error Notice inside Modal */}
              {conflictErrorNotice && (
                <div style={{ marginBottom: '1.25rem', padding: '0.85rem 1rem', background: '#FEE2E2', border: '1px solid #F87171', borderRadius: '6px', color: '#991B1B' }}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <FaExclamationTriangle /> {conflictErrorNotice.message}
                  </div>
                  {conflictErrorNotice.details && (
                    <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                      {conflictErrorNotice.details}
                    </div>
                  )}
                </div>
              )}

              {/* Summary Overview Grid */}
              <div 
                style={{ 
                  display: 'grid', 
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', 
                  gap: '1rem', 
                  background: '#F8FAFC', 
                  padding: '1.25rem', 
                  borderRadius: '8px', 
                  marginBottom: '1.25rem',
                  border: '1px solid #E2E8F0'
                }}
              >
                <div><strong>Customer:</strong> {selectedBookingModal.customerName}</div>
                <div><strong>Email:</strong> {selectedBookingModal.email}</div>
                <div><strong>Phone:</strong> {selectedBookingModal.phone}</div>
                {selectedBookingModal.user?._id && <div><strong>Customer account:</strong> {selectedBookingModal.user._id}</div>}
                <div><strong>Event Type:</strong> <span style={{ textTransform: 'capitalize' }}>{selectedBookingModal.eventType}</span></div>
                <div><strong>Venue:</strong> {selectedBookingModal.venue?.name || selectedBookingModal.venueName || 'Not specified'}{selectedBookingModal.venue?.location ? ` · ${selectedBookingModal.venue.location}` : ''}</div>
                <div><strong>Event Date:</strong> {selectedBookingModal.date}</div>
                <div><strong>Timings:</strong> {selectedBookingModal.startTime} – {selectedBookingModal.endTime}</div>
                <div><strong>Expected Guests:</strong> {selectedBookingModal.guestCount}</div>
                <div><strong>Current Status:</strong> {getStatusBadge(selectedBookingModal.status)}</div>
                {selectedBookingModal.selectedPackage && (
                  <div><strong>Venue package:</strong> {selectedBookingModal.selectedPackage}</div>
                )}
                {selectedBookingModal.foodPackageName && (
                  <div>
                    <strong>Food package:</strong> {selectedBookingModal.foodPackageName}
                    <div>{selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.foodPricePerPersonSnapshot || 0).toLocaleString()} per person · Food estimate: {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.foodCostSnapshot || 0).toLocaleString()}</div>
                    {selectedBookingModal.foodPackageFoodItems?.length > 0 && (
                      <div>Included items: {selectedBookingModal.foodPackageFoodItems.join(', ')}</div>
                    )}
                  </div>
                )}
                <div><strong>Total price:</strong> {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.estimatedPrice || 0).toLocaleString()}</div>
                {selectedBookingModal.billingStatus === 'FINALIZED' && (
                  <>
                    <div><strong>Billing status:</strong> FINALIZED</div>
                    <div><strong>Actual guests:</strong> {selectedBookingModal.actualGuestCount}</div>
                    <div><strong>Final food cost:</strong> {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.finalFoodCost || 0).toLocaleString()}</div>
                    <div><strong>Final total:</strong> {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.finalPrice || 0).toLocaleString()}</div>
                    {selectedBookingModal.additionalExpenses?.length > 0 && (
                      <div>
                        <strong>Additional expenses:</strong>
                        {selectedBookingModal.additionalExpenses.map((expense, index) => (
                          <div key={expense._id || `${expense.name}-${index}`}>
                            {expense.name} ({expense.quantity} × {selectedBookingModal.currency || 'LKR'} {Number(expense.unitPrice || 0).toLocaleString()}) — {selectedBookingModal.currency || 'LKR'} {Number(expense.lineTotal || 0).toLocaleString()}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
                <div><strong>Payment status:</strong> {selectedBookingModal.paymentStatus || 'UNPAID'}</div>
                <div><strong>Amount paid:</strong> {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.paidAmount || 0).toLocaleString()}</div>
                <div><strong>Outstanding:</strong> {selectedBookingModal.currency || 'LKR'} {Math.max(0, Number(selectedBookingModal.billingStatus === 'FINALIZED' ? selectedBookingModal.finalPrice || 0 : selectedBookingModal.estimatedPrice || 0) - Number(selectedBookingModal.paidAmount || 0)).toLocaleString()}</div>
                {selectedBookingModal.paymentMethod && <div><strong>Payment method:</strong> {selectedBookingModal.paymentMethod}</div>}
                {selectedBookingModal.paidAt && <div><strong>Paid date:</strong> {format(new Date(selectedBookingModal.paidAt), 'MMM d, yyyy')}</div>}
                {selectedBookingModal.billingStatus === 'FINALIZED' && (
                  <div><strong>Venue cleaning:</strong> {selectedBookingModal.housekeepingStatus || 'NOT_REQUIRED'}</div>
                )}
                {selectedBookingModal.basePriceSnapshot !== undefined && <div><strong>Venue base price:</strong> {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.basePriceSnapshot || 0).toLocaleString()}</div>}
                {selectedBookingModal.packagePriceSnapshot !== undefined && <div><strong>Package price:</strong> {selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.packagePriceSnapshot || 0).toLocaleString()}</div>}
                {selectedBookingModal.additionalServiceNames?.length > 0 && <div><strong>Additional services:</strong> {selectedBookingModal.additionalServiceNames.join(', ')} ({selectedBookingModal.currency || 'LKR'} {Number(selectedBookingModal.additionalServiceTotal || 0).toLocaleString()})</div>}
                {selectedBookingModal.event?.title && (
                  <div><strong>Associated Event:</strong> {selectedBookingModal.event.title}</div>
                )}
              </div>

              {/* Detailed Event Requirements */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginBottom: '1.25rem' }}>
                <h4 style={{ margin: '0.5rem 0 0 0', fontSize: '0.95rem', color: '#0F172A', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.4rem' }}>
                  Customer Specifications & Requirements
                </h4>

                {selectedBookingModal.specialRequests && (
                  <div style={{ padding: '0.85rem', background: '#FEF3C7', color: '#92400E', borderRadius: '6px', fontSize: '0.875rem' }}>
                    <strong>Special Requests:</strong> {selectedBookingModal.specialRequests}
                  </div>
                )}

                {selectedBookingModal.cateringRequirements && (
                  <div style={{ fontSize: '0.875rem', background: '#F8FAFC', padding: '0.75rem', borderRadius: '6px' }}>
                    <strong><FaUtensils size={12} style={{ marginRight: '4px' }} /> Catering Requirements:</strong> {selectedBookingModal.cateringRequirements}
                  </div>
                )}

                {selectedBookingModal.decorationRequirements && (
                  <div style={{ fontSize: '0.875rem', background: '#F8FAFC', padding: '0.75rem', borderRadius: '6px' }}>
                    <strong>Decoration Requirements:</strong> {selectedBookingModal.decorationRequirements}
                  </div>
                )}

                {selectedBookingModal.equipmentRequirements && (
                  <div style={{ fontSize: '0.875rem', background: '#F8FAFC', padding: '0.75rem', borderRadius: '6px' }}>
                    <strong>Equipment / AV Requirements:</strong> {selectedBookingModal.equipmentRequirements}
                  </div>
                )}

                {selectedBookingModal.seatingArrangement && (
                  <div style={{ fontSize: '0.875rem', background: '#F8FAFC', padding: '0.75rem', borderRadius: '6px' }}>
                    <strong>Seating Arrangement:</strong> {selectedBookingModal.seatingArrangement}
                  </div>
                )}

                {selectedBookingModal.rejectionReason && (
                  <div style={{ padding: '0.75rem', background: '#FEE2E2', color: '#991B1B', borderRadius: '6px', fontSize: '0.875rem' }}>
                    <strong>Rejection Reason:</strong> {selectedBookingModal.rejectionReason}
                  </div>
                )}

                {selectedBookingModal.cancellationReason && (
                  <div style={{ padding: '0.75rem', background: '#FEE2E2', color: '#991B1B', borderRadius: '6px', fontSize: '0.875rem' }}>
                    <strong>Cancellation Reason:</strong> {selectedBookingModal.cancellationReason}
                  </div>
                )}
              </div>

              {/* Internal Staff Notes */}
              <div className="pms-form-group" style={{ marginBottom: '1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <label className="pms-form-label" style={{ margin: 0 }}>
                    Internal Staff Notes (Private — not visible to customers):
                  </label>
                  {canManage && (
                    <button
                      type="button"
                      className="pms-btn pms-btn-sm pms-btn-secondary"
                      onClick={handleSaveInternalNotesOnly}
                      disabled={statusActionLoading}
                    >
                      <FaSave /> Save Notes
                    </button>
                  )}
                </div>
                <textarea
                  className="pms-textarea"
                  rows="2"
                  placeholder="Record deposit status, vendor arrangements, or administrative notes..."
                  value={statusUpdateNotes}
                  onChange={(e) => setStatusUpdateNotes(e.target.value)}
                  disabled={!canManage}
                />
              </div>

              {/* Audit Log / History Trail */}
              {selectedBookingModal.auditLog && selectedBookingModal.auditLog.length > 0 && (
                <div style={{ marginTop: '1rem', borderTop: '1px solid #E2E8F0', paddingTop: '1rem' }}>
                  <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem', color: '#475569', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <FaHistory /> Audit Log & Lifecycle History
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '160px', overflowY: 'auto' }}>
                    {selectedBookingModal.auditLog.map((log, idx) => (
                      <div 
                        key={idx}
                        style={{ 
                          fontSize: '0.78rem', 
                          padding: '0.5rem 0.75rem', 
                          background: '#F8FAFC', 
                          borderRadius: '4px',
                          borderLeft: '3px solid var(--evt-brass)'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, color: '#1E293B' }}>
                          <span>{log.action}</span>
                          <span style={{ color: '#94A3B8' }}>{format(new Date(log.timestamp), 'MMM d, yyyy HH:mm')}</span>
                        </div>
                        {log.notes && <div style={{ color: '#64748B', marginTop: '0.2rem' }}>{log.notes}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pms-modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => setSelectedBookingModal(null)}
              >
                Close
              </button>

              {canManage && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {selectedBookingModal.status === 'PENDING' && (
                    <>
                      <button
                        type="button"
                        className="pms-btn pms-btn-danger"
                        disabled={statusActionLoading}
                        onClick={() => handleOpenReasonPrompt('REJECT', selectedBookingModal)}
                      >
                        <FaTimes /> Reject Request
                      </button>
                      <button
                        type="button"
                        className="pms-btn pms-btn-primary"
                        disabled={statusActionLoading}
                        onClick={() => {
                          setConflictErrorNotice(null);
                          setConfirmActionModal({ type: 'CONFIRMED', booking: selectedBookingModal });
                        }}
                      >
                        <FaCheck /> Confirm & Lock Venue
                      </button>
                    </>
                  )}

                  {selectedBookingModal.status === 'CONFIRMED' && (
                    <>
                      <button
                        type="button"
                        className="pms-btn pms-btn-danger"
                        disabled={statusActionLoading}
                        onClick={() => handleOpenReasonPrompt('CANCEL', selectedBookingModal)}
                      >
                        Cancel Booking
                      </button>
                      <button
                        type="button"
                        className="pms-btn pms-btn-primary"
                        disabled={statusActionLoading}
                        onClick={() => {
                          setConflictErrorNotice(null);
                          setConfirmActionModal({ type: 'COMPLETED', booking: selectedBookingModal });
                        }}
                      >
                        <FaCheckCircle /> Mark Completed
                      </button>
                    </>
                  )}
                  {canFinalizeEvent && selectedBookingModal.status === 'COMPLETED' &&
                    selectedBookingModal.billingStatus !== 'FINALIZED' && (
                      <button
                        type="button"
                        className="pms-btn pms-btn-primary"
                        onClick={() => openFinalBillModal(selectedBookingModal)}
                      >
                        <FaSave /> Finalize Event
                      </button>
                    )}
                  {canFinalizeEvent && selectedBookingModal.status === 'COMPLETED' &&
                    selectedBookingModal.billingStatus === 'FINALIZED' &&
                    selectedBookingModal.paymentStatus !== 'PAID' &&
                    Math.max(0, Number(selectedBookingModal.finalPrice || 0) - Number(selectedBookingModal.paidAmount || 0)) > 0 && (
                      <button
                        type="button"
                        className="pms-btn pms-btn-primary"
                        onClick={() => openEventPaymentModal(selectedBookingModal)}
                      >
                        <FaMoneyBillWave /> Record Full Payment
                      </button>
                    )}
                  {canFinalizeEvent && selectedBookingModal.paymentStatus === 'PAID' &&
                    selectedBookingModal.billingStatus === 'FINALIZED' && (
                      <button type="button" className="pms-btn pms-btn-secondary" disabled={eventInvoiceLoading} onClick={() => openEventInvoice(selectedBookingModal)}>
                        <FaFileInvoiceDollar /> {eventInvoiceLoading ? 'Loading Invoice...' : 'View Paid Invoice'}
                      </button>
                    )}
                  {canFinalizeEvent && selectedBookingModal.paymentStatus === 'PAID' &&
                    selectedBookingModal.housekeepingStatus === 'NOT_REQUIRED' && (
                      <button type="button" className="pms-btn pms-btn-secondary" disabled={housekeepingRetryLoading} onClick={() => retryEventHousekeeping(selectedBookingModal)}>
                        <FaBroom /> {housekeepingRetryLoading ? 'Creating Task...' : 'Retry Venue Cleaning Task'}
                      </button>
                    )}
                  {canFinalizeEvent && selectedBookingModal.status === 'COMPLETED' &&
                    selectedBookingModal.billingStatus === 'FINALIZED' &&
                    selectedBookingModal.paymentStatus !== 'PAID' &&
                    Number(selectedBookingModal.paidAmount || 0) === 0 && (
                      <button
                        type="button"
                        className="pms-btn pms-btn-secondary"
                        onClick={() => openFinalBillModal(selectedBookingModal, 'correct')}
                      >
                        <FaEdit /> Correct Final Bill
                      </button>
                    )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: CONFIRMATION PROMPT DIALOG (CONFIRM OR COMPLETE) */}
      {/* ===================================================================== */}
      {confirmActionModal && (
        <div className="pms-modal-backdrop" style={{ zIndex: 1150 }} role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '480px' }}>
            <div className="pms-modal-header">
              <h3>
                {confirmActionModal.type === 'CONFIRMED' ? 'Confirm Event Booking' : 'Mark Event Booking as Completed'}
              </h3>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setConfirmActionModal(null)}
              >
                &times;
              </button>
            </div>

            <div className="pms-modal-body">
              {conflictErrorNotice && (
                <div style={{ marginBottom: '1rem', padding: '0.85rem', background: '#FEE2E2', border: '1px solid #F87171', borderRadius: '6px', color: '#991B1B', fontSize: '0.85rem' }}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <FaExclamationTriangle /> {conflictErrorNotice.message}
                  </div>
                  {conflictErrorNotice.details && (
                    <div style={{ marginTop: '0.25rem' }}>{conflictErrorNotice.details}</div>
                  )}
                </div>
              )}

              <p style={{ margin: '0 0 1rem 0', fontSize: '0.92rem', color: '#1E293B' }}>
                {confirmActionModal.type === 'CONFIRMED' 
                  ? `Are you sure you want to officially confirm booking ${confirmActionModal.booking.confirmationNumber}?`
                  : `Are you sure you want to mark booking ${confirmActionModal.booking.confirmationNumber} as completed? Once completed, the status cannot be reverted.`}
              </p>

              <div style={{ background: '#F8FAFC', padding: '0.85rem', borderRadius: '6px', fontSize: '0.85rem', marginBottom: '1rem' }}>
                <div><strong>Customer:</strong> {confirmActionModal.booking.customerName}</div>
                <div><strong>Venue:</strong> {confirmActionModal.booking.venue?.name || confirmActionModal.booking.venueName || 'Unassigned'}</div>
                <div><strong>Date:</strong> {confirmActionModal.booking.date} ({confirmActionModal.booking.startTime} – {confirmActionModal.booking.endTime})</div>
                <div><strong>Guests:</strong> {confirmActionModal.booking.guestCount}</div>
              </div>

              {confirmActionModal.type === 'CONFIRMED' && (
                <div style={{ fontSize: '0.85rem', color: '#059669', background: '#ECFDF5', padding: '0.75rem', borderRadius: '6px' }}>
                  <FaInfoCircle /> Confirming this reservation will reserve the venue slot and reject subsequent overlapping booking requests.
                </div>
              )}
            </div>

            <div className="pms-modal-footer">
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => setConfirmActionModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pms-btn pms-btn-primary"
                disabled={statusActionLoading}
                onClick={() => handleUpdateBookingStatus(confirmActionModal.booking._id, confirmActionModal.type)}
              >
                {statusActionLoading 
                  ? 'Processing...' 
                  : (confirmActionModal.type === 'CONFIRMED' ? 'Yes, Confirm & Lock Venue' : 'Yes, Mark as Completed')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: REJECTION / CANCELLATION REASON PROMPT */}
      {/* ===================================================================== */}
      {actionPromptModal && (
        <div className="pms-modal-backdrop" style={{ zIndex: 1200 }} role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '480px' }}>
            <div className="pms-modal-header">
              <h3>
                {actionPromptModal.type === 'REJECT' ? 'Reject Booking Request' : 'Cancel Confirmed Booking'}
              </h3>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setActionPromptModal(null)}
              >
                &times;
              </button>
            </div>

            <div className="pms-modal-body">
              <p style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#475569' }}>
                Please specify a reason for {actionPromptModal.type === 'REJECT' ? 'rejecting' : 'cancelling'} request <strong>{actionPromptModal.booking.confirmationNumber}</strong>. This reason will be logged in the audit trail.
              </p>

              <div className="pms-form-group">
                <label className="pms-form-label">Reason *</label>
                <textarea
                  className="pms-textarea"
                  rows="3"
                  placeholder={actionPromptModal.type === 'REJECT' ? 'e.g., Venue booked for private government gala / capacity exceeded' : 'e.g., Client requested cancellation due to schedule change'}
                  value={actionPromptModal.reason}
                  onChange={(e) => setActionPromptModal({ ...actionPromptModal, reason: e.target.value })}
                  required
                />
              </div>
            </div>

            <div className="pms-modal-footer">
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => setActionPromptModal(null)}
              >
                Back
              </button>
              <button
                type="button"
                className="pms-btn pms-btn-danger"
                disabled={statusActionLoading}
                onClick={handleSubmitReasonAction}
              >
                {statusActionLoading ? 'Processing...' : (actionPromptModal.type === 'REJECT' ? 'Confirm Rejection' : 'Confirm Cancellation')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 4: UNIVERSAL DESTRUCTIVE CONFIRMATION MODAL */}
      {/* ===================================================================== */}
      {destructiveModal && (
        <div className="pms-modal-backdrop" style={{ zIndex: 1250 }} role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '480px' }}>
            <div className="pms-modal-header">
              <h3 style={{ color: '#991B1B' }}>
                <FaExclamationTriangle style={{ marginRight: '6px' }} />
                {destructiveModal.title}
              </h3>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setDestructiveModal(null)}
              >
                &times;
              </button>
            </div>

            <div className="pms-modal-body">
              <p style={{ margin: '0 0 1rem 0', fontSize: '0.92rem', color: '#1E293B' }}>
                {destructiveModal.description}
              </p>

              <div style={{ background: '#F8FAFC', padding: '0.85rem', borderRadius: '6px', fontSize: '0.85rem' }}>
                <div><strong>Item:</strong> {destructiveModal.item.name || destructiveModal.item.title}</div>
                {destructiveModal.item.slug && <div><strong>Slug:</strong> {destructiveModal.item.slug}</div>}
              </div>
            </div>

            <div className="pms-modal-footer">
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => setDestructiveModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pms-btn pms-btn-danger"
                disabled={destructiveLoading}
                onClick={handleExecuteDestructiveAction}
              >
                {destructiveLoading ? 'Processing...' : 'Confirm Action'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 5: CREATE / EDIT EVENT */}
      {/* ===================================================================== */}
      {showEventModal && (
        <div className="pms-modal-backdrop" role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '720px' }}>
            <div className="pms-modal-header">
              <h3>{editingEventId ? 'Edit Hotel Event' : 'Create New Hotel Event'}</h3>
              <button type="button" className="pms-modal-close" onClick={() => setShowEventModal(false)}>
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveEvent}>
              <div className="pms-modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
                <div className="pms-form-group">
                  <label className="pms-form-label">Event Title *</label>
                  <input
                    type="text"
                    className="pms-input"
                    value={eventForm.title}
                    onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Category</label>
                    <select
                      className="pms-select"
                      value={eventForm.eventType}
                      onChange={(e) => setEventForm({ ...eventForm, eventType: e.target.value })}
                    >
                      <option value="weddings">Weddings & Occasions</option>
                      <option value="corporate">Corporate Events</option>
                      <option value="office-parties">Office Parties</option>
                      <option value="private-celebrations">Private Celebrations</option>
                      <option value="banquet">Banquet & Gala</option>
                      <option value="entertainment">Hotel Entertainment</option>
                    </select>
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Associated Venue</label>
                    <select
                      className="pms-select"
                      value={eventForm.venue}
                      onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })}
                    >
                      <option value="">No Venue / General Hotel Space</option>
                      {venues.map((v) => (
                        <option key={v._id} value={v._id}>
                          {v.name} ({v.type}) {!v.isActive ? '(Inactive)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Start Date *</label>
                    <input
                      type="date"
                      className="pms-input"
                      value={eventForm.startDate}
                      onChange={(e) => setEventForm({ ...eventForm, startDate: e.target.value })}
                      required
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">End Date</label>
                    <input
                      type="date"
                      className="pms-input"
                      value={eventForm.endDate}
                      onChange={(e) => setEventForm({ ...eventForm, endDate: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Start Time</label>
                    <input
                      type="time"
                      className="pms-input"
                      value={eventForm.startTime}
                      onChange={(e) => setEventForm({ ...eventForm, startTime: e.target.value })}
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">End Time</label>
                    <input
                      type="time"
                      className="pms-input"
                      value={eventForm.endTime}
                      onChange={(e) => setEventForm({ ...eventForm, endTime: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Min Capacity</label>
                    <input
                      type="number"
                      className="pms-input"
                      min="1"
                      value={eventForm.minCapacity}
                      onChange={(e) => setEventForm({ ...eventForm, minCapacity: e.target.value })}
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Max Capacity *</label>
                    <input
                      type="number"
                      className="pms-input"
                      min="1"
                      value={eventForm.maxCapacity}
                      onChange={(e) => setEventForm({ ...eventForm, maxCapacity: e.target.value })}
                      required
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Expected Guests</label>
                    <input
                      type="number"
                      className="pms-input"
                      min="1"
                      value={eventForm.expectedGuestCount}
                      onChange={(e) => setEventForm({ ...eventForm, expectedGuestCount: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Pricing Model</label>
                    <select
                      className="pms-select"
                      value={eventForm.pricingModel}
                      onChange={(e) => setEventForm({ ...eventForm, pricingModel: e.target.value })}
                    >
                      <option value="Fixed Package">Fixed Package</option>
                      <option value="Per Person">Per Person</option>
                      <option value="Per Table">Per Table</option>
                      <option value="Free">Free / Complimentary</option>
                      <option value="Custom Quote">Custom Quote</option>
                    </select>
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Base Price (LKR)</label>
                    <input
                      type="number"
                      className="pms-input"
                      min="0"
                      placeholder="0 for complimentary"
                      value={eventForm.basePrice}
                      onChange={(e) => setEventForm({ ...eventForm, basePrice: e.target.value })}
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Lifecycle Status</label>
                    <select
                      className="pms-select"
                      value={eventForm.status}
                      onChange={(e) => setEventForm({ ...eventForm, status: e.target.value })}
                    >
                      <option value="PUBLISHED">Published</option>
                      <option value="DRAFT">Draft</option>
                      <option value="CANCELLED">Cancelled</option>
                      <option value="COMPLETED">Completed</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>
                  </div>
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Short Summary / Tagline</label>
                  <input
                    type="text"
                    className="pms-input"
                    value={eventForm.shortDescription}
                    onChange={(e) => setEventForm({ ...eventForm, shortDescription: e.target.value })}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Full Description</label>
                  <textarea
                    className="pms-textarea"
                    rows="3"
                    value={eventForm.description}
                    onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Cover Image URL</label>
                  <input
                    type="url"
                    className="pms-input"
                    placeholder="https://..."
                    value={eventForm.coverImage}
                    onChange={(e) => setEventForm({ ...eventForm, coverImage: e.target.value })}
                  />
                  {eventForm.coverImage && (
                    <div style={{ marginTop: '0.5rem' }}>
                      <img 
                        src={eventForm.coverImage} 
                        alt="Preview" 
                        style={{ height: '70px', borderRadius: '4px', objectFit: 'cover' }} 
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    </div>
                  )}
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Gallery Image URLs (one per line)</label>
                  <textarea
                    className="pms-textarea"
                    rows="2"
                    placeholder="https://images.unsplash.com/...&#10;https://images.unsplash.com/..."
                    value={eventForm.galleryText}
                    onChange={(e) => setEventForm({ ...eventForm, galleryText: e.target.value })}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Contact Email</label>
                    <input
                      type="email"
                      className="pms-input"
                      value={eventForm.contactEmail}
                      onChange={(e) => setEventForm({ ...eventForm, contactEmail: e.target.value })}
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Contact Phone</label>
                    <input
                      type="text"
                      className="pms-input"
                      value={eventForm.contactPhone}
                      onChange={(e) => setEventForm({ ...eventForm, contactPhone: e.target.value })}
                    />
                  </div>
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Terms & Conditions</label>
                  <textarea
                    className="pms-textarea"
                    rows="2"
                    value={eventForm.termsAndConditions}
                    onChange={(e) => setEventForm({ ...eventForm, termsAndConditions: e.target.value })}
                  />
                </div>

                <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.5rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={eventForm.featured}
                      onChange={(e) => setEventForm({ ...eventForm, featured: e.target.checked })}
                    />
                    <span>Feature on customer homepage & banquets showcase</span>
                  </label>
                </div>
              </div>

              <div className="pms-modal-footer">
                <button type="button" className="pms-btn pms-btn-secondary" onClick={() => setShowEventModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="pms-btn pms-btn-primary" disabled={savingEvent}>
                  {savingEvent ? 'Saving Event...' : (editingEventId ? 'Update Event' : 'Create Event')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 6: VIEW EVENT DETAILS MODAL */}
      {/* ===================================================================== */}
      {selectedEventDetailsModal && (
        <div className="pms-modal-backdrop" role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '680px' }}>
            <div className="pms-modal-header">
              <div>
                <h3 style={{ margin: 0 }}>{selectedEventDetailsModal.title}</h3>
                <small style={{ color: '#64748B' }}>
                  Slug: {selectedEventDetailsModal.slug} &bull; Type: {selectedEventDetailsModal.eventType}
                </small>
              </div>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setSelectedEventDetailsModal(null)}
              >
                &times;
              </button>
            </div>

            <div className="pms-modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              {selectedEventDetailsModal.coverImage && (
                <img 
                  src={selectedEventDetailsModal.coverImage} 
                  alt={selectedEventDetailsModal.title}
                  style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '8px', marginBottom: '1rem' }}
                />
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', background: '#F8FAFC', padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
                <div><strong>Status:</strong> {getStatusBadge(selectedEventDetailsModal.status)}</div>
                <div><strong>Venue:</strong> {selectedEventDetailsModal.venue?.name || 'General Space'}</div>
                <div><strong>Date:</strong> {selectedEventDetailsModal.startDate} {selectedEventDetailsModal.endDate ? `to ${selectedEventDetailsModal.endDate}` : ''}</div>
                <div><strong>Timings:</strong> {selectedEventDetailsModal.startTime} – {selectedEventDetailsModal.endTime}</div>
                <div><strong>Capacity:</strong> {selectedEventDetailsModal.minCapacity}–{selectedEventDetailsModal.maxCapacity} guests</div>
                <div><strong>Pricing:</strong> {selectedEventDetailsModal.basePrice > 0 ? `Rs. ${Number(selectedEventDetailsModal.basePrice).toLocaleString()} (${selectedEventDetailsModal.pricingModel})` : 'Complimentary'}</div>
              </div>

              {selectedEventDetailsModal.shortDescription && (
                <div style={{ marginBottom: '1rem' }}>
                  <strong>Summary:</strong>
                  <p style={{ margin: '0.25rem 0 0', color: '#475569' }}>{selectedEventDetailsModal.shortDescription}</p>
                </div>
              )}

              {selectedEventDetailsModal.description && (
                <div style={{ marginBottom: '1rem' }}>
                  <strong>Full Description:</strong>
                  <p style={{ margin: '0.25rem 0 0', color: '#475569', whiteSpace: 'pre-line' }}>{selectedEventDetailsModal.description}</p>
                </div>
              )}

              {(selectedEventDetailsModal.contactEmail || selectedEventDetailsModal.contactPhone) && (
                <div style={{ background: '#F1F5F9', padding: '0.75rem 1rem', borderRadius: '6px', marginBottom: '1rem', fontSize: '0.85rem' }}>
                  <strong>Event Inquiries Contact:</strong> {selectedEventDetailsModal.contactEmail} &bull; {selectedEventDetailsModal.contactPhone}
                </div>
              )}

              {selectedEventDetailsModal.termsAndConditions && (
                <div style={{ fontSize: '0.8rem', color: '#64748B' }}>
                  <strong>Terms & Conditions:</strong> {selectedEventDetailsModal.termsAndConditions}
                </div>
              )}
            </div>

            <div className="pms-modal-footer">
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => setSelectedEventDetailsModal(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => window.open('/events', '_blank')}
                title="Preview Customer Page"
              >
                <FaExternalLinkAlt /> Customer View
              </button>
              {canManage && (
                <button
                  type="button"
                  className="pms-btn pms-btn-primary"
                  onClick={() => {
                    const evt = selectedEventDetailsModal;
                    setSelectedEventDetailsModal(null);
                    handleOpenEditEvent(evt);
                  }}
                >
                  <FaEdit /> Edit Event
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 7: CREATE / EDIT VENUE */}
      {/* ===================================================================== */}
      {finalBillModal && (
        <div className="pms-modal-backdrop" style={{ zIndex: 1180 }} role="dialog" aria-modal="true" aria-labelledby="final-bill-title">
          <form className="pms-modal-dialog" style={{ maxWidth: '900px' }} onSubmit={submitFinalBill}>
            <div className="pms-modal-header">
              <h3 id="final-bill-title">
                {finalBillModal.mode === 'correct' ? 'Correct Final Event Bill' : 'Finalize Event Bill'}
              </h3>
              <button type="button" className="pms-modal-close" onClick={() => setFinalBillModal(null)}>&times;</button>
            </div>
            <div className="pms-modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              <p style={{ marginTop: 0, color: '#475569' }}>
                {finalBillModal.booking.confirmationNumber} · {finalBillModal.booking.customerName} · {finalBillModal.booking.venueName || finalBillModal.booking.venue?.name}
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
                <div><strong>Estimated guests:</strong> {finalBillModal.booking.guestCount}</div>
                <div><strong>Food package:</strong> {finalBillModal.booking.foodPackageName || 'Unavailable'}</div>
                <div><strong>Booked rate:</strong> {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.foodPricePerPersonSnapshot || 0).toLocaleString()} / person</div>
                <div><strong>Venue rental:</strong> {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.basePriceSnapshot || 0).toLocaleString()}</div>
              </div>
              <label style={{ display: 'block', marginBottom: '1rem' }}>
                Actual guests attended
                <input
                  type="number"
                  required
                  min="0"
                  max={finalBillModal.booking.venue?.max}
                  step="1"
                  className="pms-input"
                  value={finalBillForm.actualGuestCount}
                  onChange={(event) => setFinalBillForm((previous) => ({ ...previous, actualGuestCount: event.target.value }))}
                />
              </label>

              <div style={{ marginBottom: '1rem' }}>
                <strong>Previously selected additional services</strong>
                {(finalBillModal.booking.additionalServiceSnapshots?.length > 0
                  ? finalBillModal.booking.additionalServiceSnapshots.map((service) => `${service.name}: ${service.currency || finalBillModal.booking.currency || 'LKR'} ${Number(service.amount || 0).toLocaleString()}`)
                  : (finalBillModal.booking.additionalServiceNames || [])
                ).map((service, index) => (
                  <div key={`${service}-${index}`} style={{ color: '#475569', fontSize: '0.85rem' }}>{typeof service === 'string' ? service : service}</div>
                ))}
                <div style={{ color: '#475569', fontSize: '0.85rem' }}>
                  Service total: {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.additionalServiceTotal || 0).toLocaleString()}
                </div>
              </div>

              <div style={{ marginBottom: '1rem' }}>
                <strong>Additional billable expenses</strong>
                {finalBillForm.additionalExpenses.map((expense, index) => (
                  <div key={`expense-${index}`} className="evt-final-bill-expense-row">
                    <label>Description<input className="pms-input" required value={expense.name} onChange={(event) => updateFinalBillExpense(index, 'name', event.target.value)} /></label>
                    <label>Quantity<input className="pms-input" required type="number" min="0.001" step="any" value={expense.quantity} onChange={(event) => updateFinalBillExpense(index, 'quantity', event.target.value)} /></label>
                    <label>Unit price ({finalBillModal.booking.currency || 'LKR'})<input className="pms-input" required type="number" min="0" step="any" value={expense.unitPrice} onChange={(event) => updateFinalBillExpense(index, 'unitPrice', event.target.value)} /></label>
                    <label>Notes<input className="pms-input" value={expense.notes} onChange={(event) => updateFinalBillExpense(index, 'notes', event.target.value)} /></label>
                    <button type="button" className="pms-btn pms-btn-sm pms-btn-danger" aria-label="Remove expense" onClick={() => setFinalBillForm((previous) => ({ ...previous, additionalExpenses: previous.additionalExpenses.filter((_, rowIndex) => rowIndex !== index) }))}>
                      <FaTrash />
                    </button>
                  </div>
                ))}
                <button type="button" className="pms-btn pms-btn-secondary" style={{ marginTop: '0.75rem' }} onClick={() => setFinalBillForm((previous) => ({ ...previous, additionalExpenses: [...previous.additionalExpenses, { name: '', quantity: 1, unitPrice: '', notes: '' }] }))}>
                  <FaPlus /> Add Expense
                </button>
              </div>

              {finalBillModal.mode === 'correct' && (
                <label style={{ display: 'block', marginBottom: '1rem' }}>
                  Correction reason
                  <textarea className="pms-input" required rows="2" value={finalBillForm.correctionReason || ''} onChange={(event) => setFinalBillForm((previous) => ({ ...previous, correctionReason: event.target.value }))} />
                </label>
              )}

              <div style={{ padding: '1rem', border: '1px solid #E2E8F0', borderRadius: '8px', background: '#F8FAFC' }}>
                <div>Venue rental: {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.basePriceSnapshot || 0).toLocaleString()}</div>
                {Number(finalBillModal.booking.packagePriceSnapshot || 0) > 0 && (
                  <div>Venue package: {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.packagePriceSnapshot).toLocaleString()}</div>
                )}
                <div>Final food cost ({finalBillActualGuests} × {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.foodPricePerPersonSnapshot || 0).toLocaleString()}): {finalBillModal.booking.currency || 'LKR'} {finalBillFoodCost.toLocaleString()}</div>
                <div>Existing additional services: {finalBillModal.booking.currency || 'LKR'} {Number(finalBillModal.booking.additionalServiceTotal || 0).toLocaleString()}</div>
                <div>Additional expense total: {finalBillModal.booking.currency || 'LKR'} {finalBillAdditionalExpenses.toLocaleString()}</div>
                <strong style={{ display: 'block', marginTop: '0.5rem', fontSize: '1.1rem' }}>Final bill: {finalBillModal.booking.currency || 'LKR'} {finalBillTotal.toLocaleString()}</strong>
              </div>
            </div>
            <div className="pms-modal-footer">
              <button type="button" className="pms-btn pms-btn-secondary" disabled={finalBillSaving} onClick={() => setFinalBillModal(null)}>Cancel</button>
              <button type="submit" className="pms-btn pms-btn-primary" disabled={finalBillSaving}>
                <FaSave /> {finalBillSaving ? 'Saving...' : finalBillModal.mode === 'correct' ? 'Save Corrected Bill' : 'Confirm Finalization'}
              </button>
            </div>
          </form>
        </div>
      )}

      {eventPaymentModal && (
        <div className="pms-modal-backdrop" style={{ zIndex: 1190 }} role="dialog" aria-modal="true" aria-labelledby="event-payment-title">
          <form className="pms-modal-dialog" style={{ maxWidth: '620px' }} onSubmit={submitEventPayment}>
            <div className="pms-modal-header">
              <h3 id="event-payment-title">Record Full Event Payment</h3>
              <button type="button" className="pms-modal-close" onClick={() => setEventPaymentModal(null)} disabled={eventPaymentSaving}>&times;</button>
            </div>
            <div className="pms-modal-body">
              <div style={{ padding: '1rem', marginBottom: '1rem', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px' }}>
                <div><strong>Booking:</strong> {eventPaymentModal.confirmationNumber}</div>
                <div><strong>Customer:</strong> {eventPaymentModal.customerName}</div>
                <div><strong>Final bill:</strong> {eventPaymentModal.currency || 'LKR'} {Number(eventPaymentModal.finalPrice || 0).toLocaleString()}</div>
                <div><strong>Outstanding balance:</strong> {eventPaymentModal.currency || 'LKR'} {Math.max(0, Number(eventPaymentModal.finalPrice || 0) - Number(eventPaymentModal.paidAmount || 0)).toLocaleString()}</div>
              </div>
              <div className="evt-final-payment-fields">
                <label>Amount received ({eventPaymentModal.currency || 'LKR'})
                  <input className="pms-input" type="number" min="0.01" step="0.01" max={Math.max(0, Number(eventPaymentModal.finalPrice || 0) - Number(eventPaymentModal.paidAmount || 0))} required value={eventPaymentForm.amount} onChange={(event) => setEventPaymentForm((previous) => ({ ...previous, amount: event.target.value }))} />
                </label>
                <label>Payment method
                  <select className="pms-select" required value={eventPaymentForm.paymentMethod} onChange={(event) => setEventPaymentForm((previous) => ({ ...previous, paymentMethod: event.target.value }))}>
                    <option value="Cash">Cash</option><option value="Card">Card</option><option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </label>
                <label>Payment date
                  <input className="pms-input" type="date" required value={eventPaymentForm.paymentDate} onChange={(event) => setEventPaymentForm((previous) => ({ ...previous, paymentDate: event.target.value }))} />
                </label>
                <label>Transaction reference (optional)
                  <input className="pms-input" maxLength="120" value={eventPaymentForm.transactionReference} onChange={(event) => setEventPaymentForm((previous) => ({ ...previous, transactionReference: event.target.value }))} />
                </label>
                <label className="evt-final-payment-notes">Payment notes (optional)
                  <textarea className="pms-input" rows="2" maxLength="500" value={eventPaymentForm.notes} onChange={(event) => setEventPaymentForm((previous) => ({ ...previous, notes: event.target.value }))} />
                </label>
              </div>
              <label className="evt-payment-confirmation">
                <input type="checkbox" required checked={eventPaymentConfirmed} onChange={(event) => setEventPaymentConfirmed(event.target.checked)} />
                I confirm the full outstanding event balance was received and should be recorded.
              </label>
            </div>
            <div className="pms-modal-footer">
              <button type="button" className="pms-btn pms-btn-secondary" disabled={eventPaymentSaving} onClick={() => setEventPaymentModal(null)}>Cancel</button>
              <button type="submit" className="pms-btn pms-btn-primary" disabled={eventPaymentSaving || !eventPaymentConfirmed}>
                <FaMoneyBillWave /> {eventPaymentSaving ? 'Recording...' : 'Confirm Payment Received'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showFoodPackageModal && (
        <div
          className="pms-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !savingFoodPackage) {
              setShowFoodPackageModal(false);
            }
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="food-package-modal-title"
        >
          <div className="pms-modal-dialog" style={{ maxWidth: '640px' }}>
            <div className="pms-modal-header">
              <h3 id="food-package-modal-title" style={{ margin: 0 }}>
                {editingFoodPackageId ? 'Edit Food Package' : 'Add Food Package'}
              </h3>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setShowFoodPackageModal(false)}
                disabled={savingFoodPackage}
                aria-label="Close food package form"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSubmitFoodPackage} noValidate>
              <div className="pms-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                {foodPackageError && (
                  <div role="alert" style={{ marginBottom: '1rem', padding: '0.75rem', background: '#FEE2E2', border: '1px solid #F87171', borderRadius: '6px', color: '#991B1B' }}>
                    {foodPackageError}
                  </div>
                )}

                <div className="pms-form-group">
                  <label className="pms-form-label" htmlFor="food-package-name">Package name *</label>
                  <input
                    id="food-package-name"
                    type="text"
                    className="pms-input"
                    maxLength="120"
                    value={foodPackageForm.name}
                    onChange={(event) => setFoodPackageForm((previous) => ({ ...previous, name: event.target.value }))}
                    aria-invalid={Boolean(foodPackageErrors.name)}
                    required
                  />
                  {foodPackageErrors.name && <small role="alert" style={{ color: '#B91C1C' }}>{foodPackageErrors.name}</small>}
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label" htmlFor="food-package-description">Description</label>
                  <textarea
                    id="food-package-description"
                    className="pms-textarea"
                    rows="3"
                    maxLength="1000"
                    value={foodPackageForm.description}
                    onChange={(event) => setFoodPackageForm((previous) => ({ ...previous, description: event.target.value }))}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label" htmlFor="food-package-price">Price per person (LKR) *</label>
                  <input
                    id="food-package-price"
                    type="number"
                    className="pms-input"
                    min="0.01"
                    step="0.01"
                    value={foodPackageForm.pricePerPerson}
                    onChange={(event) => setFoodPackageForm((previous) => ({ ...previous, pricePerPerson: event.target.value }))}
                    aria-invalid={Boolean(foodPackageErrors.pricePerPerson)}
                    required
                  />
                  {foodPackageErrors.pricePerPerson && <small role="alert" style={{ color: '#B91C1C' }}>{foodPackageErrors.pricePerPerson}</small>}
                </div>

                <div className="pms-form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' }}>
                    <label className="pms-form-label" style={{ margin: 0 }}>Included food items *</label>
                    <button
                      type="button"
                      className="pms-btn pms-btn-sm pms-btn-secondary"
                      onClick={() => setFoodPackageForm((previous) => ({ ...previous, foodItems: [...previous.foodItems, ''] }))}
                    >
                      <FaPlus /> Add item
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {foodPackageForm.foodItems.map((item, index) => (
                      <div key={index} style={{ display: 'flex', gap: '0.5rem' }}>
                        <input
                          type="text"
                          className="pms-input"
                          maxLength="160"
                          value={item}
                          placeholder={`Food item ${index + 1}`}
                          aria-label={`Food item ${index + 1}`}
                          onChange={(event) => setFoodPackageForm((previous) => ({
                            ...previous,
                            foodItems: previous.foodItems.map((foodItem, itemIndex) => itemIndex === index ? event.target.value : foodItem)
                          }))}
                        />
                        <button
                          type="button"
                          className="pms-btn pms-btn-sm pms-btn-danger"
                          onClick={() => setFoodPackageForm((previous) => ({
                            ...previous,
                            foodItems: previous.foodItems.filter((_, itemIndex) => itemIndex !== index)
                          }))}
                          aria-label={`Remove food item ${index + 1}`}
                        >
                          <FaTimes />
                        </button>
                      </div>
                    ))}
                  </div>
                  {foodPackageErrors.foodItems && <small role="alert" style={{ color: '#B91C1C' }}>{foodPackageErrors.foodItems}</small>}
                </div>

                {!editingFoodPackageId && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={foodPackageForm.isActive}
                      onChange={(event) => setFoodPackageForm((previous) => ({ ...previous, isActive: event.target.checked }))}
                    />
                    <span>Package is active</span>
                  </label>
                )}
              </div>

              <div className="pms-modal-footer">
                <button
                  type="button"
                  className="pms-btn pms-btn-secondary"
                  onClick={() => setShowFoodPackageModal(false)}
                  disabled={savingFoodPackage}
                >
                  Cancel
                </button>
                <button type="submit" className="pms-btn pms-btn-primary" disabled={savingFoodPackage}>
                  {savingFoodPackage ? 'Saving...' : editingFoodPackageId ? 'Update Package' : 'Create Package'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showVenueModal && (
        <div className="pms-modal-backdrop" role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '720px' }}>
            <div className="pms-modal-header">
              <h3>{editingVenueId ? 'Edit Event Venue / Hall' : 'Add New Event Venue / Hall'}</h3>
              <button type="button" className="pms-modal-close" onClick={() => setShowVenueModal(false)}>
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveVenue}>
              <div className="pms-modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
                <div className="pms-form-group">
                  <label className="pms-form-label">Venue Name *</label>
                  <input
                    type="text"
                    className="pms-input"
                    value={venueForm.name}
                    onChange={(e) => setVenueForm({ ...venueForm, name: e.target.value })}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Venue Type</label>
                    <select
                      className="pms-select"
                      value={venueForm.type}
                      onChange={(e) => setVenueForm({ ...venueForm, type: e.target.value })}
                    >
                      <option value="Indoor">Indoor Banquet Hall</option>
                      <option value="Outdoor">Outdoor Lawn / Terrace</option>
                      <option value="Hybrid">Hybrid Space</option>
                    </select>
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Floor Area (m²)</label>
                    <input
                      type="number"
                      className="pms-input"
                      value={venueForm.area}
                      onChange={(e) => setVenueForm({ ...venueForm, area: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Minimum Capacity</label>
                    <input
                      type="number"
                      className="pms-input"
                      min="1"
                      value={venueForm.min}
                      onChange={(e) => setVenueForm({ ...venueForm, min: e.target.value })}
                    />
                  </div>

                  <div className="pms-form-group">
                    <label className="pms-form-label">Maximum Capacity *</label>
                    <input
                      type="number"
                      className="pms-input"
                      min="1"
                      value={venueForm.max}
                      onChange={(e) => setVenueForm({ ...venueForm, max: e.target.value })}
                      required
                    />
                  </div>
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Location / Wing</label>
                  <input
                    type="text"
                    className="pms-input"
                    value={venueForm.location}
                    onChange={(e) => setVenueForm({ ...venueForm, location: e.target.value })}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Facilities (comma-separated)</label>
                  <input
                    type="text"
                    className="pms-input"
                    value={venueForm.facilitiesText}
                    onChange={(e) => setVenueForm({ ...venueForm, facilitiesText: e.target.value })}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Seating Styles (comma-separated)</label>
                  <input
                    type="text"
                    className="pms-input"
                    value={venueForm.seatingText}
                    onChange={(e) => setVenueForm({ ...venueForm, seatingText: e.target.value })}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Cover Image URL</label>
                  <input
                    type="url"
                    className="pms-input"
                    value={venueForm.image}
                    onChange={(e) => setVenueForm({ ...venueForm, image: e.target.value })}
                  />
                  {venueForm.image && (
                    <div style={{ marginTop: '0.5rem' }}>
                      <img 
                        src={venueForm.image} 
                        alt="Venue Preview" 
                        style={{ height: '70px', borderRadius: '4px', objectFit: 'cover' }} 
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    </div>
                  )}
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Gallery Image URLs (one per line)</label>
                  <textarea
                    className="pms-textarea"
                    rows="2"
                    placeholder="https://...&#10;https://..."
                    value={venueForm.galleryText}
                    onChange={(e) => setVenueForm({ ...venueForm, galleryText: e.target.value })}
                  />
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Venue Description</label>
                  <textarea
                    className="pms-textarea"
                    rows="3"
                    value={venueForm.description}
                    onChange={(e) => setVenueForm({ ...venueForm, description: e.target.value })}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.75rem' }}>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Base Venue Price</label>
                    <input type="number" min="0" step="0.01" className="pms-input" value={venueForm.basePrice} onChange={(e) => setVenueForm({ ...venueForm, basePrice: e.target.value })} />
                  </div>
                  <div className="pms-form-group">
                    <label className="pms-form-label">Currency</label>
                    <input type="text" maxLength="3" className="pms-input" value={venueForm.currency} onChange={(e) => setVenueForm({ ...venueForm, currency: e.target.value.toUpperCase() })} />
                  </div>
                </div>

                <div className="pms-form-group">
                  <label className="pms-form-label">Terms and Conditions</label>
                  <textarea className="pms-textarea" rows="2" value={venueForm.termsAndConditions} onChange={(e) => setVenueForm({ ...venueForm, termsAndConditions: e.target.value })} />
                </div>

                {/* Venue Packages Management */}
                <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '1rem', marginBottom: '1rem' }}>
                  <label className="pms-form-label" style={{ marginBottom: '0.5rem' }}>
                    Event Packages & Catering Options ({venueForm.packages?.length || 0})
                  </label>

                  {venueForm.packages && venueForm.packages.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.75rem' }}>
                      {venueForm.packages.map((pkg, idx) => (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#F8FAFC', padding: '0.5rem 0.75rem', borderRadius: '4px', fontSize: '0.85rem' }}>
                          <div>
                            <strong>{pkg.name}</strong> &bull; Rs. {Number(pkg.price).toLocaleString()}
                            <div style={{ fontSize: '0.75rem', color: '#64748B' }}>{pkg.includes || 'Standard banquet inclusions'}</div>
                          </div>
                          <div style={{ display: 'flex', gap: '0.35rem' }}>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm"
                              onClick={() => setVenueForm((previous) => ({
                                ...previous,
                                packages: previous.packages.map((item, itemIndex) => itemIndex === idx ? { ...item, isActive: item.isActive === false } : item)
                              }))}
                            >
                              {pkg.isActive === false ? 'Activate' : 'Deactivate'}
                            </button>
                            <button
                              type="button"
                              className="pms-btn pms-btn-sm pms-btn-danger"
                              onClick={() => handleRemoveVenuePackage(idx)}
                            >
                              <FaTrash size={10} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: '0.5rem', alignItems: 'flex-end', background: '#F1F5F9', padding: '0.75rem', borderRadius: '6px' }}>
                    <div>
                      <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Pkg Name</span>
                      <input
                        type="text"
                        className="pms-input"
                        placeholder="e.g. Royal Wedding"
                        value={newPackageInput.name}
                        onChange={(e) => setNewPackageInput({ ...newPackageInput, name: e.target.value })}
                      />
                    </div>
                    <div>
                      <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Price (LKR)</span>
                      <input
                        type="number"
                        min="0"
                        className="pms-input"
                        placeholder="Price"
                        value={newPackageInput.price}
                        onChange={(e) => setNewPackageInput({ ...newPackageInput, price: e.target.value })}
                      />
                    </div>
                    <div>
                      <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Inclusions</span>
                      <input
                        type="text"
                        className="pms-input"
                        placeholder="Inclusions summary"
                        value={newPackageInput.includes}
                        onChange={(e) => setNewPackageInput({ ...newPackageInput, includes: e.target.value })}
                      />
                    </div>
                    <button
                      type="button"
                      className="pms-btn pms-btn-sm pms-btn-primary"
                      onClick={handleAddVenuePackage}
                      style={{ height: '36px' }}
                    >
                      <FaPlus /> Add
                    </button>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '1rem', marginBottom: '1rem' }}>
                  <label className="pms-form-label" style={{ marginBottom: '0.5rem' }}>
                    Additional Services ({venueForm.additionalServices?.length || 0})
                  </label>
                  {(venueForm.additionalServices || []).map((service, index) => (
                    <div key={`${service.name}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#F8FAFC', padding: '0.5rem 0.75rem', borderRadius: '4px', marginBottom: '0.4rem', fontSize: '0.85rem' }}>
                      <div><strong>{service.name}</strong> &bull; {service.currency || 'LKR'} {Number(service.price || 0).toLocaleString()}</div>
                      <button type="button" className="pms-btn pms-btn-sm pms-btn-danger" onClick={() => handleRemoveAdditionalService(index)}><FaTrash size={10} /></button>
                    </div>
                  ))}
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: '0.5rem', alignItems: 'flex-end', background: '#F1F5F9', padding: '0.75rem', borderRadius: '6px' }}>
                    <div><span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Service Name</span><input type="text" className="pms-input" placeholder="e.g. Photography" value={newAdditionalServiceInput.name} onChange={(e) => setNewAdditionalServiceInput({ ...newAdditionalServiceInput, name: e.target.value })} /></div>
                    <div><span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Price</span><input type="number" min="0" className="pms-input" value={newAdditionalServiceInput.price} onChange={(e) => setNewAdditionalServiceInput({ ...newAdditionalServiceInput, price: e.target.value })} /></div>
                    <div><span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Currency</span><input type="text" maxLength="3" className="pms-input" value={newAdditionalServiceInput.currency} onChange={(e) => setNewAdditionalServiceInput({ ...newAdditionalServiceInput, currency: e.target.value.toUpperCase() })} /></div>
                    <button type="button" className="pms-btn pms-btn-sm pms-btn-primary" onClick={handleAddAdditionalService} style={{ height: '36px' }}><FaPlus /> Add</button>
                  </div>
                </div>

                <div style={{ marginTop: '0.5rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={venueForm.isActive}
                      onChange={(e) => setVenueForm({ ...venueForm, isActive: e.target.checked })}
                    />
                    <span>Venue is Active (accepts new bookings)</span>
                  </label>
                </div>
              </div>

              <div className="pms-modal-footer">
                <button type="button" className="pms-btn pms-btn-secondary" onClick={() => setShowVenueModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="pms-btn pms-btn-primary" disabled={savingVenue}>
                  {savingVenue ? 'Saving Venue...' : (editingVenueId ? 'Update Venue' : 'Create Venue')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 8: VIEW VENUE DETAILS MODAL (WITH UPCOMING BOOKINGS) */}
      {/* ===================================================================== */}
      {selectedVenueDetailsModal && (
        <div className="pms-modal-backdrop" role="dialog" aria-modal="true">
          <div className="pms-modal-dialog" style={{ maxWidth: '680px' }}>
            <div className="pms-modal-header">
              <div>
                <h3 style={{ margin: 0 }}>{selectedVenueDetailsModal.name}</h3>
                <small style={{ color: '#64748B' }}>
                  {selectedVenueDetailsModal.type} Hall &bull; {selectedVenueDetailsModal.location}
                </small>
              </div>
              <button
                type="button"
                className="pms-modal-close"
                onClick={() => setSelectedVenueDetailsModal(null)}
              >
                &times;
              </button>
            </div>

            <div className="pms-modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              {selectedVenueDetailsModal.image && (
                <img 
                  src={selectedVenueDetailsModal.image} 
                  alt={selectedVenueDetailsModal.name}
                  style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '8px', marginBottom: '1rem' }}
                />
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', background: '#F8FAFC', padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
                <div><strong>Status:</strong> {selectedVenueDetailsModal.isActive ? <span className="pms-pill pms-pill-success">Active</span> : <span className="pms-pill pms-pill-danger">Inactive</span>}</div>
                <div><strong>Area:</strong> {selectedVenueDetailsModal.area} m²</div>
                <div><strong>Capacity:</strong> {selectedVenueDetailsModal.min}–{selectedVenueDetailsModal.max} guests</div>
                <div><strong>Type:</strong> {selectedVenueDetailsModal.type}</div>
                <div><strong>Base price:</strong> {selectedVenueDetailsModal.currency || 'LKR'} {Number(selectedVenueDetailsModal.basePrice || 0).toLocaleString()}</div>
              </div>

              {selectedVenueDetailsModal.description && (
                <div style={{ marginBottom: '1rem' }}>
                  <strong>Description:</strong>
                  <p style={{ margin: '0.25rem 0 0', color: '#475569' }}>{selectedVenueDetailsModal.description}</p>
                </div>
              )}

              {!!selectedVenueDetailsModal.packages?.length && <div style={{ marginBottom: '1rem' }}><strong>Packages:</strong>{selectedVenueDetailsModal.packages.map((item, index) => <div key={`${item.name}-${index}`} style={{ marginTop: 4 }}>{item.name} · {item.currency || selectedVenueDetailsModal.currency} {Number(item.price || 0).toLocaleString()} {item.isActive === false ? '(Inactive)' : ''}</div>)}</div>}
              {!!selectedVenueDetailsModal.additionalServices?.length && <div style={{ marginBottom: '1rem' }}><strong>Additional services:</strong>{selectedVenueDetailsModal.additionalServices.map((item, index) => <div key={`${item.name}-${index}`} style={{ marginTop: 4 }}>{item.name} · {item.currency || selectedVenueDetailsModal.currency} {Number(item.price || 0).toLocaleString()} {item.isActive === false ? '(Inactive)' : ''}</div>)}</div>}

              {selectedVenueDetailsModal.facilities && selectedVenueDetailsModal.facilities.length > 0 && (
                <div style={{ marginBottom: '1rem' }}>
                  <strong>Facilities:</strong>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                    {selectedVenueDetailsModal.facilities.map((fac, i) => (
                      <span key={i} className="pms-pill pms-pill-secondary">{fac}</span>
                    ))}
                  </div>
                </div>
              )}

              {selectedVenueDetailsModal.seating && selectedVenueDetailsModal.seating.length > 0 && (
                <div style={{ marginBottom: '1rem' }}>
                  <strong>Seating Arrangements:</strong>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                    {selectedVenueDetailsModal.seating.map((seat, i) => (
                      <span key={i} className="pms-pill pms-pill-secondary">{seat}</span>
                    ))}
                  </div>
                </div>
              )}

              {/* Upcoming Confirmed Bookings for this Venue */}
              {(() => {
                const upcomingVenueBookings = bookings.filter(b => 
                  (b.venue?._id === selectedVenueDetailsModal._id || b.venue === selectedVenueDetailsModal._id || b.venueName === selectedVenueDetailsModal.name) &&
                  b.status === 'CONFIRMED'
                );

                return (
                  <div style={{ marginBottom: '1rem' }}>
                    <strong>Upcoming Confirmed Bookings ({upcomingVenueBookings.length}):</strong>
                    {upcomingVenueBookings.length === 0 ? (
                      <div style={{ fontSize: '0.85rem', color: '#64748B', background: '#F8FAFC', padding: '0.75rem', borderRadius: '4px', marginTop: '0.35rem' }}>
                        No upcoming confirmed bookings for this venue.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.35rem' }}>
                        {upcomingVenueBookings.slice(0, 5).map(b => (
                          <div key={b._id} style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', padding: '0.5rem 0.75rem', borderRadius: '4px', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                              <strong style={{ color: 'var(--evt-brass)' }}>{b.confirmationNumber}</strong> &bull; {b.customerName}
                              <div style={{ fontSize: '0.75rem', color: '#64748B' }}>{b.date} ({b.startTime}–{b.endTime}) &bull; {b.guestCount} guests</div>
                            </div>
                            <span className="pms-pill pms-pill-success"><FaCheck size={10} /> Confirmed</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {selectedVenueDetailsModal.packages && selectedVenueDetailsModal.packages.length > 0 && (
                <div style={{ marginBottom: '1rem' }}>
                  <strong>Packages:</strong>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.35rem' }}>
                    {selectedVenueDetailsModal.packages.map((pkg, i) => (
                      <div key={i} style={{ background: '#F8FAFC', padding: '0.5rem 0.75rem', borderRadius: '4px', fontSize: '0.85rem' }}>
                        <strong>{pkg.name}</strong> &bull; Rs. {Number(pkg.price).toLocaleString()}
                        {pkg.includes && <div style={{ fontSize: '0.75rem', color: '#64748B' }}>{pkg.includes}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pms-modal-footer">
              <button
                type="button"
                className="pms-btn pms-btn-secondary"
                onClick={() => setSelectedVenueDetailsModal(null)}
              >
                Close
              </button>
              {canManage && (
                <button
                  type="button"
                  className="pms-btn pms-btn-primary"
                  onClick={() => {
                    const v = selectedVenueDetailsModal;
                    setSelectedVenueDetailsModal(null);
                    handleOpenEditVenue(v);
                  }}
                >
                  <FaEdit /> Edit Venue
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminEvents;
