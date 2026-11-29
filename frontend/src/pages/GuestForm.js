// frontend/src/pages/GuestForm.js
import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FaAddressCard, FaArrowLeft, FaBed, FaClipboardCheck, FaIdCard, FaMapMarkerAlt, FaPhoneAlt, FaRegStickyNote, FaUser } from 'react-icons/fa';
import { guestAPI } from '../services/api';
import { toast } from 'react-toastify';

const GuestForm = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = !!id;

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    alternatePhone: '',
    nationalIdType: 'Passport',
    nationalIdNumber: '',
    nationality: '',
    dateOfBirth: '',
    gender: 'Male',
    company: '',
    guestType: 'Regular',
    address: {
      street: '',
      city: '',
      state: '',
      country: '',
      zipCode: ''
    },
    preferences: {
      roomType: '',
      floor: '',
      smoking: false,
      bedType: '',
      otherPreferences: ''
    },
    notes: ''
  });

  const [loading, setLoading] = useState(false);
  const [loadingGuest, setLoadingGuest] = useState(isEdit);

  useEffect(() => {
    if (isEdit) {
      fetchGuest();
    }
  }, [id]);

  const fetchGuest = async () => {
    try {
      const response = await guestAPI.getGuest(id);
      setFormData(prev => ({ ...prev, ...response.data,
        address: { ...prev.address, ...(response.data.address || {}) },
        preferences: { ...prev.preferences, ...(response.data.preferences || {}) }
      }));
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to load guest data');
      navigate('/guests');
    } finally {
      setLoadingGuest(false);
    }
  };

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    
    if (name.includes('.')) {
      const [parent, child] = name.split('.');
      setFormData(prev => ({
        ...prev,
        [parent]: {
          ...prev[parent],
          [child]: type === 'checkbox' ? checked : value
        }
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        [name]: type === 'checkbox' ? checked : value
      }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!String(formData.firstName || '').trim() || !String(formData.lastName || '').trim() || !String(formData.phone || '').trim()) {
      toast.error('Enter the guest name and contact number.');
      return;
    }
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      toast.error('Enter a valid email address or leave the email field empty.');
      return;
    }
    setLoading(true);

    try {
      const payload = {
        firstName: String(formData.firstName || '').trim(),
        lastName: String(formData.lastName || '').trim(),
        email: String(formData.email || '').trim().toLowerCase(),
        phone: String(formData.phone || '').trim(),
        alternatePhone: formData.alternatePhone,
        nationalIdType: formData.nationalIdType,
        nationalIdNumber: String(formData.nationalIdNumber || '').trim(),
        nationality: formData.nationality,
        ...(formData.dateOfBirth ? { dateOfBirth: formData.dateOfBirth } : {}),
        gender: formData.gender,
        company: formData.company,
        guestType: formData.guestType,
        address: formData.address,
        preferences: formData.preferences,
        notes: formData.notes
      };
      if (isEdit) {
        await guestAPI.updateGuest(id, payload);
        toast.success('Guest updated successfully');
      } else {
        await guestAPI.createGuest(payload);
        toast.success('Guest created successfully');
      }
      navigate('/guests');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Operation failed');
    } finally {
      setLoading(false);
    }
  };

  if (loadingGuest) {
    return <div className="content-wrapper guest-page"><div className="card" role="status" aria-live="polite">Loading guest details…</div></div>;
  }

  return (
    <div className="guest-page">
      <header className="guest-page-header">
        <div className="guest-page-heading">
          <button type="button" className="guest-back-link" onClick={() => navigate('/guests')}><FaArrowLeft aria-hidden="true" /> Back to Guests</button>
          <div className="guest-title-row">
            <span className="guest-title-icon"><FaUser aria-hidden="true" /></span>
            <div><h1>{isEdit ? 'Edit Guest' : 'Register New Guest'}</h1><p>{isEdit ? 'Update the guest profile and preferences.' : 'Add and manage guest information in the hotel management system.'}</p></div>
          </div>
        </div>
      </header>

      <div className="content-wrapper guest-content">
        <form className="guest-form-layout" onSubmit={handleSubmit}>
          <div className="guest-form-main">
            <section className="card guest-form-section">
              <div className="guest-section-heading"><span><FaUser aria-hidden="true" /></span><div><h2>Personal Information</h2><p>Enter the guest’s basic profile details.</p></div></div>
              <div className="form-grid">
                <div className="form-group"><label className="form-label required">First Name</label><input type="text" name="firstName" className="form-control" value={formData.firstName} onChange={handleChange} placeholder="e.g. Alex" required /></div>
                <div className="form-group"><label className="form-label required">Last Name</label><input type="text" name="lastName" className="form-control" value={formData.lastName} onChange={handleChange} placeholder="e.g. Perera" required /></div>
                <div className="form-group"><label className="form-label">Date of Birth</label><input type="date" name="dateOfBirth" className="form-control" value={formData.dateOfBirth?.split('T')[0] || ''} onChange={handleChange} /></div>
                <div className="form-group"><label className="form-label">Gender</label><select name="gender" className="form-control" value={formData.gender} onChange={handleChange}><option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option></select></div>
                <div className="form-group"><label className="form-label required">Nationality</label><input type="text" name="nationality" className="form-control" value={formData.nationality} onChange={handleChange} placeholder="e.g. Sri Lankan" required /></div>
              </div>
            </section>

            <section className="card guest-form-section">
              <div className="guest-section-heading"><span><FaPhoneAlt aria-hidden="true" /></span><div><h2>Contact Information</h2><p>Provide the best contact details for this guest.</p></div></div>
              <div className="form-grid">
                <div className="form-group"><label className="form-label">Email Address</label><input type="email" name="email" className="form-control" value={formData.email} onChange={handleChange} placeholder="name@example.com" /></div>
                <div className="form-group"><label className="form-label required">Primary Contact Number</label><input type="tel" name="phone" className="form-control" value={formData.phone} onChange={handleChange} placeholder="Primary phone number" required /></div>
                <div className="form-group"><label className="form-label">Alternative Contact Number</label><input type="tel" name="alternatePhone" className="form-control" value={formData.alternatePhone} onChange={handleChange} placeholder="Optional alternate number" /></div>
              </div>
            </section>

            <section className="card guest-form-section">
              <div className="guest-section-heading"><span><FaIdCard aria-hidden="true" /></span><div><h2>Identity &amp; Guest Profile</h2><p>Record an identification document and guest category.</p></div></div>
              <div className="form-grid">
                <div className="form-group"><label className="form-label required">ID Type</label><select name="nationalIdType" className="form-control" value={formData.nationalIdType} onChange={handleChange} required><option value="Passport">Passport</option><option value="National ID">National ID</option><option value="Driver License">Driver License</option><option value="Other">Other</option></select></div>
                <div className="form-group"><label className="form-label required">NIC / Passport Number</label><input type="text" name="nationalIdNumber" className="form-control" value={formData.nationalIdNumber} onChange={handleChange} placeholder="Enter the document number" required /></div>
                <div className="form-group"><label className="form-label">Guest Type</label><select name="guestType" className="form-control" value={formData.guestType} onChange={handleChange}><option value="Regular">Regular</option><option value="VIP">VIP</option><option value="Corporate">Corporate</option><option value="Group">Group</option></select></div>
                <div className="form-group"><label className="form-label">Company</label><input type="text" name="company" className="form-control" value={formData.company} onChange={handleChange} placeholder="Company name, if applicable" /></div>
              </div>
            </section>

            <section className="card guest-form-section">
              <div className="guest-section-heading"><span><FaAddressCard aria-hidden="true" /></span><div><h2>Address</h2><p>Address information is optional.</p></div></div>
              <div className="form-grid">
                <div className="form-group full-width"><label className="form-label">Street</label><input type="text" name="address.street" className="form-control" value={formData.address?.street || ''} onChange={handleChange} placeholder="Street address" /></div>
                <div className="form-group"><label className="form-label">City</label><input type="text" name="address.city" className="form-control" value={formData.address?.city || ''} onChange={handleChange} /></div>
                <div className="form-group"><label className="form-label">State / Province</label><input type="text" name="address.state" className="form-control" value={formData.address?.state || ''} onChange={handleChange} /></div>
                <div className="form-group"><label className="form-label">Country</label><input type="text" name="address.country" className="form-control" value={formData.address?.country || ''} onChange={handleChange} /></div>
                <div className="form-group"><label className="form-label">Zip Code</label><input type="text" name="address.zipCode" className="form-control" value={formData.address?.zipCode || ''} onChange={handleChange} /></div>
              </div>
            </section>

            <section className="card guest-form-section">
              <div className="guest-section-heading"><span><FaBed aria-hidden="true" /></span><div><h2>Stay Preferences</h2><p>Optional preferences can help personalize future stays.</p></div></div>
              <div className="form-grid">
                <div className="form-group"><label className="form-label">Preferred Room Type</label><input type="text" name="preferences.roomType" className="form-control" value={formData.preferences?.roomType || ''} onChange={handleChange} /></div>
                <div className="form-group"><label className="form-label">Preferred Floor</label><input type="text" name="preferences.floor" className="form-control" value={formData.preferences?.floor || ''} onChange={handleChange} /></div>
                <div className="form-group"><label className="form-label">Preferred Bed Type</label><input type="text" name="preferences.bedType" className="form-control" value={formData.preferences?.bedType || ''} onChange={handleChange} /></div>
                <div className="form-group guest-smoking-option"><input type="checkbox" name="preferences.smoking" id="smoking" checked={formData.preferences?.smoking || false} onChange={handleChange} /><label htmlFor="smoking">Smoking room preference</label></div>
                <div className="form-group full-width"><label className="form-label">Other Preferences</label><textarea name="preferences.otherPreferences" className="form-control" value={formData.preferences?.otherPreferences || ''} onChange={handleChange} rows="3" placeholder="Any other room or stay preferences" /></div>
              </div>
            </section>

            <section className="card guest-form-section">
              <div className="guest-section-heading"><span><FaRegStickyNote aria-hidden="true" /></span><div><h2>Additional Notes</h2><p>Add other useful information to the guest profile.</p></div></div>
              <div className="form-group"><label className="form-label" htmlFor="guest-notes">Special Notes</label><textarea id="guest-notes" name="notes" className="form-control" value={formData.notes} onChange={handleChange} rows="4" placeholder="Add optional notes for the guest profile" /></div>
              <div className="guest-form-actions">
                <button type="button" onClick={() => navigate('/guests')} className="btn btn-secondary">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={loading}>{loading ? 'Saving...' : (isEdit ? 'Update Guest' : 'Register Guest')}</button>
              </div>
            </section>
          </div>

          <aside className="guest-form-aside">
            <div className="guest-guide-card">
              <span className="guest-guide-icon"><FaClipboardCheck aria-hidden="true" /></span>
              <h2>Guest profile guide</h2>
              <p>Complete the required identity and contact fields, then add optional details when they are available.</p>
              <ul>
                <li><FaPhoneAlt aria-hidden="true" /><span><strong>Contact</strong><small>A primary phone number is required.</small></span></li>
                <li><FaIdCard aria-hidden="true" /><span><strong>Identification</strong><small>Choose an ID type and enter its number.</small></span></li>
                <li><FaMapMarkerAlt aria-hidden="true" /><span><strong>Optional details</strong><small>Address and stay preferences can be added later.</small></span></li>
              </ul>
              <div className="guest-guide-note">Fields marked <b>*</b> are required.</div>
            </div>
          </aside>
        </form>
      </div>
    </div>
  );
};

export default GuestForm;
