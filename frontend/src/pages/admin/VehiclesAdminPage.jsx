import React, { useState, useEffect, useMemo } from 'react';
import { formatLocalDate, formatLocalTime } from '../../utils/dateUtils';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Truck, ArrowLeft, Edit2, Trash2, Loader2, AlertTriangle, Search,
  Server, MapPin, CheckCircle, ChevronLeft, ChevronRight, Building2,
  Activity, FileSpreadsheet, Download, Layers, CheckSquare, Square,
  Filter, Tag, ArrowUpDown, ArrowUp, ArrowDown,
  Cpu, Fuel, Settings, FileText, Calendar,
  Shuffle, UserPlus, Sliders, RotateCw, Award, Power
} from 'lucide-react';
import * as vehicleApi from '../../api/vehicleApi';
import * as adminApi from '../../api/adminApi';
import { useAuth } from '../../hooks/useAuth';
import ExcelBulkUploadModal from '../../components/ExcelBulkUploadModal';
import { generateVehicleOnboardingTemplate } from '../../utils/excelTemplateGenerator';
import FuelTracksSelect from '../../components/ui/FuelTracksSelect';
import ReprocessModal from '../../components/modals/ReprocessModal';
import LiveFuelModal from '../../components/modals/LiveFuelModal';
import FitmentCertificateModal from '../../components/modals/FitmentCertificateModal';
import ImmobilizerModal from '../../components/modals/ImmobilizerModal';
import { getVehicleLicenseTier, normalizeTierName } from '../../utils/licenseUtils';
const StatusDot = ({ online }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
    <div style={{
      width: '8px', height: '8px', borderRadius: '50%',
      background: online ? '#10B981' : '#a0b4d1ff',
      boxShadow: online ? '0 0 6px rgba(16, 185, 129, 0.42)' : 'none',
    }} />
    <span style={{ fontSize: '11px', fontWeight: 600, color: online ? '#10B981' : '#64748B' }}>
      {online ? 'Online' : 'Offline'}
    </span>
  </div>
);

const DEVICE_TYPE_PORTS = {
  'BSTPL': '5000',
  'AIS140': '5001',
  'CONCOX': '5002',
  'AIS140 V2': '5003',
  'AIS140V2': '5003',
  'VOLTY': '5004',
  'FMB 920': '5005',
  'FMB920': '5005',
  'PT06': '5006',
  'EC08': '5007',
  'GT06': '5007',
  'GT06N': '5007',
  'GT06N (9964)': '5007',
  'PN02': '5008',
  'V5 4G': '5009',
  'V54G': '5009',
  'BSTPL-17IS': '5010',
  'BSTPL17IS': '5010',
  'VOLTYFUEL': '5011',
  'APMK': '5012',
  'APM': '5012',
  'B20': '5013'
};

const getServerAddress = (vehicle) => {
  if (vehicle.server_name && vehicle.server_name !== 'Voltsys') {
    return vehicle.server_name;
  }
  const meta = vehicle.metadata || {};
  if (meta.serverName && meta.serverName !== 'Voltsys') {
    return meta.serverName;
  }
  let port = meta.portNo || meta.port;
  if (!port) {
    const rawType = vehicle.deviceType || vehicle.device_version || meta.deviceModel || meta.deviceType || '';
    const norm = String(rawType).trim().toUpperCase();
    if (DEVICE_TYPE_PORTS[norm]) {
      port = DEVICE_TYPE_PORTS[norm];
    } else {
      const sortedKeys = Object.keys(DEVICE_TYPE_PORTS).sort((a, b) => b.length - a.length);
      const foundKey = sortedKeys.find(k => norm.includes(k.toUpperCase()) || k.toUpperCase().includes(norm));
      port = foundKey ? DEVICE_TYPE_PORTS[foundKey] : '5001';
    }
  }
  const ip = meta.ipAddress && !meta.ipAddress.includes('fueltracks.in') ? meta.ipAddress : '5.223.61.229';
  return `${ip}:${port}`;
};

const VehiclesAdminPage = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isSuperAdmin = user?.role === 'superadmin';

  const [vehicles, setVehicles] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters & State Persistence
  const queryParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const initialTier = normalizeTierName(queryParams.get('tier') || queryParams.get('license')) || 'all';
  const initialSearch = queryParams.get('search') || queryParams.get('q') || sessionStorage.getItem('vehicles_admin_search') || '';
  const initialOrg = queryParams.get('orgId') || queryParams.get('org') || sessionStorage.getItem('vehicles_admin_org') || 'all';

  const [selectedLicenseTier, setSelectedLicenseTier] = useState(initialTier);
  const [showDates, setShowDates] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [selectedOrgId, setSelectedOrgId] = useState(initialOrg);
  const [selectedGroupId, setSelectedGroupId] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('groupId') || params.get('group') || sessionStorage.getItem('vehicles_admin_group') || 'all';
  });
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 25;

  // Sync filters when URL query parameters change (e.g. Back / Forward button)
  useEffect(() => {
    const rawTier = queryParams.get('tier') || queryParams.get('license');
    setSelectedLicenseTier(normalizeTierName(rawTier));

    const gId = queryParams.get('groupId') || queryParams.get('group');
    if (gId) {
      setSelectedGroupId(String(gId));
    }

    const oId = queryParams.get('orgId') || queryParams.get('org');
    if (oId) {
      setSelectedOrgId(String(oId));
    }

    const q = queryParams.get('search') || queryParams.get('q');
    if (q !== null && q !== undefined) {
      if (q !== searchQuery) {
        setSearchQuery(q);
        if (q) sessionStorage.setItem('vehicles_admin_search', q);
        else sessionStorage.removeItem('vehicles_admin_search');
      }
    } else {
      const saved = sessionStorage.getItem('vehicles_admin_search');
      if (saved && !searchQuery) {
        setSearchQuery(saved);
      }
    }
  }, [queryParams]);

  // On mount: if sessionStorage had saved search/filters but URL didn't have it, sync URL
  useEffect(() => {
    const hasSearchInUrl = queryParams.get('search') || queryParams.get('q');
    if (!hasSearchInUrl && initialSearch) {
      const newParams = new URLSearchParams(location.search);
      newParams.set('search', initialSearch);
      navigate(`?${newParams.toString()}`, { replace: true });
    }
  }, []);

  const handleSearchChange = (val) => {
    setSearchQuery(val);
    setCurrentPage(1);
    const newParams = new URLSearchParams(location.search);
    if (!val || !val.trim()) {
      newParams.delete('search');
      newParams.delete('q');
      sessionStorage.removeItem('vehicles_admin_search');
    } else {
      newParams.set('search', val);
      newParams.delete('q');
      sessionStorage.setItem('vehicles_admin_search', val);
    }
    const newSearch = newParams.toString();
    navigate(newSearch ? `?${newSearch}` : location.pathname, { replace: true });
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setCurrentPage(1);
    sessionStorage.removeItem('vehicles_admin_search');
    const newParams = new URLSearchParams(location.search);
    newParams.delete('search');
    newParams.delete('q');
    const newSearch = newParams.toString();
    navigate(newSearch ? `?${newSearch}` : location.pathname, { replace: true });
  };

  const handleOrgChange = (val) => {
    setSelectedOrgId(val);
    setCurrentPage(1);
    const newParams = new URLSearchParams(location.search);
    if (!val || val === 'all') {
      newParams.delete('orgId');
      newParams.delete('org');
      sessionStorage.removeItem('vehicles_admin_org');
    } else {
      newParams.set('orgId', val);
      newParams.delete('org');
      sessionStorage.setItem('vehicles_admin_org', val);
    }
    const newSearch = newParams.toString();
    navigate(newSearch ? `?${newSearch}` : location.pathname, { replace: true });
  };

  const handleGroupChange = (val) => {
    setSelectedGroupId(val);
    setCurrentPage(1);
    const newParams = new URLSearchParams(location.search);
    if (!val || val === 'all') {
      newParams.delete('groupId');
      newParams.delete('group');
      sessionStorage.removeItem('vehicles_admin_group');
    } else {
      newParams.set('groupId', val);
      newParams.delete('group');
      sessionStorage.setItem('vehicles_admin_group', val);
    }
    const newSearch = newParams.toString();
    navigate(newSearch ? `?${newSearch}` : location.pathname, { replace: true });
  };

  const handleLicenseTierChange = (val) => {
    const normalized = normalizeTierName(val);
    setSelectedLicenseTier(normalized);
    setCurrentPage(1);
    const newParams = new URLSearchParams(location.search);
    if (!normalized || normalized === 'all') {
      newParams.delete('tier');
      newParams.delete('license');
    } else {
      newParams.set('tier', normalized);
      newParams.delete('license');
    }
    const newSearch = newParams.toString();
    navigate(newSearch ? `?${newSearch}` : location.pathname, { replace: true });
  };

  // Sorting State
  const [sortKey, setSortKey] = useState(null);
  const [sortOrder, setSortOrder] = useState('asc'); // 'asc' or 'desc'


  const [isExcelModalOpen, setIsExcelModalOpen] = useState(false);
  const [reprocessingVehicle, setReprocessingVehicle] = useState(null);
  const [liveFuelVehicle, setLiveFuelVehicle] = useState(null);
  const [selectedFitmentVehicle, setSelectedFitmentVehicle] = useState(null);
  const [selectedImmobilizerVehicle, setSelectedImmobilizerVehicle] = useState(null);
  const [activeActionDropdownId, setActiveActionDropdownId] = useState(null);
  const [dropdownCoords, setDropdownCoords] = useState(null);

  // Close Action dropdown when clicking anywhere outside or scrolling
  useEffect(() => {
    const handleDismiss = () => {
      setActiveActionDropdownId(null);
      setDropdownCoords(null);
    };
    if (activeActionDropdownId) {
      document.addEventListener('click', handleDismiss);
      window.addEventListener('scroll', handleDismiss, true);
    }
    return () => {
      document.removeEventListener('click', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, true);
    };
  }, [activeActionDropdownId]);


  const handleSort = (key) => {
    if (sortKey === key) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortOrder('asc');
    }
  };

  const fetchVehicles = async () => {
    setLoading(true);
    try {
      const params = {
        t: Date.now()
      };
      if (selectedOrgId !== 'all') params.orgId = selectedOrgId;
      if (selectedGroupId !== 'all') params.groupId = selectedGroupId;

      const res = await vehicleApi.getVehicles(params);
      if (res.success) setVehicles(res.data);
    } catch (err) {
      setError('Failed to load fleet registry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVehicles();
  }, [selectedOrgId, selectedGroupId]);

  // Re-fetch whenever we navigate back to this page (location.key changes on each navigation)
  useEffect(() => {
    fetchVehicles();
  }, [location.key]);

  useEffect(() => {
    if (isSuperAdmin || user?.role === 'dealer') {
      adminApi.getOrgs().then(res => { if (res.success) setOrgs(res.data); }).catch(() => { });
      adminApi.getGroups().then(res => { if (res.success) setGroups(res.data); }).catch(() => { });
    }
  }, [user, isSuperAdmin]);

  const handleDelete = async (id, e) => {
    if (e) e.stopPropagation();
    if (window.confirm('Are you sure you want to remove this vehicle from the registry?')) {
      try {
        const res = await vehicleApi.deleteVehicle(id);
        if (res.success) {
          fetchVehicles();
        }
      } catch (err) {
        alert(err.response?.data?.error || 'Delete failed.');
      }
    }
  };

  const filtered = vehicles.filter(v => {
    if (selectedLicenseTier && selectedLicenseTier !== 'all') {
      const tier = getVehicleLicenseTier(v);
      if (tier.toLowerCase() !== selectedLicenseTier.toLowerCase()) {
        return false;
      }
    }
    const q = searchQuery.toLowerCase();
    const meta = v.metadata || {};
    return (
      (v.name || '').toLowerCase().includes(q) ||
      (v.plate || '').toLowerCase().includes(q) ||
      (v.imei || '').toLowerCase().includes(q) ||
      (v.group_name || '').toLowerCase().includes(q) ||
      (v.gps_sim_no || '').toLowerCase().includes(q) ||
      (meta.vlttdSlno || '').toLowerCase().includes(q) ||
      (meta.ownerName || '').toLowerCase().includes(q) ||
      (meta.ownerPhone || '').toLowerCase().includes(q) ||
      (meta.aadharNo || '').toLowerCase().includes(q) ||
      (meta.panNo || '').toLowerCase().includes(q) ||
      (meta.rtoLocation || '').toLowerCase().includes(q) ||
      (meta.salesman || '').toLowerCase().includes(q) ||
      (meta.serviceEngineer || '').toLowerCase().includes(q) ||
      (meta.sensorNo || '').toLowerCase().includes(q) ||
      (meta.sim2 || '').toLowerCase().includes(q) ||
      (meta.iccid || '').toLowerCase().includes(q)
    );
  });

  // Reset to first page when search or filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedOrgId, selectedGroupId, selectedLicenseTier]);

  const sortedVehicles = useMemo(() => {
    if (!sortKey) {
      return [...filtered].sort((a, b) => {
        const metaA = a.metadata || {};
        const metaB = b.metadata || {};
        const dateA = new Date(a.created_at || metaA.onboardingDate || metaA.onboardDate || a.licence_issued_date || 0).getTime();
        const dateB = new Date(b.created_at || metaB.onboardingDate || metaB.onboardDate || b.licence_issued_date || 0).getTime();
        if (dateB !== dateA) return dateB - dateA;
        return String(b.id || '').localeCompare(String(a.id || ''));
      });
    }
    return [...filtered].sort((a, b) => {
      const metaA = a.metadata || {};
      const metaB = b.metadata || {};
      let valA = '';
      let valB = '';

      switch (sortKey) {
        case 'licenceId':
          valA = a.licenceId || metaA.licenceId || a.licence_no || '';
          valB = b.licenceId || metaB.licenceId || b.licence_no || '';
          break;
        case 'vehicleId':
          valA = metaA.vehicleId || a.plate || '';
          valB = metaB.vehicleId || b.plate || '';
          break;
        case 'name':
          valA = a.name || '';
          valB = b.name || '';
          break;
        case 'orgName':
          valA = a.org_name || '';
          valB = b.org_name || '';
          break;
        case 'deviceId':
          valA = a.imei || a.device_id || '';
          valB = b.imei || b.device_id || '';
          break;
        case 'serverName':
          valA = getServerAddress(a);
          valB = getServerAddress(b);
          break;
        case 'lastCommTime':
          valA = a.last_seen || a.last_comm_time || metaA.lastCommTime || 0;
          valB = b.last_seen || b.last_comm_time || metaB.lastCommTime || 0;
          return sortOrder === 'asc' ? (new Date(valA) - new Date(valB)) : (new Date(valB) - new Date(valA));
        case 'gpsSimNo':
          valA = a.gps_sim_no || metaA.sim1 || metaA.simNo || metaA.sim || '';
          valB = b.gps_sim_no || metaB.sim1 || metaB.simNo || metaB.sim || '';
          break;
        case 'licenceIssuedDate':
          valA = a.licence_issued_date || metaA.licenceIssuedDate || metaA.installedDate || metaA.installationDate || 0;
          valB = b.licence_issued_date || metaB.licenceIssuedDate || metaB.installedDate || metaB.installationDate || 0;
          return sortOrder === 'asc' ? (new Date(valA) - new Date(valB)) : (new Date(valB) - new Date(valA));
        case 'onboardDate':
          valA = metaA.onboardingDate || metaA.onboardDate || a.created_at || 0;
          valB = metaB.onboardingDate || metaB.onboardDate || b.created_at || 0;
          return sortOrder === 'asc' ? (new Date(valA) - new Date(valB)) : (new Date(valB) - new Date(valA));
        case 'licenceExpireDate':
          valA = a.licence_expire_date || metaA.licenceExpireDate || metaA.expiryDate || 0;
          valB = b.licence_expire_date || metaB.licenceExpireDate || metaB.expiryDate || 0;
          return sortOrder === 'asc' ? (new Date(valA) - new Date(valB)) : (new Date(valB) - new Date(valA));
        default:
          return 0;
      }

      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();
      if (strA < strB) return sortOrder === 'asc' ? -1 : 1;
      if (strA > strB) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filtered, sortKey, sortOrder]);

  const totalPages = Math.ceil(sortedVehicles.length / pageSize) || 1;
  const activePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (activePage - 1) * pageSize;
  const paginatedVehicles = sortedVehicles.slice(startIndex, startIndex + pageSize);

  const getPageNumbers = () => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (activePage <= 4) {
      return [1, 2, 3, 4, 5, '...', totalPages];
    }
    if (activePage >= totalPages - 3) {
      return [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    }
    return [1, '...', activePage - 1, activePage, activePage + 1, '...', totalPages];
  };

  return (
    <div className="pastel-page-bg" style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '16px 20px', gap: '10px', boxSizing: 'border-box' }}>

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '12px' }}>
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '11px', fontWeight: 700, marginBottom: '2px' }}>
              <span>Fleet Management</span>
              <ChevronRight size={12} />
              <span style={{ color: '#ea580c' }}>Vehicle Assets</span>
            </div>
            <h1 style={{ fontSize: '22px', fontWeight: 900, color: '#0f172a', margin: 0, letterSpacing: '-0.02em' }}>
              Vehicle Assets Registry
            </h1>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={() => generateVehicleOnboardingTemplate(groups, user?.org_name || 'FuelTracks')}
            style={{
              padding: '10px 18px', borderRadius: '12px', background: '#FFFFFF',
              border: '1px solid #CBD5E1', color: '#334155', fontSize: '13px', fontWeight: 700,
              display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer',
              boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
            }}
          >
            <Download size={16} color="#64748B" /> Download Excel Template
          </button>

          <button
            onClick={() => setIsExcelModalOpen(true)}
            style={{
              padding: '10px 18px', borderRadius: '12px', background: '#0F172A',
              border: 'none', color: '#FFFFFF', fontSize: '13px', fontWeight: 700,
              display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(15,23,42,0.15)'
            }}
          >
            <FileSpreadsheet size={16} color="#f97316" /> Bulk Excel Onboard
          </button>

        </div>
      </div>

      {/* Filter Toolbar */}
      <div style={{
        background: '#FFFFFF', borderRadius: '12px', border: '1px solid #E2E8F0',
        padding: '12px', marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '10px'
      }}>
        <style>{`
          .vehicles-search-input::placeholder { color: #000000; opacity: 1; font-weight: 700; }
          .vehicles-filters-row > div button,
          .vehicles-filters-row > div span,
          .vehicles-filters-row > div input { font-weight: 700 !important; font-size: 14px !important; color: #000000 !important; }
          .vehicles-filters-row > div > div > div { border-color: #000000 !important; border-width: 2px !important; }
        `}</style>

        {/* Filters Row (Above Search Bar) */}
        <div className="vehicles-filters-row" style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', width: '100%' }}>
          {/* Org Filter (for Superadmin/Dealer) */}
          {(isSuperAdmin || user?.role === 'dealer') && orgs.length > 0 && (
            <div style={{ width: '210px', flex: '1 1 180px' }}>
              <FuelTracksSelect
                height={42}
                value={selectedOrgId}
                onChange={handleOrgChange}
                placeholder="All Organizations"
                searchable={true}
                searchPlaceholder="Search Organization..."
                emptyMessage="No organizations found"
                menuStyle={{ minWidth: '220px' }}
                options={[
                  { value: 'all', label: 'All Organizations' },
                  ...orgs.map(o => ({ value: o.id, label: o.name }))
                ]}
              />
            </div>
          )}

          {/* Group Filter */}
          {groups.length > 0 && (
            <div style={{ width: '180px', flex: '1 1 150px' }}>
              <FuelTracksSelect
                height={42}
                value={String(selectedGroupId)}
                onChange={handleGroupChange}
                placeholder="All Groups"
                searchable={true}
                searchPlaceholder="Search Group..."
                emptyMessage="No groups found"
                menuStyle={{ minWidth: '190px' }}
                options={[
                  { value: 'all', label: 'All Groups' },
                  ...groups.map(g => ({ value: String(g.id), label: g.name }))
                ]}
              />
            </div>
          )}

          {/* License Tier Filter */}
          <div style={{ width: '185px', flex: '1 1 150px' }}>
            <FuelTracksSelect
              height={42}
              value={selectedLicenseTier}
              onChange={handleLicenseTierChange}
              placeholder="All Licenses"
              options={[
                { value: 'all', label: 'All Licenses' },
                { value: 'Standard', label: 'Standard License' },
                { value: 'Standard Pro', label: 'Standard Pro License' },
                { value: 'Advanced', label: 'Advanced License' },
                { value: 'Premium', label: 'Premium License' },
              ]}
            />
          </div>

          {/* Date Columns Toggle Button */}
          <button
            type="button"
            onClick={() => setShowDates(prev => !prev)}
            style={{
              height: '42px',
              padding: '0 14px',
              borderRadius: '8px',
              border: '2px solid #000000',
              background: showDates ? '#000000' : '#FFFFFF',
              color: showDates ? '#FFFFFF' : '#000000',
              fontSize: '14px',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              whiteSpace: 'nowrap'
            }}
            title={showDates ? "Click to hide license & onboard date columns" : "Click to show license & onboard date columns"}
          >
            <Calendar size={16} color={showDates ? '#FFFFFF' : '#000000'} />
            <span>{showDates ? 'Dates: Showing' : 'Show Dates'}</span>
          </button>

          {selectedLicenseTier && selectedLicenseTier !== 'all' && (
            <button
              onClick={() => handleLicenseTierChange('all')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '11.5px',
                fontWeight: 700,
                background: '#FEF3C7',
                color: '#92400E',
                border: '1px solid #FDE68A',
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
              title="Click to clear license filter"
            >
              <span>License: {selectedLicenseTier}</span>
              <span style={{ fontSize: '13px', lineHeight: 1, fontWeight: 900 }}>✕</span>
            </button>
          )}

          {selectedGroupId && String(selectedGroupId) !== 'all' && (
            <button
              onClick={() => handleGroupChange('all')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '11.5px',
                fontWeight: 700,
                background: '#FFEDD5',
                color: '#C2410C',
                border: '1px solid #FDBA74',
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
              title="Click to clear group filter"
            >
              <span>Group: {groups.find(g => String(g.id) === String(selectedGroupId))?.name || selectedGroupId}</span>
              <span style={{ fontSize: '13px', lineHeight: 1, fontWeight: 900 }}>✕</span>
            </button>
          )}
        </div>

        {/* Full-width prominent Search Bar (Below Filters) */}
        <div style={{ position: 'relative', width: '100%', maxWidth: '420px', marginLeft: 'auto' }}>
          <Search size={16} color="#000000" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            className="vehicles-search-input"
            placeholder="Search vehicle, plate, IMEI..."
            value={searchQuery}
            onChange={e => handleSearchChange(e.target.value)}
            style={{
              width: '100%',
              height: '36px',
              padding: searchQuery ? '0 44px 0 48px' : '0 16px 0 48px',
              borderRadius: '10px',
              border: '2px solid #000000',
              fontSize: '17px',
              fontWeight: 700,
              outline: 'none',
              background: '#FFFFFF',
              color: '#000000',
              boxSizing: 'border-box',
              transition: 'all 0.15s ease'
            }}
            onFocus={e => {
              e.target.style.borderColor = '#ea580c';
              e.target.style.background = '#FFFFFF';
              e.target.style.boxShadow = '0 0 0 3px rgba(234, 88, 12, 0.12)';
            }}
            onBlur={e => {
              e.target.style.borderColor = '#000000';
              e.target.style.background = '#FFFFFF';
              e.target.style.boxShadow = 'none';
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={handleClearSearch}
              style={{
                position: 'absolute',
                right: '14px',
                top: '50%',
                transform: 'translateY(-50%)',
                background: '#E2E8F0',
                border: 'none',
                borderRadius: '50%',
                width: '24px',
                height: '24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: '#000000',
                fontSize: '12px',
                fontWeight: 700,
                padding: 0
              }}
              title="Clear search"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Main Content Layout */}
      <div style={{ display: 'flex', gap: '24px', alignItems: 'stretch', flex: 1, minHeight: 0 }}>

        {/* Table Container - Direct View without Card Wrapper */}
        <div style={{ flex: 1, background: '#FFFFFF', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', padding: '48px' }}>
              <Loader2 size={36} className="animate-spin" color="#f97316" style={{ marginBottom: '12px' }} />
              <div style={{ fontSize: '14px', color: '#6B7280', fontWeight: 600 }}>Loading vehicles...</div>
            </div>
          ) : error ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#DC2626', gap: '8px' }}>
              <AlertTriangle size={20} />
              <span>{error}</span>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', padding: '48px', color: '#6B7280' }}>
              <Truck size={48} color="#CBD5E1" style={{ marginBottom: '12px' }} />
              <div style={{ fontSize: '15px', fontWeight: 600, color: '#334155' }}>No vehicles found</div>
              <div style={{ fontSize: '13px', color: '#94A3B8', marginTop: '4px' }}>Try adjusting your search query, license, or group filter.</div>
            </div>
          ) : (
            <>
              <div style={{ overflowX: 'auto', overflowY: 'auto', flex: 1, width: '100%' }}>
              <table style={{ width: '100%', minWidth: showDates ? '1220px' : '1060px', borderCollapse: 'collapse', textAlign: 'left', tableLayout: 'fixed', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
                <colgroup>
                  {showDates ? (
                    <>
                      <col style={{ width: '9%' }} />
                      <col style={{ width: '13%' }} />
                      <col style={{ width: '12%' }} />
                      <col style={{ width: '10%' }} />
                      <col style={{ width: '10.5%' }} />
                      <col style={{ width: '11%' }} />
                      <col style={{ width: '6.5%' }} />
                      <col style={{ width: '7%' }} />
                      <col style={{ width: '8%' }} />
                      <col style={{ width: '7%' }} />
                      <col style={{ width: '6%' }} />
                    </>
                  ) : (
                    <>
                      <col style={{ width: '11%' }} />
                      <col style={{ width: '14%' }} />
                      <col style={{ width: '14%' }} />
                      <col style={{ width: '13%' }} />
                      <col style={{ width: '11%' }} />
                      <col style={{ width: '14%' }} />
                      <col style={{ width: '9%' }} />
                      <col style={{ width: '8%' }} />
                      <col style={{ width: '6%' }} />
                    </>
                  )}
                </colgroup>
                <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                  <tr style={{ background: 'var(--brand-header, #1e1b4b)' }}>
                    {/* 1. Licence ID */}
                    <th
                      onClick={() => handleSort('licenceId')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by Licence ID"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Licence ID</span>
                        {sortKey === 'licenceId' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* 2. Device ID */}
                    <th
                      onClick={() => handleSort('deviceId')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                      title="Sort by Device ID"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%' }}>
                        <span style={{ whiteSpace: 'nowrap' }}>Device ID</span>
                        {sortKey === 'deviceId' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* 3. Vehicle Name */}
                    <th
                      onClick={() => handleSort('name')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by Vehicle Name"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Vehicle Name</span>
                        {sortKey === 'name' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* 4. Org Name */}
                    <th
                      onClick={() => handleSort('orgName')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by Org Name"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Org Name</span>
                        {sortKey === 'orgName' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* 5. Server Name */}
                    <th
                      onClick={() => handleSort('serverName')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by Server Name"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Server Name</span>
                        {sortKey === 'serverName' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* 6. Last Comm Time */}
                    <th
                      onClick={() => handleSort('lastCommTime')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by Last Communication Time"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Last Comm</span>
                        {sortKey === 'lastCommTime' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* 7. GPS Sim No */}
                    <th
                      onClick={() => handleSort('gpsSimNo')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by GPS SIM No"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>GPS Sim No</span>
                        {sortKey === 'gpsSimNo' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* Date Columns: Shown when Show Dates is toggled ON */}
                    {showDates && (
                      <>
                        {/* Licence Issued Date */}
                        <th
                          onClick={() => handleSort('licenceIssuedDate')}
                          style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                          title="Sort by Licence Issued Date"
                        >
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Licence Issued</span>
                            {sortKey === 'licenceIssuedDate' ? (
                              sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                            ) : (
                              <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                            )}
                          </div>
                        </th>

                        {/* Onboard Date */}
                        <th
                          onClick={() => handleSort('onboardDate')}
                          style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                          title="Sort by Onboard Date"
                        >
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Onboard Date</span>
                            {sortKey === 'onboardDate' ? (
                              sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                            ) : (
                              <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                            )}
                          </div>
                        </th>
                      </>
                    )}

                    {/* License Expiry Date (Permanent) */}
                    <th
                      onClick={() => handleSort('licenceExpireDate')}
                      style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', borderRight: '1px solid rgba(255, 255, 255, 0.2)', cursor: 'pointer', userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}
                      title="Sort by License Expiry Date"
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', width: '100%', overflow: 'hidden' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>License Expiry</span>
                        {sortKey === 'licenceExpireDate' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} style={{ color: '#f97316', flexShrink: 0 }} /> : <ArrowDown size={12} style={{ color: '#f97316', flexShrink: 0 }} />
                        ) : (
                          <ArrowUpDown size={12} style={{ opacity: 0.6, flexShrink: 0 }} />
                        )}
                      </div>
                    </th>

                    {/* Actions */}
                    <th style={{ padding: '8px 5px', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: '#ffffff', letterSpacing: '0.02em', textAlign: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                        <span>Actions</span>
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedVehicles.map((v) => {
                    const meta = v.metadata || {};

                    return (
                      <tr
                        key={v.id}
                        style={{
                          borderBottom: '1px solid #e0e7ff',
                          height: '38px',
                          background: 'transparent',
                          transition: 'background 0.15s'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                      >
                        {/* 1. Licence ID */}
                        <td
                          style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          title={v.licenceId || meta.licenceId ? `Licence ID: ${v.licenceId || meta.licenceId}\nIssued: ${formatLocalDate(v.licence_issued_date || meta.licenceIssuedDate) || '-'}\nExpires: ${formatLocalDate(v.licence_expire_date || meta.licenceExpireDate) || '-'}` : undefined}
                        >
                          {v.licenceId || meta.licenceId || v.licence_no || '-'}
                        </td>

                        {/* 2. Device ID */}
                        <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                          {v.imei || v.device_id || '-'}
                        </td>

                        {/* 3. Vehicle Name */}
                        <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 700, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v.name || '-'}
                        </td>

                        {/* 4. Org Name */}
                        <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v.org_name || user?.org_name || '-'}
                        </td>

                        {/* 5. Server Name */}
                        <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {getServerAddress(v)}
                        </td>

                        {/* 6. Last Comm Time */}
                        <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v.last_seen ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <span style={{ width: '6.5px', height: '6.5px', borderRadius: '50%', background: v.is_online ? '#10b981' : '#dc2626', flexShrink: 0 }} />
                              <span style={{ color: '#000000' }}>{formatLocalTime(v.last_seen)}</span>
                            </div>
                          ) : (v.last_comm_time || meta.lastCommTime ? (
                            <span style={{ color: '#000000' }}>{formatLocalTime(v.last_comm_time || meta.lastCommTime)}</span>
                          ) : (
                            <span style={{ color: '#000000' }}>-</span>
                          ))}
                        </td>

                        {/* 7. GPS Sim No (Stacked Primary + Secondary SIM) */}
                        <td
                          style={{ padding: '4px 5px', fontSize: '12px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          title={`SIM 1: ${v.gps_sim_no || meta.sim1 || meta.simNo || '-'}${meta.sim2 || meta.gpsSimNo2 ? `\nSIM 2: ${meta.sim2 || meta.gpsSimNo2}` : ''}`}
                        >
                          <div>{v.gps_sim_no || meta.sim1 || meta.simNo || meta.sim || '-'}</div>
                          {(meta.sim2 || meta.gpsSimNo2) && (
                            <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600, marginTop: '1px' }}>
                              <span style={{ color: '#F97316', fontWeight: 800, fontSize: '9px', marginRight: '2px' }}>S2:</span>
                              {meta.sim2 || meta.gpsSimNo2}
                            </div>
                          )}
                        </td>

                        {/* Date Columns: Shown when Show Dates is toggled ON */}
                        {showDates && (
                          <>
                            {/* Licence Issued Date */}
                            <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {v.licence_issued_date || meta.licenceIssuedDate || meta.installedDate || meta.installationDate
                                ? formatLocalDate(v.licence_issued_date || meta.licenceIssuedDate || meta.installedDate || meta.installationDate)
                                : '-'}
                            </td>

                            {/* Onboard Date */}
                            <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {meta.onboardingDate || meta.onboardDate || v.created_at
                                ? formatLocalDate(meta.onboardingDate || meta.onboardDate || v.created_at)
                                : '-'}
                            </td>
                          </>
                        )}

                        {/* License Expiry Date (Permanent) */}
                        <td style={{ padding: '6px 5px', fontSize: '12.5px', color: '#000000', fontWeight: 600, borderRight: '1px solid #e2e8f0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v.licence_expire_date || meta.licenceExpireDate || meta.expiryDate
                            ? formatLocalDate(v.licence_expire_date || meta.licenceExpireDate || meta.expiryDate)
                            : '-'}
                        </td>

                        {/* Actions */}
                        <td style={{ padding: '5px 4px', textAlign: 'center', position: 'relative' }} onClick={e => e.stopPropagation()}>
                          <div style={{ position: 'relative', display: 'inline-block' }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (activeActionDropdownId === v.id) {
                                  setActiveActionDropdownId(null);
                                  setDropdownCoords(null);
                                } else {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const menuHeight = 315;
                                  const menuWidth = 195;
                                  
                                  // Prevent bottom cut-off: if not enough space below, shift upward
                                  const spaceBelow = window.innerHeight - rect.bottom;
                                  let top = rect.top;
                                  if (spaceBelow < menuHeight) {
                                    top = Math.max(10, rect.bottom - menuHeight);
                                  }
                                  
                                  // Position to the left of the button
                                  const left = Math.max(10, rect.left - menuWidth - 8);

                                  setDropdownCoords({ top, left });
                                  setActiveActionDropdownId(v.id);
                                }
                              }}
                              title="Click to choose vehicle action"
                              style={{
                                padding: '4px 8px',
                                borderRadius: '6px',
                                background: '#f97316',
                                border: 'none',
                                color: '#ffffff',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                                boxShadow: '0 1px 4px rgba(249, 115, 22, 0.2)'
                              }}
                              onMouseEnter={e => {
                                e.currentTarget.style.background = '#ea580c';
                                e.currentTarget.style.boxShadow = '0 3px 8px rgba(249, 115, 22, 0.3)';
                              }}
                              onMouseLeave={e => {
                                e.currentTarget.style.background = '#f97316';
                                e.currentTarget.style.boxShadow = '0 1px 4px rgba(249, 115, 22, 0.2)';
                              }}
                            >
                              <span style={{ fontSize: '9px' }}>◀</span>
                              <span>Actions</span>
                            </button>

                            {/* Dropdown Menu - Fixed positioning escapes table overflow to prevent cut-off */}
                            {activeActionDropdownId === v.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  position: 'fixed',
                                  left: `${dropdownCoords?.left || 0}px`,
                                  top: `${dropdownCoords?.top || 0}px`,
                                  background: '#FFFFFF',
                                  borderRadius: '11px',
                                  padding: '5px',
                                  boxShadow: '0 10px 28px rgba(15, 23, 42, 0.18), 0 3px 8px rgba(15, 23, 42, 0.07)',
                                  zIndex: 999999,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px',
                                  minWidth: '172px',
                                  border: '1px solid #fed7aa',
                                  textAlign: 'left'
                                }}
                              >
                                {/* 1. Migration */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    navigate(`/admin/vehicles/migration/${v.id}`);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#EA580C',
                                    flexShrink: 0
                                  }}>
                                    <Shuffle size={13} />
                                  </div>
                                  <span>Migration</span>
                                </button>

                                {/* 2. Edit */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    navigate(`/admin/vehicles/edit/${v.id}`);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#F97316',
                                    flexShrink: 0
                                  }}>
                                    <Edit2 size={13} />
                                  </div>
                                  <span>Edit</span>
                                </button>

                                {/* 3. Add User */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    navigate(`/admin/vehicles/add-user/${v.id}`);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#EA580C',
                                    flexShrink: 0
                                  }}>
                                    <UserPlus size={13} />
                                  </div>
                                  <span>Add User</span>
                                </button>

                                {/* 4. Calibrate */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    navigate(`/admin/vehicles/calibrate/${v.id}`);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#EA580C',
                                    flexShrink: 0
                                  }}>
                                    <Sliders size={13} />
                                  </div>
                                  <span>Calibrate</span>
                                </button>

                                {/* 4b. Live Fuel */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    setLiveFuelVehicle(v);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#ECFDF5';
                                    e.currentTarget.style.color = '#059669';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#ECFDF5',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#059669',
                                    flexShrink: 0
                                  }}>
                                    <Fuel size={13} />
                                  </div>
                                  <span>Live Fuel</span>
                                </button>

                                {/* 5. Audit Report */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    navigate(`/admin/audit-logs?search=${encodeURIComponent(v.plate || v.name || v.imei || '')}`);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#EA580C',
                                    flexShrink: 0
                                  }}>
                                    <FileText size={13} />
                                  </div>
                                  <span>Audit Report</span>
                                </button>

                                {/* 5b. Fitment Certificate */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    setSelectedFitmentVehicle(v);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#EFF6FF';
                                    e.currentTarget.style.color = '#2563EB';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#EFF6FF',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#2563EB',
                                    flexShrink: 0
                                  }}>
                                    <Award size={13} />
                                  </div>
                                  <span>Fitment Certificate</span>
                                </button>

                                {/* 6. Rename */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    navigate(`/admin/vehicles/rename/${v.id}`);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#EA580C',
                                    flexShrink: 0
                                  }}>
                                    <Tag size={13} />
                                  </div>
                                  <span>Rename</span>
                                </button>

                                {/* 7. Relay / Immobilizer */}
                                 <button
                                   type="button"
                                   onClick={() => {
                                     setActiveActionDropdownId(null);
                                     setSelectedImmobilizerVehicle(v);
                                   }}
                                   style={{
                                     display: 'flex',
                                     alignItems: 'center',
                                     gap: '9px',
                                     width: '100%',
                                     padding: '6px 10px',
                                     background: 'transparent',
                                     color: '#1E293B',
                                     border: 'none',
                                     borderRadius: '7px',
                                     fontSize: '12.5px',
                                     fontWeight: 600,
                                     cursor: 'pointer',
                                     textAlign: 'left',
                                     transition: 'all 0.15s ease',
                                     whiteSpace: 'nowrap'
                                   }}
                                   onMouseEnter={e => {
                                     e.currentTarget.style.background = v.is_immobilized ? '#FEF2F2' : '#FFF7ED';
                                     e.currentTarget.style.color = v.is_immobilized ? '#DC2626' : '#EA580C';
                                   }}
                                   onMouseLeave={e => {
                                     e.currentTarget.style.background = 'transparent';
                                     e.currentTarget.style.color = '#1E293B';
                                   }}
                                 >
                                   <div style={{
                                     width: '23px',
                                     height: '23px',
                                     borderRadius: '6px',
                                     background: v.is_immobilized ? '#FEE2E2' : '#FFEDD5',
                                     display: 'flex',
                                     alignItems: 'center',
                                     justifyContent: 'center',
                                     color: v.is_immobilized ? '#DC2626' : '#EA580C',
                                     flexShrink: 0
                                   }}>
                                     <Power size={13} />
                                   </div>
                                   <span>{v.is_immobilized ? 'Relay: Immobilized' : 'Relay / Immobilize'}</span>
                                 </button>

                                 {/* 7. Reprocess */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveActionDropdownId(null);
                                    setReprocessingVehicle(v);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '9px',
                                    width: '100%',
                                    padding: '6px 10px',
                                    background: 'transparent',
                                    color: '#1E293B',
                                    border: 'none',
                                    borderRadius: '7px',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.15s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={e => {
                                    e.currentTarget.style.background = '#FFF7ED';
                                    e.currentTarget.style.color = '#EA580C';
                                  }}
                                  onMouseLeave={e => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#1E293B';
                                  }}
                                >
                                  <div style={{
                                    width: '23px',
                                    height: '23px',
                                    borderRadius: '6px',
                                    background: '#FFF7ED',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#EA580C',
                                    flexShrink: 0
                                  }}>
                                    <RotateCw size={13} />
                                  </div>
                                  <span>Reprocess</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer bar with Showing info and Pagination */}
            {!loading && !error && filtered.length > 0 && (
              <div style={{
                padding: '10px 16px',
                background: '#ffffff',
                borderTop: '1px solid #e2e8f0',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                boxShadow: '0 1px 2px rgba(0,0,0,0.03)'
              }}>
                {/* Left: Showing info */}
                <div style={{ fontSize: '12px', color: '#000000', fontWeight: 600 }}>
                  <span>
                    Showing <strong style={{ color: '#000000' }}>{startIndex + 1}</strong> to{' '}
                    <strong style={{ color: '#000000' }}>{Math.min(startIndex + pageSize, filtered.length)}</strong> of{' '}
                    <strong style={{ color: '#000000' }}>{filtered.length}</strong> entries
                  </span>
                </div>

                {/* Right: Page Numbers matching FuelTracks UI theme */}
                {totalPages > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {/* Previous page button */}
                    <button
                      type="button"
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={activePage === 1}
                      aria-label="Previous page"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        border: 'none',
                        background: 'transparent',
                        color: activePage === 1 ? '#cbd5e1' : '#475569',
                        cursor: activePage === 1 ? 'not-allowed' : 'pointer',
                        transition: 'all 0.15s'
                      }}
                      onMouseEnter={e => {
                        if (activePage !== 1) {
                          e.currentTarget.style.background = '#f1f5f9';
                          e.currentTarget.style.color = '#0f172a';
                        }
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = activePage === 1 ? '#cbd5e1' : '#475569';
                      }}
                    >
                      <ChevronLeft size={18} strokeWidth={2.5} />
                    </button>

                    {/* Page numbers */}
                    {getPageNumbers().map((item, i) => {
                      if (item === '...') {
                        return (
                          <span
                            key={`ellipsis-${i}`}
                            style={{
                              width: '28px',
                              textAlign: 'center',
                              color: '#94a3b8',
                              fontSize: '14px',
                              userSelect: 'none'
                            }}
                          >
                            …
                          </span>
                        );
                      }

                      const isActive = item === activePage;
                      return (
                        <button
                          type="button"
                          key={item}
                          onClick={() => setCurrentPage(item)}
                          style={{
                            width: '32px',
                            height: '32px',
                            borderRadius: '50%',
                            border: 'none',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '13px',
                            fontWeight: isActive ? 700 : 600,
                            color: isActive ? '#ffffff' : '#475569',
                            background: isActive ? '#1e1b4b' : 'transparent',
                            cursor: isActive ? 'default' : 'pointer',
                            transition: 'all 0.15s',
                            boxShadow: isActive ? '0 2px 4px rgba(30, 27, 75, 0.25)' : 'none'
                          }}
                          onMouseEnter={e => {
                            if (!isActive) {
                              e.currentTarget.style.background = '#f1f5f9';
                              e.currentTarget.style.color = '#0f172a';
                            }
                          }}
                          onMouseLeave={e => {
                            if (!isActive) {
                              e.currentTarget.style.background = 'transparent';
                              e.currentTarget.style.color = '#475569';
                            }
                          }}
                        >
                          {item}
                        </button>
                      );
                    })}

                    {/* Next page button */}
                    <button
                      type="button"
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={activePage === totalPages}
                      aria-label="Next page"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        border: 'none',
                        background: 'transparent',
                        color: activePage === totalPages ? '#cbd5e1' : '#475569',
                        cursor: activePage === totalPages ? 'not-allowed' : 'pointer',
                        transition: 'all 0.15s'
                      }}
                      onMouseEnter={e => {
                        if (activePage !== totalPages) {
                          e.currentTarget.style.background = '#f1f5f9';
                          e.currentTarget.style.color = '#0f172a';
                        }
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = activePage === totalPages ? '#cbd5e1' : '#475569';
                      }}
                    >
                      <ChevronRight size={18} strokeWidth={2.5} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        </div>
      </div>

      {/* Bulk Excel Upload Modal */}
      {isExcelModalOpen && (
        <ExcelBulkUploadModal
          isOpen={isExcelModalOpen}
          onClose={() => setIsExcelModalOpen(false)}
          onSuccess={fetchVehicles}
          currentOrgId={user?.org_id}
        />
      )}

      {/* Reprocess for Vehicle Modal */}
      <ReprocessModal
        isOpen={Boolean(reprocessingVehicle)}
        vehicle={reprocessingVehicle}
        onClose={() => setReprocessingVehicle(null)}
        onSuccess={fetchVehicles}
      />

      {/* On-Demand Live Fuel Telemetry Modal */}
      <LiveFuelModal
        isOpen={Boolean(liveFuelVehicle)}
        vehicleId={liveFuelVehicle?.id}
        vehicleName={liveFuelVehicle?.name}
        plate={liveFuelVehicle?.plate}
        imei={liveFuelVehicle?.imei}
        tankCapacity={parseFloat(liveFuelVehicle?.metadata?.tankSize || liveFuelVehicle?.metadata?.fuelConfig?.tankSize || 100)}
        initialFuel={liveFuelVehicle?.current_fuel}
        initialOdometer={liveFuelVehicle?.current_odometer ?? liveFuelVehicle?.odometer ?? liveFuelVehicle?.metadata?.odometerReading}
        fuelType={liveFuelVehicle?.metadata?.fuelCalibration?.fuelType || liveFuelVehicle?.metadata?.fuelType}
        sensorType={liveFuelVehicle?.metadata?.sensorType}
        onClose={() => setLiveFuelVehicle(null)}
      />

      {/* Remote Engine Relay / Immobilizer Modal */}
      <ImmobilizerModal
        isOpen={Boolean(selectedImmobilizerVehicle)}
        vehicle={selectedImmobilizerVehicle}
        onClose={() => setSelectedImmobilizerVehicle(null)}
        onSuccess={(updated) => {
          setSelectedImmobilizerVehicle(updated);
          fetchVehicles();
        }}
      />

      {/* Fitment & Calibration Certificate Modal */}
      <FitmentCertificateModal
        isOpen={Boolean(selectedFitmentVehicle)}
        vehicle={selectedFitmentVehicle}
        onClose={() => setSelectedFitmentVehicle(null)}
        onSaved={fetchVehicles}
      />
    </div>
  );
};

export default VehiclesAdminPage;
