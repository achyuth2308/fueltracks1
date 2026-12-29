import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { initialReportRange, useReportRangePersist } from '../utils/reportDateRange';
import axiosInstance from '../api/axios';
import * as vehicleApi from '../api/vehicleApi';
import { getLocalDateString } from '../utils/dateUtils';
import { hasVehicleFuelCapability } from '../utils/licenseUtils';
import { getVehicleTanksInfo } from '../utils/tankUtils';

const getDefaultStartDate = () => {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return getLocalDateString(d);
};

export const formatDisplayDate = (isoDate) => {
  if (!isoDate) return '-';
  const parts = String(isoDate).split('-');
  return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : isoDate;
};

/**
 * Shared state, IST query builder, and lazy per-vehicle daily breakdown loader
 * for Fuel Consumption, KMPL Mileage, and LPH Burn Rate collapsible reports.
 */
export function useFuelBreakdownReport(endpoint, reportLabel) {
  const [startDate, setStartDate] = useState(() => initialReportRange('today').start);
  const [endDate, setEndDate] = useState(() => initialReportRange('today').end);
  useReportRangePersist(startDate, endDate);
  const [selectedVehicle, setSelectedVehicle] = useState('ALL');
  const [selectedGroup, setSelectedGroup] = useState('All');
  const [selectedSensor, setSelectedSensor] = useState('all');
  const [vehicles, setVehicles] = useState([]);
  const [groups, setGroups] = useState([]);
  const [allRows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [expandedVehicles, setExpandedVehicles] = useState({});
  const [dailyBreakdowns, setDailyBreakdowns] = useState({});
  const [loadingBreakdowns, setLoadingBreakdowns] = useState({});

  const groupsRef = useRef(groups);
  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  useEffect(() => {
    let active = true;
    const loadVehicles = async () => {
      try {
        const [vRes, gRes] = await Promise.all([
          vehicleApi.getVehicles(),
          axiosInstance.get('/api/admin/groups').catch(() => ({ data: { data: [] } })),
        ]);
        if (!active) return;
        const list = vRes?.data?.data || vRes?.data || vRes || [];
        setVehicles(Array.isArray(list) ? list : []);
        const gList = gRes?.data?.data || gRes?.data || [];
        const normalizedGroups = Array.isArray(gList) ? gList : [];
        groupsRef.current = normalizedGroups;
        setGroups(normalizedGroups);
      } catch (err) {
        console.error(`Failed to load vehicles for ${reportLabel}:`, err);
      }
    };
    loadVehicles();
    return () => { active = false; };
  }, [reportLabel]);

  const fuelVehicles = useMemo(() => {
    return vehicles.filter((v) => hasVehicleFuelCapability(v));
  }, [vehicles]);

  const dualSensorInfo = useMemo(() => {
    if (selectedVehicle && selectedVehicle !== 'ALL') {
      const veh = fuelVehicles.find((v) => String(v.id) === String(selectedVehicle));
      return veh ? getVehicleTanksInfo(veh) : { hasTwoTanks: false, isMultiTank: false };
    }
    const dualVeh = fuelVehicles.find((v) => getVehicleTanksInfo(v).hasTwoTanks);
    return dualVeh ? getVehicleTanksInfo(dualVeh) : { hasTwoTanks: false, isMultiTank: false };
  }, [fuelVehicles, selectedVehicle]);

  useEffect(() => {
    if (!dualSensorInfo.hasTwoTanks && selectedSensor !== 'all') {
      setSelectedSensor('all');
    }
  }, [dualSensorInfo.hasTwoTanks, selectedSensor]);

  // The API returns every vehicle; keep only fuel-capable ones.
  const rows = useMemo(() => {
    const ids = new Set(fuelVehicles.map((v) => String(v.id)));
    return allRows.filter((r) => ids.has(String(r.vehicle_id)));
  }, [allRows, fuelVehicles]);

  const handleStartDateChange = useCallback((isoDate) => {
    setStartDate(isoDate);
    setEndDate((prev) => (prev && isoDate > prev ? isoDate : prev));
  }, []);

  const handleEndDateChange = useCallback((isoDate) => {
    setEndDate(isoDate);
    setStartDate((prev) => (prev && isoDate < prev ? isoDate : prev));
  }, []);

  const applyPreset = useCallback((days) => {
    const end = new Date();
    const start = new Date();
    if (days === 1) {
      start.setDate(start.getDate() - 1);
      end.setDate(end.getDate() - 1);
    } else if (days > 0) {
      start.setDate(start.getDate() - days);
    }
    setStartDate(getLocalDateString(start));
    setEndDate(getLocalDateString(end));
  }, []);

  const loadVehicleDailyBreakdown = useCallback(async (vId) => {
    if (!vId || vId === 'ALL') return;
    const cacheKey = `${vId}|${startDate}|${endDate}|${selectedSensor}`;
    setLoadingBreakdowns((prev) => ({ ...prev, [vId]: true }));
    try {
      const params = new URLSearchParams({
        vehicleId: vId,
        startDate: `${startDate}T00:00:00+05:30`,
        endDate: `${endDate}T23:59:59.999+05:30`,
        includeToday: 'true',
        groupByDate: 'true',
      });
      if (selectedSensor === '1' || selectedSensor === '2') {
        params.append('sensor', selectedSensor);
      }
      const res = await axiosInstance.get(`${endpoint}?${params.toString()}`);
      const list = res?.data?.success && Array.isArray(res?.data?.data) ? res.data.data : [];
      setDailyBreakdowns((prev) => ({ ...prev, [cacheKey]: list }));
    } catch (err) {
      console.error(`Failed to load daily breakdown for ${reportLabel}:`, err);
      setDailyBreakdowns((prev) => ({ ...prev, [cacheKey]: [] }));
    } finally {
      setLoadingBreakdowns((prev) => ({ ...prev, [vId]: false }));
    }
  }, [endpoint, reportLabel, startDate, endDate, selectedSensor]);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        startDate: `${startDate}T00:00:00+05:30`,
        endDate: `${endDate}T23:59:59.999+05:30`,
        includeToday: 'true',
      });
      if (selectedSensor === '1' || selectedSensor === '2') {
        params.append('sensor', selectedSensor);
      }
      if (selectedVehicle && selectedVehicle !== 'ALL') {
        params.append('vehicleId', selectedVehicle);
      } else if (selectedGroup && selectedGroup !== 'All') {
        const grp = groupsRef.current.find(
          (g) => g.name === selectedGroup || String(g.id) === String(selectedGroup)
        );
        if (grp?.id) params.append('groupId', grp.id);
      }
      const res = await axiosInstance.get(`${endpoint}?${params.toString()}`);
      const data = res?.data?.data || [];
      const normalized = Array.isArray(data) ? data : [];
      setRows(normalized);
      setExpandedVehicles({});
      setDailyBreakdowns({});
      if (selectedVehicle && selectedVehicle !== 'ALL') {
        loadVehicleDailyBreakdown(selectedVehicle);
      }
    } catch (err) {
      console.error(`Failed to fetch ${reportLabel}:`, err);
      setError(err?.response?.data?.error || `Failed to load ${reportLabel}`);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [endpoint, reportLabel, startDate, endDate, selectedVehicle, selectedGroup, selectedSensor, loadVehicleDailyBreakdown]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const toggleVehicle = useCallback((vId) => {
    if (!vId) return;
    const willExpand = !expandedVehicles[vId];
    setExpandedVehicles((prev) => ({ ...prev, [vId]: willExpand }));
    if (willExpand) {
      const cacheKey = `${vId}|${startDate}|${endDate}|${selectedSensor}`;
      if (!dailyBreakdowns[cacheKey] && !loadingBreakdowns[vId]) {
        loadVehicleDailyBreakdown(vId);
      }
    }
  }, [expandedVehicles, startDate, endDate, selectedSensor, dailyBreakdowns, loadingBreakdowns, loadVehicleDailyBreakdown]);

  const handleSidebarSelect = useCallback((id, meta) => {
    if (meta?.isAllInGroup) {
      setSelectedGroup(meta.groupName || 'All');
      setSelectedVehicle('ALL');
    } else {
      setSelectedGroup('All');
      setSelectedVehicle(id || 'ALL');
    }
  }, []);

  return {
    startDate,
    endDate,
    selectedVehicle,
    setSelectedVehicle,
    selectedGroup,
    selectedSensor,
    setSelectedSensor,
    dualSensorInfo,
    vehicles,
    fuelVehicles,
    groups,
    rows,
    loading,
    error,
    expandedVehicles,
    dailyBreakdowns,
    loadingBreakdowns,
    handleStartDateChange,
    handleEndDateChange,
    applyPreset,
    fetchReport,
    toggleVehicle,
    handleSidebarSelect,
  };
}
