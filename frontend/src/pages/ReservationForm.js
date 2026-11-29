// frontend/src/pages/ReservationForm.js
import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import DatePicker from 'react-datepicker';
import { FaArrowLeft, FaBed, FaCalendarAlt, FaClipboardList, FaSearch, FaUser } from 'react-icons/fa';
import { reservationAPI, guestAPI, roomAPI, travelAgentAPI } from '../services/api';
import { toast } from 'react-toastify';

const ReservationForm = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = !!id;

  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadingReservation, setLoadingReservation] = useState(isEdit);
  const [searchingRooms, setSearchingRooms] = useState(false);
  const [roomSearchComplete, setRoomSearchComplete] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchingGuests, setSearchingGuests] = useState(false);
  const [availableRooms, setAvailableRooms] = useState([]);
  const [travelAgents, setTravelAgents] = useState([]);

  const [formData, setFormData] = useState({
    guestId: '',
    roomId: '',
    bookingSource: 'Walk-in',
    travelAgentId: '',
    bookingReference: '',
    checkInDate: new Date(),
    checkOutDate: new Date(Date.now() + 86400000), // Tomorrow
    numberOfAdults: 1,
    numberOfChildren: 0,
    roomType: 'Single',
    numberOfRooms: 1,
    ratePerNight: 0,
    taxAmount: 0,
    discountAmount: 0,
    discountReason: '',
    advancePayment: 0,
    mealPlan: 'None',
    specialRequests: '',
    purpose: 'Leisure'
  });

  const [selectedGuest, setSelectedGuest] = useState(null);
  const [selectedRoom, setSelectedRoom] = useState(null);

  useEffect(() => {
    fetchTravelAgents();
    if (isEdit) {
      fetchReservation();
    }
  }, [id]);

  const fetchTravelAgents = async () => {
    try {
      const response = await travelAgentAPI.getActiveAgents();
      setTravelAgents(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to load travel agents');
    }
  };

  const fetchReservation = async () => {
    try {
      const response = await reservationAPI.getReservation(id);
      const data = response.data;
      setFormData(prev => ({
        ...prev,
        ...data,
        guestId: data.guest?._id || data.guest || '',
        roomId: data.room?._id || data.room || '',
        travelAgentId: data.travelAgent?._id || data.travelAgent || '',
        checkInDate: new Date(data.checkInDate),
        checkOutDate: new Date(data.checkOutDate)
      }));
      setSelectedGuest(data.guest || null);
      setSelectedRoom(data.room);
      setStep(4);
    } catch (error) {
      toast.error('Failed to load reservation');
      navigate('/reservations');
    } finally {
      setLoadingReservation(false);
    }
  };

  const searchGuests = async () => {
    if (searchQuery.trim().length < 2) {
      toast.info('Enter at least two characters to search for a guest.');
      return;
    }
    setSearchingGuests(true);
    try {
      const response = await guestAPI.searchGuests(searchQuery.trim());
      setSearchResults(Array.isArray(response.data) ? response.data : []);
      if (!response.data?.length) toast.info('No guests matched that search. You can register a guest first.');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Guest search failed. Please retry.');
    } finally {
      setSearchingGuests(false);
    }
  };

  const selectGuest = (guest) => {
    setSelectedGuest(guest);
    setFormData(prev => ({ ...prev, guestId: guest._id }));
    setSearchResults([]);
    setSearchQuery('');
  };

  const searchAvailableRooms = async () => {
    if (!(formData.checkInDate instanceof Date) || Number.isNaN(formData.checkInDate.getTime()) ||
      !(formData.checkOutDate instanceof Date) || Number.isNaN(formData.checkOutDate.getTime()) ||
      formData.checkOutDate <= formData.checkInDate) {
      toast.error('Choose a check-out date after the check-in date.');
      return false;
    }
    setSearchingRooms(true);
    setRoomSearchComplete(false);
    try {
      const response = await roomAPI.getAvailableRooms(
        formData.checkInDate.toISOString(),
        formData.checkOutDate.toISOString(),
        formData.roomType
      );
      setAvailableRooms(Array.isArray(response.data) ? response.data : []);
      setRoomSearchComplete(true);
      return true;
    } catch (error) {
      setAvailableRooms([]);
      toast.error(error.response?.data?.error || 'Could not check room availability. Please retry.');
      return false;
    } finally {
      setSearchingRooms(false);
    }
  };

  const selectRoom = (room) => {
    setSelectedRoom(room);
    setFormData(prev => ({
      ...prev,
      roomId: room._id,
      ratePerNight: room.basePrice
    }));
  };

  const calculateTotal = () => {
    const dateDiff = (new Date(formData.checkOutDate) - new Date(formData.checkInDate)) / (1000 * 60 * 60 * 24);
    const nights = Number.isFinite(dateDiff) && dateDiff > 0 ? Math.ceil(dateDiff) : 0;
    const roomCharges = (Number(formData.ratePerNight) || 0) * nights * (Number(formData.numberOfRooms) || 0);
    const total = roomCharges + (Number(formData.taxAmount) || 0) - (Number(formData.discountAmount) || 0);
    return { nights, roomCharges, total };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!formData.guestId) {
      toast.error('Please select a guest');
      return;
    }

    if (!(formData.checkInDate instanceof Date) || Number.isNaN(formData.checkInDate.getTime()) ||
      !(formData.checkOutDate instanceof Date) || Number.isNaN(formData.checkOutDate.getTime()) ||
      formData.checkOutDate <= formData.checkInDate) {
      toast.error('Check-out must be after check-in.');
      setStep(2);
      return;
    }
    const amounts = ['numberOfAdults', 'numberOfChildren', 'numberOfRooms', 'ratePerNight', 'taxAmount', 'discountAmount', 'advancePayment'].map(key => Number(formData[key]));
    if (amounts.some(value => !Number.isFinite(value)) || Number(formData.numberOfAdults) < 1 || Number(formData.numberOfChildren) < 0 || Number(formData.numberOfRooms) < 1 ||
      Number(formData.ratePerNight) <= 0 || Number(formData.taxAmount) < 0 || Number(formData.discountAmount) < 0 || Number(formData.advancePayment) < 0) {
      toast.error('Review guest counts and reservation amounts. They must be valid non-negative values.');
      return;
    }
    if (formData.bookingSource === 'Travel Agent' && !formData.travelAgentId) {
      toast.error('Select a travel agent for this booking source.');
      setStep(4);
      return;
    }

    setLoading(true);

    try {
      const data = {
        bookingSource: formData.bookingSource,
        bookingReference: formData.bookingReference,
        checkInDate: formData.checkInDate.toISOString(),
        checkOutDate: formData.checkOutDate.toISOString(),
        numberOfAdults: Number(formData.numberOfAdults),
        numberOfChildren: Number(formData.numberOfChildren) || 0,
        roomType: formData.roomType,
        numberOfRooms: Number(formData.numberOfRooms),
        ratePerNight: Number(formData.ratePerNight),
        taxAmount: Number(formData.taxAmount) || 0,
        discountAmount: Number(formData.discountAmount) || 0,
        discountReason: formData.discountReason,
        mealPlan: formData.mealPlan,
        specialRequests: formData.specialRequests,
        purpose: formData.purpose
      };

      if (isEdit) {
        await reservationAPI.updateReservation(id, {
          ...data,
          guest: formData.guestId,
          room: formData.roomId || null,
          travelAgent: formData.travelAgentId || null
        });
        toast.success('Reservation updated successfully');
      } else {
        await reservationAPI.createReservation({
          ...data,
          guestId: formData.guestId,
          roomId: formData.roomId || undefined,
          travelAgentId: formData.travelAgentId || undefined,
          advancePayment: Number(formData.advancePayment) || 0
        });
        toast.success('Reservation created successfully');
      }
      navigate('/reservations');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Operation failed');
    } finally {
      setLoading(false);
    }
  };

  const { nights, roomCharges, total } = calculateTotal();

  if (loadingReservation) {
    return <div className="content-wrapper reservation-page"><div className="card" role="status" aria-live="polite">Loading reservation details…</div></div>;
  }

  return (
    <div className="reservation-page">
      <header className="reservation-page-header">
        <div className="reservation-page-heading">
          <button type="button" className="reservation-back-link" onClick={() => navigate('/reservations')}>
            <FaArrowLeft aria-hidden="true" /> Back to Reservations
          </button>
          <h1>{isEdit ? 'Edit Reservation' : 'Create New Reservation'}</h1>
          <p>{isEdit ? 'Review and update the guest room reservation.' : 'Create and manage guest room reservations.'}</p>
        </div>
      </header>

      <div className="content-wrapper reservation-content">
        {/* Steps Indicator */}
        {!isEdit && (
          <div className="reservation-stepper" aria-label="Reservation progress">
            <ol>
              {[1, 2, 3, 4].map((s) => (
                <li
                  key={s}
                  className={step === s ? 'is-current' : step > s ? 'is-complete' : ''}
                  aria-current={step === s ? 'step' : undefined}
                >
                  <span className="reservation-step-number">0{s}</span>
                  <span className="reservation-step-label">{['Guest', 'Dates & Room Type', 'Room Selection', 'Details'][s-1]}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Step 1: Select Guest */}
          {step === 1 && (
            <div className="card reservation-form-card">
              <div className="reservation-section-heading"><span className="reservation-section-icon"><FaUser /></span><div><h2>Guest Information</h2><p>Choose the guest for this reservation.</p></div></div>
              
              {!selectedGuest ? (
                <>
                  <div className="form-group">
                    <label className="form-label">Search Guest</label>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Search by name, phone, email..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      <button type="button" onClick={searchGuests} className="btn btn-primary" disabled={searchingGuests || searchQuery.trim().length < 2} aria-label="Search guests">
                        {searchingGuests ? 'Searching…' : <FaSearch />}
                      </button>
                    </div>
                  </div>

                  {searchResults.length > 0 && (
                    <div className="table-container">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Contact</th>
                            <th>ID</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {searchResults.map((guest) => (
                            <tr key={guest._id}>
                              <td>{guest.firstName} {guest.lastName}</td>
                              <td>{guest.phone}</td>
                              <td>{guest.nationalIdNumber}</td>
                              <td>
                                <button 
                                  type="button"
                                  onClick={() => selectGuest(guest)}
                                  className="btn btn-sm btn-primary"
                                >
                                  Select
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div style={{ marginTop: '1rem' }}>
                    <button 
                      type="button"
                      onClick={() => navigate('/guests/new')}
                      className="btn btn-success"
                    >
                      + Create New Guest
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ padding: '1rem', background: '#f8fafc', borderRadius: '8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <h4>{selectedGuest.firstName} {selectedGuest.lastName}</h4>
                      <p style={{ color: '#64748b', margin: '0.25rem 0' }}>{selectedGuest.phone}</p>
                      <p style={{ color: '#64748b', margin: '0.25rem 0' }}>{selectedGuest.email}</p>
                    </div>
                    <button 
                      type="button"
                      onClick={() => {
                        setSelectedGuest(null);
                        setFormData(prev => ({ ...prev, guestId: '' }));
                      }}
                      className="btn btn-outline btn-sm"
                    >
                      Change
                    </button>
                  </div>
                </div>
              )}

              <div className="reservation-form-actions">
                <button 
                  type="button" 
                  onClick={() => navigate('/reservations')} 
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button 
                  type="button" 
                  onClick={() => setStep(2)}
                  className="btn btn-primary"
                  disabled={!selectedGuest}
                >
                  Next: Dates & Room Type
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Dates & Room Type */}
          {step === 2 && (
            <div className="card reservation-form-card">
              <div className="reservation-section-heading"><span className="reservation-section-icon"><FaCalendarAlt /></span><div><h2>Reservation Details</h2><p>Set the stay dates, room type and guest counts.</p></div></div>
              
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label required">Check-In Date</label>
                  <DatePicker
                    selected={formData.checkInDate}
                    onChange={(date) => { setFormData(prev => ({ ...prev, checkInDate: date, roomId: '' })); setSelectedRoom(null); setAvailableRooms([]); setRoomSearchComplete(false); }}
                    minDate={new Date()}
                    className="form-control"
                    dateFormat="MMM dd, yyyy"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label required">Check-Out Date</label>
                  <DatePicker
                    selected={formData.checkOutDate}
                    onChange={(date) => { setFormData(prev => ({ ...prev, checkOutDate: date, roomId: '' })); setSelectedRoom(null); setAvailableRooms([]); setRoomSearchComplete(false); }}
                    minDate={formData.checkInDate}
                    className="form-control"
                    dateFormat="MMM dd, yyyy"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label required">Room Type</label>
                  <select
                    className="form-control"
                    value={formData.roomType}
                    onChange={(e) => { setFormData(prev => ({ ...prev, roomType: e.target.value, roomId: '' })); setSelectedRoom(null); setAvailableRooms([]); setRoomSearchComplete(false); }}
                    required
                  >
                    <option value="Single">Single</option>
                    <option value="Double">Double</option>
                    <option value="Twin">Twin</option>
                    <option value="Suite">Suite</option>
                    <option value="Deluxe">Deluxe</option>
                    <option value="Presidential">Presidential</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label required">Number of Rooms</label>
                  <input
                    type="number"
                    className="form-control"
                    value={formData.numberOfRooms}
                    onChange={(e) => setFormData({ ...formData, numberOfRooms: parseInt(e.target.value) })}
                    min="1"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label required">Adults</label>
                  <input
                    type="number"
                    className="form-control"
                    value={formData.numberOfAdults}
                    onChange={(e) => setFormData({ ...formData, numberOfAdults: parseInt(e.target.value) })}
                    min="1"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Children</label>
                  <input
                    type="number"
                    className="form-control"
                    value={formData.numberOfChildren}
                    onChange={(e) => setFormData({ ...formData, numberOfChildren: parseInt(e.target.value) })}
                    min="0"
                  />
                </div>
              </div>

              <div className="reservation-form-actions">
                <button type="button" onClick={() => setStep(1)} className="btn btn-secondary">
                  Back
                </button>
                <button 
                  type="button" 
                  onClick={() => {
                    searchAvailableRooms().then((loaded) => { if (loaded) setStep(3); });
                  }}
                  className="btn btn-primary"
                  disabled={searchingRooms}
                >
                  {searchingRooms ? 'Checking availability…' : 'Check Availability'}
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Room Selection */}
          {step === 3 && (
            <div className="card reservation-form-card">
              <div className="reservation-section-heading"><span className="reservation-section-icon"><FaBed /></span><div><h2>Room Availability</h2><p>Select an available room, or continue without assigning one.</p></div></div>
              
              {!roomSearchComplete ? (
                <div className="empty-state"><p>Check availability for the selected dates to view matching rooms.</p></div>
              ) : availableRooms.length === 0 ? (
                <div className="empty-state">
                  <p>No rooms available for selected dates</p>
                  <p>You can continue without assigning a room and assign one later.</p>
                </div>
              ) : (
                <div className="reservation-room-grid">
                  {availableRooms.map((room) => {
                    const isSelected = selectedRoom?._id === room._id;
                    return (
                      <article key={room._id} className={`reservation-room-option${isSelected ? ' is-selected' : ''}`}>
                        <div className="reservation-room-option-top"><span className="reservation-room-number">Room {room.roomNumber}</span>{isSelected && <span className="reservation-selected-label">Selected</span>}</div>
                        <p>{room.roomType}{room.floor ? ` · Floor ${room.floor}` : ''}</p>
                        <div className="reservation-room-meta"><span>Capacity <strong>{room.capacity.maxOccupancy}</strong></span><strong className="reservation-room-price">LKR {Number(room.basePrice || 0).toLocaleString()} <small>/ night</small></strong></div>
                        <button type="button" onClick={() => selectRoom(room)} className={isSelected ? 'btn btn-outline reservation-room-action' : 'btn btn-primary reservation-room-action'}>{isSelected ? 'Selected' : 'Select room'}</button>
                      </article>
                    );
                  })}
                </div>
              )}

              <div className="reservation-form-actions">
                <button type="button" onClick={() => setStep(2)} className="btn btn-secondary">
                  Back
                </button>
                <button type="button" onClick={() => setStep(4)} className="btn btn-primary">
                  Next: Final Details
                </button>
              </div>
            </div>
          )}

          {/* Step 4: Final Details */}
          {step === 4 && (
            <div className="card reservation-form-card">
              <div className="reservation-section-heading"><span className="reservation-section-icon"><FaClipboardList /></span><div><h2>Booking Details</h2><p>Complete the reservation information and review the estimated total.</p></div></div>
              
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label required">Booking Source</label>
                  <select
                    className="form-control"
                    value={formData.bookingSource}
                    onChange={(e) => setFormData({ ...formData, bookingSource: e.target.value })}
                    required
                  >
                    <option value="Walk-in">Walk-in</option>
                    <option value="Booking.com">Booking.com</option>
                    <option value="Agoda">Agoda</option>
                    <option value="Airbnb">Airbnb</option>
                    <option value="Travel Agent">Travel Agent</option>
                    <option value="Hotel Website">Hotel Website</option>
                    <option value="Phone">Phone</option>
                    <option value="Email">Email</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                {formData.bookingSource === 'Travel Agent' && (
                  <div className="form-group">
                    <label className="form-label required">Travel Agent</label>
                    <select
                      className="form-control"
                      value={formData.travelAgentId}
                      onChange={(e) => setFormData({ ...formData, travelAgentId: e.target.value })}
                      required
                    >
                      <option value="">Select Agent</option>
                      {travelAgents.map((agent) => (
                        <option key={agent._id} value={agent._id}>
                          {agent.companyName} ({agent.agentCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label">Booking Reference</label>
                  <input
                    type="text"
                    className="form-control"
                    value={formData.bookingReference}
                    onChange={(e) => setFormData({ ...formData, bookingReference: e.target.value })}
                    placeholder="External booking reference"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label required">Rate per Night</label>
                  <input
                    type="number"
                    className="form-control"
                    value={formData.ratePerNight}
                    onChange={(e) => setFormData({ ...formData, ratePerNight: parseFloat(e.target.value) })}
                    min="0.01"
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Tax Amount</label>
                  <input
                    type="number"
                    className="form-control"
                    value={formData.taxAmount}
                    onChange={(e) => setFormData({ ...formData, taxAmount: parseFloat(e.target.value) || 0 })}
                    min="0"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Discount Amount</label>
                  <input
                    type="number"
                    className="form-control"
                    value={formData.discountAmount}
                    onChange={(e) => setFormData({ ...formData, discountAmount: parseFloat(e.target.value) || 0 })}
                    min="0"
                  />
                </div>

                {formData.discountAmount > 0 && (
                  <div className="form-group">
                    <label className="form-label">Discount Reason</label>
                    <input
                      type="text"
                      className="form-control"
                      value={formData.discountReason}
                      onChange={(e) => setFormData({ ...formData, discountReason: e.target.value })}
                    />
                  </div>
                )}

                {!isEdit && <div className="form-group">
                  <label className="form-label">Advance Payment</label>
                  <input type="number" className="form-control" value={formData.advancePayment} onChange={(e) => setFormData(prev => ({ ...prev, advancePayment: parseFloat(e.target.value) || 0 }))} min="0" step="0.01" />
                </div>}

                <div className="form-group">
                  <label className="form-label">Meal Plan</label>
                  <select
                    className="form-control"
                    value={formData.mealPlan}
                    onChange={(e) => setFormData({ ...formData, mealPlan: e.target.value })}
                  >
                    <option value="None">None</option>
                    <option value="Breakfast">Breakfast</option>
                    <option value="Half Board">Half Board</option>
                    <option value="Full Board">Full Board</option>
                    <option value="All Inclusive">All Inclusive</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Purpose</label>
                  <select
                    className="form-control"
                    value={formData.purpose}
                    onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
                  >
                    <option value="Business">Business</option>
                    <option value="Leisure">Leisure</option>
                    <option value="Conference">Conference</option>
                    <option value="Wedding">Wedding</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                <div className="form-group full-width">
                  <label className="form-label">Special Requests</label>
                  <textarea
                    className="form-control"
                    value={formData.specialRequests}
                    onChange={(e) => setFormData({ ...formData, specialRequests: e.target.value })}
                    rows="3"
                    placeholder="Any special requests or requirements"
                  />
                </div>
              </div>

              {/* Pricing Summary */}
              <div className="reservation-price-summary">
                <h3>Pricing Summary</h3>
                <div className="reservation-price-row">
                  <span>Number of Nights:</span>
                  <strong>{nights}</strong>
                </div>
                <div className="reservation-price-row">
                  <span>Rate per Night:</span>
                  <strong>LKR {Number(formData.ratePerNight || 0).toLocaleString()}</strong>
                </div>
                <div className="reservation-price-row">
                  <span>Number of Rooms:</span>
                  <strong>{formData.numberOfRooms}</strong>
                </div>
                <div className="reservation-price-row">
                  <span>Room Charges:</span>
                  <strong>LKR {roomCharges.toLocaleString()}</strong>
                </div>
                <div className="reservation-price-row">
                  <span>Tax:</span>
                  <strong>LKR {Number(formData.taxAmount || 0).toLocaleString()}</strong>
                </div>
                <div className="reservation-price-row">
                  <span>Discount:</span>
                  <strong>- LKR {Number(formData.discountAmount || 0).toLocaleString()}</strong>
                </div>
                <div className="reservation-price-row reservation-price-total">
                  <span><strong>Total Amount:</strong></span>
                  <strong>LKR {total.toLocaleString()}</strong>
                </div>
                <div className="reservation-price-row">
                  <span>Advance Paid:</span>
                  <strong>LKR {Number(formData.advancePayment || 0).toLocaleString()}</strong>
                </div>
                <div className="reservation-price-row reservation-price-balance">
                  <span><strong>Balance Due:</strong></span>
                  <strong>LKR {(total - Number(formData.advancePayment || 0)).toLocaleString()}</strong>
                </div>
              </div>

              <div className="reservation-form-actions reservation-form-actions-final">
                {!isEdit && (
                  <button type="button" onClick={() => setStep(3)} className="btn btn-secondary">
                    Back
                  </button>
                )}
                <button type="button" onClick={() => navigate('/reservations')} className="btn btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? 'Saving...' : (isEdit ? 'Update Reservation' : 'Create Reservation')}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};

export default ReservationForm;
