import axiosInstance from './axios';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export function resolveAttachmentUrl(storagePath) {
  if (!storagePath) return '';
  if (storagePath.startsWith('http://') || storagePath.startsWith('https://')) {
    return storagePath;
  }
  const cleanBase = API_BASE.replace(/\/+$/, '');
  const cleanPath = storagePath.startsWith('/') ? storagePath : `/${storagePath}`;
  return `${cleanBase}${cleanPath}`;
}

export const TICKET_CATEGORIES = [
  { value: 'gps_offline', label: 'GPS / Device Offline' },
  { value: 'fuel_sensor', label: 'Fuel Sensor / Calibration' },
  { value: 'live_tracking', label: 'Live Tracking / Map' },
  { value: 'alerts', label: 'Alerts & Notifications' },
  { value: 'reports_billing', label: 'Reports / Billing / License' },
  { value: 'app_bug', label: 'Web / Mobile App Issue' },
  { value: 'other', label: 'Other' },
];

export const TICKET_PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'critical', label: 'Critical' },
];

export const TICKET_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'waiting_on_customer', label: 'Waiting on Customer' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

export const ticketsApi = {
  list: (params = {}) =>
    axiosInstance.get('/api/tickets', { params }).then((res) => res.data),

  getById: (id) =>
    axiosInstance.get(`/api/tickets/${id}`).then((res) => res.data),

  create: (formData, onUploadProgress) =>
    axiosInstance
      .post('/api/tickets', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120000,
        onUploadProgress,
      })
      .then((res) => res.data),

  addMessage: (id, formData, onUploadProgress) =>
    axiosInstance
      .post(`/api/tickets/${id}/messages`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120000,
        onUploadProgress,
      })
      .then((res) => res.data),

  update: (id, payload) =>
    axiosInstance.patch(`/api/tickets/${id}`, payload).then((res) => res.data),

  getSupportAgents: () =>
    axiosInstance.get('/api/tickets/support-agents').then((res) => res.data),

  listAlertContacts: () =>
    axiosInstance.get('/api/tickets/alert-contacts').then((res) => res.data),

  createAlertContact: (payload) =>
    axiosInstance.post('/api/tickets/alert-contacts', payload).then((res) => res.data),

  toggleAlertContact: (contactId, isActive) =>
    axiosInstance
      .patch(`/api/tickets/alert-contacts/${contactId}`, { is_active: isActive })
      .then((res) => res.data),

  deleteAlertContact: (contactId) =>
    axiosInstance.delete(`/api/tickets/alert-contacts/${contactId}`).then((res) => res.data),
};
