import React, { useState, useEffect } from 'react';
import { swrGet, swrSet } from '../../utils/swrCache';
import { useNavigate } from 'react-router-dom';

import { Users, ArrowLeft, Plus, Edit, Edit2, Eye, Trash2, Loader2, AlertTriangle, Search, ChevronRight, User as UserIcon, Building2, Truck, X, Shuffle, MessageSquare, Clock, Cpu, Lock } from 'lucide-react';
import * as adminApi from '../../api/adminApi';
import { getUserVehicles } from '../../api/adminApi';
import AddUserModal from '../../components/modals/AddUserModal';
import SendCredentialsModal from '../../components/modals/SendCredentialsModal';
import { useAuth } from '../../hooks/useAuth';

// Authentic WhatsApp Symbol SVG
const WhatsAppIcon = ({ size = 13, color = '#25D366' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    style={{ color, flexShrink: 0 }}
  >
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91C2.13 13.66 2.59 15.36 3.45 16.86L2.05 22L7.3 20.62C8.75 21.41 10.38 21.83 12.04 21.83C17.5 21.83 21.95 17.38 21.95 11.92C21.95 9.27 20.92 6.78 19.05 4.91C17.18 3.03 14.69 2 12.04 2ZM12.05 20.16C10.57 20.16 9.12 19.76 7.85 19.01L7.55 18.83L4.43 19.65L5.26 16.61L5.06 16.29C4.24 14.98 3.8 13.47 3.8 11.91C3.8 7.37 7.5 3.67 12.05 3.67C14.25 3.67 16.31 4.53 17.87 6.09C19.42 7.65 20.28 9.72 20.28 11.92C20.28 16.46 16.58 20.16 12.05 20.16ZM16.57 14.39C16.32 14.27 15.1 13.67 14.88 13.59C14.65 13.5 14.49 13.46 14.32 13.71C14.16 13.96 13.69 14.51 13.55 14.67C13.4 14.84 13.26 14.86 13.01 14.73C12.76 14.61 11.96 14.35 11.01 13.5C10.27 12.84 9.77 12.03 9.63 11.78C9.48 11.53 9.61 11.4 9.74 11.27C9.85 11.16 9.99 10.98 10.11 10.84C10.24 10.7 10.28 10.59 10.36 10.43C10.45 10.26 10.4 10.12 10.34 9.99C10.28 9.87 9.78 8.65 9.58 8.15C9.38 7.67 9.18 7.73 9.03 7.73C8.89 7.72 8.72 7.72 8.56 7.72C8.39 7.72 8.13 7.78 7.9 8.03C7.67 8.28 7.03 8.88 7.03 10.1C7.03 11.32 7.92 12.5 8.04 12.66C8.17 12.83 9.78 15.31 12.25 16.38C12.84 16.63 13.3 16.78 13.66 16.89C14.25 17.08 14.79 17.05 15.22 16.99C15.7 16.92 16.69 16.39 16.9 15.81C17.11 15.23 17.11 14.73 17.04 14.63C16.98 14.51 16.82 14.45 16.57 14.39Z" />
  </svg>
);


const formatNoDataTime = (minutes) => {
  const m = Number(minutes) || 30;
  if (m < 60) return `${m} min`;
  const hrs = m / 60;
  return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'}`;
};

const UsersAdminPage = () => {
  const { user, impersonate } = useAuth();
  const navigate = useNavigate();

  const [users, setUsers] = useState(() => swrGet('admin-users') || []);
  const [orgs, setOrgs] = useState([]);
  const [loading, setLoading] = useState(() => swrGet('admin-users') === undefined);
  const [error, setError] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedUserForEdit, setSelectedUserForEdit] = useState(null);
  const [credentialsModalOpen, setCredentialsModalOpen] = useState(false);
  const [credentialsTargetUser, setCredentialsTargetUser] = useState(null);
  const [isNewUserCredentials, setIsNewUserCredentials] = useState(false);

  // Details Panel State
  const [viewingUser, setViewingUser] = useState(null);
  const [userVehicles, setUserVehicles] = useState([]);
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const [openDropdownId, setOpenDropdownId] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');

  const [switchingUserId, setSwitchingUserId] = useState(null);

  const handleImpersonate = async (targetUser, e) => {
    if (e) e.stopPropagation();
    if (window.confirm(`Are you sure you want to switch login and view vehicles for ${targetUser.name || targetUser.email}?`)) {
      setSwitchingUserId(targetUser.id);
      try {
        const res = await impersonate(targetUser.id);
        if (res.success) {
          window.location.href = '/dashboard';
        } else {
          console.error(res.error || 'Failed to switch session.');
        }
      } catch (err) {
        console.error('An error occurred during switching.');
      } finally {
        setSwitchingUserId(null);
      }
    }
  };

  const fetchUsers = async () => {
    if (swrGet('admin-users') === undefined) setLoading(true);
    try {
      const response = await adminApi.getUsers();
      if (response?.success && Array.isArray(response.data)) {
        setUsers(response.data);
        swrSet('admin-users', response.data);
      } else {
        setError(response.error || 'Failed to load user records.');
      }
    } catch (err) {
      console.error("fetchUsers API error:", err);
      setError(err.message || 'Failed to load user records.');
    } finally {
      setLoading(false);
    }
  };

  const fetchOrgs = async () => {
    try {
      const response = await adminApi.getOrgs();
      if (response?.success && Array.isArray(response.data)) setOrgs(response.data);
      else if (Array.isArray(response)) setOrgs(response);
    } catch (err) { setOrgs([]); }
  };

  useEffect(() => {
    fetchUsers();
    fetchOrgs();
  }, []);

  const handleViewUser = async (u) => {
    setViewingUser(u);
    setUserVehicles([]);
    setVehiclesLoading(true);
    try {
      const res = await getUserVehicles(u.id);
      if (res?.success && Array.isArray(res.data)) setUserVehicles(res.data);
    } catch (e) {
      setUserVehicles([]);
    } finally {
      setVehiclesLoading(false);
    }
  };

  const handleOpenAddModal = () => {
    setSelectedUserForEdit(null);
    setModalOpen(true);
  };

  const handleOpenEditModal = (targetUser, e) => {
    if (e) e.stopPropagation();
    setSelectedUserForEdit(targetUser);
    setModalOpen(true);
  };

  const handleOpenSendCredentials = (targetUser, password = '', isNew = false, e) => {
    if (e) e.stopPropagation();
    setCredentialsTargetUser({
      ...targetUser,
      id: targetUser?.id || targetUser?._id,
      name: targetUser?.name || '',
      username: targetUser?.username || '',
      phone: targetUser?.phone || '',
      password: password || targetUser?.temp_password || targetUser?.password || ''
    });
    setIsNewUserCredentials(isNew);
    setCredentialsModalOpen(true);
  };

  const handleCreateOrUpdate = async (payload) => {
    if (selectedUserForEdit) {
      await adminApi.updateUser(selectedUserForEdit.id, payload);
      if (viewingUser && viewingUser.id === selectedUserForEdit.id) {
        setViewingUser({ ...viewingUser, ...payload });
      }
    } else {
      const createdRes = await adminApi.createUser(payload);
      const createdUser = createdRes?.data || createdRes?.user || { ...payload, id: createdRes?.id };
      // Auto-prompt WhatsApp credentials share for the newly created user
      handleOpenSendCredentials(
        createdUser,
        payload.password,
        true
      );
    }
    fetchUsers();
    fetchOrgs();
  };

  const handleDelete = async (userId, e) => {
    if (e) e.stopPropagation();
    if (window.confirm('Are you sure you want to delete this user?')) {
      try {
        const response = await adminApi.deleteUser(userId);
        if (response.success) {
          if (viewingUser?.id === userId) setViewingUser(null);
          fetchUsers();
        }
      } catch (err) {
        alert('Failed to delete account.');
      }
    }
  };

  const currentOrgId = user?.orgId || user?.org_id;
  const isProtectedDealerRow = (u) => {
    if (!u || user?.role === 'superadmin') return false;
    return u.id === user?.id || (u.role === 'dealer' && currentOrgId && u.org_id === currentOrgId);
  };

  const filteredUsers = (Array.isArray(users) ? users : []).filter(u => {
    if (!u || u.role === 'superadmin') return false;
    const s = (searchQuery || '').toLowerCase();
    const nameMatch = u.name ? u.name.toLowerCase().includes(s) : false;
    const emailMatch = u.email ? u.email.toLowerCase().includes(s) : false;
    const usernameMatch = u.username ? u.username.toLowerCase().includes(s) : false;
    return nameMatch || emailMatch || usernameMatch;
  });

  return (
    <div className="pastel-page-bg" style={{ padding: '32px', height: '100%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 shrink-0">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              cursor: 'pointer',
              color: '#334155',
              boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
              transition: 'all 0.15s ease'
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#F8FAFC'; e.currentTarget.style.borderColor = '#94A3B8'; }}
            onMouseLeave={e => { e.currentTarget.style.background = '#FFFFFF'; e.currentTarget.style.borderColor = '#CBD5E1'; }}
            title="Go Back"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <h1 style={{ fontSize: '24px', fontWeight: 800, color: '#111827', letterSpacing: '-0.02em', margin: 0 }}>Users Directory</h1>
            <p style={{ fontSize: '14px', color: '#6B7280', margin: '4px 0 0 0' }}>Manage system access, roles, and group assignments.</p>
          </div>
        </div>
        <button
          onClick={handleOpenAddModal}
          style={{
            display: 'flex', alignItems: 'center', gap: '8px',
            background: 'var(--brand-primary, #f97316)', color: '#FFFFFF',
            padding: '10px 20px', borderRadius: '10px',
            fontSize: '14px', fontWeight: 600, border: 'none',
            cursor: 'pointer', boxShadow: '0 4px 12px var(--brand-glow, rgba(249,115,22,0.25))',
            transition: 'all 0.2s ease'
          }}
          onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 6px 16px rgba(249,115,22,0.4)'; }}
          onMouseLeave={e => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(249,115,22,0.25)'; }}
        >
          <Plus size={18} />
          <span>New User</span>
        </button>
      </div>

      <div style={{ display: 'flex', gap: '24px', flex: 1, minHeight: 0 }}>

        {/* Left Side: List */}
        <div style={{
          background: '#FFFFFF', borderRadius: '16px', border: '1px solid #E2E8F0',
          boxShadow: '0 4px 6px rgba(0,0,0,0.02)', display: 'flex', flexDirection: 'column',
          flex: viewingUser ? '1' : '100%', transition: 'all 0.3s ease', overflow: 'hidden'
        }}>
          {/* Search Bar */}
          <div style={{ padding: '16px 20px', borderBottom: '1px solid #E2E8F0' }}>
            <div style={{ position: 'relative', width: '100%', maxWidth: '320px' }}>
              <style>{`.users-search-input::placeholder { color: #000000; opacity: 1; font-weight: 700; }`}</style>
              <Search style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#000000' }} size={16} strokeWidth={2.5} />
              <input
                type="text"
                className="users-search-input"
                placeholder="Search name or email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%', padding: '8px 14px 8px 36px',
                  borderRadius: '8px', border: '1.5px solid #000000',
                  fontSize: '13px', fontWeight: '700', outline: 'none', color: '#000000', caretColor: '#000000', boxSizing: 'border-box'
                }}
              />
            </div>
          </div>

          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1 }}>
              <Loader2 size={32} color="#f97316" className="animate-spin" />
              <span style={{ fontSize: '14px', color: '#6B7280', marginTop: '12px' }}>Loading users...</span>
            </div>
          ) : error ? (
            <div style={{ padding: '40px', textAlign: 'center', flex: 1 }}>
              <AlertTriangle size={32} color="#EF4444" style={{ margin: '0 auto 12px' }} />
              <div style={{ fontSize: '15px', fontWeight: 600, color: '#111827' }}>Failed to Load Records</div>
              <div style={{ fontSize: '13px', color: '#6B7280', marginTop: '4px' }}>{error}</div>
            </div>
          ) : (
            <div className="overflow-x-auto" style={{ overflowY: 'auto', flex: 1 }}>
              <table style={{ minWidth: '960px', width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
                <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                  <tr style={{ background: 'var(--brand-header, #1e1b4b)' }}>
                    {['Username', 'Customer Name', 'Contact', 'Groups', 'Role', 'Status', 'Actions'].map((h, i, arr) => (
                      <th key={h} style={{ padding: '8px 10px', fontSize: '11.5px', fontWeight: 800, color: '#ffffff', textTransform: 'uppercase', letterSpacing: '0.02em', borderRight: i < arr.length - 1 ? '1px solid rgba(255, 255, 255, 0.2)' : 'none', whiteSpace: 'nowrap' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ padding: '40px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }}>No users found.</td>
                    </tr>
                  ) : filteredUsers.map((u) => {
                    const isLocked = isProtectedDealerRow(u);
                    return (
                    <tr
                      key={u.id}
                      style={{
                        borderBottom: '1px solid #cbd5e1',
                        height: '38px',
                        background: isLocked ? '#E2E8F0' : (viewingUser?.id === u.id ? '#f0f9ff' : 'transparent'),
                        color: isLocked ? '#64748B' : undefined,
                        transition: 'background 0.15s'
                      }}
                      onMouseEnter={e => { if (!isLocked && viewingUser?.id !== u.id) e.currentTarget.style.background = '#F8FAFC'; }}
                      onMouseLeave={e => { if (!isLocked && viewingUser?.id !== u.id) e.currentTarget.style.background = 'transparent'; }}
                    >
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle', borderRight: '1px solid #cbd5e1' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 700, color: isLocked ? '#475569' : '#000000', fontFamily: 'monospace' }}>
                          {isLocked && <Lock size={12} color="#64748B" title="Managed by Super Admin (Locked)" />}
                          <span>{u.username || '—'}</span>
                        </div>
                      </td>
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle', borderRight: '1px solid #cbd5e1' }}>
                        <div style={{ fontSize: '12.5px', color: isLocked ? '#475569' : '#000000', fontWeight: 700 }}>
                          {u.name || 'Unnamed'}
                        </div>
                      </td>
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle', borderRight: '1px solid #cbd5e1' }}>
                        <div style={{ fontSize: '12.5px', color: isLocked ? '#475569' : '#000000', fontWeight: 600 }}>
                          {u.phone || '—'}
                        </div>
                        {u.email && (
                          <div style={{ fontSize: '11px', color: '#64748b' }}>
                            {u.email}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle', borderRight: '1px solid #e2e8f0' }}>
                        {u.group_names ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                            {u.group_names.split(', ').map((gName, i) => (
                              <span key={i} style={{ padding: '1px 6px', background: '#F1F5F9', borderRadius: '4px', fontSize: '11px', fontWeight: 600, color: '#000000' }}>
                                {gName}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span style={{ fontSize: '12.5px', color: '#94a3b8' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle', borderRight: '1px solid #e2e8f0' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <span style={{
                            padding: '2px 8px', borderRadius: '99px', fontSize: '11px', fontWeight: 700, textTransform: 'capitalize',
                            background: isLocked ? '#CBD5E1' : '#F1F5F9', color: isLocked ? '#475569' : '#000000'
                          }}>
                            {u.role}
                          </span>
                          {isLocked && (
                            <span style={{
                              padding: '2px 6px', borderRadius: '99px', fontSize: '10px', fontWeight: 700,
                              background: '#CBD5E1', color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '3px'
                            }}>
                              <Lock size={10} /> Locked
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle', borderRight: '1px solid #e2e8f0' }}>
                        <span style={{
                          padding: '2px 8px', borderRadius: '99px', fontSize: '11px', fontWeight: 700,
                          background: u.is_active ? '#D1FAE5' : '#FEE2E2',
                          color: u.is_active ? '#065F46' : '#991B1B'
                        }}>
                          {u.is_active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td style={{ padding: '6px 10px', verticalAlign: 'middle' }}>
                        {isLocked ? (
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }} title="Managed by Super Admin — editing, switching, WhatsApp, and deletion are blocked">
                            <button type="button" disabled style={{ width: '28px', height: '28px', padding: 0, borderRadius: '6px', background: '#CBD5E1', color: '#64748B', border: '1px solid #94A3B8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'not-allowed', opacity: 0.7 }}>
                              <Eye size={14} />
                            </button>
                            <button type="button" disabled style={{ width: '28px', height: '28px', padding: 0, borderRadius: '6px', background: '#CBD5E1', color: '#64748B', border: '1px solid #94A3B8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'not-allowed', opacity: 0.7 }}>
                              <Edit2 size={13} />
                            </button>
                            <button type="button" disabled style={{ width: '28px', height: '28px', padding: 0, borderRadius: '6px', background: '#CBD5E1', color: '#64748B', border: '1px solid #94A3B8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'not-allowed', opacity: 0.7 }}>
                              <WhatsAppIcon size={14} color="#64748B" />
                            </button>
                            <button type="button" disabled style={{ width: '28px', height: '28px', padding: 0, borderRadius: '6px', background: '#CBD5E1', color: '#64748B', border: '1px solid #94A3B8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'not-allowed', opacity: 0.7 }}>
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ) : (
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                          {user?.id !== u.id && (
                            <a
                              href={`/switch-login/${u.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => {
                                e.preventDefault();
                                const tok = sessionStorage.getItem('adminToken') || localStorage.getItem('adminToken') || sessionStorage.getItem('token') || localStorage.getItem('token') || '';
                                window.open(`/switch-login/${u.id}?adminToken=${encodeURIComponent(tok)}`, '_blank');
                              }}
                              title="Switch to customer session in a new tab"
                              style={{
                                background: '#E0F2FE',
                                color: '#0369A1',
                                border: '1px solid #BAE6FD',
                                textDecoration: 'none',
                                padding: '0 8px',
                                height: '28px',
                                borderRadius: '6px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                cursor: 'pointer',
                                transition: 'all 0.15s',
                                boxSizing: 'border-box'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#BAE6FD';
                                e.currentTarget.style.color = '#0284C7';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = '#E0F2FE';
                                e.currentTarget.style.color = '#0369A1';
                              }}
                            >
                              <Shuffle size={12} />
                              <span>Switch</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleViewUser(u)}
                            title="View User Details"
                            style={{
                              width: '28px',
                              height: '28px',
                              padding: 0,
                              borderRadius: '6px',
                              background: '#F8FAFC',
                              color: '#334155',
                              border: '1px solid #CBD5E1',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              transition: 'all 0.15s'
                            }}
                            onMouseEnter={e => {
                              e.currentTarget.style.background = '#F1F5F9';
                              e.currentTarget.style.borderColor = '#94A3B8';
                              e.currentTarget.style.color = '#0F172A';
                            }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = '#F8FAFC';
                              e.currentTarget.style.borderColor = '#CBD5E1';
                              e.currentTarget.style.color = '#334155';
                            }}
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(u)}
                            title="Edit User"
                            style={{
                              width: '28px',
                              height: '28px',
                              padding: 0,
                              borderRadius: '6px',
                              background: '#FFF7ED',
                              border: '1px solid #FDBA74',
                              color: '#EA580C',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              transition: 'all 0.15s'
                            }}
                            onMouseEnter={e => {
                              e.currentTarget.style.background = '#FFEDD5';
                              e.currentTarget.style.borderColor = '#FB923C';
                            }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = '#FFF7ED';
                              e.currentTarget.style.borderColor = '#FDBA74';
                            }}
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleOpenSendCredentials(u, '', false, e)}
                            title="Send Login Credentials via WhatsApp"
                            style={{
                              width: '28px',
                              height: '28px',
                              padding: 0,
                              borderRadius: '6px',
                              background: '#DCFCE7',
                              color: '#15803D',
                              border: '1px solid #BBF7D0',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              transition: 'all 0.15s'
                            }}
                            onMouseEnter={e => {
                              e.currentTarget.style.background = '#BBF7D0';
                              e.currentTarget.style.borderColor = '#86EFAC';
                            }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = '#DCFCE7';
                              e.currentTarget.style.borderColor = '#BBF7D0';
                            }}
                          >
                            <WhatsAppIcon size={14} color="#15803D" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(u.id)}
                            title="Delete User"
                            style={{
                              width: '28px',
                              height: '28px',
                              padding: 0,
                              borderRadius: '6px',
                              background: '#FEF2F2',
                              color: '#DC2626',
                              border: '1px solid #FECACA',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              transition: 'all 0.15s'
                            }}
                            onMouseEnter={e => {
                              e.currentTarget.style.background = '#FEE2E2';
                              e.currentTarget.style.borderColor = '#FCA5A5';
                            }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = '#FEF2F2';
                              e.currentTarget.style.borderColor = '#FECACA';
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        )}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Side: Details Panel */}
        {viewingUser && (
          <div
            className="fixed inset-0 z-50 md:static md:z-auto md:w-[265px] w-full"
            style={{
              background: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0',
              boxShadow: '0 4px 6px rgba(0,0,0,0.02)', display: 'flex', flexDirection: 'column',
              overflow: 'hidden', animation: 'fadeInRight 0.3s ease'
            }}
          >
            {/* Mobile backdrop/close area could go here if it wasn't full screen, but it's full width */}
            {/* Details Header */}
            <div style={{ padding: '12px', borderBottom: '1px solid #F1F5F9', position: 'relative' }}>
              <button
                onClick={() => setViewingUser(null)}
                style={{ position: 'absolute', top: '10px', right: '10px', background: 'transparent', border: 'none', color: '#94A3B8', cursor: 'pointer', padding: '2px' }}
                title="Close"
              >
                <X size={16} />
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', paddingRight: '18px' }}>
                <div style={{
                  width: '32px', height: '32px', borderRadius: '8px', background: '#EEF5F8',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                }}>
                  <UserIcon size={18} color="#f97316" />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h2 style={{ fontSize: '13.5px', fontWeight: 800, color: '#111827', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={viewingUser.name || 'Unnamed User'}>
                    {viewingUser.name || 'Unnamed User'}
                  </h2>
                  <div style={{ fontSize: '11px', color: '#6B7280', display: 'flex', flexDirection: 'column', lineHeight: 1.2, marginTop: '1px' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={viewingUser.email}>{viewingUser.email}</span>
                    {viewingUser.phone && <span>{viewingUser.phone}</span>}
                  </div>
                </div>
              </div>

              {user?.id !== viewingUser.id && !isProtectedDealerRow(viewingUser) && (
                <a
                  href={`/switch-login/${viewingUser.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    const tok = sessionStorage.getItem('adminToken') || localStorage.getItem('adminToken') || sessionStorage.getItem('token') || localStorage.getItem('token') || '';
                    window.open(`/switch-login/${viewingUser.id}?adminToken=${encodeURIComponent(tok)}`, '_blank');
                  }}
                  title="Open user session in new tab"
                  style={{
                    width: '100%',
                    marginTop: '6px',
                    padding: '5px 8px',
                    borderRadius: '6px',
                    background: '#E0F2FE',
                    textDecoration: 'none',
                    color: '#0369A1',
                    fontSize: '11px',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    cursor: 'pointer',
                    boxShadow: '0 1px 3px rgba(3,105,161,0.08)',
                    boxSizing: 'border-box',
                    transition: 'all 0.2s'
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = '#BAE6FD';
                    e.currentTarget.style.color = '#0284C7';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = '#E0F2FE';
                    e.currentTarget.style.color = '#0369A1';
                  }}
                >
                  <Shuffle size={12} />
                  <span>Switch Login (New Tab)</span>
                </a>
              )}

              {!isProtectedDealerRow(viewingUser) && (
              <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                <button onClick={(e) => handleOpenEditModal(viewingUser, e)} style={{ flex: 1, padding: '5px 8px', borderRadius: '6px', background: '#EEF5F8', border: '1px solid #E2E8F0', color: '#111827', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', cursor: 'pointer' }}>
                  <Edit size={12} /> Edit User
                </button>
                {user?.id !== viewingUser.id && (
                  <button onClick={(e) => handleDelete(viewingUser.id, e)} title="Delete user" style={{ padding: '5px 8px', borderRadius: '6px', background: '#FEF2F2', border: '1px solid #FEE2E2', color: '#DC2626', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
              )}

              {!isProtectedDealerRow(viewingUser) && (
              <button
                onClick={(e) => handleOpenSendCredentials(viewingUser, '', false, e)}
                style={{
                  width: '100%', marginTop: '6px', padding: '6px 10px', borderRadius: '6px',
                  background: '#25D366', border: 'none', color: '#FFFFFF',
                  fontSize: '11px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', cursor: 'pointer',
                  boxShadow: '0 1px 4px rgba(37, 211, 102, 0.2)',
                  transition: 'background 0.2s'
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#20bd5a'}
                onMouseLeave={e => e.currentTarget.style.background = '#25D366'}
              >
                <MessageSquare size={13} />
                <span>Send Credentials via WhatsApp</span>
              </button>
              )}
            </div>

            {/* Details Content */}
            <div style={{ padding: '12px', flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>

              <div>
                <h3 style={{ fontSize: '9.5px', fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>Access & Permissions</h3>
                <div style={{ background: '#EEF5F8', borderRadius: '8px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', border: '1px solid #F1F5F9' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '24px', height: '24px', borderRadius: '5px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #E2E8F0', flexShrink: 0 }}><Building2 size={12} color="#64748B" /></div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: '9.5px', color: '#64748B', fontWeight: 600 }}>Organization</div>
                      <div style={{ fontSize: '11px', color: '#111827', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{viewingUser.org_name || 'None'}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '24px', height: '24px', borderRadius: '5px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #E2E8F0', flexShrink: 0 }}><Users size={12} color="#64748B" /></div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: '9.5px', color: '#64748B', fontWeight: 600 }}>Assigned Groups</div>
                      <div style={{ fontSize: '11px', color: '#111827', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{viewingUser.group_names || '—'}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '24px', height: '24px', borderRadius: '5px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #E2E8F0', flexShrink: 0 }}><Clock size={12} color="#64748B" /></div>
                    <div>
                      <div style={{ fontSize: '9.5px', color: '#64748B', fontWeight: 600 }}>No Data Threshold</div>
                      <div style={{ fontSize: '11px', color: '#111827', fontWeight: 700 }}>{formatNoDataTime(viewingUser.no_data_minutes)}</div>
                    </div>
                  </div>
                  {viewingUser.role === 'dealer' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{ width: '24px', height: '24px', borderRadius: '5px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #E2E8F0', flexShrink: 0 }}><Cpu size={12} color="#ea580c" /></div>
                      <div>
                        <div style={{ fontSize: '9.5px', color: '#64748B', fontWeight: 600 }}>Device Allowance (Licenses)</div>
                        <div style={{ fontSize: '10.5px', color: '#ea580c', fontWeight: 700, marginTop: '2px' }}>
                          Standard: {viewingUser.device_limits?.Basic || 0} &bull; Standard Pro: {viewingUser.device_limits?.Starter || 0} &bull; Advanced: {viewingUser.device_limits?.Advanced || 0} &bull; Premium: {viewingUser.device_limits?.Premium || 0}
                        </div>
                      </div>
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <div style={{ width: '24px', height: '24px', borderRadius: '5px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #E2E8F0', flexShrink: 0, marginTop: '2px' }}><Truck size={12} color="#64748B" /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '9.5px', color: '#64748B', fontWeight: 600, marginBottom: '3px' }}>Accessible Vehicles</div>
                      {vehiclesLoading ? (
                        <div style={{ fontSize: '10.5px', color: '#9ca3af' }}>Loading...</div>
                      ) : userVehicles.length === 0 ? (
                        <div style={{ fontSize: '11px', color: '#111827', fontWeight: 700 }}>—</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {Object.entries(
                            userVehicles.reduce((acc, v) => {
                              const gName = v.group_name || 'General';
                              if (!acc[gName]) acc[gName] = [];
                              acc[gName].push(v);
                              return acc;
                            }, {})
                          ).map(([grpName, vList]) => (
                            <div key={grpName} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#0284C7', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                                Group: {grpName} ({vList.length})
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                                {vList.map(v => (
                                  <span key={`${grpName}-${v.id}`} style={{
                                    padding: '1px 5px', borderRadius: '4px', fontSize: '9.5px', fontWeight: 600,
                                    background: v.is_online ? '#D1FAE5' : '#F1F5F9',
                                    color: v.is_online ? '#059669' : '#475569'
                                  }}>
                                    {v.name}{v.plate ? ` (${v.plate})` : ''}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h3 style={{ fontSize: '9.5px', fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>Account Status</h3>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #F1F5F9' }}>
                  <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 500 }}>Status</span>
                  <span style={{ fontSize: '11px', color: viewingUser.is_active ? '#059669' : '#DC2626', fontWeight: 700 }}>{viewingUser.is_active ? 'Active' : 'Suspended'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
                  <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 500 }}>System Role</span>
                  <span style={{ fontSize: '11px', color: '#111827', fontWeight: 700, textTransform: 'capitalize' }}>{viewingUser.role}</span>
                </div>
              </div>

            </div>
          </div>
        )}
      </div>

      <AddUserModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={handleCreateOrUpdate}
        editingUser={selectedUserForEdit}
        orgs={orgs}
        users={users}
      />

      <SendCredentialsModal
        isOpen={credentialsModalOpen}
        onClose={() => setCredentialsModalOpen(false)}
        initialUser={credentialsTargetUser}
        isNewlyCreated={isNewUserCredentials}
        orgs={orgs}
      />
      <style dangerouslySetInnerHTML={{
        __html: `
        @keyframes fadeInRight {
          from { opacity: 0; transform: translateX(20px); }
          to { opacity: 1; transform: translateX(0); }
        }
      `}} />
    </div>
  );
};

export default UsersAdminPage;
