// frontend/src/pages/ExpenseForm.js
import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FaArrowLeft, FaCreditCard, FaReceipt, FaUser } from 'react-icons/fa';
import DatePicker from 'react-datepicker';
import { guestExpenseAPI, reservationAPI } from '../services/api';
import { toast } from 'react-toastify';

const formatLkr = (value) => `LKR ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ExpenseForm = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = !!id;

  const [formData, setFormData] = useState({
    reservationId: '',
    guestId: '',
    expenseDate: new Date(),
    category: 'Room Service',
    description: '',
    quantity: 1,
    unitPrice: 0,
    taxPercentage: 0,
    paymentStatus: 'Pending',
    notes: ''
  });

  const [loading, setLoading] = useState(false);
  const [loadingExpense, setLoadingExpense] = useState(isEdit);
  const [reservations, setReservations] = useState([]);
  const [selectedReservation, setSelectedReservation] = useState(null);
  const [loadingReservations, setLoadingReservations] = useState(true);
  const [reservationError, setReservationError] = useState('');

  useEffect(() => {
    fetchActiveReservations();
    if (isEdit) {
      fetchExpense();
    }
  }, [id]);

  const fetchActiveReservations = async () => {
    setLoadingReservations(true);
    setReservationError('');
    try {
      const response = await reservationAPI.getReservationsByStatus('Checked-In');
      setReservations(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      const message = error.response?.data?.error || 'Failed to load active reservations';
      setReservationError(message);
      toast.error(message);
    } finally {
      setLoadingReservations(false);
    }
  };

  const fetchExpense = async () => {
    try {
      const response = await guestExpenseAPI.getExpense(id);
      const data = response.data;
      const reservation = data.reservation || {};
      setFormData({
        ...data,
        reservationId: reservation._id || data.reservation || '',
        guestId: data.guest?._id || data.guest || reservation.guest?._id || reservation.guest || '',
        expenseDate: new Date(data.expenseDate)
      });
      setSelectedReservation({ ...reservation, guest: data.guest || reservation.guest });
    } catch (error) {
      toast.error('Failed to load expense');
      navigate('/expenses');
    } finally {
      setLoadingExpense(false);
    }
  };

  const handleReservationChange = (e) => {
    const resId = e.target.value;
    const reservation = reservations.find(r => r._id === resId);
    setSelectedReservation(reservation);
    setFormData(prev => ({
      ...prev,
      reservationId: resId,
      guestId: reservation?.guest?._id || reservation?.guest || ''
    }));
  };

  const handleChange = (e) => {
    const { name, value, type } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: type === 'number' ? (parseFloat(value) || 0) : value
    }));
  };

  const calculateTotals = () => {
    const quantity = Number(formData.quantity) || 0;
    const unitPrice = Number(formData.unitPrice) || 0;
    const taxPercentage = Number(formData.taxPercentage) || 0;
    const amount = quantity * unitPrice;
    const taxAmount = (amount * taxPercentage) / 100;
    const totalAmount = amount + taxAmount;
    return { amount, taxAmount, totalAmount };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!formData.reservationId) {
      toast.error('Please select a reservation');
      return;
    }
    if (!selectedReservation && !isEdit) {
      toast.error('Select an active checked-in reservation first.');
      return;
    }
    if (!formData.description.trim() || Number(formData.quantity) < 1 || !Number.isFinite(Number(formData.quantity)) ||
      Number(formData.unitPrice) <= 0 || !Number.isFinite(Number(formData.unitPrice)) ||
      Number(formData.taxPercentage) < 0 || Number(formData.taxPercentage) > 100 || !Number.isFinite(Number(formData.taxPercentage))) {
      toast.error('Enter a description, a quantity of at least one, a positive unit price, and tax from 0 to 100%.');
      return;
    }
    if (!(formData.expenseDate instanceof Date) || Number.isNaN(formData.expenseDate.getTime())) {
      toast.error('Choose a valid expense date.');
      return;
    }

    setLoading(true);

    try {
      const dataToSend = {
        reservationId: formData.reservationId,
        guestId: formData.guestId,
        expenseDate: formData.expenseDate.toISOString(),
        category: formData.category,
        description: formData.description.trim(),
        quantity: Number(formData.quantity),
        unitPrice: Number(formData.unitPrice),
        taxPercentage: Number(formData.taxPercentage),
        paymentStatus: formData.paymentStatus,
        notes: formData.notes
      };

      if (isEdit) {
        await guestExpenseAPI.updateExpense(id, dataToSend);
        toast.success('Expense updated successfully');
      } else {
        await guestExpenseAPI.createExpense(dataToSend);
        toast.success('Expense added successfully');
      }
      navigate('/expenses');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Operation failed');
    } finally {
      setLoading(false);
    }
  };

  const { amount, taxAmount, totalAmount } = calculateTotals();

  if (loadingExpense) {
    return <div className="content-wrapper guest-expense-form-page"><div className="card" role="status" aria-live="polite">Loading expense details…</div></div>;
  }

  return (
    <div className="guest-expense-form-page">
      <header className="guest-expense-form-header">
        <div className="guest-expense-form-heading">
          <button type="button" className="guest-expense-back-link" onClick={() => navigate('/expenses')}><FaArrowLeft aria-hidden="true" /> Back to Guest Expenses</button>
          <div className="guest-expense-form-title-row"><span><FaReceipt aria-hidden="true" /></span><div><h1>{isEdit ? 'Edit Guest Expense' : 'Add Guest Expense'}</h1><p>Record additional charges for an active guest stay.</p></div></div>
        </div>
      </header>

      <div className="content-wrapper guest-expense-form-content">
        <div className="card guest-expense-form-card">
          <form onSubmit={handleSubmit}>
            <div className="guest-expense-form-section-heading"><span><FaUser aria-hidden="true" /></span><div><h2>Guest &amp; Reservation</h2><p>Select the checked-in stay to attach this charge to.</p></div></div>

            {!isEdit && (
              <div className="form-group">
                <label className="form-label required">Select Checked-In Reservation</label>
                <select
                  className="form-control"
                  value={formData.reservationId}
                  onChange={handleReservationChange}
                  disabled={loadingReservations}
                  required
                >
                  <option value="">-- Select Reservation --</option>
                  {reservations.map(res => (
                    <option key={res._id} value={res._id}>
                      {res.reservationNumber} - {res.guest?.firstName} {res.guest?.lastName} - Room {res.room?.roomNumber}
                    </option>
                  ))}
                </select>
                {loadingReservations && <div className="form-help" role="status">Loading checked-in stays…</div>}
                {!loadingReservations && reservationError && <div className="form-help" role="alert" style={{ color: 'var(--color-danger, #b91c1c)' }}>{reservationError} <button type="button" className="btn btn-ghost btn-sm" onClick={fetchActiveReservations}>Retry</button></div>}
                {!loadingReservations && !reservationError && reservations.length === 0 && <div className="form-help" style={{ color: '#8a6425' }}>No checked-in stays are available. Check a guest in before recording a new expense.</div>}
              </div>
            )}

            {selectedReservation && (
              <div className="guest-expense-reservation-summary">
                <div>
                  <div>
                    <strong>Guest:</strong> {selectedReservation.guest?.firstName} {selectedReservation.guest?.lastName}
                  </div>
                  <div>
                    <strong>Room:</strong> {selectedReservation.room?.roomNumber}
                  </div>
                  <div>
                    <strong>Reservation:</strong> {selectedReservation.reservationNumber}
                  </div>
                </div>
              </div>
            )}

            <div className="guest-expense-form-section-heading"><span><FaReceipt aria-hidden="true" /></span><div><h2>Expense Details</h2><p>Describe the charge and enter the quantity and price.</p></div></div>
            <div className="form-grid guest-expense-form-grid">
              <div className="form-group">
                <label className="form-label required">Expense Date</label>
                <DatePicker
                  selected={formData.expenseDate}
                  onChange={(date) => setFormData({ ...formData, expenseDate: date })}
                  className="form-control"
                  dateFormat="MMM dd, yyyy"
                  maxDate={new Date()}
                  placeholderText="Select expense date"
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label required">Category</label>
                <select
                  name="category"
                  className="form-control"
                  value={formData.category}
                  onChange={handleChange}
                  required
                >
                  <option value="Room Service">Room Service</option>
                  <option value="Restaurant">Restaurant</option>
                  <option value="Bar">Bar</option>
                  <option value="Laundry">Laundry</option>
                  <option value="Spa">Spa</option>
                  <option value="Gym">Gym</option>
                  <option value="Minibar">Minibar</option>
                  <option value="Telephone">Telephone</option>
                  <option value="Internet">Internet</option>
                  <option value="Parking">Parking</option>
                  <option value="Transportation">Transportation</option>
                  <option value="Extra Bed">Extra Bed</option>
                  <option value="Late Checkout">Late Checkout</option>
                  <option value="Early Checkin">Early Checkin</option>
                  <option value="Damage Charges">Damage Charges</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div className="form-group full-width">
                <label className="form-label required">Description</label>
                <input
                  type="text"
                  name="description"
                  className="form-control"
                  value={formData.description}
                  onChange={handleChange}
                  required
                  placeholder="e.g., Club Sandwich, Spa Treatment"
                />
              </div>

              <div className="form-group">
                <label className="form-label required">Quantity</label>
                <input
                  type="number"
                  name="quantity"
                  className="form-control"
                  value={formData.quantity}
                  onChange={handleChange}
                  min="1"
                  step="1"
                  required
                />
              </div>

              <div className="form-group">
                  <label className="form-label required">Unit Price (LKR)</label>
                <input
                  type="number"
                  name="unitPrice"
                  className="form-control"
                  value={formData.unitPrice}
                  onChange={handleChange}
                  min="0.01"
                  step="0.01"
                  placeholder="0.00"
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Tax (%)</label>
                <input
                  type="number"
                  name="taxPercentage"
                  className="form-control"
                  value={formData.taxPercentage}
                  onChange={handleChange}
                  min="0"
                  max="100"
                  step="0.1"
                />
              </div>

            </div>

            <div className="guest-expense-form-section-heading guest-expense-billing-heading"><span><FaCreditCard aria-hidden="true" /></span><div><h2>Billing Information</h2><p>Choose the current payment status and add any notes.</p></div></div>
            <div className="form-grid guest-expense-form-grid">
              <div className="form-group">
                <label className="form-label">Payment Status</label>
                <select name="paymentStatus" className="form-control" value={formData.paymentStatus} onChange={handleChange}>
                  <option value="Pending">Pending</option><option value="Paid">Paid</option><option value="Added to Bill">Added to Bill</option>
                </select>
              </div>
              <div className="form-group full-width">
                <label className="form-label">Notes</label>
                <textarea name="notes" className="form-control" value={formData.notes} onChange={handleChange} rows="3" placeholder="Any additional notes" />
              </div>
            </div>

            {/* Calculation Summary */}
            <div className="guest-expense-calculation">
              <h2>Charge Summary</h2>
              <div className="guest-expense-calculation-row">
                  <span>Quantity × Unit Price</span>
                  <span>{formData.quantity} × {formatLkr(formData.unitPrice)} = <strong>{formatLkr(amount)}</strong></span>
              </div>
              <div className="guest-expense-calculation-row">
                  <span>Tax ({formData.taxPercentage}%):</span>
                  <strong>{formatLkr(taxAmount)}</strong>
              </div>
              <div className="guest-expense-calculation-row guest-expense-calculation-total">
                  <span><strong>Total Amount:</strong></span>
                  <strong>{formatLkr(totalAmount)}</strong>
              </div>
            </div>

            <div className="guest-expense-form-actions">
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? 'Saving...' : (isEdit ? 'Update Expense' : 'Add Expense')}
              </button>
              <button type="button" onClick={() => navigate('/expenses')} className="btn btn-secondary">
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default ExpenseForm;
