// frontend/src/pages/Guests.js
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  FaPlus, 
  FaEye, 
  FaEdit, 
  FaTrash, 
  FaSearch, 
  FaUser, 
  FaUserCheck, 
  FaUserTimes, 
  FaCalendarAlt, 
  FaChevronLeft, 
  FaChevronRight, 
  FaToggleOn, 
  FaToggleOff,
  FaShieldAlt
} from 'react-icons/fa';
import { guestAPI } from '../services/api';
import { toast } from 'react-toastify';
import { format } from 'date-fns';
import StatusBadge from '../components/ui/StatusBadge';
import EmptyState from '../components/ui/EmptyState';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import './Guests.css';

const getGuestDisplayId = (guest) => (
  guest.nationalIdNumber?.startsWith('GST-')
    ? guest.nationalIdNumber
    : `GST-${(guest._id || '').slice(-6).toUpperCase()}`
);

const Guests = () => {
  const navigate = useNavigate();
  const [guests, setGuests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  
  // Search & Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All'); // All, Active, Inactive, Suspended
  const [typeFilter, setTypeFilter] = useState('All');     // All, Regular, VIP, Corporate, Group
  const [accountFilter, setAccountFilter] = useState('All'); // All, Registered, WalkIn
  const [reservationStatusFilter, setReservationStatusFilter] = useState('All');
  
  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [togglingId, setTogglingId] = useState(null);

  useEffect(() => {
    fetchGuests();
  }, []);

  const fetchGuests = async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const response = await guestAPI.getGuests();
      const data = Array.isArray(response.data) ? response.data : (response.data?.guests || []);
      setGuests(data);
    } catch (error) {
      const msg = error.response?.data?.error || error.message || 'Failed to load guest directory';
      setFetchError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id, name, bookingCount) => {
    if (bookingCount > 0) {
      toast.error(`Cannot delete ${name}: this guest has ${bookingCount} existing hotel booking(s). Please deactivate their account instead.`);
      return;
    }

    if (!window.confirm(`Are you sure you want to permanently delete the profile for ${name}?`)) return;

    try {
      await guestAPI.deleteGuest(id);
      toast.success('Guest profile removed successfully');
      fetchGuests();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to delete guest');
    }
  };

  const handleToggleStatus = async (guest) => {
    const newStatus = (guest.status === 'Active' || !guest.status) ? 'Inactive' : 'Active';
    const actionLabel = newStatus === 'Active' ? 'activate' : 'deactivate';

    if (!window.confirm(`Are you sure you want to ${actionLabel} ${guest.firstName} ${guest.lastName}'s account?`)) {
      return;
    }

    try {
      setTogglingId(guest._id);
      await guestAPI.updateGuestStatus(guest._id, newStatus);
      toast.success(`Guest account has been marked as ${newStatus}`);
      setGuests(prev => prev.map(g => g._id === guest._id ? { ...g, status: newStatus } : g));
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to update account status');
    } finally {
      setTogglingId(null);
    }
  };

  // Filter logic
  const filteredGuests = useMemo(() => {
    return guests.filter(guest => {
      // 1. Text Search
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase().trim();
        const fullName = `${guest.firstName || ''} ${guest.lastName || ''}`.toLowerCase();
        const email = (guest.email || '').toLowerCase();
        const phone = (guest.phone || '').toLowerCase();
        const nationalId = (guest.nationalIdNumber || '').toLowerCase();
        const idStr = (guest._id || '').toLowerCase();
        const displayId = getGuestDisplayId(guest).toLowerCase();

        const matches = 
          fullName.includes(term) ||
          email.includes(term) ||
          phone.includes(term) ||
          nationalId.includes(term) ||
          idStr.includes(term) ||
          displayId.includes(term);

        if (!matches) return false;
      }

      // 2. Status Filter
      if (statusFilter !== 'All') {
        const currentStatus = guest.status || 'Active';
        if (currentStatus !== statusFilter) return false;
      }

      // 3. Guest Type Filter
      if (typeFilter !== 'All') {
        if ((guest.guestType || 'Regular') !== typeFilter) return false;
      }

      // 4. Account Type Filter
      if (accountFilter === 'Registered') {
        if (!guest.hasAccount && !guest.user) return false;
      } else if (accountFilter === 'WalkIn') {
        if (guest.hasAccount || guest.user) return false;
      }

      if (reservationStatusFilter !== 'All' && guest.latestBookingStatus !== reservationStatusFilter) {
        return false;
      }

      return true;
    });
  }, [guests, searchTerm, statusFilter, typeFilter, accountFilter, reservationStatusFilter]);

  // Pagination calculations
  const totalItems = filteredGuests.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const paginatedGuests = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredGuests.slice(start, start + pageSize);
  }, [filteredGuests, currentPage, pageSize]);

  // Reset to page 1 on search or filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, typeFilter, accountFilter, reservationStatusFilter, pageSize]);

  const hasActiveFilters = Boolean(
    searchTerm || statusFilter !== 'All' || typeFilter !== 'All' ||
    accountFilter !== 'All' || reservationStatusFilter !== 'All'
  );
  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('All');
    setTypeFilter('All');
    setAccountFilter('All');
    setReservationStatusFilter('All');
  };
  const currentlyStayingCount = guests.filter((guest) => guest.latestBookingStatus === 'Checked-In').length;
  const upcomingGuestsCount = guests.filter((guest) => (
    guest.latestBookingStatus === 'Confirmed' &&
    guest.latestBookingDate &&
    new Date(guest.latestBookingDate) > new Date()
  )).length;
  const checkedOutGuestsCount = guests.filter((guest) => guest.latestBookingStatus === 'Checked-Out').length;

  return (
    <main className="guests-page">
      <div className="content-wrapper guests-content-wrapper">
        <header className="guest-directory-header">
          <div className="guest-directory-heading">
            <span className="guest-directory-icon"><FaUser aria-hidden="true" /></span>
            <div>
              <span className="guest-directory-eyebrow">OPERATIONS / GUESTS</span>
              <h1>Guests</h1>
              <p>Manage and view all hotel guests in one place.</p>
            </div>
          </div>
          <button type="button" onClick={() => navigate('/guests/new')} className="guest-add-button">
            <FaPlus aria-hidden="true" /> Add New Guest
          </button>
        </header>

        <section className="guest-overview-grid" aria-label="Guest overview">
          <article className="guest-overview-card guest-overview-card--total">
            <span className="guest-overview-icon"><FaUser aria-hidden="true" /></span>
            <div className="guest-overview-copy">
              <span>Total guests</span>
              <strong>{guests.length}</strong>
            </div>
          </article>
          <article className="guest-overview-card guest-overview-card--staying">
            <span className="guest-overview-icon"><FaUserCheck aria-hidden="true" /></span>
            <div className="guest-overview-copy">
              <span>Currently staying</span>
              <strong>{currentlyStayingCount}</strong>
            </div>
          </article>
          <article className="guest-overview-card guest-overview-card--upcoming">
            <span className="guest-overview-icon"><FaCalendarAlt aria-hidden="true" /></span>
            <div className="guest-overview-copy">
              <span>Upcoming guests</span>
              <strong>{upcomingGuestsCount}</strong>
            </div>
          </article>
          <article className="guest-overview-card guest-overview-card--checkedout">
            <span className="guest-overview-icon"><FaUserTimes aria-hidden="true" /></span>
            <div className="guest-overview-copy">
              <span>Checked out</span>
              <strong>{checkedOutGuestsCount}</strong>
            </div>
          </article>
        </section>

        {/* Search & Filter Bar */}
        <section className="card guest-filter-card" aria-label="Search and filter guests">
          <div className="guest-filter-heading">
            <div>
              <h2>Guest directory</h2>
              <p>Search profiles and narrow results by account or stay status.</p>
            </div>
            <span className="guest-result-count" aria-live="polite">
              {filteredGuests.length} {filteredGuests.length === 1 ? 'guest' : 'guests'}
            </span>
          </div>
          <div className="guest-filter-toolbar">
            <div className="guest-filter-primary">
              <div className="search-box guest-search-box">
                <FaSearch />
                <input
                  type="text"
                  placeholder="Search name, email, phone or guest ID"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  aria-label="Search guests"
                />
              </div>

              {/* Status Filter */}
              <label className="guest-filter-control">
                <span>Guest status</span>
                <select
                  className="form-control"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by lifecycle status"
                >
                  <option value="All">All Statuses</option>
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                  <option value="Suspended">Suspended</option>
                </select>
              </label>

              {/* Guest Type Filter */}
              <label className="guest-filter-control">
                <span>Guest tier</span>
                <select
                  className="form-control"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  aria-label="Filter by guest tier"
                >
                  <option value="All">All Tiers</option>
                  <option value="Regular">Regular</option>
                  <option value="VIP">VIP</option>
                  <option value="Corporate">Corporate</option>
                  <option value="Group">Group</option>
                </select>
              </label>

              {/* Account Type Filter */}
              <label className="guest-filter-control">
                <span>Account type</span>
                <select
                  className="form-control"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                  aria-label="Filter by account type"
                >
                  <option value="All">All Accounts</option>
                  <option value="Registered">Registered Portal Users</option>
                  <option value="WalkIn">Walk-in Guests</option>
                </select>
              </label>

              <label className="guest-filter-control">
                <span>Reservation status</span>
                <select
                  className="form-control"
                  value={reservationStatusFilter}
                  onChange={(e) => setReservationStatusFilter(e.target.value)}
                  aria-label="Filter by latest reservation status"
                >
                  <option value="All">All reservation statuses</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="Checked-In">Checked in</option>
                  <option value="Checked-Out">Checked out</option>
                  <option value="Cancelled">Cancelled</option>
                  <option value="No-Show">No show</option>
                </select>
              </label>
            </div>

            <div className="guest-filter-footer">
              {hasActiveFilters && (
                <button type="button" className="guest-clear-filters" onClick={clearFilters}>
                  Clear filters
                </button>
              )}
              <label className="guest-page-size">
                <span>Rows per page</span>
                <select
                  className="form-control"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  aria-label="Rows per page"
                >
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </label>
            </div>
          </div>
        </section>

        {/* Content Area */}
        {loading ? (
          <TableSkeleton rows={8} cols={8} />
        ) : fetchError ? (
          <div className="card" style={{ padding: '2.5rem', textAlign: 'center', borderColor: 'var(--color-danger, #ef4444)' }}>
            <div style={{ color: 'var(--color-danger, #ef4444)', fontSize: '1.25rem', fontWeight: 600, marginBottom: '0.5rem' }}>
              Failed to Load Guest Directory
            </div>
            <p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem' }}>
              {fetchError}
            </p>
            <button onClick={fetchGuests} className="btn btn-primary">
              Retry Loading Guests
            </button>
          </div>
        ) : filteredGuests.length === 0 ? (
          <EmptyState
            icon={FaUser}
            title="No guests found"
            message={hasActiveFilters
              ? "No guests match your active search or filter criteria." 
              : "No guest accounts have been registered or created yet."}
            action={
              hasActiveFilters ? (
                <button type="button" onClick={clearFilters} className="btn btn-outline">
                  Clear Filters
                </button>
              ) : (
                <button onClick={() => navigate('/guests/new')} className="btn btn-primary">
                  <FaPlus /> Add First Guest
                </button>
              )
            }
          />
        ) : (
          <div className="card guest-results-card">
            <div className="guest-results-heading">
              <div>
                <h2>Guest profiles</h2>
                <p>Guest identities, account access and recent stay activity.</p>
              </div>
            </div>
            <div className="table-container guest-table-scroll">
              <table className="table guest-directory-table">
                <thead>
                  <tr>
                    <th>Guest ID</th>
                    <th>Full Name & Identity</th>
                    <th>Contact Info</th>
                    <th>Guest status / account</th>
                    <th>Tier / Type</th>
                    <th>Reservations</th>
                    <th>Latest Booking</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedGuests.map((guest) => {
                    const guestIdDisplay = getGuestDisplayId(guest);
                    const isRegistered = guest.hasAccount || !!guest.user;
                    const guestStatus = guest.status || 'Active';
                    const isActive = guestStatus === 'Active';
                    const guestStatusClass = guestStatus === 'Active'
                      ? 'active'
                      : guestStatus === 'Suspended' ? 'suspended' : 'inactive';

                    return (
                      <tr key={guest._id} className={`guest-table-row${isActive ? '' : ' guest-is-inactive'}`}>
                        {/* Guest ID */}
                        <td data-label="Guest ID">
                          <span className="guest-id-chip">
                            {guestIdDisplay}
                          </span>
                        </td>

                        {/* Name & Identity */}
                        <td data-label="Guest">
                          <div className="guest-identity-cell">
                            <button
                              type="button"
                              className="guest-name-link"
                              onClick={() => navigate(`/guests/${guest._id}`)}
                            >
                              {guest.firstName} {guest.lastName}
                            </button>
                          </div>
                          <div className="table-cell-sub guest-identity-meta">
                            <span>{guest.nationality || 'Resident'}</span>
                            {guest.company && (
                              <>
                                <span>•</span>
                                <span>{guest.company}</span>
                              </>
                            )}
                          </div>
                        </td>

                        {/* Contact */}
                        <td data-label="Contact">
                          <div className="guest-contact-phone">{guest.phone || 'No phone'}</div>
                          {guest.email && (
                            <div className="table-cell-sub guest-contact-email">
                              {guest.email}
                            </div>
                          )}
                        </td>

                        {/* Account Status */}
                        <td data-label="Guest status / account">
                          <span className={`guest-status-pill guest-status-pill--${guestStatusClass}`}>
                            {isActive ? <FaUserCheck /> : <FaUserTimes />}
                            {guestStatus}
                          </span>
                          <span className="guest-account-type">
                            {isRegistered ? 'Registered portal account' : 'Walk-in profile'}
                          </span>
                        </td>

                        {/* Tier */}
                        <td data-label="Guest tier">
                          <StatusBadge status={guest.guestType || 'Regular'} className="guest-tier-badge" />
                          {guest.blacklisted && (
                            <span className="guest-status-pill guest-status-pill--blacklisted">
                              <FaShieldAlt style={{ marginRight: '2px' }} /> Blacklisted
                            </span>
                          )}
                        </td>

                        {/* Bookings / Stays */}
                        <td data-label="Reservations">
                          <div className="guest-booking-count">
                            {guest.bookingCount || guest.totalStays || 0} booking(s)
                          </div>
                          <div className="table-cell-sub guest-total-spent">
                            LKR {(guest.totalSpent || 0).toLocaleString()} total
                          </div>
                        </td>

                        {/* Latest Booking */}
                        <td data-label="Latest booking">
                          {guest.latestBookingDate ? (
                            <div className="guest-latest-booking">
                              <div className="guest-latest-date">
                                <FaCalendarAlt />
                                {format(new Date(guest.latestBookingDate), 'MMM dd, yyyy')}
                              </div>
                              {guest.latestBookingStatus && (
                                <span className={`guest-reservation-status guest-reservation-status--${guest.latestBookingStatus.toLowerCase().replace(/[^a-z]+/g, '-')}`}>
                                  {guest.latestBookingStatus}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="guest-no-stays">
                              No stays recorded
                            </span>
                          )}
                        </td>

                        {/* Actions */}
                        <td data-label="Actions">
                          <div className="table-actions guest-row-actions">
                            <button
                              onClick={() => navigate(`/guests/${guest._id}`)}
                              className="guest-row-action guest-row-action--view"
                              title="View Complete Guest Dossier"
                              aria-label={`View dossier for ${guest.firstName}`}
                            >
                              <FaEye />
                            </button>
                            <button
                              onClick={() => navigate(`/guests/${guest._id}/edit`)}
                              className="guest-row-action"
                              title="Edit Guest Profile"
                              aria-label={`Edit ${guest.firstName}`}
                            >
                              <FaEdit />
                            </button>
                            <button
                              onClick={() => handleToggleStatus(guest)}
                              disabled={togglingId === guest._id}
                              className="guest-row-action"
                              title={isActive ? "Deactivate Account" : "Activate Account"}
                              aria-label={isActive ? "Deactivate guest account" : "Activate guest account"}
                            >
                              {isActive ? <FaToggleOn size={16} /> : <FaToggleOff size={16} />}
                            </button>
                            <button
                              onClick={() => handleDelete(guest._id, `${guest.firstName} ${guest.lastName}`, guest.bookingCount || 0)}
                              className="guest-row-action guest-row-action--delete"
                              title="Delete Guest"
                              aria-label={`Delete ${guest.firstName}`}
                            >
                              <FaTrash />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="guest-pagination">
              <div className="guest-pagination-summary">
                Showing <strong>{Math.min(totalItems, (currentPage - 1) * pageSize + 1)}</strong> to{' '}
                <strong>{Math.min(totalItems, currentPage * pageSize)}</strong> of{' '}
                <strong>{totalItems}</strong> guests
              </div>
              <div className="guest-pagination-controls">
                <button
                  className="btn btn-outline btn-sm"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                  aria-label="Previous page"
                >
                  <FaChevronLeft /> Previous
                </button>
                <span className="guest-pagination-page">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  className="btn btn-outline btn-sm"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                  aria-label="Next page"
                >
                  Next <FaChevronRight />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};

export default Guests;