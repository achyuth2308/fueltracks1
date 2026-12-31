import axiosInstance from './axios';

export const getVehicles = async (params = {}) => {
  const response = await axiosInstance.get('/api/vehicles', { params });
  return response.data;
};
export const fetchVehicles = getVehicles;

export const getTodayMetrics = async () => {
  if (getTodayMetrics._cache && (Date.now() - getTodayMetrics._cacheTs) < 3000) return getTodayMetrics._cache;
  if (!getTodayMetrics._inflight) {
    getTodayMetrics._inflight = axiosInstance.get('/api/vehicles/today-metrics')
      .then((r) => { getTodayMetrics._cache = r.data; getTodayMetrics._cacheTs = Date.now(); return r; })
      .finally(() => { getTodayMetrics._inflight = null; });
  }
  const response = await getTodayMetrics._inflight;
  return response.data;
};

export const getVehicleById = async (id) => {
  const response = await axiosInstance.get(`/api/vehicles/${id}`);
  return response.data;
};

export const createVehicle = async (data) => {
  const response = await axiosInstance.post('/api/vehicles', data);
  return response.data;
};

export const updateVehicle = async (id, data) => {
  const response = await axiosInstance.put(`/api/vehicles/${id}`, data);
  return response.data;
};

export const setVehicleDisplaySerial = async (id, serialNo) => {
  const response = await axiosInstance.put(`/api/vehicles/${id}/display-serial`, { serialNo });
  return response.data;
};

export const deleteVehicle = async (id) => {
  const response = await axiosInstance.delete(`/api/vehicles/${id}`);
  return response.data;
};

export const migrateVehicle = async (id, data) => {
  const payload = typeof data === 'string' ? { newImei: data } : data;
  const response = await axiosInstance.post(`/api/vehicles/${id}/migrate`, payload);
  return response.data;
};

export const bulkAssignGroups = async (vehicleIds, groupIds, mode = 'replace') => {
  const response = await axiosInstance.post('/api/vehicles/bulk-assign-groups', { vehicleIds, groupIds, mode });
  return response.data;
};

export const getVehicleHistory = async (id, params = {}) => {
  // History can return large payloads — use 60s timeout to prevent false logouts
  const response = await axiosInstance.get(`/api/vehicles/${id}/history`, { params, timeout: 60000 });
  return response.data;
};

export const getVehicleRoute = async (id, params = {}) => {
  const key = `${id}:${params.startDate || ''}:${params.endDate || ''}`;
  if (!getVehicleRoute._inflight) getVehicleRoute._inflight = new Map();
  if (!getVehicleRoute._cache) getVehicleRoute._cache = new Map();

  const cached = getVehicleRoute._cache.get(key);
  if (cached && (Date.now() - cached.ts) < 5000) {
    return cached.data;
  }
  const existing = getVehicleRoute._inflight.get(key);
  if (existing) return existing;

  // Route data can be 300KB+ — use 60s timeout to prevent false logouts
  const req = axiosInstance.get(`/api/vehicles/${id}/route`, { params, timeout: 60000 })
    .then((response) => {
      if (getVehicleRoute._cache.size > 50) getVehicleRoute._cache.clear();
      getVehicleRoute._cache.set(key, { data: response.data, ts: Date.now() });
      return response.data;
    })
    .finally(() => {
      getVehicleRoute._inflight.delete(key);
    });

  getVehicleRoute._inflight.set(key, req);
  return req;
};

export const getVehicleReport = async (id, params = {}) => {
  const response = await axiosInstance.get(`/api/vehicles/${id}/report`, { params });
  return response.data;
};

export const getVehicleAlerts = async (id, params = {}) => {
  const response = await axiosInstance.get(`/api/vehicles/${id}/alerts`, { params });
  return response.data;
};

export const setVehicleImmobilizer = async (id, action) => {
  const response = await axiosInstance.post(`/api/vehicles/${id}/immobilizer`, { action });
  return response.data;
};

export const addUserToVehicle = async (id, data) => {
  const response = await axiosInstance.post(`/api/vehicles/${id}/add-user`, data);
  return response.data;
};

export const calibrateVehicle = async (id, data) => {
  const response = await axiosInstance.post(`/api/vehicles/${id}/calibrate`, data);
  return response.data;
};

export const renameVehicle = async (id, name) => {
  const response = await axiosInstance.post(`/api/vehicles/${id}/rename`, { name });
  return response.data;
};

export const reprocessVehicle = async (id, date) => {
  const response = await axiosInstance.post(`/api/vehicles/${id}/reprocess`, { date });
  return response.data;
};

export const updateVehicleSettings = async (id, data) => {
  const response = await axiosInstance.patch(`/api/vehicles/${id}/settings`, data);
  return response.data;
};

// RC Document Scanner (OCR)
export const scanRcDocument = async (formData) => {
  const response = await axiosInstance.post('/api/vehicles/scan-rc', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return response.data;
};

// Road path for GPS gaps: gaps = [{ a:[lat,lng], b:[lat,lng] }] -> [{ path:[[lat,lng],...] | null }]
export const snapRouteGaps = async (gaps) => {
  const res = await axiosInstance.post('/api/vehicles/snap-gaps', { gaps }, { timeout: 30000 });
  return (res.data && res.data.data) || [];
};
