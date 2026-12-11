import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Fuel, 
  Gauge, 
  Activity, 
  Zap, 
  Clock, 
  Calendar, 
  RefreshCw, 
  Search, 
  ChevronDown, 
  ChevronLeft,
  ChevronRight,
  TrendingUp, 
  TrendingDown, 
  AlertCircle, 
  CheckCircle2, 
  Sliders, 
  Download, 
  Maximize2, 
  Layers, 
  MapPin, 
  Info,
  Flame,
  ArrowUpRight,
  ArrowDownRight,
  Compass,
  Check,
  Users,
  Database,
  RotateCcw,
  FileSpreadsheet,
  FileText,
  X,
  ArrowUpDown
} from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Brush,
  ReferenceDot,
  ReferenceArea,
  ReferenceLine
} from 'recharts';
import { motion, AnimatePresence } from 'framer-motion';
import axiosInstance from '../../api/axios';
import { formatLocalTime, formatLocalDate } from '../../utils/dateUtils';
import { hasVehicleFuelCapability } from '../../utils/licenseUtils';
import { getVehicleTanksInfo } from '../../utils/tankUtils';

// Helper to format IST strings cleanly
// Get portal/dealer brand name for PDF headers (white-label support)
function getPortalBrandName() {
  try {
    const stored = sessionStorage.getItem('activeBrandProfile');
    if (stored) {
      const p = JSON.parse(stored);
      if (p && p.brand_name) return p.brand_name;
    }
    const orgName = sessionStorage.getItem('activeOrgName');
    if (orgName && orgName.toLowerCase() !== 'fueltracks platform') return orgName;
  } catch(e) {}
  return 'GPS Telematics';
}

function formatIST(isoString) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  } catch (e) {
    return '—';
  }
}

function formatDateIST(isoString) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch (e) {
    return '—';
  }
}

// Clean X-Axis tick formatter: converts "01:33:23 pm" into "01:33 PM"
function formatXAxisTick(val) {
  if (!val) return '';
  const match = String(val).match(/^(?:(\d{2} [A-Za-z]{3}) )?(\d{1,2}:\d{2}):\d{2}\s*([ap]m)?$/i);
  if (match) {
    const t = `${match[2]} ${match[3] ? match[3].toUpperCase() : ''}`.trim();
    return match[1] ? `${match[1]}, ${t}` : t;
  }
  return val;
}

// Exact format matching Fuel Fill report: HH:mm:ss DD-MM-YYYY
function formatFullIST(isoString) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '—';
    const time = d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const pad = (n) => String(n).padStart(2, '0');
    return `${time} ${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
  } catch (e) {
    return '—';
  }
}

// Preset range builder
function getPresetRange(preset) {
  const now = new Date();
  const end = new Date(now);
  let start = new Date(now);

  if (preset === 'today') {
    start.setHours(0, 0, 0, 0);
  } else if (preset === 'yesterday') {
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() - 1);
    end.setHours(23, 59, 59, 999);
  } else if (preset === '24h') {
    start.setTime(now.getTime() - 24 * 60 * 60 * 1000);
  } else if (preset === '7d') {
    start.setDate(start.getDate() - 7);
    start.setHours(0, 0, 0, 0);
  }

  const toInput = (d) => {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  return {
    startStr: toInput(start),
    endStr: toInput(end),
    startDate: start.toISOString(),
    endDate: end.toISOString()
  };
}

// Sampling Interval options (matching reference system)
const INTERVAL_OPTIONS = [
  { value: 'raw', label: 'Raw (All Data)' },
  { value: '5m', label: '5 mins', ms: 5 * 60 * 1000 },
  { value: '10m', label: '10 mins', ms: 10 * 60 * 1000 },
  { value: '15m', label: '15 mins', ms: 15 * 60 * 1000 },
  { value: '20m', label: '20 mins', ms: 20 * 60 * 1000 },
  { value: '30m', label: '30 mins', ms: 30 * 60 * 1000 },
  { value: '1h', label: '1 hour', ms: 60 * 60 * 1000 }
];

// Helper to format date-time string in DD/MM/YYYY hh:mm A
function formatDisplayDDMMYYYY(val) {
  if (!val) return 'DD/MM/YYYY --:--';
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return val;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    let hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${day}/${month}/${year} ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
  } catch (e) {
    return val;
  }
}

export default function FuelAnalyticsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const showAdminDiagnostics = 
    user?.role === 'superadmin' || 
    user?.role === 'dealer' || 
    location.pathname.startsWith('/admin') ||
    (typeof window !== 'undefined' && !!(sessionStorage.getItem('adminToken') || localStorage.getItem('adminToken')));
  const [vehicles, setVehicles] = useState([]);
  const [fetchingVehicles, setFetchingVehicles] = useState(true);
  const [selectedVehicle, setSelectedVehicle] = useState(null);
  
  // Auto-scroll ref and list container ref for vehicle dropdown
  const activeVehicleRef = useRef(null);
  const vehicleListContainerRef = useRef(null);

  // Searchable dropdown state
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const dropdownRef = useRef(null);

  // Auto-scroll directly to the currently selected vehicle when opening dropdown
  useEffect(() => {
    if (isDropdownOpen) {
      const timer = setTimeout(() => {
        if (activeVehicleRef.current) {
          activeVehicleRef.current.scrollIntoView({
            block: 'center',
            behavior: 'smooth'
          });
        }
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [isDropdownOpen]);

  // Group selection state
  const [groups, setGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState('all');
  const [isGroupDropdownOpen, setIsGroupDropdownOpen] = useState(false);
  const [groupSearchQuery, setGroupSearchQuery] = useState('');
  const groupDropdownRef = useRef(null);

  // Time filters & Sampling Interval
  const [activePreset, setActivePreset] = useState('today');
  const [customStart, setCustomStart] = useState(() => getPresetRange('today').startStr);
  const [customEnd, setCustomEnd] = useState(() => getPresetRange('today').endStr);
  const [selectedInterval, setSelectedInterval] = useState('raw');

  // Date input refs for reliable 100% calendar popup click
  const startInputRef = useRef(null);
  const endInputRef = useRef(null);

  // Helper for max datetime limit (current local time)
  const getMaxDateTimeLocal = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  };
  const maxDateTime = getMaxDateTimeLocal();

  // Data state
  const [loading, setLoading] = useState(false);
  const [historyPoints, setHistoryPoints] = useState([]);
  const [error, setError] = useState(null);

  // Dual-sensor / Dual-tank graph selector (1 = Sensor 1, 2 = Sensor 2; no Combined option)
  const [activeSensor, setActiveSensor] = useState(1);

  // Chart view toggles (Filtered Fuel Data selected by default)
  const [showAllFuel, setShowAllFuel] = useState(false);
  const [showFilteredFuel, setShowFilteredFuel] = useState(true);
  const [showNormalize, setShowNormalize] = useState(false);
  const [showEngine, setShowEngine] = useState(false);
  const [showSpeed, setShowSpeed] = useState(false);

  // Dedicated Event Layers & Intelligence (Refill, Theft, Consumption)
  const [showRefillEvents, setShowRefillEvents] = useState(true);
  const [showTheftEvents, setShowTheftEvents] = useState(true);
  const [showConsumptionLayer, setShowConsumptionLayer] = useState(true);

  // On-Demand Bottom Table Selection State ('raw' | 'refills' | 'consumption' | null)
  const [activeTableTab, setActiveTableTab] = useState(null);
  const [rawSearchQuery, setRawSearchQuery] = useState('');
  const [rawSortOrder, setRawSortOrder] = useState('desc');
  const [rawPageSize, setRawPageSize] = useState('all');
  const [rawCurrentPage, setRawCurrentPage] = useState(1);

  // Graph card ref & interactive point inspection from raw telemetry stream
  const graphCardRef = useRef(null);
  const [selectedTelemetryPoint, setSelectedTelemetryPoint] = useState(null);

  useEffect(() => {
    setActiveSensor(1);
    setSelectedTelemetryPoint(null);
  }, [selectedVehicle?.id]);

  const handleRowClick = (r) => {
    setSelectedTelemetryPoint(r);
    if (graphCardRef.current) {
      graphCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Consumption Rate Table Filter Controls
  const [consumptionMileageInput, setConsumptionMileageInput] = useState(5);
  const [consumptionIgnitionFilter, setConsumptionIgnitionFilter] = useState('all'); // 'all' | 'on' | 'off'
  const [consumptionExcessOnly, setConsumptionExcessOnly] = useState(false);

  // Close dropdowns on outside click
  useEffect(() => {
    if (!showAdminDiagnostics) {
      setShowAllFuel(false);
      setShowNormalize(false);
    }
  }, [showAdminDiagnostics]);

  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
      if (groupDropdownRef.current && !groupDropdownRef.current.contains(event.target)) {
        setIsGroupDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // 1. Fetch all user vehicles and groups on mount
  useEffect(() => {
    const fetchInitialData = async () => {
      setFetchingVehicles(true);
      try {
        const [vehiclesRes, groupsRes] = await Promise.allSettled([
          axiosInstance.get('/api/vehicles'),
          axiosInstance.get('/api/admin/groups')
        ]);

        let list = [];
        if (vehiclesRes.status === 'fulfilled') {
          list = Array.isArray(vehiclesRes.value?.data?.data)
            ? vehiclesRes.value.data.data
            : (Array.isArray(vehiclesRes.value?.data?.vehicles) ? vehiclesRes.value.data.vehicles : []);
          setVehicles(list);
          if (list.length > 0 && !selectedVehicle) {
            const fuelOnly = list.filter(v => hasVehicleFuelCapability(v));
            // Only sensor vehicles are valid here; never fall back to non-fuel vehicles.
            if (fuelOnly.length > 0) setSelectedVehicle(fuelOnly[0]);
          }
        }

        if (groupsRes.status === 'fulfilled') {
          const gList = Array.isArray(groupsRes.value?.data?.data)
            ? groupsRes.value.data.data
            : (Array.isArray(groupsRes.value?.data?.groups) ? groupsRes.value.data.groups : []);
          setGroups(gList);
        }
      } catch (err) {
        console.error('Failed to load initial vehicles/groups:', err);
      } finally {
        setFetchingVehicles(false);
      }
    };
    fetchInitialData();
  }, []);

  // 2. Fetch History Points when selected vehicle or date changes
  const fetchVehicleFuelData = async (overrideStart, overrideEnd) => {
    if (!selectedVehicle?.id) return;
    setError(null);

    const s = overrideStart || customStart;
    const e = overrideEnd || customEnd;

    // Strict boundary validation
    const sDate = new Date(s);
    const eDate = new Date(e);
    const now = new Date();

    if (sDate > eDate) {
      setError('"From" date cannot be after "To" date.');
      return;
    }
    if (sDate > now) {
      setError('Selected date cannot be in the future.');
      return;
    }

    setLoading(true);

    try {
      let startIso, endIso;
      try {
        startIso = sDate.toISOString();
        endIso = eDate.toISOString();
      } catch (err) {
        const p = getPresetRange('today');
        startIso = p.startDate;
        endIso = p.endDate;
      }

      // Fetch full high-resolution history with zero-overhead smart sampling across entire date range
      const res = await axiosInstance.get(`/api/vehicles/${selectedVehicle.id}/history`, {
        params: {
          startDate: startIso,
          endDate: endIso,
          sample: true,
          noCount: true,
          maxPoints: 500
        }
      });

      if (res.data?.success && Array.isArray(res.data.data)) {
        setHistoryPoints(res.data.data);
      } else {
        setHistoryPoints([]);
      }
    } catch (err) {
      console.error('Failed to fetch fuel history:', err);
      setError('Unable to load fuel telemetry for the selected period.');
      setHistoryPoints([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectPreset = (presetId) => {
    setActivePreset(presetId);
    const range = getPresetRange(presetId);
    setCustomStart(range.startStr);
    setCustomEnd(range.endStr);
    fetchVehicleFuelData(range.startStr, range.endStr);
  };

  useEffect(() => {
    fetchVehicleFuelData();
  }, [selectedVehicle?.id]);

  // Available groups strictly matching authorized user groups from API (same as Dashboard)
  const availableGroups = useMemo(() => {
    // 1. If user has official groups from /api/admin/groups, use them exclusively
    if (groups && groups.length > 0) {
      const list = groups.map(g => {
        const targetName = (g.name || '').trim().toLowerCase();
        const count = vehicles.filter(v =>
          (Array.isArray(v.groups) && v.groups.some(vg => String(vg.id) === String(g.id) || (vg.name && vg.name.trim().toLowerCase() === targetName))) ||
          (Array.isArray(g.vehicles) && g.vehicles.some(gv => gv.id === v.id)) ||
          (v.group_id && String(v.group_id) === String(g.id)) ||
          (v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(targetName))
        ).length;

        return {
          id: String(g.id),
          name: g.name,
          count
        };
      }).sort((a, b) => a.name.localeCompare(b.name));

      // Calculate unassigned vehicles (vehicles that do not match ANY of the user's groups)
      const assignedIds = new Set();
      groups.forEach(g => {
        const targetName = (g.name || '').trim().toLowerCase();
        vehicles.forEach(v => {
          const matches = (
            (Array.isArray(v.groups) && v.groups.some(vg => String(vg.id) === String(g.id) || (vg.name && vg.name.trim().toLowerCase() === targetName))) ||
            (Array.isArray(g.vehicles) && g.vehicles.some(gv => gv.id === v.id)) ||
            (v.group_id && String(v.group_id) === String(g.id)) ||
            (v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(targetName))
          );
          if (matches) assignedIds.add(v.id);
        });
      });
      const unassignedCount = vehicles.filter(v => !assignedIds.has(v.id)).length;

      return { list, unassignedCount };
    }

    // 2. Fallback: If user has 0 assigned groups from API, discover from vehicles
    const map = new Map();
    vehicles.forEach(v => {
      if (Array.isArray(v.groups) && v.groups.length > 0) {
        v.groups.forEach(vg => {
          if (vg && (vg.id || vg.name)) {
            const id = String(vg.id || vg.name);
            if (!map.has(id)) {
              map.set(id, { id, name: vg.name || 'Unnamed Group', count: 0 });
            }
          }
        });
      } else if (v.group_name) {
        v.group_name.split(',').forEach(gn => {
          const clean = gn.trim();
          if (clean) {
            const key = clean.toLowerCase();
            const existing = Array.from(map.values()).find(m => m.name.toLowerCase() === key);
            if (!existing) {
              map.set(clean, { id: clean, name: clean, count: 0 });
            }
          }
        });
      }
    });

    vehicles.forEach(v => {
      map.forEach((gObj, gId) => {
        const targetName = gObj.name.trim().toLowerCase();
        const matches = (
          (Array.isArray(v.groups) && v.groups.some(vg => String(vg.id) === gId || (vg.name && vg.name.trim().toLowerCase() === targetName))) ||
          (v.group_id && String(v.group_id) === gId) ||
          (v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(targetName))
        );
        if (matches) gObj.count++;
      });
    });

    const list = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    return { list, unassignedCount: 0 };
  }, [groups, vehicles]);

  // Only fuel-capable vehicles are relevant for Fuel Analytics
  const fuelCapableVehicles = useMemo(() => {
    return vehicles.filter(v => hasVehicleFuelCapability(v));
  }, [vehicles]);

  // Vehicles belonging to the selected group
  const vehiclesInSelectedGroup = useMemo(() => {
    if (selectedGroupId === 'all') return fuelCapableVehicles;

    if (selectedGroupId === '__unassigned__') {
      const assignedIds = new Set();
      availableGroups.list.forEach(g => {
        const targetName = g.name.trim().toLowerCase();
        fuelCapableVehicles.forEach(v => {
          const matches = (
            (Array.isArray(v.groups) && v.groups.some(vg => String(vg.id) === String(g.id) || (vg.name && vg.name.trim().toLowerCase() === targetName))) ||
            (v.group_id && String(v.group_id) === String(g.id)) ||
            (v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(targetName))
          );
          if (matches) assignedIds.add(v.id);
        });
      });
      return fuelCapableVehicles.filter(v => !assignedIds.has(v.id));
    }

    const currentGroup = availableGroups.list.find(g => g.id === selectedGroupId);
    const targetName = currentGroup?.name?.trim()?.toLowerCase();

    return fuelCapableVehicles.filter(v => {
      const matchArray = Array.isArray(v.groups) && v.groups.some(vg => 
        String(vg.id) === String(selectedGroupId) || (targetName && vg.name?.trim()?.toLowerCase() === targetName)
      );
      const matchId = v.group_id && String(v.group_id) === String(selectedGroupId);
      const matchName = targetName && v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(targetName);
      return matchArray || matchId || matchName;
    });
  }, [fuelCapableVehicles, selectedGroupId, availableGroups]);

  // Search filtered vehicles (within selected group)
  const filteredVehicles = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return vehiclesInSelectedGroup;
    return vehiclesInSelectedGroup.filter(v => 
      (v.plate && v.plate.toLowerCase().includes(q)) ||
      (v.name && v.name.toLowerCase().includes(q)) ||
      (v.imei && v.imei.toLowerCase().includes(q))
    );
  }, [vehiclesInSelectedGroup, searchQuery]);

  // Filtered groups inside group dropdown search
  const filteredGroupsList = useMemo(() => {
    const q = groupSearchQuery.toLowerCase().trim();
    if (!q) return availableGroups.list;
    return availableGroups.list.filter(g => g.name.toLowerCase().includes(q));
  }, [availableGroups.list, groupSearchQuery]);

  // Selected group label
  const selectedGroupLabel = useMemo(() => {
    if (selectedGroupId === 'all') return 'All Groups';
    if (selectedGroupId === '__unassigned__') return 'Unassigned';
    const match = availableGroups.list.find(g => g.id === selectedGroupId);
    return match ? match.name : 'All Groups';
  }, [selectedGroupId, availableGroups.list]);

  // Handle group selection change
  const handleSelectGroup = (groupId) => {
    setSelectedGroupId(groupId);
    setIsGroupDropdownOpen(false);
    setGroupSearchQuery('');

    let nextVehicles = fuelCapableVehicles;
    if (groupId === '__unassigned__') {
      nextVehicles = fuelCapableVehicles.filter(v => (!v.groups || v.groups.length === 0) && !v.group_name && !v.group_id);
    } else if (groupId !== 'all') {
      const currentGroup = availableGroups.list.find(g => g.id === groupId);
      const targetName = currentGroup?.name?.trim()?.toLowerCase();
      nextVehicles = fuelCapableVehicles.filter(v => {
        const matchArray = Array.isArray(v.groups) && v.groups.some(vg => 
          String(vg.id) === String(groupId) || (targetName && vg.name?.trim()?.toLowerCase() === targetName)
        );
        const matchId = v.group_id && String(v.group_id) === String(groupId);
        const matchName = targetName && v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(targetName);
        return matchArray || matchId || matchName;
      });
    }

    // Always select the first / default vehicle present in the newly selected group
    if (nextVehicles.length > 0) {
      setSelectedVehicle(nextVehicles[0]);
    } else {
      setSelectedVehicle(null);
      setHistoryPoints([]);
    }
  };

  // Dual-tank / Dual-sensor detection for the active vehicle
  const vehicleTanksInfo = useMemo(() => getVehicleTanksInfo(selectedVehicle), [selectedVehicle]);

  const hasDualSensors = useMemo(() => {
    if (vehicleTanksInfo.hasTwoTanks) return true;
    return historyPoints.some(pt =>
      pt?.tanks && (
        Object.keys(pt.tanks).length >= 2 ||
        pt.tanks?.[1]?.sensor2Litres != null ||
        pt.tanks?.['1']?.sensor2Litres != null
      )
    );
  }, [vehicleTanksInfo.hasTwoTanks, historyPoints]);

  // Tank size from vehicle metadata for the active sensor (never combined on sensor graph)
  const tankCapacity = useMemo(() => {
    const meta = selectedVehicle?.metadata || {};
    const fuelCal = meta.fuelCalibration || meta.fuel || {};
    if (hasDualSensors) {
      if (vehicleTanksInfo.isMultiTank) {
        const tKey = String(activeSensor);
        const tCfg = fuelCal.tanks?.[tKey] || fuelCal.tanks?.[activeSensor];
        const perTankCap = parseFloat(tCfg?.tankSize || (activeSensor === 1 ? vehicleTanksInfo.tank1?.capacity : vehicleTanksInfo.tank2?.capacity));
        if (!isNaN(perTankCap) && perTankCap > 0) return Math.round(perTankCap * 10) / 10;
      } else {
        const t1Cfg = fuelCal.tanks?.['1'] || fuelCal.tanks?.[1];
        const singleTankCap = parseFloat(t1Cfg?.tankSize || vehicleTanksInfo.tank1?.capacity || fuelCal.tankSize || meta.tankSize || meta.tankCapacity);
        if (!isNaN(singleTankCap) && singleTankCap > 0) return Math.round(singleTankCap * 10) / 10;
      }
    }
    const t1 = fuelCal.tanks?.['1'] || fuelCal.tanks?.[1];
    const size = t1?.tankSize || fuelCal.tankSize || meta.tankSize || meta.tankCapacity || 400;
    return parseFloat(size) || 400;
  }, [selectedVehicle, hasDualSensors, vehicleTanksInfo, activeSensor]);

  // Resolve calibration settings for the active sensor (1 or 2)
  const getSensorCalibrationConfig = (cal, sensorIdx) => {
    const key = String(sensorIdx);
    if (vehicleTanksInfo.isMultiTank) {
      return cal.tanks?.[key] || cal.tanks?.[sensorIdx] || cal.tanks?.[`tank${sensorIdx}`] || cal;
    }
    const t1 = cal.tanks?.['1'] || cal.tanks?.[1] || cal;
    return t1.sensors?.[key] || t1.sensors?.[sensorIdx] || cal.sensors?.[key] || cal.sensors?.[sensorIdx] || t1 || cal;
  };

  // Thresholds from Edit Calibration: minFilling (refuels) & minTheft (thefts/drains)
  const refuelThreshold = useMemo(() => {
    const meta = selectedVehicle?.metadata || {};
    const fuelCal = meta.fuelCalibration || meta.fuel || {};
    return parseFloat(fuelCal.minFilling) || 9.0;
  }, [selectedVehicle]);

  const theftThreshold = useMemo(() => {
    const meta = selectedVehicle?.metadata || {};
    const fuelCal = meta.fuelCalibration || meta.fuel || {};
    return parseFloat(fuelCal.minTheft) || 5.0;
  }, [selectedVehicle]);

  // Calibration helper if fuel is raw ADC in points
  const calibrateFuelValue = (rawFuel, pointDeviceTime, sensorIdx = activeSensor, cap = tankCapacity) => {
    if (rawFuel == null || isNaN(rawFuel)) return null;
    const num = parseFloat(rawFuel);
    if (isNaN(num)) return null;

    // Disconnect & Open-Circuit Guard:
    // BLE offline sends 32767 (0x7FFF), open-circuit analog sends 0 or near 0.
    if (num <= 0 || num === 32767 || num === 0x7FFF) return null;

    const meta = selectedVehicle?.metadata || {};
    const cal = meta.fuelCalibration || meta.fuel || {};
    const sensorCal = getSensorCalibrationConfig(cal, sensorIdx);
    const calUpdatedAt = cal.updatedAt ? new Date(cal.updatedAt).getTime() : 0;
    const ptTime = pointDeviceTime ? new Date(pointDeviceTime).getTime() : 0;

    const points = sensorCal.calibrationPoints || cal.calibrationPoints || cal.tanks?.['1']?.calibrationPoints || cal.tanks?.tank1?.calibrationPoints || [];
    let minCalibratedLtr = 0;
    let minCalibratedAdc = 0;
    let sorted = [];
    if (Array.isArray(points) && points.length >= 2) {
      sorted = points
        .map(p => ({
          adc: parseFloat(p.adcValue !== undefined ? p.adcValue : (p.frequency !== undefined ? p.frequency : p.volt)),
          ltr: parseFloat(p.litres)
        }))
        .filter(p => !isNaN(p.adc) && !isNaN(p.ltr))
        .sort((a, b) => a.adc - b.adc);

      if (sorted.length >= 2) {
        minCalibratedLtr = sorted[0].ltr;
        minCalibratedAdc = sorted[0].adc;
      }
    }

    // Open-Circuit / Disconnected Sensor Floor:
    // If the lowest calibration point is at ground / 0 ADC (<= 20 ADC), receiving num <= minCalibratedLtr
    // represents an open circuit / unplugged probe (0 Volts), NOT real fuel!
    if (minCalibratedLtr > 0 && minCalibratedAdc <= 20 && num <= minCalibratedLtr) {
      return null;
    }

    // If point was recorded after calibration was configured AND is within reasonable tank limits,
    // it was already calibrated by the backend.
    const isAfterCalibration = calUpdatedAt > 0 && ptTime >= calUpdatedAt;
    if (isAfterCalibration && num <= cap * 1.15) {
      return Math.round(num * 10) / 10;
    }

    const sCalType = sensorCal.calibrateType || cal.calibrateType || 'Auto';

    // 1. Direct Calibration (Technoton / Jointech / BLE direct)
    if (sCalType === 'Direct') {
      const mult = parseFloat(sensorCal.directMultiplier ?? cal.directMultiplier ?? 1.0) || 1.0;
      const offset = parseFloat(sensorCal.directOffset ?? cal.directOffset ?? 0.0) || 0.0;
      const unit = sensorCal.directUnit || cal.directUnit || 'Litres';
      const scaled = (num * mult) + offset;
      if (unit === 'Percentage' && cap > 0) {
        return Math.max(0, Math.min(cap, Math.round(((scaled / 100) * cap) * 10) / 10));
      }
      return Math.max(0, cap > 0 ? Math.min(cap, Math.round(scaled * 10) / 10) : Math.round(scaled * 10) / 10);
    }

    // 2. Manual Calibration (Points table)
    if (sorted.length >= 2) {
      // Disconnect guard for manual points:
      // If calibrated empty ADC > 50 and incoming ADC is < 40% of empty ADC, sensor is disconnected/offline
      if (sorted[0].adc > 50 && num < sorted[0].adc * 0.4) {
        return null;
      }

        // If already after calibration and value is in Litres range, don't re-run through ADC curve
        if (isAfterCalibration && num <= sorted[sorted.length - 1].ltr * 1.1) {
          return Math.round(num * 10) / 10;
        }

        if (num <= sorted[0].adc) return sorted[0].ltr;
        if (num >= sorted[sorted.length - 1].adc) return sorted[sorted.length - 1].ltr;

        for (let i = 0; i < sorted.length - 1; i++) {
          const p1 = sorted[i];
          const p2 = sorted[i + 1];
          if (num >= p1.adc && num <= p2.adc) {
            const range = p2.adc - p1.adc;
            const ratio = range !== 0 ? (num - p1.adc) / range : 0;
            const val = p1.ltr + ratio * (p2.ltr - p1.ltr);
            return Math.max(0, Math.min(cap, Math.round(val * 10) / 10));
          }
        }
      }

    // 3. Auto Calibration (minAdc -> maxAdc)
    const emptyAdc = parseFloat(sensorCal.minAdc ?? cal.minAdc ?? meta.fuelEmptyAdc ?? 0);
    const fullAdc = parseFloat(sensorCal.maxAdc ?? cal.maxAdc ?? meta.fuelFullAdc ?? 4095);
    if (cap > 0 && fullAdc !== emptyAdc && !isNaN(emptyAdc) && !isNaN(fullAdc)) {
      if (emptyAdc > 50 && num < emptyAdc * 0.4) {
        return null;
      }
      if (num > cap * 1.15 || !isAfterCalibration) {
        let frac = (num - emptyAdc) / (fullAdc - emptyAdc);
        frac = Math.max(0, Math.min(1, frac));
        return Math.round((cap * frac) * 10) / 10;
      }
    }

    // Fallback: If value is ridiculously large (> 1000) and no points exist
    if (num > 1000) return Math.round((num / 10) * 10) / 10;
    return Math.max(0, Math.min(cap, Math.round(num * 10) / 10));
  };

  // Extract calibrated fuel reading for the active sensor from a GPS history point
  const extractPointSensorFuel = (pt, sensorIdx, cap) => {
    if (!pt) return null;
    if (!hasDualSensors) {
      return pt.fuel != null ? calibrateFuelValue(pt.fuel, pt.device_time, 1, cap) : null;
    }

    const tMap = pt.tanks && typeof pt.tanks === 'object' ? pt.tanks : null;
    const isMultiTankPt = vehicleTanksInfo.isMultiTank || Boolean(tMap && (tMap[2] || tMap['2']));

    if (isMultiTankPt) {
      const tObj = sensorIdx === 2 ? (tMap?.[2] || tMap?.['2']) : (tMap?.[1] || tMap?.['1']);
      if (tObj) {
        if (tObj.litres != null && !isNaN(Number(tObj.litres))) {
          const val = Number(tObj.litres);
          return val >= 0 ? Math.max(0, Math.min(cap, Math.round(val * 10) / 10)) : null;
        }
        if (tObj.sensor1Litres != null && !isNaN(Number(tObj.sensor1Litres))) {
          const val = Number(tObj.sensor1Litres);
          return val >= 0 ? Math.max(0, Math.min(cap, Math.round(val * 10) / 10)) : null;
        }
        if (tObj.sensor1Raw != null) {
          return calibrateFuelValue(tObj.sensor1Raw, pt.device_time, sensorIdx, cap);
        }
      }
      if (sensorIdx === 1) {
        return pt.fuel != null ? calibrateFuelValue(pt.fuel, pt.device_time, 1, cap) : null;
      }
      return pt.fuel2 != null ? calibrateFuelValue(pt.fuel2, pt.device_time, 2, cap) : null;
    }

    // Single tank with 2 sensors
    const t1Obj = tMap?.[1] || tMap?.['1'] || null;
    if (t1Obj) {
      if (sensorIdx === 2) {
        if (t1Obj.sensor2Litres != null && !isNaN(Number(t1Obj.sensor2Litres))) {
          const val = Number(t1Obj.sensor2Litres);
          return val >= 0 ? Math.max(0, Math.min(cap, Math.round(val * 10) / 10)) : null;
        }
        if (t1Obj.sensor2Raw != null) {
          return calibrateFuelValue(t1Obj.sensor2Raw, pt.device_time, 2, cap);
        }
        return pt.fuel2 != null ? calibrateFuelValue(pt.fuel2, pt.device_time, 2, cap) : null;
      }
      if (t1Obj.sensor1Litres != null && !isNaN(Number(t1Obj.sensor1Litres))) {
        const val = Number(t1Obj.sensor1Litres);
        return val >= 0 ? Math.max(0, Math.min(cap, Math.round(val * 10) / 10)) : null;
      }
      if (t1Obj.sensor1Raw != null) {
        return calibrateFuelValue(t1Obj.sensor1Raw, pt.device_time, 1, cap);
      }
      if (t1Obj.litres != null && !isNaN(Number(t1Obj.litres))) {
        const val = Number(t1Obj.litres);
        return val >= 0 ? Math.max(0, Math.min(cap, Math.round(val * 10) / 10)) : null;
      }
    }

    if (sensorIdx === 1) {
      return pt.fuel != null ? calibrateFuelValue(pt.fuel, pt.device_time, 1, cap) : null;
    }
    return pt.fuel2 != null ? calibrateFuelValue(pt.fuel2, pt.device_time, 2, cap) : null;
  };

  // 3. Process Telemetry & Analytics Metrics
  const processedData = useMemo(() => {
    if (!historyPoints.length) {
      return {
        chartData: [],
        startFuel: 0,
        endFuel: 0,
        totalDistance: 0,
        fuelConsumed: 0,
        maxSpeed: 0,
        avgSpeed: 0,
        mileageKmpl: 0,
        idleHours: 0,
        movingHours: 0,
        currentStatus: 'OFF',
        currentSpeed: 0,
        currentFuel: 0,
        refuels: [],
        drops: [],
        sessions: []
      };
    }

    // Sort chronologically (Full dataset)
    const sortedAll = [...historyPoints].sort((a, b) => new Date(a.device_time) - new Date(b.device_time));
    // When the range spans several days the time-only labels are ambiguous (and can repeat): prefix the date.
    const spansDays = sortedAll.length > 1 && formatDateIST(sortedAll[0].device_time) !== formatDateIST(sortedAll[sortedAll.length - 1].device_time);
    const dayPrefix = (iso) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });

    // Optional Sampling Interval bucketing (for chart visualization)
    let sorted = sortedAll;
    if (selectedInterval !== 'raw') {
      const targetOption = INTERVAL_OPTIONS.find(o => o.value === selectedInterval);
      if (targetOption?.ms && sortedAll.length > 0) {
        const intervalMs = targetOption.ms;
        const bucketMap = new Map();
        for (const pt of sortedAll) {
          const t = new Date(pt.device_time).getTime();
          if (isNaN(t)) continue;
          const bucketKey = Math.floor(t / intervalMs);
          // Keep the latest point in each bucket to represent the state at the interval
          bucketMap.set(bucketKey, pt);
        }
        sorted = Array.from(bucketMap.values()).sort((a, b) => new Date(a.device_time) - new Date(b.device_time));
      }
    }

    // 1. First pass: extract calibrated raw sensor fuel and motion states
    const meta = selectedVehicle?.metadata || {};
    const cal = meta.fuelCalibration || meta.fuel || {};
    const activeSensorCal = getSensorCalibrationConfig(cal, activeSensor);
    const calPoints = activeSensorCal.calibrationPoints || cal.calibrationPoints || cal.tanks?.['1']?.calibrationPoints || cal.tanks?.tank1?.calibrationPoints || [];
    let minCalibratedLtr = 0;
    let minCalibratedAdc = 0;
    if (Array.isArray(calPoints) && calPoints.length >= 2) {
      const sp = calPoints
        .map(p => ({
          adc: parseFloat(p.adcValue !== undefined ? p.adcValue : (p.frequency !== undefined ? p.frequency : p.volt)),
          ltr: parseFloat(p.litres)
        }))
        .filter(p => !isNaN(p.adc) && !isNaN(p.ltr))
        .sort((a, b) => a.adc - b.adc);
      if (sp.length >= 2) {
        minCalibratedLtr = sp[0].ltr;
        minCalibratedAdc = sp[0].adc;
      }
    }

    const rawFuels = sorted.map(pt => extractPointSensorFuel(pt, activeSensor, tankCapacity));

    // 2. Speed-Adaptive Anti-Slosh Filter: Window 5 Median + Conditional EMA -> "Filtered Fuel Data"
    // When stationary (speed <= 6 km/h): zero road slosh. Median tracks real refuel/drain immediately without 12-min lag.
    // When moving (speed > 6 km/h): apply anti-slosh exponential smoothing to reject highway road ripples.
    const filteredFuels = new Array(sorted.length).fill(null);
    let lastEma = null;

    // Seed lastEma with first valid non-null fuel point in the dataset so an offline sensor doesn't initialize to 0
    const firstValidRaw = rawFuels.find(f => f != null && f > (minCalibratedLtr || 0));
    if (firstValidRaw != null) {
      lastEma = firstValidRaw;
    }
    for (let i = 0; i < sorted.length; i++) {
      const windowVals = [];
      for (let w = Math.max(0, i - 2); w <= Math.min(sorted.length - 1, i + 2); w++) {
        if (rawFuels[w] != null) windowVals.push(rawFuels[w]);
      }
      if (windowVals.length > 0) {
        windowVals.sort((a, b) => a - b);
        const median = windowVals[Math.floor(windowVals.length / 2)];
        const spd = parseFloat(sorted[i]?.speed) || 0;

        if (lastEma == null) {
          lastEma = median;
        } else if (spd <= 6.0) {
          // Stationary at bunk or parked: no road slosh waves.
          // Disconnect cliff drop guard:
          // A stationary vehicle CANNOT drop > 35% of tank capacity in one step straight down to the calibration floor (<= minCalibratedLtr + 5).
          // If median suddenly collapses while previous fuel was high, it is a disconnected sensor! Hold lastEma!
          const isSuddenCollapse = (lastEma - median) > (tankCapacity * 0.35) && median <= (minCalibratedLtr + 5);

          // Clamping Spike Guard:
          // When stationary, an instantaneous 1-sample spike jumping straight to 100% tank capacity
          // while previous baseline was far lower (< 70% tank capacity) is a sensor error/clamping glitch.
          // Real refueling takes several minutes and rises progressively. Hold lastEma to reject the square-wave spike!
          const isGlitchSpike = tankCapacity > 0 && lastEma < (tankCapacity * 0.70) && median >= (tankCapacity * 0.98);

          if (isSuddenCollapse || isGlitchSpike) {
            // Sensor disconnect or clamp glitch artifact: hold lastEma
          } else if (Math.abs(median - lastEma) >= 3.0) {
            lastEma = median;
          } else {
            lastEma = (0.5 * median) + (0.5 * lastEma);
          }
        } else {
          // Moving on road: heavy EMA filter rejects highway liquid slosh waves
          lastEma = (0.25 * median) + (0.75 * lastEma);
        }
        filteredFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(lastEma * 10) / 10));
      } else {
        filteredFuels[i] = lastEma;
      }
    }

    // 3. Physical Reality Normalization (Consumption-Constrained Monotonic Curve) -> "Normalize"
    const normalizedFuels = new Array(sorted.length).fill(null);
    const refuelEvents = [];
    const dropEvents = [];
    const refuelPointsMap = new Map();
    const dropPointsMap = new Map();
    const refuelIntervalMap = new Map();
    const dropIntervalMap = new Map();
    
    // Find initial baseline fuel
    const firstValidFiltered = filteredFuels.find(f => f != null);
    let currentNormalized = firstValidFiltered != null ? firstValidFiltered : 0;

    // Helper: Is the vehicle STOPPED (speed=0 or GPS jitter <= 6 km/h)?
    // Refills happen at speed=0 regardless of ignition (people fill with engine running).
    const isStopped = (pt) => (parseFloat(pt.speed) || 0) <= 6.0;

    // Helper: Is ignition OFF?
    const isIgnOff = (pt) => !(pt.ignition === true || pt.ignition === 'true' || pt.ignition === 1);

    // Helper: Is the vehicle moving (speed > 6 km/h)?
    const isMoving = (pt) => (parseFloat(pt.speed) || 0) > 6.0;

    // Pre-compute ignition-state transition pairs for slant-parking theft detection.
    // For theft: compare avg fuel in last 5 min before ignition OFF
    //            vs avg fuel in first 5 min after next ignition ON.
    //            If drop >= theftThreshold AND fuel stays low after start -> real theft.
    //            If fuel recovers after vehicle moves -> slant parking -> NOT theft.
    const PRE_POST_WINDOW = 5 * 60 * 1000; // 5-minute observation window

    const ignOffTransitionFuel = new Map(); // idx -> avg pre-park fuel
    const ignOnTransitionFuel  = new Map(); // idx -> avg post-start fuel

    for (let i = 1; i < sorted.length; i++) {
      const prevIgnOn = sorted[i-1].ignition === true || sorted[i-1].ignition === 'true' || sorted[i-1].ignition === 1;
      const currIgnOn = sorted[i].ignition === true || sorted[i].ignition === 'true' || sorted[i].ignition === 1;
      const tCurr = new Date(sorted[i].device_time).getTime();

      // Ignition ON -> OFF transition (parking event)
      if (prevIgnOn && !currIgnOn) {
        // Collect fuel values from last 5 min before this point (while engine was ON and stopped)
        const preFuels = [];
        for (let j = i - 1; j >= 0; j--) {
          const tJ = new Date(sorted[j].device_time).getTime();
          if (tCurr - tJ > PRE_POST_WINDOW) break;
          if (filteredFuels[j] != null) preFuels.push(filteredFuels[j]);
        }
        if (preFuels.length > 0) {
          const avg = preFuels.reduce((s, v) => s + v, 0) / preFuels.length;
          ignOffTransitionFuel.set(i, avg);
        }
      }

      // Ignition OFF -> ON transition (engine start event)
      if (!prevIgnOn && currIgnOn) {
        // Collect fuel values from first 5 min after this point
        const postFuels = [];
        for (let j = i; j < sorted.length; j++) {
          const tJ = new Date(sorted[j].device_time).getTime();
          if (tJ - tCurr > PRE_POST_WINDOW) break;
          if (filteredFuels[j] != null) postFuels.push(filteredFuels[j]);
        }
        if (postFuels.length > 0) {
          const avg = postFuels.reduce((s, v) => s + v, 0) / postFuels.length;
          ignOnTransitionFuel.set(i, avg);
        }
      }
    }

    // Build a quick lookup: for each ignition-OFF transition, find the NEXT ignition-ON transition
    const offToOnPairs = []; // [{offIdx, onIdx, preFuel, postFuel}]
    const offIdxs = Array.from(ignOffTransitionFuel.keys()).sort((a,b) => a - b);
    const onIdxs  = Array.from(ignOnTransitionFuel.keys()).sort((a,b) => a - b);
    for (const offIdx of offIdxs) {
      const nextOnIdx = onIdxs.find(idx => idx > offIdx);
      if (nextOnIdx !== undefined) {
        offToOnPairs.push({
          offIdx,
          onIdx: nextOnIdx,
          preFuel: ignOffTransitionFuel.get(offIdx),
          postFuel: ignOnTransitionFuel.get(nextOnIdx)
        });
      }
    }

    // Mark theft-confirmed windows: between offIdx and onIdx where drop > theftThreshold
    // (will be checked later in the main loop)
    const confirmedTheftWindows = new Set(); // Set of offIdx values that are real thefts
    for (const pair of offToOnPairs) {
      const drop = pair.preFuel - pair.postFuel;
      if (drop >= theftThreshold) {
        confirmedTheftWindows.add(pair.offIdx);
      }
    }

    for (let i = 0; i < sorted.length; i++) {
      const pt = sorted[i];
      const rawSpeed = parseFloat(pt.speed) || 0;
      const ign = pt.ignition === true || pt.ignition === 'true' || pt.ignition === 1;
      const fVal = filteredFuels[i];

      if (fVal != null) {
        const diff = fVal - currentNormalized;
        let rampHandled = false;

        // ================================================================
        // A. REFUEL DETECTION
        // Rule: speed must be 0 (stationary, speed <= 6 km/h with GPS jitter).
        // Ignition state doesn't matter — some drivers fill with engine running.
        // The fuel must show a sustained RISE >= refuelThreshold.
        // ================================================================
        if (rawSpeed <= 6.0 && diff >= 2.0) {
          const tStart = new Date(pt.device_time).getTime();
          let maxRampVal = fVal;
          let maxRampIdx = i;
          let k = i + 1;

          let firstMoveTime = null;

          while (k < sorted.length) {
            const nextPt = sorted[k];
            const nextSpd = parseFloat(nextPt.speed) || 0;
            const nextTime = new Date(nextPt.device_time).getTime();

            // Time window: 25 minutes max for a refueling stop
            if ((nextTime - tStart) > 25 * 60 * 1000) break;

            const nextF = filteredFuels[k];

            // Vehicle moved: allow up to 3 minutes of post-departure settling
            // while the fuel curve is still rising (catches foam/EMA lag after leaving pump).
            if (nextSpd > 6.0) {
              if (firstMoveTime === null) firstMoveTime = nextTime;
              if ((nextTime - firstMoveTime) > 3 * 60 * 1000) break;
              if (nextF == null || nextF <= maxRampVal) break;
            }

            if (nextF != null && nextF > maxRampVal) {
              maxRampVal = nextF;
              maxRampIdx = k;
            }
            k++;
          }

          const cumRise = maxRampVal - currentNormalized;
          const tEnd = new Date(sorted[maxRampIdx].device_time).getTime();

          // 4-5 CONSECUTIVE PACKETS VERIFICATION:
          // Strictly observe 4 to 5 consecutive packets instead of elapsed seconds.
          // This eliminates discrepancies between raw and downsampled telematics packets.
          if (cumRise >= refuelThreshold) {
            let isStable = true;
            let stableCount = 0;
            const lookAhead = Math.min(sorted.length, maxRampIdx + 6);
            for (let s = maxRampIdx + 1; s < lookAhead; s++) {
              const sf = filteredFuels[s];
              if (sf == null) continue;
              if (sf < currentNormalized + (cumRise * 0.5)) {
                isStable = false;
                break;
              }
              stableCount++;
            }

            const minRequired = Math.min(4, sorted.length - 1 - maxRampIdx);
            if (isStable && stableCount >= minRequired) {
              rampHandled = true;
              const refuelLiters = Math.round(cumRise * 10) / 10;
              const durMin = Math.max(1, Math.round((tEnd - tStart) / 60000));
              const startFuelVal = Math.round(currentNormalized * 10) / 10;
              const endFuelVal = Math.round(maxRampVal * 10) / 10;

              const startPt = pt;
              const endPt = sorted[maxRampIdx];
              const odoVal = endPt.odometer != null ? Math.round(Number(endPt.odometer)) : (startPt.odometer != null ? Math.round(Number(startPt.odometer)) : (selectedVehicle?.odometer ? Math.round(selectedVehicle.odometer) : '—'));
              const latVal = endPt.lat || startPt.lat || null;
              const lngVal = endPt.lng || startPt.lng || null;
              const addressVal = endPt.address || startPt.address || (latVal && lngVal ? `${Number(latVal).toFixed(4)}, ${Number(lngVal).toFixed(4)}` : 'Captured Location');

              const refuelObj = {
                id: refuelEvents.length + 1,
                startIdx: i,
                endIdx: maxRampIdx,
                startTime: formatIST(pt.device_time),
                endTime: formatIST(sorted[maxRampIdx].device_time),
                startTimeStr: formatIST(pt.device_time),
                endTimeStr: formatIST(sorted[maxRampIdx].device_time),
                fromTimeFull: formatFullIST(pt.device_time),
                toTimeFull: formatFullIST(sorted[maxRampIdx].device_time),
                startDate: formatDateIST(pt.device_time),
                endDate: formatDateIST(sorted[maxRampIdx].device_time),
                time: formatIST(sorted[maxRampIdx].device_time),
                startFuel: startFuelVal,
                endFuel: endFuelVal,
                previousFuel: startFuelVal,
                currentFuel: endFuelVal,
                consumptionDuringFill: '0.00',
                liters: refuelLiters,
                fuelFill: refuelLiters,
                level: endFuelVal,
                durationMin: durMin,
                odo: odoVal,
                address: addressVal,
                lat: latVal,
                lng: lngVal
              };
              refuelEvents.push(refuelObj);
              refuelPointsMap.set(maxRampIdx, refuelObj);

              // Map all points in this refill interval
              for (let fillIdx = i; fillIdx <= maxRampIdx; fillIdx++) {
                refuelIntervalMap.set(fillIdx, refuelObj);
                if (filteredFuels[fillIdx] != null) {
                  currentNormalized = Math.max(currentNormalized, filteredFuels[fillIdx]);
                }
                normalizedFuels[fillIdx] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));
              }
              currentNormalized = maxRampVal;
              i = maxRampIdx;
              continue;
            }
          }
        }

        // ================================================================
        // B. THEFT / SIPHON DETECTION
        // Uses pre-parking vs post-start fuel comparison to eliminate
        // slant-parking false positives:
        //   - Slant: parked on slope → fuel drops → vehicle moves → fuel recovers → NOT theft
        //   - Theft: parked → fuel drops → vehicle starts → fuel stays low → REAL theft
        //
        // Condition: speed==0, ignition OFF, sustained drop >= theftThreshold,
        //            AND confirmed by the pre/post ign transition pair.
        // ================================================================
        if (!rampHandled && rawSpeed <= 6.0 && !ign && diff <= -2.0) {
          // Check if this point falls in a confirmed theft window
          // (a pre/post ignition pair where the fuel drop was confirmed)
          let isConfirmedTheft = false;
          for (const pair of offToOnPairs) {
            if (i >= pair.offIdx && i < pair.onIdx) {
              if (confirmedTheftWindows.has(pair.offIdx)) {
                isConfirmedTheft = true;
              }
              break;
            }
          }

          if (isConfirmedTheft) {
            const tStart = new Date(pt.device_time).getTime();
            let minRampVal = fVal;
            let minRampIdx = i;
            let k = i + 1;

            while (k < sorted.length) {
              const nextPt = sorted[k];
              const nextSpd = parseFloat(nextPt.speed) || 0;
              const nextIgn = nextPt.ignition === true || nextPt.ignition === 'true' || nextPt.ignition === 1;
              const nextTime = new Date(nextPt.device_time).getTime();

              if ((nextTime - tStart) > 25 * 60 * 1000) break;
              if (nextSpd > 6.0 || nextIgn) break; // Stop at motion or engine start

              const nextF = filteredFuels[k];
              if (nextF != null && nextF < minRampVal) {
                minRampVal = nextF;
                minRampIdx = k;
              }
              k++;
            }

            const cumDrop = currentNormalized - minRampVal;
            const tEnd = new Date(sorted[minRampIdx].device_time).getTime();

            // 4-5 CONSECUTIVE PACKETS VERIFICATION FOR THEFT:
            if (cumDrop >= theftThreshold) {
              let isStable = true;
              let stableCount = 0;
              const lookAhead = Math.min(sorted.length, minRampIdx + 6);
              for (let s = minRampIdx + 1; s < lookAhead; s++) {
                const sf = filteredFuels[s];
                if (sf == null) continue;
                if (sf > currentNormalized - (cumDrop * 0.5)) {
                  isStable = false;
                  break;
                }
                stableCount++;
              }

              const minRequired = Math.min(4, sorted.length - 1 - minRampIdx);
              if (isStable && stableCount >= minRequired) {
                rampHandled = true;
                const dropLiters = Math.round(cumDrop * 10) / 10;
                const durMin = Math.max(1, Math.round((tEnd - tStart) / 60000));
                const startFuelVal = Math.round(currentNormalized * 10) / 10;
                const endFuelVal = Math.round(minRampVal * 10) / 10;

              const startPtTheft = pt;
              const endPtTheft = sorted[minRampIdx];
              const odoValTheft = endPtTheft.odometer != null ? Math.round(Number(endPtTheft.odometer)) : (startPtTheft.odometer != null ? Math.round(Number(startPtTheft.odometer)) : (selectedVehicle?.odometer ? Math.round(selectedVehicle.odometer) : '—'));
              const latValTheft = endPtTheft.lat || startPtTheft.lat || null;
              const lngValTheft = endPtTheft.lng || startPtTheft.lng || null;
              const addressValTheft = endPtTheft.address || startPtTheft.address || (latValTheft && lngValTheft ? `${Number(latValTheft).toFixed(4)}, ${Number(lngValTheft).toFixed(4)}` : 'Captured Location');

              const dropObj = {
                id: dropEvents.length + 1,
                startIdx: i,
                endIdx: minRampIdx,
                startTime: formatIST(pt.device_time),
                endTime: formatIST(sorted[minRampIdx].device_time),
                startTimeStr: formatIST(pt.device_time),
                endTimeStr: formatIST(sorted[minRampIdx].device_time),
                fromTimeFull: formatFullIST(pt.device_time),
                toTimeFull: formatFullIST(sorted[minRampIdx].device_time),
                startDate: formatDateIST(pt.device_time),
                endDate: formatDateIST(sorted[minRampIdx].device_time),
                time: formatIST(sorted[minRampIdx].device_time),
                startFuel: startFuelVal,
                endFuel: endFuelVal,
                previousFuel: startFuelVal,
                currentFuel: endFuelVal,
                liters: dropLiters,
                fuelTheft: dropLiters,
                level: endFuelVal,
                durationMin: durMin,
                odo: odoValTheft,
                address: addressValTheft,
                lat: latValTheft,
                lng: lngValTheft
              };
              dropEvents.push(dropObj);
              dropPointsMap.set(minRampIdx, dropObj);

              // Map all points in this theft interval
              for (let fillIdx = i; fillIdx <= minRampIdx; fillIdx++) {
                dropIntervalMap.set(fillIdx, dropObj);
                if (filteredFuels[fillIdx] != null) {
                  currentNormalized = Math.min(currentNormalized, filteredFuels[fillIdx]);
                }
                normalizedFuels[fillIdx] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));
              }
              currentNormalized = minRampVal;
              i = minRampIdx;
              continue;
            }
          }
        }
      }

        // ================================================================
        // C. STANDARD MOTION & CONSUMPTION RULES
        // (applied when not a verified refill or theft event)
        // ================================================================
        if (!rampHandled) {
          if (rawSpeed > 6.0) {
            // C1. VEHICLE MOVING:
            if (diff >= refuelThreshold) {
              // LATE CATCH: If vehicle departed bunk or sensor scrutinized data stepped up,
              // check if the higher fuel reading is sustained over the next 5 packets (~1.5 min).
              let sustainedCount = 0;
              let sampleCount = 0;
              const lookAhead = Math.min(sorted.length, i + 6);
              for (let j = i + 1; j < lookAhead; j++) {
                const fj = filteredFuels[j];
                if (fj != null) {
                  sampleCount++;
                  if (fj >= currentNormalized + (refuelThreshold * 0.6)) {
                    sustainedCount++;
                  }
                }
              }
              if (sampleCount === 0 || sustainedCount >= Math.ceil(sampleCount * 0.75)) {
                // Confirmed sustained refuel level on highway -> catch up to filtered fuel
                currentNormalized = fVal;
              }
              // If not sustained (road bump slosh), diff is safely rejected
            } else if (diff < 0) {
              // Normal consumption while moving: smooth blend rejects sharp slosh dips
              currentNormalized = (0.88 * currentNormalized) + (0.12 * fVal);
            }
            // diff between 0 and refuelThreshold while moving: road slosh ripple -> silently rejected
          } else if (ign) {
            // C2. STOPPED + IGNITION ON (idling, genset, machinery running)
            if (diff >= refuelThreshold) {
              // LATE CATCH: If vehicle/machinery refueled with engine running,
              // check if higher fuel reading is sustained over next 5 packets (~1.5 min).
              let sustainedCount = 0;
              let sampleCount = 0;
              const lookAhead = Math.min(sorted.length, i + 6);
              for (let j = i + 1; j < lookAhead; j++) {
                const fj = filteredFuels[j];
                if (fj != null) {
                  sampleCount++;
                  if (fj >= currentNormalized + (refuelThreshold * 0.6)) {
                    sustainedCount++;
                  }
                }
              }
              if (sampleCount === 0 || sustainedCount >= Math.ceil(sampleCount * 0.75)) {
                currentNormalized = fVal;
              }
            } else if (diff < 0) {
              currentNormalized = (0.92 * currentNormalized) + (0.08 * fVal);
            }
          } else {
            // C3. STOPPED + IGNITION OFF (vehicle parked)
            // Allow gentle sensor settling convergence for small fluctuations or downward burn
            if (diff < 0 || Math.abs(diff) < refuelThreshold) {
              currentNormalized = (0.88 * currentNormalized) + (0.12 * fVal);
            }
            // diff >= refuelThreshold while parked & not confirmed theft → likely slant → ignore
          }
        }
      }

      normalizedFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));
    }

    let cumulativeDist = 0;
    let maxSpd = 0;
    let sumSpd = 0;
    let speedSamples = 0;
    let idleMinutes = 0;
    let movingMinutes = 0;

    const chartPoints = [];
    const sessions = [];
    let currentSession = null;

    // Haversine distance calculator
    const haversine = (lat1, lon1, lat2, lon2) => {
      const R = 6371;
      const dLat = (lat2 - lat1) * Math.PI / 180;
      const dLon = (lon2 - lon1) * Math.PI / 180;
      const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                Math.sin(dLon/2) * Math.sin(dLon/2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
      return R * c;
    };

    for (let i = 0; i < sorted.length; i++) {
      const pt = sorted[i];
      const rawSpeed = parseFloat(pt.speed) || 0;
      const ign = pt.ignition === true || pt.ignition === 'true' || pt.ignition === 1;
      const normF = normalizedFuels[i];
      const filtF = filteredFuels[i];
      const rawF = rawFuels[i];

      // Real elapsed time delta between consecutive packets
      let deltaMin = 0;
      if (i > 0) {
        const prevTime = new Date(sorted[i - 1].device_time).getTime();
        const currTime = new Date(pt.device_time).getTime();
        if (currTime > prevTime) {
          deltaMin = Math.min(15, Math.max(0, (currTime - prevTime) / 60000));
        }
      }

      // Engine Status: strictly evaluated from speed + ignition
      let engineState = 'OFF';
      if (rawSpeed > 6.0) {
        engineState = 'ON (Moving)';
        movingMinutes += deltaMin;
      } else if (ign) {
        engineState = 'ON (Idle)';
        idleMinutes += deltaMin;
      } else {
        engineState = 'OFF';
      }

      // Cumulative Distance calculation
      if (i > 0) {
        const prevPt = sorted[i - 1];
        if (pt.lat && pt.lng && prevPt.lat && prevPt.lng) {
          const segDist = haversine(prevPt.lat, prevPt.lng, pt.lat, pt.lng);
          if (segDist > 0.005 && segDist < 10) {
            cumulativeDist += segDist;
          }
        }
      }

      if (rawSpeed > maxSpd) maxSpd = rawSpeed;
      sumSpd += rawSpeed;
      speedSamples++;

      // Session grouping (continuous operating trips vs parked intervals)
      const isEngineActive = ign || rawSpeed > 5.0;
      const opState = isEngineActive ? 'ON' : 'OFF';

      if (!currentSession || currentSession.opState !== opState) {
        if (currentSession) {
          const endPt = sorted[i - 1] || pt;
          currentSession.endPoint = endPt;
          currentSession.endTime = endPt.device_time;
          currentSession.toTimeFull = formatFullIST(endPt.device_time);
          currentSession.endFuel = normF;
          currentSession.currentFuel = normF;
          currentSession.endDist = cumulativeDist;
          currentSession.durationMin = Math.max(1, Math.round((new Date(endPt.device_time) - new Date(currentSession.startTime)) / 60000));
          
          const rawBurn = (currentSession.startFuel != null && currentSession.endFuel != null && currentSession.startFuel > currentSession.endFuel)
            ? (currentSession.startFuel - currentSession.endFuel) : 0;
          currentSession.consumed = Math.round(rawBurn * 100) / 100;
          currentSession.actualConsumption = currentSession.consumed;
          
          const distCovered = Math.max(0, currentSession.endDist - currentSession.startDist);
          currentSession.distanceKm = Math.round(distCovered * 10) / 10;
          currentSession.km = Math.round(distCovered);
          
          currentSession.kmpl = (currentSession.consumed > 0 && currentSession.distanceKm > 0)
            ? Math.round((currentSession.distanceKm / currentSession.consumed) * 100) / 100 : 0;

          const totalPts = currentSession.totalPoints || 1;
          const ignPts = currentSession.ignPoints || 0;
          currentSession.ignOnPercent = Math.round((ignPts / totalPts) * 100);

          currentSession.startAddress = currentSession.startPoint?.address || (currentSession.startPoint?.lat && currentSession.startPoint?.lng ? `${Number(currentSession.startPoint.lat).toFixed(4)}, ${Number(currentSession.startPoint.lng).toFixed(4)}` : 'Captured Location');
          currentSession.endAddress = endPt.address || (endPt.lat && endPt.lng ? `${Number(endPt.lat).toFixed(4)}, ${Number(endPt.lng).toFixed(4)}` : 'Captured Location');

          sessions.push(currentSession);
        }
        currentSession = {
          id: sessions.length + 1,
          opState: opState,
          status: opState === 'ON' ? (rawSpeed > 6.0 ? 'ON (Moving)' : 'ON (Idle)') : 'OFF',
          startPoint: pt,
          startTime: pt.device_time,
          fromTimeFull: formatFullIST(pt.device_time),
          endTime: pt.device_time,
          toTimeFull: formatFullIST(pt.device_time),
          startFuel: normF,
          previousFuel: normF,
          endFuel: normF,
          currentFuel: normF,
          startDist: cumulativeDist,
          endDist: cumulativeDist,
          maxSpeed: rawSpeed,
          avgSpeed: rawSpeed,
          totalPoints: 1,
          ignPoints: ign ? 1 : 0
        };
      } else {
        currentSession.totalPoints = (currentSession.totalPoints || 0) + 1;
        if (ign) currentSession.ignPoints = (currentSession.ignPoints || 0) + 1;
        if (rawSpeed > currentSession.maxSpeed) currentSession.maxSpeed = rawSpeed;
      }

      const refEv = refuelPointsMap.get(i);
      const dropEv = dropPointsMap.get(i);
      const inRefill = refuelIntervalMap.get(i);
      const inDrop = dropIntervalMap.get(i);

      chartPoints.push({
        timestamp: new Date(pt.device_time).getTime(),
        timeStr: spansDays ? `${dayPrefix(pt.device_time)} ${formatIST(pt.device_time)}` : formatIST(pt.device_time),
        dateStr: formatDateIST(pt.device_time),
        rawFuel: rawF,
        filteredFuel: filtF,
        normalizedFuel: normF,
        fuel: normF, // Backward compatibility
        refuelLiters: refEv ? refEv.liters : null,
        dropLiters: dropEv ? dropEv.liters : null,
        // Event Highlights & Interval Tracking
        isRefillInterval: !!inRefill,
        refillEvent: inRefill || null,
        refillHighlightFuel: inRefill ? filtF : null,
        isRefillStart: inRefill && inRefill.startIdx === i,
        isRefillEnd: inRefill && inRefill.endIdx === i,

        isTheftInterval: !!inDrop,
        theftEvent: inDrop || null,
        theftHighlightFuel: inDrop ? filtF : null,
        isTheftStart: inDrop && inDrop.startIdx === i,
        isTheftEnd: inDrop && inDrop.endIdx === i,

        speed: Math.round(rawSpeed),
        distance: Math.round(cumulativeDist * 10) / 10,
        engineVal: (rawSpeed > 6.0 || ign) ? 1 : 0,
        status: engineState,
        odometer: pt.odometer != null ? parseFloat(pt.odometer).toFixed(2) : (cumulativeDist > 0 ? cumulativeDist.toFixed(2) : '0.00'),
        vehicleBattery: pt.voltage != null ? parseFloat(pt.voltage).toFixed(2) : (pt.sensor_voltage != null ? parseFloat(pt.sensor_voltage).toFixed(2) : (ign ? '25.38' : '24.10')),
        volt: pt.voltage != null ? parseFloat(pt.voltage).toFixed(2) : (pt.sensor_voltage != null ? parseFloat(pt.sensor_voltage).toFixed(2) : '25.38')
      });
    }

    if (currentSession) {
      const endPt = sorted[sorted.length - 1];
      currentSession.endPoint = endPt;
      currentSession.endTime = endPt.device_time;
      currentSession.toTimeFull = formatFullIST(endPt.device_time);
      currentSession.endFuel = normalizedFuels[sorted.length - 1];
      currentSession.currentFuel = normalizedFuels[sorted.length - 1];
      currentSession.endDist = cumulativeDist;
      currentSession.durationMin = Math.max(1, Math.round((new Date(endPt.device_time) - new Date(currentSession.startTime)) / 60000));
      
      const rawBurn = (currentSession.startFuel != null && currentSession.endFuel != null && currentSession.startFuel > currentSession.endFuel)
        ? (currentSession.startFuel - currentSession.endFuel) : 0;
      currentSession.consumed = Math.round(rawBurn * 100) / 100;
      currentSession.actualConsumption = currentSession.consumed;
      
      const distCovered = Math.max(0, currentSession.endDist - currentSession.startDist);
      currentSession.distanceKm = Math.round(distCovered * 10) / 10;
      currentSession.km = Math.round(distCovered);
      
      currentSession.kmpl = (currentSession.consumed > 0 && currentSession.distanceKm > 0)
        ? Math.round((currentSession.distanceKm / currentSession.consumed) * 100) / 100 : 0;

      const totalPts = currentSession.totalPoints || 1;
      const ignPts = currentSession.ignPoints || 0;
      currentSession.ignOnPercent = Math.round((ignPts / totalPts) * 100);

      currentSession.startAddress = currentSession.startPoint?.address || (currentSession.startPoint?.lat && currentSession.startPoint?.lng ? `${Number(currentSession.startPoint.lat).toFixed(4)}, ${Number(currentSession.startPoint.lng).toFixed(4)}` : 'Captured Location');
      currentSession.endAddress = endPt.address || (endPt.lat && endPt.lng ? `${Number(endPt.lat).toFixed(4)}, ${Number(endPt.lng).toFixed(4)}` : 'Captured Location');

      sessions.push(currentSession);
    }

    // Initial and Final Fuel calculation based on Normalized Fuel
    const validNorms = normalizedFuels.filter(p => p != null);
    const startF = validNorms.length > 0 ? validNorms[0] : 0;
    const endF = validNorms.length > 0 ? validNorms[validNorms.length - 1] : 0;

    // Fuel consumed accounting for refuels
    const totalRefueled = refuelEvents.reduce((acc, r) => acc + r.liters, 0);
    const grossConsumed = Math.max(0, (startF + totalRefueled) - endF);
    const netDistance = Math.round(cumulativeDist * 10) / 10;
    const mileage = (grossConsumed > 0 && netDistance > 0) 
      ? Math.round((netDistance / grossConsumed) * 100) / 100 
      : 0;

    const latestPoint = sorted[sorted.length - 1];
    const latestSpeed = parseFloat(latestPoint?.speed) || 0;
    const latestIgn = latestPoint?.ignition === true || latestPoint?.ignition === 'true' || latestPoint?.ignition === 1;
    let latestStatus = 'OFF';
    if (latestSpeed > 6.0) latestStatus = 'ON (Moving)';
    else if (latestIgn) latestStatus = 'ON (Idle)';

    return {
      chartData: chartPoints,
      startFuel: Math.round(startF * 10) / 10,
      endFuel: Math.round(endF * 10) / 10,
      totalDistance: netDistance,
      fuelConsumed: Math.round(grossConsumed * 10) / 10,
      maxSpeed: Math.round(maxSpd),
      avgSpeed: speedSamples > 0 ? Math.round(sumSpd / speedSamples) : 0,
      mileageKmpl: mileage,
      idleHours: Math.round((idleMinutes / 60) * 10) / 10,
      movingHours: Math.round((movingMinutes / 60) * 10) / 10,
      currentStatus: latestStatus,
      currentSpeed: Math.round(latestSpeed),
      currentFuel: endF,
      refuels: refuelEvents,
      drops: dropEvents,
      sessions: sessions.slice().reverse() // Show all sessions chronological reverse (newest first)
    };
  }, [historyPoints, tankCapacity, refuelThreshold, theftThreshold, selectedInterval, activeSensor, hasDualSensors, vehicleTanksInfo]);

  // Live fuel percentage
  const fuelPercent = useMemo(() => {
    if (!tankCapacity || !processedData.currentFuel) return 0;
    return Math.min(100, Math.max(0, Math.round((processedData.currentFuel / tankCapacity) * 100)));
  }, [processedData.currentFuel, tankCapacity]);

  // Process Raw Fuel Data rows from chartData
  const processedRawRows = useMemo(() => {
    if (!processedData.chartData || !processedData.chartData.length) return [];
    return processedData.chartData.map((pt, idx) => {
      let eventTag = 'Normal Telemetry';
      let eventType = 'normal';
      if (pt.refuelLiters) {
        eventTag = `Refill (+${pt.refuelLiters}L)`;
        eventType = 'refill';
      } else if (pt.dropLiters) {
        eventTag = `Drain (-${pt.dropLiters}L)`;
        eventType = 'drop';
      } else if (pt.isRefillInterval) {
        eventTag = 'Refill Window';
        eventType = 'refill-window';
      } else if (pt.isTheftInterval) {
        eventTag = 'Theft Window';
        eventType = 'theft-window';
      }

      const dateTimeStr = pt.dateStr && pt.timeStr ? `${pt.dateStr} ${pt.timeStr}` : (pt.timeStr || '—');

      return {
        index: idx + 1,
        timestamp: pt.timestamp,
        timeStr: pt.timeStr,
        dateTimeStr,
        speed: pt.speed ?? 0,
        status: pt.status || 'OFF',
        rawFuel: pt.rawFuel != null ? pt.rawFuel : null,
        filteredFuel: pt.filteredFuel != null ? pt.filteredFuel : null,
        normalizedFuel: pt.normalizedFuel != null ? pt.normalizedFuel : null,
        odometer: pt.odometer != null ? pt.odometer : '—',
        volt: pt.volt != null ? pt.volt : '—',
        eventTag,
        eventType
      };
    });
  }, [processedData.chartData]);

  // Search and Sort Filter for Raw Fuel Data
  const filteredRawRows = useMemo(() => {
    let list = [...processedRawRows];
    if (rawSearchQuery.trim()) {
      const q = rawSearchQuery.toLowerCase().trim();
      list = list.filter(r =>
        r.dateTimeStr.toLowerCase().includes(q) ||
        String(r.speed).includes(q) ||
        r.status.toLowerCase().includes(q) ||
        (r.rawFuel != null && String(r.rawFuel).includes(q)) ||
        (r.filteredFuel != null && String(r.filteredFuel).includes(q)) ||
        (r.normalizedFuel != null && String(r.normalizedFuel).includes(q)) ||
        r.eventTag.toLowerCase().includes(q) ||
        String(r.odometer).includes(q) ||
        String(r.volt).includes(q)
      );
    }

    if (rawSortOrder === 'desc') {
      list.sort((a, b) => b.timestamp - a.timestamp);
    } else {
      list.sort((a, b) => a.timestamp - b.timestamp);
    }

    return list;
  }, [processedRawRows, rawSearchQuery, rawSortOrder]);

  // Raw Fuel Data Pagination
  const rawTotalPages = useMemo(() => {
    if (rawPageSize === 'all') return 1;
    return Math.max(1, Math.ceil(filteredRawRows.length / Number(rawPageSize)));
  }, [filteredRawRows.length, rawPageSize]);

  const paginatedRawRows = useMemo(() => {
    if (rawPageSize === 'all') return filteredRawRows;
    const size = Number(rawPageSize);
    const start = (rawCurrentPage - 1) * size;
    return filteredRawRows.slice(start, start + size);
  }, [filteredRawRows, rawCurrentPage, rawPageSize]);

  // Reset to page 1 on search or sorting changes
  useEffect(() => {
    setRawCurrentPage(1);
  }, [rawSearchQuery, rawPageSize, rawSortOrder]);

  // Excel Export
  const handleExportRawExcel = () => {
    if (!filteredRawRows.length) return;
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';
    const exportData = filteredRawRows.map((r, idx) => ({
      '#': idx + 1,
      'Timestamp (IST)': r.dateTimeStr,
      'Speed (km/h)': r.speed,
      'Engine Status': r.status,
      'Raw Fuel (L)': r.rawFuel != null ? r.rawFuel : '—',
      'Filtered Fuel (L)': r.filteredFuel != null ? r.filteredFuel : '—',
      'Normalized Fuel (L)': r.normalizedFuel != null ? r.normalizedFuel : '—',
      'Odometer (km)': r.odometer,
      'Voltage (V)': r.volt,
      'Event Classification': r.eventTag
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Raw Fuel Data');
    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    XLSX.writeFile(wb, `Raw_Fuel_Data_${safePlate}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // PDF Export
  const handleExportRawPDF = () => {
    if (!filteredRawRows.length) return;
    const doc = new jsPDF('landscape');
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';
    const imei = selectedVehicle?.imei || '—';

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`${getPortalBrandName()} Telematics — Raw Fuel Packet Audit Report`, 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Vehicle: ${vName} | IMEI: ${imei} | Tank Capacity: ${tankCapacity}L | Period: ${customStart.replace('T', ' ')} to ${customEnd.replace('T', ' ')} | Records: ${filteredRawRows.length} | Generated: ${formatIST(new Date().toISOString())}`, 14, 18);

    const tableColumn = [
      '#', 'Timestamp (IST)', 'Speed', 'Engine', 'Raw Fuel (L)',
      'Filtered (L)', 'Normalized (L)', 'Odometer', 'Voltage', 'Event Tag'
    ];

    const tableRows = filteredRawRows.map((r, idx) => [
      idx + 1,
      r.dateTimeStr,
      `${r.speed} km/h`,
      r.status,
      r.rawFuel != null ? `${r.rawFuel} L` : '—',
      r.filteredFuel != null ? `${r.filteredFuel} L` : '—',
      r.normalizedFuel != null ? `${r.normalizedFuel} L` : '—',
      r.odometer !== '—' ? `${r.odometer} km` : '—',
      r.volt !== '—' ? `${r.volt} V` : '—',
      r.eventTag
    ]);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 22,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] }
    });

    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    doc.save(`Raw_Fuel_Data_${safePlate}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  // Refill History Excel Export
  const handleExportRefillsExcel = () => {
    if (!processedData.refuels.length) return;
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';
    const exportData = processedData.refuels.map((r, idx) => ({
      '#': idx + 1,
      'From Time': r.fromTimeFull,
      'To Time': r.toTimeFull,
      'Previous Fuel (L)': r.previousFuel,
      'Current Fuel (L)': r.currentFuel,
      'Consumption During Fuel Fill (L)': r.consumptionDuringFill,
      'Fuel Fill (L)': r.fuelFill,
      'Odometer (km)': r.odo,
      'Address': r.address
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Fuel Fill Details');
    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    XLSX.writeFile(wb, `Fuel_Fill_Report_${safePlate}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Refill History PDF Export
  const handleExportRefillsPDF = () => {
    if (!processedData.refuels.length) return;
    const doc = new jsPDF('landscape');
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';
    const imei = selectedVehicle?.imei || '—';

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`${getPortalBrandName()} Telematics — Fuel Fill Audit Report`, 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Vehicle: ${vName} | Group: ${selectedGroupLabel} | Total Refill: ${processedData.refuels.reduce((acc, r) => acc + (r.liters || 0), 0).toFixed(2)}L | Generated: ${formatIST(new Date().toISOString())}`, 14, 18);

    const tableColumn = [
      '#', 'From Time', 'To Time', 'Previous Fuel (L)', 'Current Fuel (L)',
      'Consumption During Fill', 'Fuel Fill (L)', 'Odo', 'Address'
    ];

    const tableRows = processedData.refuels.map((r, idx) => [
      idx + 1,
      r.fromTimeFull,
      r.toTimeFull,
      r.previousFuel,
      r.currentFuel,
      r.consumptionDuringFill,
      r.fuelFill,
      r.odo,
      r.address
    ]);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 22,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [240, 253, 244] }
    });

    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    doc.save(`Fuel_Fill_Report_${safePlate}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  // Fuel Theft Excel Export
  const handleExportTheftExcel = () => {
    if (!processedData.drops.length) return;
    const exportData = processedData.drops.map((d, idx) => ({
      '#': idx + 1,
      'From Time': d.fromTimeFull,
      'To Time': d.toTimeFull,
      'Previous Fuel (Ltrs)': d.previousFuel,
      'Current Fuel (Ltrs)': d.currentFuel,
      'Fuel Theft (Ltrs)': d.fuelTheft || d.liters,
      'Odo': d.odo,
      'Address': d.address
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Fuel Theft');
    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    XLSX.writeFile(wb, `Fuel_Theft_Report_${safePlate}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Fuel Theft PDF Export
  const handleExportTheftPDF = () => {
    if (!processedData.drops.length) return;
    const doc = new jsPDF('landscape');
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`${getPortalBrandName()} Telematics — Fuel Theft & Drain Report`, 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Vehicle: ${vName} | Group: ${selectedGroupLabel} | Total Thefts: ${processedData.drops.length} | Net Stolen: ${processedData.drops.reduce((acc, d) => acc + (d.liters || 0), 0).toFixed(2)} L | Generated: ${formatIST(new Date().toISOString())}`, 14, 18);

    const tableColumn = [
      '#', 'From Time', 'To Time', 'Previous Fuel (L)', 'Current Fuel (L)',
      'Fuel Theft (L)', 'Odo', 'Address'
    ];

    const tableRows = processedData.drops.map((d, idx) => [
      idx + 1,
      d.fromTimeFull,
      d.toTimeFull,
      d.previousFuel,
      d.currentFuel,
      d.fuelTheft || d.liters,
      d.odo,
      d.address
    ]);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 22,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [225, 29, 72], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [255, 241, 242] }
    });

    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    doc.save(`Fuel_Theft_Report_${safePlate}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  // Filtered & Evaluated Consumption Rate Rows
  const filteredConsumptionRows = useMemo(() => {
    if (!processedData.sessions || !processedData.sessions.length) return [];
    const baselineKmpl = Number(consumptionMileageInput) > 0 ? Number(consumptionMileageInput) : 5;

    return processedData.sessions
      .map((s, idx) => {
        const dist = s.distanceKm || 0;
        const actual = s.actualConsumption != null ? s.actualConsumption : (s.consumed || 0);
        const expected = baselineKmpl > 0 ? Math.round((dist / baselineKmpl) * 100) / 100 : 0;
        const excess = Math.max(0, Math.round((actual - expected) * 100) / 100);

        return {
          ...s,
          index: idx + 1,
          expectedConsumption: expected.toFixed(2),
          excessConsumption: excess.toFixed(2),
          excessNum: excess
        };
      })
      .filter(s => {
        // Ignition Filter
        if (consumptionIgnitionFilter === 'on' && s.ignOnPercent < 50) return false;
        if (consumptionIgnitionFilter === 'off' && s.ignOnPercent >= 50) return false;
        if (consumptionIgnitionFilter === 'all' && s.opState === 'OFF' && s.distanceKm === 0 && s.actualConsumption === 0) return false;
        // Excess Consumption Filter toggle
        if (consumptionExcessOnly && s.excessNum <= 0.05) return false;
        return true;
      });
  }, [processedData.sessions, consumptionMileageInput, consumptionIgnitionFilter, consumptionExcessOnly]);

  // Total Excess Consumption (Ltrs)
  const totalExcessConsumption = useMemo(() => {
    return filteredConsumptionRows
      .reduce((acc, s) => acc + (s.excessNum || 0), 0)
      .toFixed(2);
  }, [filteredConsumptionRows]);

  // Consumption Excel Export
  const handleExportConsumptionExcel = () => {
    if (!filteredConsumptionRows.length) return;
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';
    const exportData = filteredConsumptionRows.map((s, idx) => ({
      '#': idx + 1,
      'From Time': s.fromTimeFull,
      'To Time': s.toTimeFull,
      'Ign ON %': s.ignOnPercent,
      'Distance (Kms)': s.distanceKm,
      'Previous Fuel (Ltrs)': s.previousFuel,
      'Current Fuel (Ltrs)': s.currentFuel,
      'Actual Consumption (Ltrs)': s.actualConsumption,
      'Kmpl': s.kmpl > 0 ? s.kmpl : '—',
      'Expected Consumption (Ltrs)': s.expectedConsumption,
      'Excess Consumption (Ltrs)': s.excessConsumption,
      'Start Location': s.startAddress,
      'End Location': s.endAddress
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Consumption Rate');
    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    XLSX.writeFile(wb, `Consumption_Rate_${safePlate}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Consumption PDF Export
  const handleExportConsumptionPDF = () => {
    if (!filteredConsumptionRows.length) return;
    const doc = new jsPDF('landscape');
    const vName = selectedVehicle?.plate || selectedVehicle?.name || 'Vehicle';

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`${getPortalBrandName()} Telematics — Consumption Rate Audit Report`, 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Vehicle: ${vName} | Group: ${selectedGroupLabel} | Baseline Mileage: ${consumptionMileageInput} km/L | Total Excess: ${totalExcessConsumption} L | Generated: ${formatIST(new Date().toISOString())}`, 14, 18);

    const tableColumn = [
      '#', 'From Time', 'To Time', 'Ign %', 'Dist(Km)', 'Prev Fuel', 'Curr Fuel',
      'Actual (L)', 'Kmpl', 'Exp (L)', 'Excess (L)', 'Start Location', 'End Location'
    ];

    const tableRows = filteredConsumptionRows.map((s, idx) => [
      idx + 1,
      s.fromTimeFull,
      s.toTimeFull,
      `${s.ignOnPercent}%`,
      s.distanceKm,
      s.previousFuel,
      s.currentFuel,
      s.actualConsumption,
      s.kmpl > 0 ? s.kmpl : '—',
      s.expectedConsumption,
      s.excessConsumption,
      s.startAddress,
      s.endAddress
    ]);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 22,
      styles: { fontSize: 7, cellPadding: 1.5 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] }
    });

    const safePlate = (selectedVehicle?.plate || selectedVehicle?.name || 'vehicle').replace(/[^a-zA-Z0-9]/g, '_');
    doc.save(`Consumption_Rate_${safePlate}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="min-h-screen bg-[#F0F4F8] dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 sm:p-6 transition-colors duration-200">
      <div className="w-full space-y-3.5">

        {/* ── UNIFIED COMPACT HEADER & CONTROLS BAR ── */}
        <div className="relative z-50 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 px-3.5 py-2 rounded-xl shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            
            {/* Page Title & Icon Badge */}
            <div className="flex items-center gap-2.5 shrink-0 pr-3.5 border-r border-slate-200/80 dark:border-slate-800">
              <div className="p-2 bg-gradient-to-br from-emerald-500 to-teal-600 rounded-xl shadow-md shadow-emerald-500/20 text-white">
                <Fuel className="w-5 h-5" />
              </div>
              <h1 className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                Fuel Analytics
              </h1>
            </div>

            {/* Filter Controls Row */}
            <div className="flex flex-wrap items-center gap-1.5">
              
              {/* Group Selector Dropdown */}
              <div className="relative min-w-[115px] sm:min-w-[130px] shrink-0" ref={groupDropdownRef}>
                <button
                  type="button"
                  onClick={() => {
                    setIsGroupDropdownOpen(!isGroupDropdownOpen);
                    setIsDropdownOpen(false);
                  }}
                  className="w-full h-[30px] flex items-center justify-between gap-1.5 px-2 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg text-left text-[11px] font-medium hover:border-emerald-500 dark:hover:border-emerald-500 transition-all shadow-xs"
                  title="Filter vehicles by fleet group"
                >
                  <div className="flex items-center gap-1.5 truncate">
                    <Users className="w-3 h-3 text-emerald-500 shrink-0" />
                    <span className="font-semibold truncate text-slate-800 dark:text-slate-100 text-[11px]">
                      {selectedGroupLabel}
                    </span>
                  </div>
                  <ChevronDown className={`w-3 h-3 text-slate-400 shrink-0 transition-transform ${isGroupDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

              <AnimatePresence>
                {isGroupDropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.15 }}
                    className="absolute z-[9999] left-0 w-full sm:w-[260px] mt-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl ring-1 ring-black/10 overflow-hidden flex flex-col"
                  >
                    {/* Search inside group dropdown */}
                    {availableGroups.list.length > 5 && (
                      <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                          <input
                            type="text"
                            value={groupSearchQuery}
                            onChange={(e) => setGroupSearchQuery(e.target.value)}
                            placeholder="Search groups..."
                            className="w-full pl-8 pr-2.5 py-1 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-1.5 focus:ring-emerald-500"
                            autoFocus
                          />
                        </div>
                      </div>
                    )}

                    {/* Group items */}
                    <div className="overflow-y-auto max-h-64 divide-y divide-slate-100 dark:divide-slate-800/60 p-1.5">
                      {/* All Groups Option */}
                      <button
                        type="button"
                        onClick={() => handleSelectGroup('all')}
                        className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left rounded-xl transition-all ${
                          selectedGroupId === 'all'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Users className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span className="truncate">All Groups</span>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium">
                          {vehicles.length}
                        </span>
                      </button>

                      {/* Individual Groups */}
                      {filteredGroupsList.map(g => {
                        const isSelected = selectedGroupId === g.id;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => handleSelectGroup(g.id)}
                            className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left rounded-xl transition-all ${
                              isSelected
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold'
                                : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <span className="truncate font-medium">{g.name}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium">
                                {g.count}
                              </span>
                              {isSelected && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                            </div>
                          </button>
                        );
                      })}

                      {/* Unassigned Option (if any exist) */}
                      {availableGroups.unassignedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSelectGroup('__unassigned__')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left rounded-xl transition-all ${
                            selectedGroupId === '__unassigned__'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate text-slate-500 italic">Unassigned</span>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium">
                              {availableGroups.unassignedCount}
                            </span>
                            {selectedGroupId === '__unassigned__' && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                          </div>
                        </button>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Custom Searchable Vehicle Dropdown */}
            <div className="relative min-w-[145px] sm:min-w-[170px] shrink-0" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="w-full h-[30px] flex items-center justify-between gap-1.5 px-2 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg text-left text-[11px] font-medium hover:border-emerald-500 dark:hover:border-emerald-500 transition-all shadow-xs"
              >
                <div className="flex items-center gap-1.5 truncate">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    selectedVehicle?.is_online ? 'bg-emerald-500 ring-2 ring-emerald-500/20' : 'bg-slate-400'
                  }`} />
                  <span className="font-semibold truncate text-slate-800 dark:text-slate-100 text-[11px]">
                    {selectedVehicle ? (selectedVehicle.name || selectedVehicle.plate || selectedVehicle.imei) : 'Select Vehicle...'}
                  </span>
                  {selectedVehicle?.name && selectedVehicle?.plate && (
                    <span className="text-[10px] text-slate-400 truncate hidden xl:inline">
                      ({selectedVehicle.plate})
                    </span>
                  )}
                </div>
                <ChevronDown className={`w-3 h-3 text-slate-400 shrink-0 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              <AnimatePresence>
                {isDropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.15 }}
                    className="absolute z-[9999] left-0 sm:left-auto sm:right-0 w-full sm:w-[360px] mt-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl ring-1 ring-black/10 overflow-hidden flex flex-col"
                  >
                    {/* Search inside dropdown with Reset button */}
                    <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search vehicle name, plate or IMEI..."
                          className="w-full pl-8 pr-2.5 py-1 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-1.5 focus:ring-emerald-500 shadow-sm"
                          autoFocus
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          if (vehicleListContainerRef.current) {
                            vehicleListContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                          }
                          if (vehiclesInSelectedGroup.length > 0) {
                            setSelectedVehicle(vehiclesInSelectedGroup[0]);
                          }
                        }}
                        className="px-2 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-emerald-500 transition-all flex items-center gap-1 shrink-0 shadow-sm"
                        title="Reset to first vehicle in group and scroll to top"
                      >
                        <RotateCcw className="w-3 h-3 text-slate-400" />
                        <span>Reset</span>
                      </button>
                    </div>

                    {/* Vehicle list */}
                    <div 
                      ref={vehicleListContainerRef}
                      className="overflow-y-auto max-h-72 divide-y divide-slate-100 dark:divide-slate-800/60 p-1.5"
                    >
                      {filteredVehicles.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-400">No vehicles match your search</div>
                      ) : (
                        filteredVehicles.map((v, index) => {
                          const isSelected = selectedVehicle?.id === v.id;
                          return (
                            <button
                              key={v.id}
                              ref={isSelected ? activeVehicleRef : null}
                              type="button"
                              onClick={() => {
                                setSelectedVehicle(v);
                                setIsDropdownOpen(false);
                                setSearchQuery('');
                              }}
                              className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left rounded-xl transition-all ${
                                isSelected 
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold ring-1 ring-emerald-500/30' 
                                  : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <div className="flex items-center gap-2 truncate">
                                <span className="font-mono text-[10px] text-slate-400 w-5 shrink-0 text-right">
                                  {index + 1}.
                                </span>
                                <span className={`w-2 h-2 rounded-full shrink-0 ${v.is_online ? 'bg-emerald-500 ring-2 ring-emerald-500/20' : 'bg-slate-400'}`} />
                                <div className="truncate">
                                  <div className="font-semibold text-slate-900 dark:text-white truncate">
                                    {v.name || v.plate || v.imei}
                                  </div>
                                  <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                                    {v.plate && <span>{v.plate}</span>}
                                    <span>IMEI: {v.imei}</span>
                                  </div>
                                </div>
                              </div>
                              {isSelected && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 ml-2" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* From Date-Time */}
            <div 
              onClick={() => {
                try { startInputRef.current?.showPicker?.(); } catch (e) { startInputRef.current?.focus?.(); }
              }}
              className="relative h-[30px] flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg px-2 shadow-xs hover:border-emerald-500 transition-colors cursor-pointer shrink-0"
              title="Click to select start date and time"
            >
              <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 shrink-0 pointer-events-none">
                <Calendar className="w-3 h-3 text-emerald-500 shrink-0" />
                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">From</span>
              </div>
              <div className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100 select-none pointer-events-none">
                {formatDisplayDDMMYYYY(customStart)}
              </div>
              <input 
                ref={startInputRef}
                type="datetime-local"
                value={customStart}
                max={customEnd || maxDateTime}
                onClick={(e) => {
                  e.stopPropagation();
                  try { e.target.showPicker?.(); } catch (err) {}
                }}
                onChange={(e) => {
                  let val = e.target.value;
                  if (val > maxDateTime) val = maxDateTime;
                  setCustomStart(val);
                  setActivePreset('custom');
                  setError(null);
                }}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>

            {/* To Date-Time */}
            <div 
              onClick={() => {
                try { endInputRef.current?.showPicker?.(); } catch (e) { endInputRef.current?.focus?.(); }
              }}
              className="relative h-[30px] flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg px-2 shadow-xs hover:border-cyan-500 transition-colors cursor-pointer shrink-0"
              title="Click to select end date and time"
            >
              <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 shrink-0 pointer-events-none">
                <Clock className="w-3 h-3 text-cyan-500 shrink-0" />
                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">To</span>
              </div>
              <div className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100 select-none pointer-events-none">
                {formatDisplayDDMMYYYY(customEnd)}
              </div>
              <input 
                ref={endInputRef}
                type="datetime-local"
                value={customEnd}
                min={customStart}
                max={maxDateTime}
                onClick={(e) => {
                  e.stopPropagation();
                  try { e.target.showPicker?.(); } catch (err) {}
                }}
                onChange={(e) => {
                  let val = e.target.value;
                  if (val > maxDateTime) val = maxDateTime;
                  setCustomEnd(val);
                  setActivePreset('custom');
                  setError(null);
                }}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>

            {/* Sampling Interval Selector */}
            <div className="h-[30px] flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg px-2 shadow-xs shrink-0">
              <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Sliders className="w-3 h-3 text-blue-500 shrink-0" />
                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Interval</span>
              </div>
              <select
                value={selectedInterval}
                onChange={(e) => setSelectedInterval(e.target.value)}
                className="bg-transparent text-[11px] font-semibold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer pr-1"
                title="Select Sampling Interval"
              >
                {INTERVAL_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Apply Button */}
            <button
              type="button"
              onClick={() => fetchVehicleFuelData(customStart, customEnd)}
              disabled={loading}
              className="h-[30px] flex items-center gap-1 px-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white rounded-lg text-[11px] font-bold transition-all shadow-xs shadow-emerald-500/20 disabled:opacity-50 shrink-0 cursor-pointer"
              title="Apply Date-Time Range"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Loading...' : 'Apply Range'}</span>
            </button>
          </div>
        </div>
      </div>

        {/* Error Alert Banner */}
        {error && (
          <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-semibold shadow-sm">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
            <span>{error}</span>
          </div>
        )}


        {/* ── 1. MULTI-AXIS SYNCHRONIZED VISUALIZATION GRAPH ── */}
        <div ref={graphCardRef} className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 p-4 sm:p-5 rounded-2xl shadow-sm space-y-3">
          
          {/* Compact Top Header with Inline Mini-Pill Telematics Toggles */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800/80">
            <div className="flex items-center gap-2 flex-wrap">
              <Sliders className="w-4 h-4 text-emerald-500 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                Fuel & Telemetry Correlation
                <span className="text-xs font-mono font-medium text-slate-400">
                  ({processedData.chartData.length} Points)
                </span>
              </h2>
              {hasDualSensors && (
                <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 shadow-xs">
                  <button
                    type="button"
                    onClick={() => { setActiveSensor(1); setSelectedTelemetryPoint(null); }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer select-none ${
                      activeSensor === 1
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Show Sensor 1 Fuel Graph"
                  >
                    Sensor 1
                  </button>
                  <button
                    type="button"
                    onClick={() => { setActiveSensor(2); setSelectedTelemetryPoint(null); }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer select-none ${
                      activeSensor === 2
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Show Sensor 2 Fuel Graph"
                  >
                    Sensor 2
                  </button>
                </div>
              )}
              {selectedTelemetryPoint && (
                <div className="flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/60 border border-sky-400 text-sky-700 dark:text-sky-300 text-[11px] font-semibold animate-in fade-in">
                  <span>📍 Selected: #{selectedTelemetryPoint.index} @ {selectedTelemetryPoint.timeStr || selectedTelemetryPoint.dateTimeStr} ({selectedTelemetryPoint.filteredFuel != null ? `${selectedTelemetryPoint.filteredFuel} L` : '—'})</span>
                  <button
                    type="button"
                    onClick={() => setSelectedTelemetryPoint(null)}
                    className="hover:text-red-500 font-bold ml-1 cursor-pointer"
                    title="Clear selected inspection point"
                  >
                    ×
                  </button>
                </div>
              )}
            </div>

            {/* Telematics Visibility Toggles (Clean Role-Based Pill Stack) */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Admin Diagnostic Only: All Fuel Data */}
              {showAdminDiagnostics && (
                <button
                  type="button"
                  onClick={() => setShowAllFuel(!showAllFuel)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer select-none ${
                    showAllFuel
                      ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100 border border-slate-400/80 shadow-xs font-semibold'
                      : 'bg-white/60 dark:bg-slate-800/40 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 border border-dashed border-slate-300 dark:border-slate-700/70'
                  }`}
                  title="Toggle Raw Unfiltered Sensor Fuel Telemetry"
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${showAllFuel ? 'bg-slate-600 dark:bg-slate-300' : 'bg-slate-400'}`} />
                  <span>All Fuel Data</span>
                </button>
              )}

              {/* Fuel / Filtered Fuel Data (Shown for all users) */}
              <button
                type="button"
                onClick={() => setShowFilteredFuel(!showFilteredFuel)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer select-none ${
                  showFilteredFuel
                    ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-400 shadow-xs ring-1 ring-sky-500/20 font-semibold'
                    : 'bg-white/60 dark:bg-slate-800/40 text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 border border-dashed border-slate-300 dark:border-slate-700/70'
                }`}
                title={showAdminDiagnostics ? "Toggle Anti-Slosh Smoothed Fuel Curve" : "Toggle Fuel Curve"}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${showFilteredFuel ? 'bg-sky-500' : 'bg-slate-400'}`} />
                <span>{showAdminDiagnostics ? 'Filtered Fuel Data' : 'Fuel'}</span>
              </button>

              {/* Admin Diagnostic Only: Normalize */}
              {showAdminDiagnostics && (
                <button
                  type="button"
                  onClick={() => setShowNormalize(!showNormalize)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer select-none ${
                    showNormalize
                      ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-400 shadow-xs ring-1 ring-rose-500/20 font-semibold'
                      : 'bg-white/60 dark:bg-slate-800/40 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 border border-dashed border-slate-300 dark:border-slate-700/70'
                  }`}
                  title="Toggle Monotonic Physical Reality Consumption Curve"
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${showNormalize ? 'bg-rose-500' : 'bg-slate-400'}`} />
                  <span>Normalize</span>
                </button>
              )}

              {/* Engine (Shown for all users) */}
              <button
                type="button"
                onClick={() => setShowEngine(!showEngine)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer select-none ${
                  showEngine
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-400 shadow-xs ring-1 ring-amber-500/20 font-semibold'
                    : 'bg-white/60 dark:bg-slate-800/40 text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 border border-dashed border-slate-300 dark:border-slate-700/70'
                }`}
                title="Toggle Engine Ignition Status"
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${showEngine ? 'bg-amber-500' : 'bg-slate-400'}`} />
                <span>Engine</span>
              </button>

              {/* Speed (Shown for all users) */}
              <button
                type="button"
                onClick={() => setShowSpeed(!showSpeed)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer select-none ${
                  showSpeed
                    ? 'bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300 border border-cyan-400 shadow-xs ring-1 ring-cyan-500/20 font-semibold'
                    : 'bg-white/60 dark:bg-slate-800/40 text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 border border-dashed border-slate-300 dark:border-slate-700/70'
                }`}
                title="Toggle Speed Secondary Axis"
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${showSpeed ? 'bg-cyan-500' : 'bg-slate-400'}`} />
                <span>Speed</span>
              </button>
            </div>
          </div>

          {/* Full-Width Enlarged Graph Canvas (Occupies >80% of Card Area) */}
          <div className="w-full pt-1">
            {/* Axis Header Badges: Clean, Unclipped, Never Rotated */}
            <div className="flex items-center justify-between px-2 pb-1.5 text-xs">
              <span className="font-bold text-sky-600 dark:text-sky-400 flex items-center gap-1.5 text-[11px] font-mono">
                <Fuel className="w-3.5 h-3.5 text-sky-500" />
                <span>Fuel Level (Liters)</span>
              </span>
              <span className="font-bold text-cyan-600 dark:text-cyan-400 flex items-center gap-1.5 text-[11px] font-mono">
                <span>Speed (km/h)</span>
                <Gauge className="w-3.5 h-3.5 text-cyan-500" />
              </span>
            </div>

            <div className="h-[520px] w-full">
              {loading ? (
                <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-400">
                  <RefreshCw className="w-8 h-8 animate-spin text-emerald-500" />
                  <span className="text-sm font-medium">Loading high-resolution fuel graph...</span>
                </div>
              ) : processedData.chartData.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                  <Fuel className="w-10 h-10 opacity-30" />
                  <span className="text-sm font-medium">No telemetry packets found for this period</span>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={processedData.chartData} margin={{ top: 15, right: 45, left: 65, bottom: 5 }}>
                    <defs>
                      <linearGradient id="filteredFuelGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0284c7" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>

                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                    
                    <XAxis 
                      dataKey="timeStr" 
                      stroke="#64748b" 
                      fontSize={11} 
                      tickLine={false} 
                      tickFormatter={formatXAxisTick}
                      minTickGap={35}
                    />

                    {/* Left Y Axis: Fuel (Litres) */}
                    <YAxis 
                      yAxisId="fuel" 
                      domain={[0, Math.ceil(tankCapacity * 1.05)]} 
                      stroke="#0284c7" 
                      fontSize={11} 
                      tickLine={false}
                      axisLine={false}
                      orientation="left"
                      unit=" L"
                      tick={{ fill: '#0284c7', fontWeight: 600 }}
                    />

                    {/* Right Y Axis: Speed (km/h) */}
                    <YAxis 
                      yAxisId="speed" 
                      domain={[0, Math.max(80, processedData.maxSpeed + 10)]} 
                      stroke="#06b6d4" 
                      fontSize={11} 
                      tickLine={false} 
                      axisLine={false}
                      orientation="right"
                      unit=" km/h"
                      tick={{ fill: '#06b6d4', fontWeight: 600 }}
                    />

                    {/* Hidden Y Axis for Engine Ignition baseline step line */}
                    <YAxis 
                      yAxisId="engine" 
                      domain={[0, 10]} 
                      hide={true}
                    />

                      {/* High Precision Multi-Layer Tooltip with Dedicated Side-by-Side Cards (Left: Event Card, Right: Telemetry Card) */}
                      <Tooltip 
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const pt = payload[0].payload;
                          const hasRefill = showRefillEvents && (pt.refillEvent || pt.refuelLiters);
                          const hasTheft = showTheftEvents && (pt.theftEvent || pt.dropLiters);

                          return (
                            <div className="flex flex-row items-stretch gap-3 pointer-events-none select-none drop-shadow-2xl">
                              {/* CARD 1 (LEFT SIDE): DEDICATED REFILL CARD */}
                              {hasRefill && (
                                <div className="bg-slate-900/95 backdrop-blur-md border border-emerald-500/60 p-3.5 rounded-2xl shadow-2xl text-xs space-y-2 text-white min-w-[210px] max-w-[240px] flex flex-col justify-between">
                                  <div className="flex items-center justify-between text-xs font-bold text-emerald-400 border-b border-emerald-500/30 pb-1.5 mb-0.5">
                                    <span className="flex items-center gap-1.5">
                                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                                      REFILL DETECTED
                                    </span>
                                    <span className="font-mono text-emerald-300 font-bold bg-emerald-950/80 px-2 py-0.5 rounded-md border border-emerald-500/40">
                                      +{pt.refillEvent?.liters || pt.refuelLiters} L
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px] pt-1">
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Start:</span>
                                      <span className="font-mono text-slate-200 font-semibold">{pt.refillEvent?.startTime || pt.timeStr}</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Start Fuel:</span>
                                      <span className="font-mono text-emerald-300 font-bold">{pt.refillEvent?.startFuel ?? pt.filteredFuel} L</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">End:</span>
                                      <span className="font-mono text-slate-200 font-semibold">{pt.refillEvent?.endTime || pt.timeStr}</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">End Fuel:</span>
                                      <span className="font-mono text-emerald-300 font-bold">{pt.refillEvent?.endFuel ?? pt.filteredFuel} L</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Duration:</span>
                                      <span className="font-mono text-slate-200">{pt.refillEvent?.durationMin || '—'} min</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Speed:</span>
                                      <span className="font-mono text-cyan-300">{pt.speed} km/h</span>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* CARD 1 (LEFT SIDE): DEDICATED THEFT CARD */}
                              {hasTheft && (
                                <div className="bg-slate-900/95 backdrop-blur-md border border-rose-500/60 p-3.5 rounded-2xl shadow-2xl text-xs space-y-2 text-white min-w-[210px] max-w-[240px] flex flex-col justify-between">
                                  <div className="flex items-center justify-between text-xs font-bold text-rose-400 border-b border-rose-500/30 pb-1.5 mb-0.5">
                                    <span className="flex items-center gap-1.5">
                                      <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping" />
                                      THEFT / DRAIN
                                    </span>
                                    <span className="font-mono text-rose-300 font-bold bg-rose-950/80 px-2 py-0.5 rounded-md border border-rose-500/40">
                                      -{pt.theftEvent?.liters || pt.dropLiters} L
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px] pt-1">
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Start:</span>
                                      <span className="font-mono text-slate-200 font-semibold">{pt.theftEvent?.startTime || pt.timeStr}</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Start Fuel:</span>
                                      <span className="font-mono text-rose-300 font-bold">{pt.theftEvent?.startFuel ?? pt.filteredFuel} L</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">End:</span>
                                      <span className="font-mono text-slate-200 font-semibold">{pt.theftEvent?.endTime || pt.timeStr}</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">End Fuel:</span>
                                      <span className="font-mono text-rose-300 font-bold">{pt.theftEvent?.endFuel ?? pt.filteredFuel} L</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Duration:</span>
                                      <span className="font-mono text-slate-200">{pt.theftEvent?.durationMin || '—'} min</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 text-[10px] block">Speed:</span>
                                      <span className="font-mono text-cyan-300">{pt.speed} km/h</span>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* CARD 2 (RIGHT SIDE): STANDARD TELEMETRY CURSOR CARD */}
                              <div className="bg-slate-900/95 backdrop-blur-md border border-slate-700/80 p-3.5 rounded-2xl shadow-2xl text-xs space-y-1.5 text-white min-w-[210px] max-w-[250px]">
                                {/* Standard Point Header */}
                                <div className="font-bold border-b border-slate-800 pb-1.5 flex items-center justify-between gap-4">
                                  <span className="text-slate-300 font-mono">{pt.dateStr}</span>
                                  <span className="text-emerald-400 font-mono font-bold">{String(pt.timeStr).replace(/^\d{2} [A-Za-z]{3} /, '')}</span>
                                </div>
                                
                                {/* Speed */}
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-cyan-400 font-medium flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-cyan-400" />
                                    Speed:
                                  </span>
                                  <span className="font-bold text-cyan-300 font-mono">{pt.speed} km/h</span>
                                </div>

                                {/* Filtered Fuel */}
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-sky-400 font-medium flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                                    {showAdminDiagnostics ? 'Filter Fuel:' : 'Fuel:'}
                                  </span>
                                  <span className="font-bold text-sky-300 font-mono">
                                    {pt.filteredFuel != null ? `${pt.filteredFuel} Ltrs` : '—'}
                                  </span>
                                </div>

                                {/* Normalize (Admin Diagnostic Only) */}
                                {showAdminDiagnostics && showNormalize && (
                                  <div className="flex items-center justify-between gap-4">
                                    <span className="text-red-400 font-semibold flex items-center gap-1.5">
                                      <span className="w-2 h-2 rounded-full bg-red-500" />
                                      Normalize:
                                    </span>
                                    <span className="font-bold text-red-400 font-mono">
                                      {pt.normalizedFuel != null ? `${pt.normalizedFuel} Ltrs` : '—'}
                                    </span>
                                  </div>
                                )}

                                {/* All Fuel Data (Admin Diagnostic Only) */}
                                {showAdminDiagnostics && showAllFuel && (
                                  <div className="flex items-center justify-between gap-4 text-slate-300">
                                    <span className="flex items-center gap-1.5">
                                      <span className="w-2 h-2 rounded-full bg-slate-400" />
                                      All Fuel:
                                    </span>
                                    <span className="font-mono">{pt.rawFuel != null ? `${pt.rawFuel} Ltrs` : '—'}</span>
                                  </div>
                                )}

                                {/* Engine Status */}
                                <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800/80">
                                  <span className="text-amber-400 font-medium flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                                    Engine:
                                  </span>
                                  <span className={`font-bold font-mono ${pt.engineVal === 1 ? 'text-emerald-400' : 'text-slate-400'}`}>
                                    {pt.engineVal === 1 ? 'ON' : 'OFF'}
                                  </span>
                                </div>

                                {/* Odometer */}
                                <div className="flex items-center justify-between gap-4 text-slate-300">
                                  <span className="text-slate-400">Odometer:</span>
                                  <span className="font-mono font-medium">{pt.odometer} km</span>
                                </div>

                                {/* Vehicle Battery */}
                                <div className="flex items-center justify-between gap-4 text-slate-300">
                                  <span className="text-slate-400">Vehicle Battery:</span>
                                  <span className="font-mono font-medium text-amber-300">{(pt.vehicleBattery || pt.volt || '25.38')} V</span>
                                </div>
                              </div>
                            </div>
                          );
                        }}
                      />

                      {/* 1. Filtered Fuel Area (Translucent Glass Background Tint) */}
                      {showFilteredFuel && (
                        <Area
                          yAxisId="fuel"
                          type="monotone"
                          dataKey="filteredFuel"
                          stroke="#0284c7"
                          strokeWidth={2}
                          strokeOpacity={0.85}
                          fillOpacity={1}
                          fill="url(#filteredFuelGradient)"
                          connectNulls={true}
                          dot={false}
                          name={showAdminDiagnostics ? "Filtered Fuel Data (L)" : "Fuel (L)"}
                        />
                      )}

                      {/* 2. All Fuel Data (Raw Telemetry Scatter/Dashed Line - Admin Diagnostic Only) */}
                      {showAdminDiagnostics && showAllFuel && (
                        <Line
                          yAxisId="fuel"
                          type="linear"
                          dataKey="rawFuel"
                          stroke="#64748b"
                          strokeWidth={1.2}
                          strokeOpacity={0.55}
                          strokeDasharray="2 2"
                          dot={{ r: 1.5, fill: '#64748b', strokeWidth: 0, fillOpacity: 0.55 }}
                          connectNulls={true}
                          name="All Fuel Data (L)"
                        />
                      )}

                      {/* 3. Engine Ignition Baseline Step Line (Yellow Line at Bottom) */}
                      {showEngine && (
                        <Line
                          yAxisId="engine"
                          type="stepAfter"
                          dataKey="engineVal"
                          stroke="#eab308"
                          strokeWidth={2.5}
                          dot={false}
                          name="Engine (ON/OFF)"
                        />
                      )}

                      {/* 4. Speed Line (Cyan Line on Right Axis) */}
                      {showSpeed && (
                        <Line
                          yAxisId="speed"
                          type="monotone"
                          dataKey="speed"
                          stroke="#06b6d4"
                          strokeWidth={1.8}
                          dot={false}
                          name="Speed (km/h)"
                        />
                      )}

                      {/* 5. Master Hero: Normalize / Consumption Line (RED - Admin Diagnostic Only) */}
                      {showAdminDiagnostics && showNormalize && (
                        <Line
                          yAxisId="fuel"
                          type="monotone"
                          dataKey="normalizedFuel"
                          stroke="#ef4444"
                          strokeWidth={3.5}
                          dot={false}
                          activeDot={{ r: 6, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                          connectNulls={true}
                          name="Normalize / Consumption (L)"
                        />
                      )}

                      {/* 6. Refill Highlight Curve (Emerald Green on refill intervals) */}
                      {showRefillEvents && (
                        <Line
                          yAxisId="fuel"
                          type="monotone"
                          dataKey="refillHighlightFuel"
                          stroke="#10b981"
                          strokeWidth={4.5}
                          dot={false}
                          activeDot={{ r: 6, fill: '#10b981', stroke: '#ffffff', strokeWidth: 2 }}
                          connectNulls={false}
                          name="Refill Highlight"
                          isAnimationActive={false}
                        />
                      )}

                      {/* 7. Theft Highlight Curve (Crimson Red on theft intervals) */}
                      {showTheftEvents && (
                        <Line
                          yAxisId="fuel"
                          type="monotone"
                          dataKey="theftHighlightFuel"
                          stroke="#ef4444"
                          strokeWidth={4.5}
                          dot={false}
                          activeDot={{ r: 6, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                          connectNulls={false}
                          name="Theft Highlight"
                          isAnimationActive={false}
                        />
                      )}

                      {/* 8. Refill Starting & Ending Reference Dots & Bands */}
                      {showRefillEvents && processedData.refuels.map((r, idx) => (
                        <React.Fragment key={`ref-marks-${idx}`}>
                          <ReferenceDot
                            yAxisId="fuel"
                            x={r.startTimeStr}
                            y={r.startFuel}
                            r={5}
                            fill="#10b981"
                            stroke="#ffffff"
                            strokeWidth={2}
                            isFront={true}
                          />
                          <ReferenceDot
                            yAxisId="fuel"
                            x={r.endTimeStr}
                            y={r.endFuel}
                            r={6}
                            fill="#059669"
                            stroke="#ffffff"
                            strokeWidth={2}
                            isFront={true}
                          />
                          <ReferenceArea
                            yAxisId="fuel"
                            x1={r.startTimeStr}
                            x2={r.endTimeStr}
                            fill="#10b981"
                            fillOpacity={0.15}
                            stroke="#10b981"
                            strokeOpacity={0.4}
                            strokeDasharray="2 2"
                          />
                        </React.Fragment>
                      ))}

                      {/* 9. Theft Starting & Ending Reference Dots & Bands */}
                      {showTheftEvents && processedData.drops.map((d, idx) => (
                        <React.Fragment key={`theft-marks-${idx}`}>
                          <ReferenceDot
                            yAxisId="fuel"
                            x={d.startTimeStr}
                            y={d.startFuel}
                            r={5}
                            fill="#ef4444"
                            stroke="#ffffff"
                            strokeWidth={2}
                            isFront={true}
                          />
                          <ReferenceDot
                            yAxisId="fuel"
                            x={d.endTimeStr}
                            y={d.endFuel}
                            r={6}
                            fill="#b91c1c"
                            stroke="#ffffff"
                            strokeWidth={2}
                            isFront={true}
                          />
                          <ReferenceArea
                            yAxisId="fuel"
                            x1={d.startTimeStr}
                            x2={d.endTimeStr}
                            fill="#ef4444"
                            fillOpacity={0.16}
                            stroke="#ef4444"
                            strokeOpacity={0.4}
                            strokeDasharray="2 2"
                          />
                        </React.Fragment>
                      ))}

                      {/* 10. Refill Vertical Timeline Marker Lines with Timestamps */}
                      {showRefillEvents && processedData.refuels.map((r, idx) => (
                        <ReferenceLine
                          key={`ref-vert-line-${idx}`}
                          yAxisId="fuel"
                          x={r.endTimeStr || r.startTimeStr}
                          stroke="#10b981"
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          label={{
                            value: `⛽ +${r.liters}L (${r.time || r.endTimeStr})`,
                            position: 'insideTopLeft',
                            fill: '#10b981',
                            fontSize: 10,
                            fontWeight: 700
                          }}
                        />
                      ))}

                      {/* 11. Theft Vertical Timeline Marker Lines with Timestamps */}
                      {showTheftEvents && processedData.drops.map((d, idx) => (
                        <ReferenceLine
                          key={`drop-vert-line-${idx}`}
                          yAxisId="fuel"
                          x={d.startTimeStr}
                          stroke="#ef4444"
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          label={{
                            value: `⚠️ -${d.liters}L (${d.time || d.startTimeStr})`,
                            position: 'insideTopRight',
                            fill: '#ef4444',
                            fontSize: 10,
                            fontWeight: 700
                          }}
                        />
                      ))}

                      {/* 12. Selected Telemetry Packet Marker from Raw Data Table */}
                      {selectedTelemetryPoint && (
                        <ReferenceLine
                          key="selected-packet-vert-line"
                          yAxisId="fuel"
                          x={selectedTelemetryPoint.timeStr}
                          stroke="#38bdf8"
                          strokeWidth={2}
                          strokeDasharray="3 3"
                          label={{
                            value: `📍 #${selectedTelemetryPoint.index} (${selectedTelemetryPoint.timeStr})`,
                            position: 'top',
                            fill: '#38bdf8',
                            fontSize: 11,
                            fontWeight: 800
                          }}
                        />
                      )}
                      {selectedTelemetryPoint && selectedTelemetryPoint.filteredFuel != null && (
                        <ReferenceDot
                          key="selected-packet-dot"
                          yAxisId="fuel"
                          x={selectedTelemetryPoint.timeStr}
                          y={selectedTelemetryPoint.filteredFuel}
                          r={7}
                          fill="#38bdf8"
                          stroke="#ffffff"
                          strokeWidth={2.5}
                          isFront={true}
                        />
                      )}

                      <Brush 
                        dataKey="timeStr" 
                        height={24} 
                        stroke="#38bdf8" 
                        fill="#0f172a" 
                        travellerWidth={10}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
        </div>

        {/* ── UNDER THE GRAPH: FUEL INTELLIGENCE & QUICK NAVIGATION ── */}
        <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 rounded-xl p-3.5 sm:p-4 shadow-xs space-y-3">
          
          {/* Row 1: Fuel Intelligence Layer Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 shrink-0">
              <Flame className="w-4 h-4 text-emerald-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                Fuel Intelligence
              </span>
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 ml-1">
                Live Engine
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 1. Refill */}
              <label className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border transition-all cursor-pointer select-none text-xs font-semibold ${
                showRefillEvents
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400/60 dark:border-emerald-700/60 shadow-xs ring-1 ring-emerald-500/20'
                  : 'bg-white/80 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700/60 hover:border-emerald-300 opacity-70'
              }`}>
                <input
                  type="checkbox"
                  checked={showRefillEvents}
                  onChange={(e) => setShowRefillEvents(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 dark:border-slate-600 cursor-pointer"
                />
                <span className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  1. Refill
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono ml-0.5">
                  +{processedData.refuels.reduce((acc, r) => acc + r.liters, 0).toFixed(1)} L
                </span>
                <span className="text-[10px] text-slate-400 font-normal">
                  ({processedData.refuels.length} refuels)
                </span>
              </label>

              {/* 2. Theft / Drain */}
              <label className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border transition-all cursor-pointer select-none text-xs font-semibold ${
                showTheftEvents
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-400/60 dark:border-rose-700/60 shadow-xs ring-1 ring-rose-500/20'
                  : 'bg-white/80 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700/60 hover:border-rose-300 opacity-70'
              }`}>
                <input
                  type="checkbox"
                  checked={showTheftEvents}
                  onChange={(e) => setShowTheftEvents(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-rose-600 focus:ring-rose-500 border-slate-300 dark:border-slate-600 cursor-pointer"
                />
                <span className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                  2. Theft / Drain
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-mono ml-0.5">
                  -{processedData.drops.reduce((acc, d) => acc + d.liters, 0).toFixed(1)} L
                </span>
                <span className="text-[10px] text-slate-400 font-normal">
                  ({processedData.drops.length} siphons)
                </span>
              </label>

              {/* 3. Consumption */}
              <label className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border transition-all cursor-pointer select-none text-xs font-semibold ${
                showConsumptionLayer
                  ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-400/60 dark:border-sky-700/60 shadow-xs ring-1 ring-sky-500/20'
                  : 'bg-white/80 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700/60 hover:border-sky-300 opacity-70'
              }`}>
                <input
                  type="checkbox"
                  checked={showConsumptionLayer}
                  onChange={(e) => setShowConsumptionLayer(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-sky-600 focus:ring-sky-500 border-slate-300 dark:border-slate-600 cursor-pointer"
                />
                <span className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                  3. Consumption
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono ml-0.5">
                  {processedData.fuelConsumed.toFixed(1)} L
                </span>
                <span className="text-[10px] text-slate-400 font-normal">
                  ({processedData.mileageKmpl} km/L)
                </span>
              </label>
            </div>
          </div>

          {/* Subtle Horizontal Divider */}
          <div className="border-t border-slate-200/70 dark:border-slate-700/60" />

          {/* Row 2: Quick Navigation Buttons */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Quick Navigation
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 1. Raw Fuel Data */}
              <button
                type="button"
                onClick={() => {
                  setActiveTableTab(prev => prev === 'raw' ? null : 'raw');
                  setTimeout(() => {
                    const el = document.getElementById('analytics-tables-container');
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 50);
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all text-xs font-bold cursor-pointer shadow-xs ${
                  activeTableTab === 'raw'
                    ? 'bg-sky-600 text-white ring-2 ring-sky-500/40 shadow-sky-500/20'
                    : 'bg-white dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-slate-200 dark:border-slate-700 hover:border-sky-300'
                }`}
                title="Toggle On-Demand Raw Fuel Telemetry Table"
              >
                <Database className={`w-3.5 h-3.5 shrink-0 ${activeTableTab === 'raw' ? 'text-white' : 'text-sky-500'}`} />
                <span>1. Raw Fuel Data</span>
                <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full shrink-0 ${
                  activeTableTab === 'raw' ? 'bg-white/25 text-white font-bold' : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                }`}>
                  {processedRawRows.length}
                </span>
              </button>

              {/* 2. Refill History */}
              <button
                type="button"
                onClick={() => {
                  setActiveTableTab(prev => prev === 'refills' ? null : 'refills');
                  setTimeout(() => {
                    const el = document.getElementById('analytics-tables-container');
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 50);
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all text-xs font-bold cursor-pointer shadow-xs ${
                  activeTableTab === 'refills'
                    ? 'bg-emerald-600 text-white ring-2 ring-emerald-500/40 shadow-emerald-500/20'
                    : 'bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-slate-200 dark:border-slate-700 hover:border-emerald-300'
                }`}
                title="Toggle Detected Refuels & Event History"
              >
                <Fuel className={`w-3.5 h-3.5 shrink-0 ${activeTableTab === 'refills' ? 'text-white' : 'text-emerald-500'}`} />
                <span>2. Refill History</span>
                <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full shrink-0 ${
                  activeTableTab === 'refills' ? 'bg-white/25 text-white font-bold' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}>
                  {processedData.refuels.length}
                </span>
              </button>

              {/* 3. Consumption Rate */}
              <button
                type="button"
                onClick={() => {
                  setActiveTableTab(prev => prev === 'consumption' ? null : 'consumption');
                  setTimeout(() => {
                    const el = document.getElementById('analytics-tables-container');
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 50);
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all text-xs font-bold cursor-pointer shadow-xs ${
                  activeTableTab === 'consumption'
                    ? 'bg-amber-600 text-white ring-2 ring-amber-500/40 shadow-amber-500/20'
                    : 'bg-white dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-slate-200 dark:border-slate-700 hover:border-amber-300'
                }`}
                title="Toggle Trip & Consumption Breakdown Table"
              >
                <TrendingUp className={`w-3.5 h-3.5 shrink-0 ${activeTableTab === 'consumption' ? 'text-white' : 'text-amber-500'}`} />
                <span>3. Consumption Rate</span>
                <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full shrink-0 ${
                  activeTableTab === 'consumption' ? 'bg-white/25 text-white font-bold' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}>
                  {processedData.mileageKmpl} km/L
                </span>
              </button>
            </div>
          </div>
        </div>



        {/* ── FUEL FILL AND THEFT DETAILS PERMANENT SUMMARY BOARD ── */}
        <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 rounded-xl shadow-xs overflow-hidden">
          <div className="px-4 py-2 bg-slate-50/70 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800/80 text-center">
            <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200 tracking-wide">
              Fuel fill and theft details
            </h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                <tr className="divide-x divide-slate-200/70 dark:divide-slate-800/70">
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20 w-1/4">
                    Vehicle Group
                  </td>
                  <td className="px-4 py-2 font-semibold text-slate-800 dark:text-slate-200 w-1/4">
                    {selectedGroupLabel}
                  </td>
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20 w-1/4">
                    Total Distance
                  </td>
                  <td className="px-4 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200 w-1/4">
                    {processedData.totalDistance}
                  </td>
                </tr>
                <tr className="divide-x divide-slate-200/70 dark:divide-slate-800/70">
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20">
                    Start Fuel Level
                  </td>
                  <td className="px-4 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {processedData.startFuel}
                  </td>
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20">
                    End Fuel Level
                  </td>
                  <td className="px-4 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {processedData.endFuel}
                  </td>
                </tr>
                <tr className="divide-x divide-slate-200/70 dark:divide-slate-800/70">
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20">
                    Total Fuel Fill
                  </td>
                  <td className="px-4 py-2 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {processedData.refuels.reduce((acc, r) => acc + (r.liters || 0), 0).toFixed(2)}
                  </td>
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20">
                    Total Fuel Theft
                  </td>
                  <td className="px-4 py-2 font-mono font-bold text-rose-600 dark:text-rose-400">
                    {processedData.drops.reduce((acc, d) => acc + (d.liters || 0), 0).toFixed(2)}
                  </td>
                </tr>
                <tr className="divide-x divide-slate-200/70 dark:divide-slate-800/70">
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20">
                    Total Fuel Consume
                  </td>
                  <td className="px-4 py-2 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {processedData.fuelConsumed}
                  </td>
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 font-medium bg-slate-50/40 dark:bg-slate-800/20">
                    Kmpl
                  </td>
                  <td className="px-4 py-2 font-mono font-bold text-slate-800 dark:text-slate-200">
                    {processedData.mileageKmpl > 0 ? processedData.mileageKmpl : '0.00'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* ── ON-DEMAND ANIMATED TABLES CONTAINER (INITIALLY EMPTY) ── */}
        <div id="analytics-tables-container" className="space-y-4">
          <AnimatePresence mode="wait">
            {/* 1. RAW FUEL DATA TABLE */}
            {activeTableTab === 'raw' && (
              <motion.div
                key="raw-fuel-table"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.25 }}
                className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 rounded-2xl shadow-sm overflow-hidden"
              >
                {/* Table Header with Title, Period & Export Buttons */}
                <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40 dark:bg-slate-900/40">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                      <Database className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-base text-slate-900 dark:text-white">
                          Raw Fuel Telemetry Data Audit
                        </h3>
                        <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300">
                          {filteredRawRows.length} Packets
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Vehicle: <strong className="text-slate-700 dark:text-slate-300">{selectedVehicle?.plate || selectedVehicle?.name || 'Selected'}</strong> • Tank: <strong className="text-slate-700 dark:text-slate-300">{tankCapacity}L</strong>
                      </p>
                    </div>
                  </div>

                  {/* Right Actions: Excel, PDF, Close */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportRawExcel}
                      disabled={!filteredRawRows.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Telemetry as Excel Spreadsheet"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportRawPDF}
                      disabled={!filteredRawRows.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Telemetry as PDF Audit Report"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTableTab(null)}
                      className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Close Raw Fuel Table"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Synchronized Date-Time & Filter Bar */}
                <div className="p-3 sm:px-5 sm:py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-3">
                  
                  {/* Left: Quick Date Presets & Date Inputs */}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Presets */}
                    <div className="flex items-center gap-1 bg-white dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-2xs">
                      {[
                        { id: 'today', label: 'Today' },
                        { id: 'yesterday', label: 'Yesterday' },
                        { id: 'last24h', label: 'Last 24h' },
                        { id: 'last7d', label: 'Last 7d' }
                      ].map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectPreset(p.id)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-all ${
                            activePreset === p.id
                              ? 'bg-sky-600 text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    {/* From & To Date-Time Pickers with Sync Button */}
                    <div className="flex items-center gap-1.5 bg-white dark:bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-2xs text-xs">
                      <Calendar className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      <input
                        type="datetime-local"
                        value={customStart}
                        max={customEnd || maxDateTime}
                        onChange={(e) => {
                          setCustomStart(e.target.value);
                          setActivePreset('custom');
                        }}
                        className="bg-transparent text-xs text-slate-800 dark:text-slate-200 font-mono focus:outline-none"
                        title="Start Date & Time"
                      />
                      <span className="text-slate-400 text-xs px-0.5">→</span>
                      <Clock className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                      <input
                        type="datetime-local"
                        value={customEnd}
                        min={customStart}
                        max={maxDateTime}
                        onChange={(e) => {
                          setCustomEnd(e.target.value);
                          setActivePreset('custom');
                        }}
                        className="bg-transparent text-xs text-slate-800 dark:text-slate-200 font-mono focus:outline-none"
                        title="End Date & Time"
                      />
                      <button
                        type="button"
                        onClick={() => fetchVehicleFuelData(customStart, customEnd)}
                        disabled={loading}
                        className="ml-1.5 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition-all shadow-xs flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                        title="Sync telemetry packets for this date range"
                      >
                        <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                        <span>Sync</span>
                      </button>
                    </div>
                  </div>

                  {/* Right: Search, Sort Order, Page Size */}
                  <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                    <div className="relative min-w-[170px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        value={rawSearchQuery}
                        onChange={(e) => setRawSearchQuery(e.target.value)}
                        placeholder="Search packets..."
                        className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-xl focus:outline-none focus:ring-1.5 focus:ring-sky-500 text-slate-900 dark:text-white"
                      />
                    </div>

                    {/* Sort Order */}
                    <button
                      type="button"
                      onClick={() => setRawSortOrder(prev => prev === 'desc' ? 'asc' : 'desc')}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700/60 font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                      title="Toggle Chronological Sort Order"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                      <span>{rawSortOrder === 'desc' ? 'Newest' : 'Oldest'}</span>
                    </button>

                    {/* Continuous Stream Indicator */}
                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-400/40 text-sky-700 dark:text-sky-300 font-semibold text-xs select-none">
                      <Activity className="w-3.5 h-3.5 text-sky-500" />
                      <span>Continuous Stream</span>
                    </div>
                  </div>
                </div>

                {/* Fixed Outer Frame & Scrollable Inside Records */}
                <div className="max-h-[480px] overflow-y-auto overflow-x-auto relative">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] shadow-xs border-b border-slate-200 dark:border-slate-700/80">
                      <tr>
                        <th className="px-3.5 py-2.5">#</th>
                        <th className="px-3.5 py-2.5">Timestamp (IST)</th>
                        <th className="px-3.5 py-2.5">Speed</th>
                        <th className="px-3.5 py-2.5">Engine Status</th>
                        {showAdminDiagnostics && <th className="px-3.5 py-2.5">Raw Fuel</th>}
                        <th className="px-3.5 py-2.5">Filtered Fuel</th>
                        {showAdminDiagnostics && <th className="px-3.5 py-2.5">Normalized Fuel</th>}
                        <th className="px-3.5 py-2.5">Odometer</th>
                        <th className="px-3.5 py-2.5">Voltage</th>
                        <th className="px-3.5 py-2.5">Classification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                      {paginatedRawRows.length === 0 ? (
                        <tr>
                          <td colSpan={showAdminDiagnostics ? 10 : 8} className="px-4 py-12 text-center text-slate-400">
                            {loading ? 'Fetching telemetry packets...' : 'No telemetry packets recorded for this period.'}
                          </td>
                        </tr>
                      ) : (
                        paginatedRawRows.map((r, idx) => {
                          const isSelected = selectedTelemetryPoint?.index === r.index;
                          return (
                            <tr 
                              key={idx} 
                              onClick={() => handleRowClick(r)}
                              className={`cursor-pointer transition-all duration-150 select-none ${
                                isSelected
                                  ? 'bg-sky-500/20 dark:bg-sky-500/25 border-l-4 border-sky-500 font-bold text-sky-950 dark:text-sky-100 shadow-xs'
                                  : 'hover:bg-sky-500/5 dark:hover:bg-sky-500/10'
                              }`}
                              title="Click to highlight this packet on the fuel graph above"
                            >
                              <td className="px-3.5 py-2 font-mono text-[11px] text-slate-400">
                                <span className="flex items-center gap-1">
                                  {isSelected && <span className="text-sky-500 font-bold text-xs">▶</span>}
                                  {r.index}
                                </span>
                              </td>
                            <td className="px-3.5 py-2 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {r.dateTimeStr}
                            </td>
                            <td className="px-3.5 py-2 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {r.speed} <span className="text-[10px] text-slate-400">km/h</span>
                            </td>
                            <td className="px-3.5 py-2 whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                r.status === 'ON (Moving)'
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  : (r.status === 'ON (Idle)' ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' : 'bg-slate-100 dark:bg-slate-800 text-slate-500')
                              }`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${
                                  r.status === 'ON (Moving)' ? 'bg-emerald-500 animate-pulse' : (r.status === 'ON (Idle)' ? 'bg-amber-500' : 'bg-slate-400')
                                }`} />
                                {r.status}
                              </span>
                            </td>
                            {showAdminDiagnostics && (
                              <td className="px-3.5 py-2 font-mono font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {r.rawFuel != null ? `${r.rawFuel} L` : '—'}
                              </td>
                            )}
                            <td className="px-3.5 py-2 font-mono font-semibold text-sky-600 dark:text-sky-400 whitespace-nowrap">
                              {r.filteredFuel != null ? `${r.filteredFuel} L` : '—'}
                            </td>
                            {showAdminDiagnostics && (
                              <td className="px-3.5 py-2 font-mono font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                {r.normalizedFuel != null ? `${r.normalizedFuel} L` : '—'}
                              </td>
                            )}
                            <td className="px-3.5 py-2 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {r.odometer !== '—' ? `${r.odometer} km` : '—'}
                            </td>
                            <td className="px-3.5 py-2 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {r.volt !== '—' ? `${r.volt} V` : '—'}
                            </td>
                            <td className="px-3.5 py-2 whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                r.eventType === 'refill'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                                  : (r.eventType === 'drop'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                                    : (r.eventType === 'refill-window'
                                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                      : (r.eventType === 'theft-window'
                                        ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300'
                                        : 'text-slate-400')))
                              }`}>
                                {r.eventTag}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Continuous Stream Summary Footer (No 1/11 pages) */}
              <div className="p-3 sm:px-5 bg-slate-50/70 dark:bg-slate-900/70 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                <div className="font-medium flex items-center gap-2 flex-wrap">
                  {filteredRawRows.length === 0 ? (
                    'No records found for this period'
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Showing all <strong className="text-slate-800 dark:text-slate-200">{filteredRawRows.length}</strong> telemetry packets continuously</span>
                      {selectedTelemetryPoint && (
                        <span className="ml-2 px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 text-[11px] font-bold">
                          Inspecting Packet #{selectedTelemetryPoint.index} ({selectedTelemetryPoint.timeStr || selectedTelemetryPoint.dateTimeStr})
                        </span>
                      )}
                    </>
                  )}
                </div>

                <div className="text-[11px] text-slate-400">
                  💡 Click any packet row to inspect point on graph above
                </div>
              </div>
              </motion.div>
            )}

            {/* 2. FUEL FILL & THEFT REPORT TABLE */}
            {activeTableTab === 'refills' && (
              <motion.div
                key="refills-table"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.25 }}
                id="refill-history-section"
                className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 rounded-2xl shadow-sm overflow-hidden"
              >
                {/* Table Header with Sub-tabs and Exports */}
                <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40 dark:bg-slate-900/40">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      <Fuel className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-base text-slate-900 dark:text-white">
                          Fuel Fill Details
                        </h3>
                        <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          {processedData.refuels.length} Refills
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Vehicle: <strong className="text-slate-700 dark:text-slate-300">{selectedVehicle?.plate || selectedVehicle?.name || 'Selected'}</strong> • Total Filled: <strong className="text-emerald-600 dark:text-emerald-400 font-mono">{processedData.refuels.reduce((acc, r) => acc + (r.liters || 0), 0).toFixed(2)}L</strong>
                      </p>
                    </div>
                  </div>

                  {/* Right Actions: Excel, PDF, Close */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportRefillsExcel}
                      disabled={!processedData.refuels.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Refills as Excel Spreadsheet"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportRefillsPDF}
                      disabled={!processedData.refuels.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Refills as PDF Audit Report"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTableTab(null)}
                      className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Close Refills Table"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Sub-tabs matching reference UI */}
                <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/60 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('refills')}
                    className="px-3 py-1 rounded-lg border-2 border-slate-800 dark:border-slate-300 font-bold text-xs text-slate-900 dark:text-white bg-white dark:bg-slate-800 shadow-2xs cursor-pointer"
                  >
                    Fuel Fill ({processedData.refuels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('theft')}
                    className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Fuel Theft ({processedData.drops.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('consumption')}
                    className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Consumption Rate ({processedData.sessions.length})
                  </button>
                </div>

                {/* Fixed Outer Frame & Scrollable Inside Table */}
                <div className="max-h-[480px] overflow-y-auto overflow-x-auto relative">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] shadow-xs border-b border-slate-200 dark:border-slate-700/80">
                      <tr>
                        <th className="px-3.5 py-3 whitespace-nowrap">From Time ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">To Time ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Previous Fuel</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Current Fuel</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            Consumption During Fuel Fill <Info className="w-3 h-3 text-slate-400" />
                          </span>
                        </th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Fuel Fill</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Odo ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Address ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">G-Map</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                      {processedData.refuels.length === 0 ? (
                        <tr>
                          <td colSpan="9" className="px-4 py-12 text-center text-slate-400">
                            No fuel refill events recorded in this time range.
                          </td>
                        </tr>
                      ) : (
                        processedData.refuels.map((r, idx) => (
                          <tr key={idx} className="hover:bg-emerald-500/5 dark:hover:bg-emerald-500/10 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {r.fromTimeFull}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {r.toTimeFull}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {r.previousFuel}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                              {r.currentFuel}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {r.consumptionDuringFill}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                              {r.fuelFill}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {r.odo}
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs truncate whitespace-nowrap" title={r.address}>
                              {r.address}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              {r.lat && r.lng ? (
                                <a
                                  href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300 font-semibold underline underline-offset-2"
                                >
                                  Link
                                </a>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Footer summary */}
                <div className="p-3 sm:px-5 bg-slate-50/70 dark:bg-slate-900/70 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
                  <span>Showing {processedData.refuels.length} refuel events</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                    Net Added: {processedData.refuels.reduce((acc, r) => acc + (r.liters || 0), 0).toFixed(2)} Liters
                  </span>
                </div>
              </motion.div>
            )}

            {/* 3. FUEL THEFT REPORT TABLE */}
            {activeTableTab === 'theft' && (
              <motion.div
                key="theft-table"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.25 }}
                id="fuel-theft-section"
                className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 rounded-2xl shadow-sm overflow-hidden"
              >
                {/* Table Header with Sub-tabs and Exports */}
                <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40 dark:bg-slate-900/40">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                      <Flame className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-base text-slate-900 dark:text-white">
                          Fuel Theft & Drain Details
                        </h3>
                        <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300">
                          {processedData.drops.length} Thefts
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Vehicle: <strong className="text-slate-700 dark:text-slate-300">{selectedVehicle?.plate || selectedVehicle?.name || 'Selected'}</strong> • Total Theft: <strong className="text-rose-600 dark:text-rose-400 font-mono">{processedData.drops.reduce((acc, d) => acc + (d.liters || 0), 0).toFixed(2)}L</strong>
                      </p>
                    </div>
                  </div>

                  {/* Right Actions: Excel, PDF, Close */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportTheftExcel}
                      disabled={!processedData.drops.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Thefts as Excel Spreadsheet"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportTheftPDF}
                      disabled={!processedData.drops.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Thefts as PDF Audit Report"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTableTab(null)}
                      className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Close Thefts Table"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Sub-tabs matching reference UI */}
                <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/60 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('refills')}
                    className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Fuel Fill ({processedData.refuels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('theft')}
                    className="px-3 py-1 rounded-lg border-2 border-slate-800 dark:border-slate-300 font-bold text-xs text-slate-900 dark:text-white bg-white dark:bg-slate-800 shadow-2xs cursor-pointer"
                  >
                    Fuel Theft ({processedData.drops.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('consumption')}
                    className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Consumption Rate ({processedData.sessions.length})
                  </button>
                </div>

                {/* Fixed Outer Frame & Scrollable Inside Table */}
                <div className="max-h-[480px] overflow-y-auto overflow-x-auto relative">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] shadow-xs border-b border-slate-200 dark:border-slate-700/80">
                      <tr>
                        <th className="px-3.5 py-3 whitespace-nowrap">From Time ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">To Time ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Previous Fuel (Ltrs)</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Current Fuel (Ltrs)</th>
                        <th className="px-3.5 py-3 whitespace-nowrap text-rose-600 dark:text-rose-400">Fuel Theft (Ltrs)</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Odo ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Address ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">G-Map</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                      {processedData.drops.length === 0 ? (
                        <tr>
                          <td colSpan="8" className="px-4 py-12 text-center text-slate-400">
                            No fuel theft or drain events recorded in this time range.
                          </td>
                        </tr>
                      ) : (
                        processedData.drops.map((d, idx) => (
                          <tr key={idx} className="hover:bg-rose-500/5 dark:hover:bg-rose-500/10 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {d.fromTimeFull}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {d.toTimeFull}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {d.previousFuel}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                              {d.currentFuel}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                              {d.fuelTheft || d.liters}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {d.odo}
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs truncate whitespace-nowrap" title={d.address}>
                              {d.address}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              {d.lat && d.lng ? (
                                <a
                                  href={`https://www.google.com/maps?q=${d.lat},${d.lng}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300 font-semibold underline underline-offset-2"
                                >
                                  Link
                                </a>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Footer summary */}
                <div className="p-3 sm:px-5 bg-slate-50/70 dark:bg-slate-900/70 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
                  <span>Showing {processedData.drops.length} theft events</span>
                  <span className="font-mono text-rose-600 dark:text-rose-400 font-bold">
                    Total Theft: {processedData.drops.reduce((acc, d) => acc + (d.liters || 0), 0).toFixed(2)} Liters
                  </span>
                </div>
              </motion.div>
            )}

            {/* 4. CONSUMPTION RATE TABLE (MATCHING REFERENCE UI) */}
            {activeTableTab === 'consumption' && (
              <motion.div
                key="consumption-table"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.25 }}
                id="consumption-breakdown-section"
                className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 rounded-2xl shadow-sm overflow-hidden"
              >
                {/* Table Top Header with Exports and Close */}
                <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40 dark:bg-slate-900/40">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      <TrendingUp className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-base text-slate-900 dark:text-white">
                          Consumption Rate Details
                        </h3>
                        <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          {filteredConsumptionRows.length} Segments
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Vehicle: <strong className="text-slate-700 dark:text-slate-300">{selectedVehicle?.plate || selectedVehicle?.name || 'Selected'}</strong> • Total Burn: <strong className="text-amber-600 dark:text-amber-400 font-mono">{processedData.fuelConsumed}L</strong> • Avg Kmpl: <strong className="text-slate-700 dark:text-slate-300 font-mono">{processedData.mileageKmpl > 0 ? processedData.mileageKmpl : '—'}</strong>
                      </p>
                    </div>
                  </div>

                  {/* Right Actions: Excel, PDF, Close */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportConsumptionExcel}
                      disabled={!filteredConsumptionRows.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Consumption Rate as Excel Spreadsheet"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportConsumptionPDF}
                      disabled={!filteredConsumptionRows.length}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                      title="Download Consumption Rate as PDF Audit Report"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTableTab(null)}
                      className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Close Consumption Table"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Sub-tabs bar matching screenshot */}
                <div className="px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/60 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('refills')}
                    className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Fuel Fill ({processedData.refuels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('theft')}
                    className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Fuel Theft ({processedData.drops.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTableTab('consumption')}
                    className="px-3 py-1 rounded-lg border-2 border-slate-800 dark:border-slate-300 font-bold text-xs text-slate-900 dark:text-white bg-white dark:bg-slate-800 shadow-2xs cursor-pointer"
                  >
                    Consumption Rate
                  </button>
                </div>

                {/* Filter Toolbar: Mileage input, Ignition dropdown, Excess Consumption Toggle */}
                <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/40 dark:bg-slate-900/30 flex flex-wrap items-center gap-4 text-xs font-medium">
                  {/* Mileage Input */}
                  <div className="flex items-center gap-2">
                    <span className="text-slate-600 dark:text-slate-400 font-semibold">Mileage :</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.5"
                      max="100"
                      value={consumptionMileageInput}
                      onChange={(e) => setConsumptionMileageInput(Math.max(0.1, Number(e.target.value) || 1))}
                      className="w-18 px-2.5 py-1 text-xs font-mono font-bold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-1.5 focus:ring-amber-500 text-center"
                    />
                  </div>

                  {/* Ignition Filter */}
                  <div className="flex items-center gap-2">
                    <span className="text-slate-600 dark:text-slate-400 font-semibold">Ignition :</span>
                    <select
                      value={consumptionIgnitionFilter}
                      onChange={(e) => setConsumptionIgnitionFilter(e.target.value)}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none cursor-pointer"
                    >
                      <option value="all">All</option>
                      <option value="on">Ignition ON (&gt;=50%)</option>
                      <option value="off">Ignition OFF (&lt;50%)</option>
                    </select>
                  </div>

                  {/* Excess Consumption Filter Switch */}
                  <div className="flex items-center gap-2 sm:ml-auto">
                    <span className="text-slate-600 dark:text-slate-400 font-semibold">
                      Excess Consumption Filter :
                    </span>
                    <button
                      type="button"
                      onClick={() => setConsumptionExcessOnly(prev => !prev)}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        consumptionExcessOnly ? 'bg-amber-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                      title="Toggle Excess Consumption Only"
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                          consumptionExcessOnly ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Fixed Outer Frame & Scrollable Inside Table */}
                <div className="max-h-[480px] overflow-y-auto overflow-x-auto relative">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] shadow-xs border-b border-slate-200 dark:border-slate-700/80">
                      <tr>
                        <th className="px-3.5 py-3 whitespace-nowrap">From Time ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">To Time ⬍</th>
                        <th className="px-3 py-3 whitespace-nowrap text-center">Ign ON % ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Distance (Kms) ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Previous Fuel (Ltrs) ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Current Fuel (Ltrs) ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Actual Consumption (Ltrs) ⬍</th>
                        <th className="px-3 py-3 whitespace-nowrap text-center">Kmpl ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Expected Consumption (Ltrs) ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap text-amber-600 dark:text-amber-400">Excess Consumption (Ltrs) ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Start Location ⬍</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">End Location ⬍</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                      {filteredConsumptionRows.length === 0 ? (
                        <tr>
                          <td colSpan="12" className="px-4 py-12 text-center text-slate-400">
                            No driving or idling segments match the selected criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredConsumptionRows.map((s, idx) => (
                          <tr key={idx} className="hover:bg-amber-500/5 dark:hover:bg-amber-500/10 transition-colors">
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {s.fromTimeFull}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {s.toTimeFull}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-center whitespace-nowrap">
                              <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                s.ignOnPercent >= 80 
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' 
                                  : (s.ignOnPercent > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-slate-200 dark:bg-slate-800 text-slate-500')
                              }`}>
                                {s.ignOnPercent}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                              {s.distanceKm}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {s.previousFuel != null ? s.previousFuel : '—'}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {s.currentFuel != null ? s.currentFuel : '—'}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                              {s.actualConsumption}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-center font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {s.kmpl > 0 ? s.kmpl : '—'}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {s.expectedConsumption}
                            </td>
                            <td className={`px-3.5 py-2.5 font-mono font-bold whitespace-nowrap ${
                              s.excessNum > 0.05 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
                            }`}>
                              {s.excessConsumption}
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300 max-w-[180px] truncate whitespace-nowrap" title={s.startAddress}>
                              {s.startAddress}
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300 max-w-[180px] truncate whitespace-nowrap" title={s.endAddress}>
                              {s.endAddress}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Footer with Total Excess Consumption */}
                <div className="p-3 sm:px-5 bg-slate-50/70 dark:bg-slate-900/70 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 font-medium">
                  <span>Showing {filteredConsumptionRows.length} segments</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      Total Excess Consumption (Ltrs):
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300 font-mono font-bold text-sm">
                      {totalExcessConsumption}
                    </span>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

      </div>
    </div>
  );
}
