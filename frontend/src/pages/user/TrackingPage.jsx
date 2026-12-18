import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Search, CreditCard, MapPin, Activity, Compass, User, Phone, Shield, Cpu, RefreshCw, BarChart2, AlertCircle, Calendar, X, ChevronRight, ChevronDown, AlertTriangle, Truck, Power, Bus } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { motion, AnimatePresence } from 'framer-motion';
import { useVehicles } from '../../hooks/useVehicles';
import FleetMap from '../../components/map/FleetMap';
import { formatSpeed, formatFuel, formatVoltage, formatOdometer, formatDirection } from '../../utils/formatUtils';
import { getRelativeTime, getVehicleExpiryStatus, formatLocalDate, formatVehicleExpiryAlertMessage } from '../../utils/dateUtils';
import { getAddressFromCoordinates } from '../../utils/geocodeUtils';
import { getDistance } from '../../utils/mapUtils';
import { getVehicleType, getVehicleStatus, getNoDataThresholdHours } from '../../utils/markerUtils';
import { hasVehicleFuelCapability, getFuelDisplayMode } from '../../utils/licenseUtils';
import { getVehicleTanksInfo } from '../../utils/tankUtils';
import * as vehicleApi from '../../api/vehicleApi';
import DummyRazorpayModal from '../../components/modals/DummyRazorpayModal';
import ImmobilizerModal from '../../components/modals/ImmobilizerModal';

const getExpiryWarning = (vehicle) => {
  if (!vehicle) return null;
  const expireDateStr = typeof vehicle === 'string' ? vehicle : vehicle.licence_expire_date;
  if (!expireDateStr) return null;

  const status = getVehicleExpiryStatus(
    expireDateStr,
    typeof vehicle === 'object' ? vehicle.licence_issued_date : null,
    typeof vehicle === 'object' ? vehicle.metadata : null
  );

  if (status.isExpired) {
    return { type: 'expired', text: formatVehicleExpiryAlertMessage(vehicle?.name, status) };
  } else if (status.isExpiring) {
    return { type: 'expiring', text: formatVehicleExpiryAlertMessage(vehicle?.name, status) };
  }
  return null;
};

const formatCardTimestamp = (isoString) => {
  if (!isoString) return new Date().toISOString().slice(0, 19).replace('T', ' ');
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return String(isoString);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
  } catch {
    return String(isoString);
  }
};


const TrackingPage = ({ setAppVehicles }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const { vehicles, groups, loading, refetch, fetchVehicles } = useVehicles();
  const isMultiMode = searchParams.get('mode') === 'multi' && (vehicles?.length > 1);

  useEffect(() => {
    if (user && (user.role === 'superadmin' || user.role === 'dealer')) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate]);
  const [showRazorpayModal, setShowRazorpayModal] = useState(false);
  const [vehicleForRenewal, setVehicleForRenewal] = useState(null);
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const toggleGroupCollapse = (groupId) => setCollapsedGroups(prev => ({ ...prev, [groupId]: !prev[groupId] }));
  const [selectedVehicles, setSelectedVehicles] = useState([]);
  const [statusFilter, setStatusFilter] = useState(null);
  const [mobileTab, setMobileTab] = useState('list'); // 'list' | 'map'
  const [expiredModalVehicle, setExpiredModalVehicle] = useState(null);
  const [immobilizerVehicle, setImmobilizerVehicle] = useState(null);
  const [hasSelectedInitial, setHasSelectedInitial] = useState(false);
  const [centerVehicleId, setCenterVehicleId] = useState(null);
  const [hoveredVehicleId, setHoveredVehicleId] = useState(null);
  const [hoverPosY, setHoverPosY] = useState(12);
  const [hoveredVehicleAddress, setHoveredVehicleAddress] = useState(null);
  const hoveredVehicle = useMemo(() => vehicles.find(v => v.id === hoveredVehicleId), [vehicles, hoveredVehicleId]);

  // Nearby Vehicles State
  const [isNearbyActive, setIsNearbyActive] = useState(false);
  const [nearbyRadius, setNearbyRadius] = useState(10); // in km

  const [liveRouteMetrics, setLiveRouteMetrics] = useState({});

  const fetchTodayMetrics = async () => {
    try {
      const json = await vehicleApi.getTodayMetrics();
      if (json.success) {
        setLiveRouteMetrics(json.data);
      }
    } catch (err) {
      console.error('Failed to fetch today metrics', err);
    }
  };

  useEffect(() => {
    fetchTodayMetrics();
    const interval = setInterval(fetchTodayMetrics, 30000); // refresh every 30s
    return () => clearInterval(interval);
  }, []);

  const nearbyVehiclesList = useMemo(() => {
    if (!isNearbyActive || selectedVehicles.length !== 1 || !vehicles.length) return [];
    const targetObj = selectedVehicles[0];
    const targetId = typeof targetObj === 'object' ? targetObj?.id : targetObj;
    const target = vehicles.find(v => String(v.id) === String(targetId));
    if (!target || !target.lat || !target.lng) return [];

    return vehicles
      .filter(v => v.id !== target.id && v.lat && v.lng)
      .map(v => ({
        ...v,
        distanceToTarget: getDistance(target.lat, target.lng, v.lat, v.lng)
      }))
      .filter(v => v.distanceToTarget <= nearbyRadius)
      .sort((a, b) => a.distanceToTarget - b.distanceToTarget);
  }, [isNearbyActive, selectedVehicles, vehicles, nearbyRadius]);

  useEffect(() => {
    if (hoveredVehicle) {
      if (hoveredVehicle.current_address) {
        setHoveredVehicleAddress(hoveredVehicle.current_address);
      } else if (hoveredVehicle.lat && hoveredVehicle.lng) {
        setHoveredVehicleAddress('Fetching address...');
        getAddressFromCoordinates(hoveredVehicle.lat, hoveredVehicle.lng)
          .then(addr => setHoveredVehicleAddress(addr))
          .catch(() => setHoveredVehicleAddress('Location unavailable'));
      } else {
        setHoveredVehicleAddress('Location unavailable');
      }
    } else {
      setHoveredVehicleAddress(null);
    }
  }, [hoveredVehicle]);

  useEffect(() => {
    if (!hasSelectedInitial && location.state?.selectedVehicleId && vehicles?.length > 0) {
      const v = vehicles.find(v => String(v.id) === String(location.state.selectedVehicleId));
      if (v) {
        setSelectedVehicles([v]);
        setHasSelectedInitial(true);
      }
    }
  }, [location.state, vehicles, hasSelectedInitial]);

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    if (searchParams.get('mode') === 'multi' && !searchParams.get('vehicle') && !searchParams.get('multitrack')) {
      setSelectedVehicles([]);
      setCenterVehicleId(null);
    }
  }, [location.search]);

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const isMultiMode = searchParams.get('mode') === 'multi';
    if (isMultiMode && vehicles?.length === 1) {
      navigate('/tracking', { replace: true });
      return;
    }
    const vehicleParam = searchParams.get('vehicle');
    if (vehicleParam && vehicles?.length > 0) {
      const v = vehicles.find(v => String(v.id) === String(vehicleParam));
      if (v) {
        setSelectedVehicles([v]);
        setHasSelectedInitial(true);
        if (window.innerWidth <= 768) {
          setMobileTab('map');
        }
      }
    }
    const multiId = searchParams.get('multitrack');
    if (multiId && vehicles.length > 0) {
      const v = vehicles.find(v => v.id === multiId);
      if (v) {
        setSelectedVehicles(prev => {
          if (!prev.some(sv => sv.id === v.id)) return [...prev, v];
          return prev;
        });
        // Remove param from URL without reloading
        navigate('/tracking', { replace: true });
      }
    }
  }, [location.search, vehicles, navigate]);

  useEffect(() => {
    if (vehicles && setAppVehicles) {
      setAppVehicles(prev => {
        if (!prev || prev.length !== vehicles.length) return vehicles;
        const prevOnline = prev.filter(v => v.is_online).length;
        const currOnline = vehicles.filter(v => v.is_online).length;
        if (prevOnline !== currOnline) return vehicles;
        return prev;
      });
    }
  }, [vehicles, setAppVehicles]);

  const currentSelectedVehicles = useMemo(() => {
    return selectedVehicles.map(sv => {
      const id = typeof sv === 'object' ? sv?.id : sv;
      return vehicles.find(v => v.id === id) || sv;
    });
  }, [vehicles, selectedVehicles]);

  const [noDataThreshold, setNoDataThreshold] = useState(getNoDataThresholdHours());

  useEffect(() => {
    const handleThresholdChange = (e) => {
      setNoDataThreshold(e.detail || getNoDataThresholdHours());
    };
    window.addEventListener('nodata-threshold-changed', handleThresholdChange);
    return () => window.removeEventListener('nodata-threshold-changed', handleThresholdChange);
  }, []);

  const metrics = useMemo(() => {
    let running = 0, idle = 0, parked = 0, noData = 0, unreachable = 0;
    vehicles.forEach(v => {
      const status = getVehicleStatus(v, noDataThreshold);
      if (status === 'running') running++;
      else if (status === 'idle') idle++;
      else if (status === 'parked') parked++;
      else if (status === 'unreachable' || status === 'unavailable') unreachable++;
      else noData++;
    });
    return { running, idle, parked, noData, unreachable, offline: noData, total: vehicles.length };
  }, [vehicles, noDataThreshold]);

  const [searchQuery, setSearchQuery] = useState('');

  const filteredVehicles = useMemo(() => {
    return vehicles.filter(v => {
      if (statusFilter) {
        const s = getVehicleStatus(v, noDataThreshold);
        if (statusFilter === 'offline' || statusFilter === 'nodata') {
          if (s !== 'offline' && s !== 'nodata') return false;
        } else if (statusFilter === 'unreachable' || statusFilter === 'unavailable') {
          if (s !== 'unreachable' && s !== 'unavailable') return false;
        } else if (s !== statusFilter) {
          return false;
        }
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (v.name || '').toLowerCase().includes(q) ||
               (v.plate || '').toLowerCase().includes(q) ||
               (v.driver_name || '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [vehicles, statusFilter, searchQuery, noDataThreshold]);

  const groupedVehicles = useMemo(() => {
    if (!groups || groups.length === 0) return null;

    const groupMap = groups.map(g => {
      const gVehicles = filteredVehicles.filter(v =>
        (Array.isArray(v.groups) && v.groups.some(vg => vg.id === g.id || vg.name === g.name)) ||
        (Array.isArray(g.vehicles) && g.vehicles.some(gv => gv.id === v.id)) ||
        (v.group_name && v.group_name.split(',').map(s => s.trim().toLowerCase()).includes(g.name?.trim()?.toLowerCase()))
      );

      const onlineCount = gVehicles.filter(v => v.is_online).length;
      return {
        group: g,
        vehicles: gVehicles,
        totalCount: gVehicles.length,
        onlineCount
      };
    });

    const assignedIds = new Set();
    groupMap.forEach(gm => gm.vehicles.forEach(v => assignedIds.add(v.id)));
    const unassigned = filteredVehicles.filter(v => !assignedIds.has(v.id));

    if (unassigned.length > 0) {
      groupMap.push({
        group: { id: '__unassigned__', name: 'Other / Unassigned' },
        vehicles: unassigned,
        totalCount: unassigned.length,
        onlineCount: unassigned.filter(v => v.is_online).length
      });
    }

    return groupMap;
  }, [groups, filteredVehicles]);

  const handleVehicleSelect = (vehicle, e) => {
    if (e && e.currentTarget && typeof e.currentTarget.closest === 'function') {
      const container = e.currentTarget.closest('.tracking-container');
      if (container) {
        const containerRect = container.getBoundingClientRect();
        const itemRect = e.currentTarget.getBoundingClientRect();
        setHoverPosY(Math.max(12, Math.min(itemRect.top - containerRect.top, containerRect.height - 350)));
      }
    }
    if (window.innerWidth <= 768) {
      setMobileTab('map');
    }
    const warning = getExpiryWarning(vehicle);
    if (warning && warning.type === 'expired') {
      setExpiredModalVehicle(vehicle);
      return; // Paywall: Do NOT select or display tracking on the map!
    } else {
      setExpiredModalVehicle(null);
    }

    if (isMultiMode) {
      // In Multi Mode: Pan / Fly to clicked vehicle without deselecting other vehicles
      setCenterVehicleId(vehicle.id);
      setSelectedVehicles(prev => {
        if (prev.some(v => v.id === vehicle.id)) return prev;
        return [...prev, vehicle];
      });
      return;
    }
    setSelectedVehicles(prev => {
      const isSelected = prev.some(v => v.id === vehicle.id);
      if (isSelected) {
        return prev.filter(v => v.id !== vehicle.id);
      } else {
        return [vehicle]; // Default single click replaces selection
      }
    });
  };

  const handleToggleVehicleInMulti = (vehicle, e) => {
    if (e) e.stopPropagation();
    const warning = getExpiryWarning(vehicle);
    if (warning && warning.type === 'expired') return;

    setSelectedVehicles(prev => {
      const isSelected = prev.some(v => v.id === vehicle.id);
      if (isSelected) {
        return prev.filter(v => v.id !== vehicle.id);
      } else {
        return [...prev, vehicle];
      }
    });
  };

  const handleMultiTrackClick = (vehicle) => {
    const warning = getExpiryWarning(vehicle);
    if (warning && warning.type === 'expired') {
      setExpiredModalVehicle(vehicle);
      return;
    }
    setSelectedVehicles(prev => {
      if (prev.some(v => v.id === vehicle.id)) return prev;
      return [...prev, vehicle];
    });
  };

  const handleStatusFilterClick = (filterType) => {
    setStatusFilter(prev => prev === filterType ? null : filterType);
  };

  // getVehicleStatus imported from markerUtils

  const renderVehicleCard = (v, groupKey = '') => {
    const warning = getExpiryWarning(v);
    const isExpired = warning && warning.type === 'expired';
    const isSelected = currentSelectedVehicles.some(sv => sv.id === v.id);
    const statusKey = getVehicleStatus(v);
    const statusColorsMap = { running: '#10B981', idle: '#F59E0B', parked: '#64748B', offline: '#EF4444', nodata: '#EF4444', unreachable: '#94A3B8', unavailable: '#94A3B8' };
    const statusLabelsMap = { running: 'Running', idle: 'Idle', parked: 'Parked', offline: 'No Data', nodata: 'No Data', unreachable: 'Unreachable', unavailable: 'Unreachable' };
    const sc = isExpired ? '#DC2626' : (statusColorsMap[statusKey] || '#94A3B8');
    const labelText = isExpired ? 'EXPIRED' : (statusLabelsMap[statusKey] || 'Unreachable');
    const isVan = (v.name || '').toLowerCase().includes('van');

    return (
      <div
        key={`${groupKey}-${v.id}`}
        onClick={(e) => handleVehicleSelect(v, e)}
        title={warning ? warning.text : undefined}
        style={{
          background: isExpired ? '#FEF2F2' : (isSelected ? '#ECFDF5' : '#FFFFFF'),
          borderBottom: isExpired ? '1px solid #FECACA' : (isSelected ? '1px solid #A7F3D0' : '1px solid #F1F5F9'),
          borderLeft: isExpired ? '3px solid #DC2626' : (isSelected ? '3px solid #059669' : '3px solid transparent'),
          padding: '8px 10px',
          cursor: 'pointer',
          transition: 'background 0.15s ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px'
        }}
        onMouseEnter={e => {
          setHoveredVehicleId(v.id);
          if (e && e.currentTarget && typeof e.currentTarget.closest === 'function') {
            const container = e.currentTarget.closest('.tracking-container');
            if (container) {
              const containerRect = container.getBoundingClientRect();
              const itemRect = e.currentTarget.getBoundingClientRect();
              setHoverPosY(Math.max(12, Math.min(itemRect.top - containerRect.top, containerRect.height - 350)));
            }
          }
          if (!isSelected && !isExpired) e.currentTarget.style.background = '#F0FDF4';
          if (isExpired) e.currentTarget.style.background = '#FEE2E2';
        }}
        onMouseLeave={e => {
          setHoveredVehicleId(null);
          if (!isSelected && !isExpired) e.currentTarget.style.background = '#FFFFFF';
          if (isExpired) e.currentTarget.style.background = '#FEF2F2';
        }}
      >
        {isMultiMode && (
          <input
            type="checkbox"
            checked={isSelected}
            onChange={(e) => handleToggleVehicleInMulti(v, e)}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '16px',
              height: '16px',
              accentColor: '#059669',
              cursor: 'pointer',
              flexShrink: 0
            }}
          />
        )}

        {/* Modern Vehicle Icon Squircle */}
        <div style={{
          width: '32px',
          height: '32px',
          borderRadius: '8px',
          background: isExpired ? '#FEE2E2' : (isSelected ? '#D1FAE5' : '#F1F5F9'),
          border: `1px solid ${isExpired ? '#FECACA' : (isSelected ? '#A7F3D0' : '#E2E8F0')}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0
        }}>
          {(() => {
            const iconColor = isExpired ? '#DC2626' : (isSelected ? '#059669' : (v.is_online ? '#059669' : '#64748B'));
            if (isVan) {
              return (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.5 2.8C2.1 11.2 2 11.8 2 12.3V16c0 .6.4 1 1 1h2"/>
                  <circle cx="7" cy="17" r="2"/>
                  <path d="M9 17h6"/>
                  <circle cx="17" cy="17" r="2"/>
                </svg>
              );
            }
            if (getVehicleType(v) === 'auto') {
              return (
<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
  <path d="M4 17v-5c0-4 3-7 8-7h3c3 0 5 4 5 8v4" />
  <path d="M4 12h8V5" />
  <circle cx="7" cy="18" r="2" />
  <circle cx="17" cy="18" r="2" />
</svg>
);
            }
            if (getVehicleType(v) === 'bus') {
              return <Bus size={17} color={iconColor} />;
            }
            return (
              <Truck size={17} color={iconColor} />
            );
          })()}
        </div>

        {/* Middle Details - Clean Compact Typography (No Duplicate Name/Plate) */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: '11.5px',
            fontWeight: 700,
            color: isExpired ? '#B91C1C' : (isSelected ? '#065F46' : '#0F172A'),
            whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 0,
            lineHeight: 1.2
          }}>
            {v.plate || v.name}
            {v.name && v.plate && v.name !== v.plate && (
              <span style={{ fontSize: '11px', fontWeight: 500, color: isExpired ? '#DC2626' : '#64748B', marginLeft: '6px' }}>
                ({v.name})
              </span>
            )}
          </div>
          <div style={{
            fontSize: '10.5px',
            color: isExpired ? '#EF4444' : '#64748B',
            fontWeight: 500,
            marginTop: '3px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}>
            <span>{formatSpeed(v.current_speed, v.is_online)}</span>
            {hasVehicleFuelCapability(v) && v.current_fuel !== undefined && v.current_fuel !== null && (() => {
              const vTanks = getVehicleTanksInfo(v);
              return (
                <>
                  <span style={{ color: '#CBD5E1' }}>•</span>
                  <span style={{ color: '#0284C7', fontWeight: 600 }}>
                    ⛽ {vTanks.hasTwoTanks
                      ? `${vTanks.shortLabel1}: ${Math.round(vTanks.tank1.litres)}L | ${vTanks.shortLabel2}: ${Math.round(vTanks.tank2.litres)}L`
                      : `${Math.round(Number(v.current_fuel))}L`}
                  </span>
                </>
              );
            })()}
            <span style={{ color: '#CBD5E1' }}>•</span>
            <span title={v.last_seen ? new Date(v.last_seen).toLocaleString() : 'Never communicated'} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {v.last_seen ? getRelativeTime(v.last_seen) : 'Never'}
            </span>
          </div>
        </div>

        {/* Right Status Badge Pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '10px',
            fontWeight: 700,
            padding: '2px 5px',
            borderRadius: '12px',
            background: isExpired ? '#FEE2E2' : `${sc}15`,
            color: isExpired ? '#DC2626' : sc,
            border: `1px solid ${isExpired ? '#FECACA' : `${sc}30`}`,
            letterSpacing: '0.01em'
          }}>
            <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: isExpired ? '#DC2626' : sc }} />
            <span>{labelText}</span>
          </div>
          <ChevronRight size={13} color={isExpired ? '#DC2626' : '#CBD5E1'} />
        </div>
      </div>
    );
  };

  return (
    <div className="tracking-container" style={{
      display: 'flex',
      flexDirection: 'row',
      height: 'calc(100vh - 56px)',
      background: '#f0f2f5',
      overflow: 'hidden',
      position: 'relative',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
    }}>

      {/* ── Middle Expired License Modal ── */}
      <AnimatePresence>
        {expiredModalVehicle && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, x: -10 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.95, x: -10 }}
            style={{
              position: 'absolute',
              top: window.innerWidth > 768 ? `${hoverPosY}px` : '20px',
              left: window.innerWidth > 768 ? '245px' : '12px',
              right: window.innerWidth > 768 ? 'auto' : '12px',
              zIndex: 10000,
              width: window.innerWidth > 768 ? '360px' : 'auto',
              maxWidth: 'calc(100vw - 24px)',
              background: '#FFFFFF',
              borderRadius: '8px',
              overflow: 'hidden',
              boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.25), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
              border: '1px solid #DC2626'
            }}
          >
              {/* Red Header Bar */}
              <div style={{
                background: '#DC2626',
                color: '#FFFFFF',
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}>
                <span style={{ fontSize: '15px', fontWeight: 700, letterSpacing: '0.2px' }}>
                  Licence Expiry Message
                </span>
                <button
                  onClick={() => setExpiredModalVehicle(null)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#FFFFFF',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '2px',
                    borderRadius: '4px'
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Body Content */}
              <div style={{ padding: '20px', background: '#FFFFFF' }}>
                <div style={{ fontWeight: 700, fontSize: '15px', color: '#111827', marginBottom: '4px' }}>
                  {expiredModalVehicle.name} ({expiredModalVehicle.plate || expiredModalVehicle.imei})
                </div>
                <div style={{ fontSize: '13px', color: '#64748B', marginBottom: '14px' }}>
                  License Expired on: <strong style={{ color: '#DC2626' }}>{formatLocalDate(expiredModalVehicle.licence_expire_date)}</strong>
                </div>
                <p style={{
                  margin: 0,
                  color: '#991B1B',
                  fontSize: '13px',
                  lineHeight: '1.5',
                  background: '#FEF2F2',
                  padding: '12px 14px',
                  borderRadius: '8px',
                  border: '1px solid #FECACA'
                }}>
                  🔒 Live GPS tracking, playback, and reports are locked for this vehicle. Please renew now to unlock immediate access.
                </p>
              </div>

              {/* Footer Bar */}
              <div style={{
                padding: '12px 16px',
                background: '#F8FAFC',
                borderTop: '1px solid #E2E8F0',
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: '10px'
              }}>
                <button
                  onClick={() => setExpiredModalVehicle(null)}
                  style={{
                    padding: '7px 16px',
                    background: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => {
                    setVehicleForRenewal(expiredModalVehicle);
                    setShowRazorpayModal(true);
                  }}
                  style={{
                    padding: '7px 18px',
                    background: '#f97316',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    boxShadow: '0 2px 6px rgba(249, 115, 22, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <CreditCard size={15} />
                  Renew Now
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

      {/* ── Hover Tooltip Card (Matching Reference Legacy Layout) ── */}
      {hoveredVehicle && (
        <div style={{
          position: 'absolute',
          top: window.innerWidth > 768 ? `${hoverPosY}px` : '20px',
          left: window.innerWidth > 768 ? '250px' : '12px',
          right: window.innerWidth > 768 ? 'auto' : '12px',
          width: window.innerWidth > 768 ? '360px' : 'auto',
          maxWidth: 'calc(100vw - 24px)',
          background: 'rgba(241, 245, 249, 0.95)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
          border: '1px solid rgba(203, 213, 225, 0.8)',
          borderRadius: '8px',
          padding: '8px 12px',
          zIndex: 1001,
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.12)',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          pointerEvents: 'none',
          fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
          fontSize: '11px'
        }}>
          {/* Header Bar: Timestamp on left, Vehicle Name on right */}
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            borderBottom: '1px solid rgba(203, 213, 225, 0.8)',
            paddingBottom: '4px',
            color: '#64748b',
            fontSize: '11px',
            fontWeight: 600
          }}>
            <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{formatCardTimestamp(hoveredVehicle.last_seen)}</span>
            <span style={{ color: '#0f172a', fontWeight: 800, textAlign: 'right', whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 0 }}>{hoveredVehicle.name}</span>
          </div>

          {/* Expiry Warning if applicable */}
          {(() => {
            const warning = getExpiryWarning(hoveredVehicle);
            if (!warning) return null;
            const isExpired = warning.type === 'expired';
            return (
              <div style={{
                background: isExpired ? 'rgba(254, 242, 242, 0.9)' : 'rgba(255, 251, 235, 0.9)',
                border: `1px solid ${isExpired ? '#fecaca' : '#fde68a'}`,
                padding: '4px 8px',
                borderRadius: '6px',
                fontSize: '10px',
                fontWeight: 700,
                color: isExpired ? '#b91c1c' : '#d97706'
              }}>
                ⚠️ {warning.text}
              </div>
            );
          })()}

          {/* Table Grid matching Image 2 */}
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', lineHeight: '1.6' }}>
            <tbody>
              <tr>
                <td style={{ color: '#64748b', padding: '2px 0', width: '28%' }}>Odo (Kms)</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0', width: '22%' }}>
                  {Math.max(0, Math.round(Number(liveRouteMetrics[hoveredVehicle.id]?.dynamicOdo ?? hoveredVehicle.current_odometer ?? hoveredVehicle.today_distance ?? 0) || 0)).toLocaleString()}
                </td>
                <td style={{ color: '#64748b', padding: '2px 0', width: '28%' }}>Covered (Kms)</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0', width: '22%' }}>
                  {liveRouteMetrics[hoveredVehicle.id]?.cDist !== undefined ? Number(liveRouteMetrics[hoveredVehicle.id].cDist).toFixed(2) : (Number(hoveredVehicle.today_distance) || 0).toFixed(2)}
                </td>
              </tr>
              <tr>
                <td style={{ color: '#64748b', padding: '2px 0' }}>Ignition</td>
                <td style={{ color: hoveredVehicle.current_ignition ? '#16a34a' : '#ef4444', fontWeight: 700, padding: '2px 0' }}>
                  {hoveredVehicle.current_ignition ? 'ON' : 'OFF'}
                </td>
                <td style={{ color: '#64748b', padding: '2px 0' }}>Max Speed (Kms)</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                  {liveRouteMetrics[hoveredVehicle.id]?.maxSpeed !== undefined
                    ? liveRouteMetrics[hoveredVehicle.id].maxSpeed
                    : (hoveredVehicle.max_speed || (hoveredVehicle.current_speed ? Math.round(hoveredVehicle.current_speed) : 0))}
                </td>
              </tr>
              <tr>
                <td style={{ color: '#64748b', padding: '2px 0' }}>Veh Battery</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                  {formatVoltage(hoveredVehicle.current_voltage || hoveredVehicle.metadata?.batteryVoltage)}
                </td>
                <td style={{ color: '#64748b', padding: '2px 0' }}>Speed (Kms)</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                  {Math.round(hoveredVehicle.current_speed || 0)}
                </td>
              </tr>
              <tr>
                <td style={{ color: '#64748b', padding: '2px 0' }}>Dev Battery</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                  {(() => {
                    const b = hoveredVehicle.current_battery ?? hoveredVehicle.battery ?? hoveredVehicle.metadata?.devBattery ?? hoveredVehicle.dev_battery ?? hoveredVehicle.device_battery;
                    return b !== undefined && b !== null ? `${b}%` : 'N/A';
                  })()}
                </td>
                <td style={{ color: '#64748b', padding: '2px 0' }}>Direction</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                  {formatDirection(hoveredVehicle.current_direction)}
                </td>
              </tr>
              {(hoveredVehicle.rpm || hoveredVehicle.engine_rpm || (hoveredVehicle.temperature !== undefined && hoveredVehicle.temperature !== null) || (hoveredVehicle.coolant_temp !== undefined && hoveredVehicle.coolant_temp !== null)) && (
                <tr>
                  <td style={{ color: '#64748b', padding: '2px 0' }}>Engine RPM</td>
                  <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                    {hoveredVehicle.rpm || hoveredVehicle.engine_rpm || 'N/A'}
                  </td>
                  <td style={{ color: '#64748b', padding: '2px 0' }}>Coolant Temp</td>
                  <td style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                    {(hoveredVehicle.temperature !== undefined && hoveredVehicle.temperature !== null) ? `${hoveredVehicle.temperature} °C` : ((hoveredVehicle.coolant_temp !== undefined && hoveredVehicle.coolant_temp !== null) ? `${hoveredVehicle.coolant_temp} °C` : 'N/A')}
                  </td>
                </tr>
              )}
              {getFuelDisplayMode(hoveredVehicle) !== 'none' && (() => {
                const hTanks = getVehicleTanksInfo(hoveredVehicle);
                if (hTanks.hasTwoTanks) {
                  return (
                    <>
                      <tr>
                        <td style={{ color: '#64748b', padding: '2px 0' }}>Total Fuel</td>
                        <td colSpan="3" style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                          {formatFuel(hTanks.totalFuel, hTanks.totalCapacity)}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: '#64748b', padding: '2px 0' }}>{hTanks.tank1.name} Fuel</td>
                        <td colSpan="3" style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                          {formatFuel(hTanks.tank1.litres, hTanks.tank1.capacity)}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: '#64748b', padding: '2px 0' }}>{hTanks.tank2.name} Fuel</td>
                        <td colSpan="3" style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                          {formatFuel(hTanks.tank2.litres, hTanks.tank2.capacity)}
                        </td>
                      </tr>
                    </>
                  );
                }
                return (
                  <tr>
                    <td style={{ color: '#64748b', padding: '2px 0' }}>Fuel</td>
                    <td colSpan="3" style={{ color: '#0f172a', fontWeight: 700, padding: '2px 0' }}>
                      {formatFuel(hoveredVehicle.current_fuel, hoveredVehicle.tank_capacity || hoveredVehicle.manual_tank_capacity)}
                    </td>
                  </tr>
                );
              })()}
            </tbody>
          </table>

          {/* Location Address */}
          <div style={{
            borderTop: '1px solid rgba(203, 213, 225, 0.8)',
            paddingTop: '4px',
            color: '#475569',
            fontSize: '10px',
            lineHeight: '1.4'
          }}>
            {hoveredVehicleAddress || 'Location unavailable'}
          </div>
        </div>
      )}

      {/* ═══════════ LEFT PANEL: Floating Dynamic Fleet Drawer ═══════════ */}
      <div
        className={`h-full md:h-auto md:max-h-[calc(100%-24px)] md:absolute md:top-3 md:left-3 md:w-[290px] md:rounded-2xl md:shadow-2xl md:border md:border-slate-200/80 bg-white md:bg-white/95 md:backdrop-blur-md flex-col z-20 shrink-0 w-full overflow-hidden ${
          mobileTab === 'list' ? 'flex' : 'hidden md:flex'
        }`}
      >
        {/* Header Section */}
        <div style={{ padding: '8px 10px 6px 10px', borderBottom: '1px solid #F1F5F9', background: '#FFFFFF' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <div>
              <h2 style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em', margin: 0 }}>
                {isMultiMode ? 'Multi Tracking' : (vehicles?.length === 1 ? 'My Vehicle' : 'Fleet Vehicles')}
              </h2>
              <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600, marginTop: '1px' }}>
                {filteredVehicles.length} {filteredVehicles.length === 1 ? 'vehicle' : 'vehicles'}{groups?.length ? ` • ${groups.length} ${groups.length === 1 ? 'group' : 'groups'}` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {vehicles?.length > 1 && (
                <button
                  onClick={() => navigate(isMultiMode ? '/tracking' : '/tracking?mode=multi')}
                  style={{
                    background: isMultiMode ? '#ECFDF5' : '#F8FAFC',
                    border: isMultiMode ? '1px solid #10B981' : '1px solid #E2E8F0',
                    color: isMultiMode ? '#059669' : '#64748B',
                    cursor: 'pointer', padding: '3px 7px', borderRadius: '5px',
                    fontSize: '10.5px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '3px'
                  }}
                  title={isMultiMode ? 'Switch to Single Tracking' : 'Switch to Multi Tracking'}
                >
                  {isMultiMode ? '✓ Multi' : 'Multi'}
                </button>
              )}
              <button
                onClick={() => refetch()}
              style={{
                background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#64748B',
                cursor: 'pointer', padding: '4px', borderRadius: '6px', display: 'flex', alignItems: 'center', transition: 'all 0.2s'
              }}
              title="Refresh"
              onMouseEnter={e => { e.currentTarget.style.background = '#F1F5F9'; e.currentTarget.style.color = '#0F172A'; }}
              onMouseLeave={e => { e.currentTarget.style.background = '#F8FAFC'; e.currentTarget.style.color = '#64748B'; }}
            >
              <RefreshCw size={12} />
              </button>
            </div>
          </div>

          {/* Search vehicle input */}
          <div style={{ position: 'relative', width: '100%' }}>
            <Search size={13} color="#94A3B8" style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder="Search vehicle..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '5px 8px 5px 28px',
                borderRadius: '6px',
                border: '1px solid #E2E8F0',
                background: '#F8FAFC',
                fontSize: '11.5px',
                outline: 'none',
                color: '#0F172A',
                boxSizing: 'border-box'
              }}
            />
          </div>

          {/* Multi-Tracking Selection Bar */}
          {isMultiMode && (
            <div style={{
              marginTop: '6px',
              padding: '6px 8px',
              background: '#F0FDF4',
              borderRadius: '6px',
              border: '1px solid #BBF7D0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '6px',
              fontSize: '11px',
              fontWeight: 600
            }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#166534', cursor: 'pointer', userSelect: 'none' }}>
                <input
                  type="checkbox"
                  checked={filteredVehicles.length > 0 && selectedVehicles.length === filteredVehicles.length}
                  onChange={(e) => {
                    if (e.target.checked) {
                      const active = filteredVehicles.filter(v => {
                        const w = getExpiryWarning(v);
                        return !(w && w.type === 'expired');
                      });
                      setSelectedVehicles(active);
                    } else {
                      setSelectedVehicles([]);
                    }
                  }}
                  style={{ width: '14px', height: '14px', accentColor: '#16A34A', cursor: 'pointer' }}
                />
                <span>Track All ({selectedVehicles.length}/{filteredVehicles.length})</span>
              </label>
              <div style={{ display: 'flex', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => {
                    const active = filteredVehicles.filter(v => {
                      const w = getExpiryWarning(v);
                      return !(w && w.type === 'expired');
                    });
                    setSelectedVehicles(active);
                  }}
                  style={{
                    padding: '2px 6px',
                    fontSize: '10px',
                    fontWeight: 700,
                    borderRadius: '4px',
                    background: '#DCFCE7',
                    color: '#15803D',
                    border: '1px solid #86EFAC',
                    cursor: 'pointer'
                  }}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedVehicles([])}
                  style={{
                    padding: '2px 6px',
                    fontSize: '10px',
                    fontWeight: 700,
                    borderRadius: '4px',
                    background: '#F1F5F9',
                    color: '#64748B',
                    border: '1px solid #CBD5E1',
                    cursor: 'pointer'
                  }}
                >
                  Clear
                </button>
              </div>
            </div>
          )}

        </div>

        {/* Vehicle List */}
        <div className="tracking-scroll" style={{
          overflowY: 'auto', padding: '0',
          display: 'flex', flexDirection: 'column', flex: 1
        }}>
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '30px', gap: '8px', opacity: 0.7 }}>
              <RefreshCw size={18} color="#0EA5E9" className="animate-spin" />
              <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 600 }}>Loading vehicles...</span>
            </div>
          ) : filteredVehicles.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '30px', textAlign: 'center' }}>
              <AlertCircle size={24} color="#94A3B8" style={{ marginBottom: '8px' }} />
              <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 600 }}>
                {vehicles.length === 0 ? 'No vehicles assigned' : 'No vehicles match search'}
              </span>
            </div>
          ) : groupedVehicles ? (
            groupedVehicles.map(gm => {
              if (searchQuery.trim() && gm.vehicles.length === 0) return null;
              const isCollapsed = !!collapsedGroups[gm.group.id];

              return (
                <div key={gm.group.id} style={{ display: 'flex', flexDirection: 'column' }}>
                  {/* Modern Group Header */}
                  <div
                    onClick={() => toggleGroupCollapse(gm.group.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 12px',
                      background: '#F8FAFC',
                      borderTop: '1px solid #E2E8F0',
                      borderBottom: '1px solid #E2E8F0',
                      cursor: 'pointer',
                      userSelect: 'none',
                      position: 'sticky',
                      top: 0,
                      zIndex: 5,
                      transition: 'background 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#F1F5F9'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = '#F8FAFC'; }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
                      <span style={{
                        fontSize: '12px',
                        fontWeight: 700,
                        color: '#0F172A',
                        letterSpacing: '0.02em',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}>
                        {gm.group.name}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                      <span style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: '12px',
                        background: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        color: '#475569'
                      }}>
                        {gm.vehicles.length} {gm.vehicles.length === 1 ? 'veh' : 'vehs'}
                      </span>
                      {gm.onlineCount > 0 && (
                        <span style={{
                          fontSize: '10.5px',
                          fontWeight: 600,
                          padding: '2px 6px',
                          borderRadius: '10px',
                          background: '#F0FDF4',
                          border: '1px solid #BBF7D0',
                          color: '#16A34A',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px'
                        }}>
                          <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#16A34A' }} />
                          {gm.onlineCount}
                        </span>
                      )}
                      {isCollapsed ? <ChevronRight size={14} color="#94A3B8" /> : <ChevronDown size={14} color="#94A3B8" />}
                    </div>
                  </div>

                  {/* Group Vehicles List */}
                  {!isCollapsed && (
                    gm.vehicles.length === 0 ? (
                      <div style={{ padding: '12px 16px', fontSize: '11px', color: '#94A3B8', fontStyle: 'italic', background: '#FAFAFA', textAlign: 'center' }}>
                        No vehicles match filters in this group
                      </div>
                    ) : (
                      gm.vehicles.map(v => renderVehicleCard(v, gm.group.id))
                    )
                  )}
                </div>
              );
            })
          ) : (
            filteredVehicles.map(v => renderVehicleCard(v, 'all'))
          )}
          {/* Mobile Floating Button to switch to Map */}
          <div className="md:hidden" style={{ position: 'absolute', bottom: '16px', right: '16px', zIndex: 100 }}>
            <button
              onClick={() => setMobileTab('map')}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '9px 16px', borderRadius: '30px',
                background: '#0284C7', color: '#FFFFFF',
                fontSize: '12px', fontWeight: 700, border: 'none',
                boxShadow: '0 4px 14px rgba(2,132,199,0.4)', cursor: 'pointer'
              }}
            >
              <MapPin size={15} color="#FFFFFF" />
              <span>View Map</span>
            </button>
          </div>
        </div>
      </div>

      {/* ═══════════ MAP AREA (Full remaining width) ═══════════ */}
      <div className={`flex-1 h-full relative bg-slate-200 ${mobileTab === 'map' ? 'block' : 'hidden md:block'}`}>
        <FleetMap
          vehicles={
            isMultiMode
              ? currentSelectedVehicles
              : (currentSelectedVehicles.length > 0
                  ? (isNearbyActive ? [...currentSelectedVehicles, ...nearbyVehiclesList] : currentSelectedVehicles)
                  : filteredVehicles)
          }
          selectedVehicles={currentSelectedVehicles}
          centerVehicleId={centerVehicleId}
          onMarkerClick={handleVehicleSelect}
          onMultiTrackClick={handleMultiTrackClick}
          isMultiMode={isMultiMode}
          showRoute={false}
          followSelected={!isMultiMode}
          nearbyRadius={nearbyRadius}
          isNearbyActive={isNearbyActive}
          liveRouteMetrics={liveRouteMetrics}
          suppressPopup={isMultiMode || currentSelectedVehicles.length > 0}
          mapSelectorStyle={{
            top: '52px',
            right: currentSelectedVehicles.length > 0 && !isMultiMode && (typeof window === 'undefined' || window.innerWidth > 768)
              ? '294px'
              : '12px'
          }}
        />

        {/* Mobile Floating Button to switch back to List */}
        <div className="md:hidden" style={{ position: 'absolute', bottom: '16px', left: '16px', zIndex: 1000 }}>
          <button
            onClick={() => setMobileTab('list')}
            style={{
              display: 'flex', alignItems: 'center', gap: '6px',
              padding: '9px 16px', borderRadius: '30px',
              background: '#0F172A', color: '#FFFFFF',
              fontSize: '12px', fontWeight: 700, border: 'none',
              boxShadow: '0 4px 14px rgba(0,0,0,0.35)', cursor: 'pointer'
            }}
          >
            <Truck size={15} color="#38BDF8" />
            <span>Vehicles ({filteredVehicles.length})</span>
          </button>
        </div>

        {/* ── Floating Status Pills (top-right of map) ── */}
        <div style={{
          position: 'absolute', top: '12px', right: '12px', zIndex: 1000,
          display: 'flex', gap: '6px', maxWidth: 'calc(100vw - 24px)', overflowX: 'auto', WebkitOverflowScrolling: 'touch', paddingBottom: '2px'
        }}>
          {[
            { type: 'running', label: 'Running', count: metrics.running, color: '#10b981' },
            { type: 'idle', label: 'Idle', count: metrics.idle, color: '#eab308' },
            { type: 'parked', label: 'Parked', count: metrics.parked, color: '#64748B' },
            { type: 'offline', label: 'No Data', count: metrics.noData, color: '#ef4444' },
            { type: 'unreachable', label: 'Unreachable', count: metrics.unreachable, color: '#94a3b8' },
          ].map(pill => {
            const isActive = statusFilter === pill.type;
            return (
              <button
                key={pill.type}
                onClick={() => handleStatusFilterClick(pill.type)}
                style={{
                  display: 'flex', alignItems: 'center', gap: '5px',
                  padding: '5px 10px', borderRadius: '20px',
                  border: isActive ? `2px solid ${pill.color}` : '1px solid rgba(255,255,255,0.6)',
                  background: isActive ? '#fff' : 'rgba(255,255,255,0.85)',
                  backdropFilter: 'blur(8px)',
                  cursor: 'pointer', fontSize: '11px', fontWeight: 600,
                  color: '#374151', boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  transition: 'all 0.2s',
                  whiteSpace: 'nowrap',
                  flexShrink: 0
                }}
              >
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: pill.color, flexShrink: 0 }} />
                <span>{pill.label}</span>
                <span style={{ fontWeight: 800, color: pill.color, fontFamily: 'monospace' }}>{pill.count}</span>
              </button>
            );
          })}
          {/* Total badge */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: '5px', padding: '5px 10px',
            borderRadius: '20px', background: 'rgba(77,96,118,0.9)', backdropFilter: 'blur(8px)',
            fontSize: '11px', fontWeight: 700, color: '#fff',
            boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
            whiteSpace: 'nowrap',
            flexShrink: 0
          }}>
            Total <span style={{ fontFamily: 'monospace' }}>{metrics.total}</span>
          </div>
        </div>

        {/* ── Top Center "Find Nearby" Action Button ── */}
        {vehicles?.length > 1 && currentSelectedVehicles.length === 1 && !isMultiMode && (
          <div style={{
            position: 'absolute', bottom: '20px', left: '50%', transform: 'translateX(-50%)', zIndex: 1001,
          }}>
            <button
              onClick={() => setIsNearbyActive(!isNearbyActive)}
              style={{
                background: isNearbyActive ? '#3b82f6' : 'rgba(255,255,255,0.95)',
                color: isNearbyActive ? '#fff' : '#1f2937',
                border: isNearbyActive ? '1px solid #2563eb' : '1px solid rgba(0,0,0,0.1)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
                padding: '10px 24px',
                borderRadius: '30px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                backdropFilter: 'blur(10px)',
                WebkitBackdropFilter: 'blur(10px)'
              }}
              onMouseEnter={(e) => {
                if (!isNearbyActive) {
                  e.currentTarget.style.transform = 'translateX(-50%) translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 12px 32px rgba(0,0,0,0.2)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isNearbyActive) {
                  e.currentTarget.style.transform = 'translateX(-50%) translateY(0)';
                  e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.15)';
                }
              }}
            >
              <Search size={16} color={isNearbyActive ? '#fff' : '#3b82f6'} />
              {isNearbyActive ? 'Nearby Search Active' : 'Find Nearby Vehicles'}
            </button>
          </div>
        )}

                {currentSelectedVehicles.length > 0 && !isMultiMode && (
          <div className="tracking-scroll" style={{
            position: 'absolute', top: '54px', right: '12px', bottom: '12px',
            width: '270px', zIndex: 1000, display: 'flex', flexDirection: 'column',
            overflowY: 'auto', paddingBottom: '12px'
          }}>
            {currentSelectedVehicles.map(currentSelectedVehicle => (
              <div key={currentSelectedVehicle.id} style={{
                background: '#FFFFFF',
                border: '1px solid #E2E8F0',
                borderRadius: '14px',
                padding: '0',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                flexShrink: 0,
                overflow: 'hidden'
              }}>
                {/* Expiry Warning */}
                {(() => {
                  const warning = getExpiryWarning(currentSelectedVehicle);
                  if (!warning) return null;
                  const isExpired = warning.type === 'expired';
                  return (
                    <div style={{
                      background: isExpired ? '#FEF2F2' : '#FFFBEB',
                      borderBottom: `1px solid ${isExpired ? '#FECACA' : '#FDE68A'}`,
                      padding: '8px 12px',
                      display: 'flex', alignItems: 'center', gap: '8px'
                    }}>
                      <AlertTriangle size={15} color={isExpired ? '#EF4444' : '#F59E0B'} style={{ flexShrink: 0 }} />
                      <span style={{ fontSize: '11px', fontWeight: 600, color: isExpired ? '#B91C1C' : '#D97706', lineHeight: 1.3 }}>
                        {warning.text}
                      </span>
                    </div>
                  );
                })()}

                {/* Card Header */}
                <div style={{
                  padding: '12px 14px',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  background: 'linear-gradient(135deg, #0F172A, #1E293B)',
                  color: '#FFFFFF'
                }}>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 800 }}>{currentSelectedVehicle.name}</div>
                    <div style={{ fontSize: '10px', opacity: 0.8, marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span>{currentSelectedVehicle.plate || currentSelectedVehicle.name}</span>
                      <span>•</span>
                      <span style={{ fontWeight: 700, color: currentSelectedVehicle.is_online ? '#4ADE80' : '#F87171' }}>
                        {currentSelectedVehicle.is_online ? 'Online' : (currentSelectedVehicle.last_seen ? 'No Data' : 'Unreachable')}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setSelectedVehicles(prev => prev.filter(v => v.id !== currentSelectedVehicle.id));
                      setIsNearbyActive(false);
                    }}
                    style={{
                      background: 'rgba(255,255,255,0.15)', border: 'none', color: '#fff',
                      cursor: 'pointer', width: '24px', height: '24px', borderRadius: '50%',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      transition: 'background 0.2s'
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.3)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,0.15)'}
                  >
                    <X size={14} />
                  </button>
                </div>

                {/* No GPS Fix Banner (Cleanly docked inside the vehicle card) */}
                {(!currentSelectedVehicle.last_seen || !currentSelectedVehicle.lat || !currentSelectedVehicle.lng) && (
                  <div style={{
                    background: '#FFFBEB',
                    borderBottom: '1px solid #FDE68A',
                    padding: '8px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '11px',
                    color: '#B45309',
                    fontWeight: 600
                  }}>
                    <AlertCircle size={14} color="#D97706" style={{ flexShrink: 0 }} />
                    <span>No GPS fix yet • Device not transmitted</span>
                  </div>
                )}

                {/* Telemetry details continuous list (No card background boxes, edge-to-edge dividers) */}
                <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#FFFFFF' }}>
                  {[
                    { label: 'Speed', value: formatSpeed(currentSelectedVehicle.current_speed, currentSelectedVehicle.is_online), icon: Activity, color: '#0EA5E9' },
                    ...(currentSelectedVehicles.length === 1 ? [
                      { label: 'Odometer', value: formatOdometer(liveRouteMetrics[currentSelectedVehicle.id]?.dynamicOdo || currentSelectedVehicle.current_odometer), icon: Compass, color: '#64748B' },
                      { label: 'Ignition', value: currentSelectedVehicle.current_ignition ? 'ON' : 'OFF', icon: Shield, color: currentSelectedVehicle.current_ignition ? '#10B981' : '#64748B' },
                      ...(hasVehicleFuelCapability(currentSelectedVehicle) ? (() => {
                        const sTanks = getVehicleTanksInfo(currentSelectedVehicle);
                        if (sTanks.hasTwoTanks) {
                          return [
                            { label: 'Total Fuel', value: formatFuel(sTanks.totalFuel, sTanks.totalCapacity), icon: BarChart2, color: '#F59E0B' },
                            { label: `${sTanks.tank1.name} Fuel`, value: formatFuel(sTanks.tank1.litres, sTanks.tank1.capacity), icon: BarChart2, color: '#0284C7' },
                            { label: `${sTanks.tank2.name} Fuel`, value: formatFuel(sTanks.tank2.litres, sTanks.tank2.capacity), icon: BarChart2, color: '#0284C7' }
                          ];
                        }
                        return [
                          { label: 'Fuel Level', value: formatFuel(currentSelectedVehicle.current_fuel, currentSelectedVehicle.tank_capacity), icon: BarChart2, color: '#F59E0B' }
                        ];
                      })() : []),
                      { label: 'Voltage', value: formatVoltage(currentSelectedVehicle.current_voltage || currentSelectedVehicle.metadata?.batteryVoltage), icon: Cpu, color: '#8B5CF6' }
                    ] : []),
                    { label: 'Last Update', value: getRelativeTime(currentSelectedVehicle.last_seen), icon: Calendar, color: '#64748B' },
                  ].map(item => (
                    <div key={item.label} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '9px 14px', borderBottom: '1px solid #F1F5F9'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: '#64748B', fontWeight: 600 }}>
                        <item.icon size={13} color={item.color} />
                        <span>{item.label}</span>
                      </div>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#0F172A' }}>{item.value}</span>
                    </div>
                  ))}

                  {/* Driver Row */}
                  {currentSelectedVehicle.driver_name && currentSelectedVehicles.length === 1 && (
                    <div style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '9px 14px', borderBottom: '1px solid #F1F5F9',
                      fontSize: '11px', color: '#64748B', fontWeight: 600
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <User size={13} color="#0EA5E9" />
                        <span>Driver</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontWeight: 700, color: '#0F172A' }}>{currentSelectedVehicle.driver_name}</span>
                        {currentSelectedVehicle.driver_phone && (
                          <a href={`tel:${currentSelectedVehicle.driver_phone}`} style={{ color: '#0284C7', display: 'flex', alignItems: 'center', gap: '2px', textDecoration: 'none' }}>
                            <Phone size={10} color="#0284C7" />
                            <span style={{ fontSize: '10px' }}>{currentSelectedVehicle.driver_phone}</span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Bottom Action Buttons */}
                {currentSelectedVehicles.length === 1 && (
                  <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '6px', background: '#FFFFFF' }}>

                    {/* Immobilizer Action Button */}
                    <button
                      type="button"
                      onClick={() => setImmobilizerVehicle(currentSelectedVehicle)}
                      style={{
                        padding: '8px', borderRadius: '8px',
                        border: currentSelectedVehicle.is_immobilized ? '1px solid #FECACA' : '1px solid #FED7AA',
                        background: currentSelectedVehicle.is_immobilized ? '#FEF2F2' : '#FFF7ED',
                        color: currentSelectedVehicle.is_immobilized ? '#DC2626' : '#EA580C',
                        fontWeight: 700, fontSize: '11px', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                        transition: 'all 0.2s',
                        boxShadow: currentSelectedVehicle.is_immobilized
                          ? '0 2px 6px rgba(220, 38, 38, 0.15)'
                          : '0 2px 6px rgba(234, 88, 12, 0.12)'
                      }}
                      onMouseEnter={e => {
                        e.currentTarget.style.background = currentSelectedVehicle.is_immobilized ? '#FEE2E2' : '#FFEDD5';
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.background = currentSelectedVehicle.is_immobilized ? '#FEF2F2' : '#FFF7ED';
                      }}
                    >
                      <Power size={13} color={currentSelectedVehicle.is_immobilized ? '#DC2626' : '#EA580C'} />
                      <span>{currentSelectedVehicle.is_immobilized ? 'Engine Cut (Immobilized)' : 'Relay / Immobilize'}</span>
                    </button>
                    <button
                      onClick={() => navigate(`/vehicles/${currentSelectedVehicle.id}`)}
                      style={{
                        padding: '9px', borderRadius: '8px', border: 'none',
                        background: '#0F172A',
                        color: '#FFFFFF', fontWeight: 700, fontSize: '11px', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                        transition: 'all 0.2s', boxShadow: '0 2px 6px rgba(15,23,42,0.12)'
                      }}
                      onMouseEnter={e => e.currentTarget.style.background = '#1E293B'}
                      onMouseLeave={e => e.currentTarget.style.background = '#0F172A'}
                    >
                      Device Details <ChevronRight size={13} />
                    </button>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        onClick={() => navigate(`/vehicles/${currentSelectedVehicle.id}/history`)}
                        style={{
                          flex: 1, padding: '7px', borderRadius: '6px',
                          border: '1px solid #E2E8F0', background: '#F8FAFC',
                          color: '#334155', fontWeight: 700, fontSize: '11px', cursor: 'pointer',
                          transition: 'all 0.2s'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = '#E2E8F0'; e.currentTarget.style.color = '#0F172A'; }}
                        onMouseLeave={e => { e.currentTarget.style.background = '#F8FAFC'; e.currentTarget.style.color = '#334155'; }}
                      >History</button>
                      <button
                        onClick={() => navigate(`/vehicles/${currentSelectedVehicle.id}/report`)}
                        style={{
                          flex: 1, padding: '7px', borderRadius: '6px',
                          border: '1px solid #E2E8F0', background: '#F8FAFC',
                          color: '#334155', fontWeight: 700, fontSize: '11px', cursor: 'pointer',
                          transition: 'all 0.2s'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = '#E2E8F0'; e.currentTarget.style.color = '#0F172A'; }}
                        onMouseLeave={e => { e.currentTarget.style.background = '#F8FAFC'; e.currentTarget.style.color = '#334155'; }}
                      >Reports</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* ── Nearby Vehicles Floating Panel ── */}
        {isNearbyActive && currentSelectedVehicles.length === 1 && (
          <div style={{
            position: 'absolute',
            top: '84px',
            left: '50%',
            transform: 'translateX(-50%)',
            width: '320px',
            maxHeight: '400px',
            background: 'rgba(255, 255, 255, 0.85)',
            backdropFilter: 'blur(24px)',
            WebkitBackdropFilter: 'blur(24px)',
            border: '1px solid rgba(255, 255, 255, 0.8)',
            borderRadius: '24px',
            padding: '16px',
            zIndex: 1002,
            boxShadow: '0 12px 48px rgba(0,0,0,0.15)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: '14px', fontWeight: 800, color: '#1f2937', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <MapPin size={16} color="#3b82f6" />
                Nearby Vehicles
              </div>
              <button
                onClick={() => setIsNearbyActive(false)}
                style={{ background: 'rgba(0,0,0,0.05)', borderRadius: '50%', padding: '4px', border: 'none', cursor: 'pointer', color: '#6b7280', display: 'flex' }}
              >
                <X size={14} />
              </button>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#4b5563', marginBottom: '6px' }}>
                <span style={{ fontWeight: 600 }}>Search Radius</span>
                <span style={{ fontWeight: 800, color: '#3b82f6', background: 'rgba(59,130,246,0.1)', padding: '2px 8px', borderRadius: '12px' }}>{nearbyRadius} km</span>
              </div>
              <input
                type="range"
                min="1"
                max="50"
                value={nearbyRadius}
                onChange={(e) => setNearbyRadius(Number(e.target.value))}
                style={{ width: '100%', cursor: 'pointer', accentColor: '#3b82f6' }}
              />
            </div>

            <div style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
              {nearbyVehiclesList.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#6b7280', textAlign: 'center', padding: '30px 0', fontWeight: 600 }}>
                  No vehicles found within {nearbyRadius} km.
                </div>
              ) : (
                nearbyVehiclesList.map(v => (
                  <div key={v.id} style={{
                    background: '#fff', border: '1px solid rgba(0,0,0,0.08)',
                    borderRadius: '16px', padding: '12px', display: 'flex', justifyContent: 'space-between',
                    alignItems: 'center', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                    transition: 'all 0.2s'
                  }}
                    onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#3b82f6'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'rgba(0,0,0,0.08)'; e.currentTarget.style.transform = 'translateY(0)'; }}
                    onClick={() => handleVehicleSelect(v)}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 800, color: '#1f2937' }}>{v.name}</span>
                      <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 500 }}>{v.plate || v.name}</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                      <span style={{ fontSize: '14px', fontWeight: 900, color: '#3b82f6' }}>
                        {v.distanceToTarget < 1 ? `${Math.round(v.distanceToTarget * 1000)} m` : `${v.distanceToTarget.toFixed(1)} km`}
                      </span>
                      <span style={{ fontSize: '10px', fontWeight: 700, color: v.is_online ? '#10b981' : '#9ca3af' }}>
                        {v.is_online ? 'ONLINE' : (v.last_seen ? 'NO DATA' : 'UNREACHABLE')}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ── Floating "No Vehicle" hint (bottom-center, only when nothing selected) ── */}
        {currentSelectedVehicles.length === 0 && (
          <div style={{
            position: 'absolute', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
            zIndex: 999, background: 'rgba(255,255,255,0.88)', backdropFilter: 'blur(8px)',
            borderRadius: '12px', padding: '10px 20px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
            display: 'flex', alignItems: 'center', gap: '8px',
            border: '1px solid rgba(255,255,255,0.6)'
          }}>
            <MapPin size={16} color="#f97316" />
            <span style={{ fontSize: '12px', color: '#6b7280', fontWeight: 500 }}>
              Select a vehicle to view live telemetry
            </span>
          </div>
        )}
      </div>

      {/* ═══ Scrollbar & animation CSS ═══ */}
      <style dangerouslySetInnerHTML={{
        __html: `
        .tracking-scroll::-webkit-scrollbar { width: 4px; }
        .tracking-scroll::-webkit-scrollbar-track { background: transparent; }
        .tracking-scroll::-webkit-scrollbar-thumb { background-color: #d1d5db; border-radius: 4px; }
        .tracking-scroll::-webkit-scrollbar-thumb:hover { background-color: #9ca3af; }
        .animate-spin { animation: spin 1s linear infinite; }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}} />
      <ImmobilizerModal
        isOpen={Boolean(immobilizerVehicle)}
        vehicle={immobilizerVehicle}
        onClose={() => setImmobilizerVehicle(null)}
        onSuccess={(updated) => {
          setImmobilizerVehicle(updated);
          if (fetchVehicles) fetchVehicles();
        }}
      />
      <DummyRazorpayModal
        isOpen={showRazorpayModal}
        onClose={() => {
          setShowRazorpayModal(false);
          setVehicleForRenewal(null);
        }}
        vehicle={vehicleForRenewal}
        onSuccess={() => {
          setShowRazorpayModal(false);
          setExpiredModalVehicle(null);
          setVehicleForRenewal(null);
          if (fetchVehicles) fetchVehicles();
        }}
      />
    </div>
  );
};

export default TrackingPage;
