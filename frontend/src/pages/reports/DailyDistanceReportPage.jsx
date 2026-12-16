import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { initialReportRange, initialPreset, useReportRangePersist } from '../../utils/reportDateRange';
import CustomDatePicker from '../../components/ui/CustomDatePicker';
import { formatLocalDate } from '../../utils/dateUtils';
import { getAddressFromCoordinates } from '../../utils/geocodeUtils';

const AddressCell = ({ lat, lng }) => {
  const [addr, setAddr] = useState(() => (lat != null && lng != null ? `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}` : '-'));
  useEffect(() => {
    if (lat == null || lng == null) return;
    let active = true;
    getAddressFromCoordinates(lat, lng).then(res => {
      if (active && res && res !== 'Location unavailable') setAddr(res);
    });
    return () => { active = false; };
  }, [lat, lng]);
  return <span>{addr}</span>;
};
import { Search, X, ChevronDown, Loader2, Calendar, FileSpreadsheet, FileText, Download, Play } from 'lucide-react';
import axiosInstance from '../../api/axios';
import { exportToExcel, exportToPDF, exportToCSV } from '../../utils/exportUtils';
import * as vehicleApi from '../../api/vehicleApi';
import ReportGroupVehicleSidebar from '../../components/reports/ReportGroupVehicleSidebar';
import {
  parseSidebarVehicleSelection,
  appendReportScopeParams,
  getReportScopeSummary
} from '../../utils/reportScopeUtils';

const getTodayDateStr = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const DailyDistanceReportPage = () => {
  const todayStr = getTodayDateStr();
  const [vehicles, setVehicles] = useState([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [searchVehicle, setSearchVehicle] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('All');
  const [selectedGroupObj, setSelectedGroupObj] = useState(null);

  const [startDate, setStartDate] = useState(() => initialReportRange('today').start);
  const [endDate, setEndDate] = useState(() => initialReportRange('today').end);
  useReportRangePersist(startDate, endDate);
  const [activePreset, setActivePreset] = useState(() => initialPreset('today'));

  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);

  // Load vehicles
  useEffect(() => {
    vehicleApi.getVehicles({ t: Date.now(), limit: 1000 })
      .then(res => {
        if (res.success && res.data?.length > 0) {
          setVehicles(res.data);
          setSelectedVehicleId(res.data[0].id);
        }
      })
      .catch(console.error);
  }, []);

  // Fetch report data
  const handleGenerate = useCallback(async (sDate, eDate, vId, gName, gObj) => {
    const curStart = sDate || startDate;
    const curEnd = eDate || endDate;
    const curVId = vId !== undefined ? vId : selectedVehicleId;
    const curGroup = gName !== undefined ? gName : selectedGroup;
    const curGroupObj = gObj !== undefined ? gObj : selectedGroupObj;

    if (!curStart || !curEnd || !curVId) return;
    setLoading(true);

    try {
      const start = new Date(curStart);
      start.setHours(0, 0, 0, 0);
      const end = new Date(curEnd);
      end.setHours(23, 59, 59, 999);

      const params = new URLSearchParams();
      params.append('startDate', start.toISOString());
      params.append('endDate', end.toISOString());
      appendReportScopeParams(params, {
        vehicleId: curVId,
        groupName: curGroup,
        groupObj: curGroupObj,
        vehicles
      });

      const res = await axiosInstance.get(`/api/reports/distance?${params.toString()}`);
      if (res.data?.success) {
        setData(res.data.data || []);
      } else {
        setData([]);
      }
    } catch (err) {
      console.error('Failed to load distance report:', err);
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, selectedVehicleId, selectedGroup, selectedGroupObj, vehicles]);

  // Initial fetch on vehicle load
  useEffect(() => {
    if (selectedVehicleId) {
      handleGenerate(startDate, endDate, selectedVehicleId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVehicleId]);

  // Selected vehicle object
  const selectedVehicle = useMemo(() => {
    return vehicles.find(v => String(v.id) === String(selectedVehicleId)) || vehicles[0] || null;
  }, [vehicles, selectedVehicleId]);

  // Group options
  const groupOptions = useMemo(() => {
    const set = new Set();
    vehicles.forEach(v => {
      const g = v.group_name || v.group?.name;
      if (g) set.add(g);
    });
    return ['All', ...Array.from(set)];
  }, [vehicles]);

  // Filtered vehicles
  const filteredVehicles = useMemo(() => {
    return vehicles.filter(v => {
      const g = v.group_name || v.group?.name || '';
      if (selectedGroup !== 'All' && g !== selectedGroup) return false;
      if (searchVehicle.trim()) {
        const query = searchVehicle.toLowerCase();
        const nameMatch = (v.name || '').toLowerCase().includes(query);
        const plateMatch = (v.plate || '').toLowerCase().includes(query);
        return nameMatch || plateMatch;
      }
      return true;
    });
  }, [vehicles, selectedGroup, searchVehicle]);

  // Quick Presets
  const setQuickRange = (preset) => {
    setActivePreset(preset);
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    let sDate = todayStr;
    let eDate = todayStr;

    if (preset === 'today') {
      sDate = todayStr;
      eDate = todayStr;
    } else if (preset === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      sDate = toISO(y);
      eDate = sDate;
    } else if (preset === 'this_week') {
      const cur = new Date(now);
      const day = cur.getDay();
      const diff = cur.getDate() - day + (day === 0 ? -6 : 1);
      const mon = new Date(cur.setDate(diff));
      sDate = toISO(mon);
      eDate = todayStr;
    } else if (preset === 'last_week') {
      const cur = new Date(now);
      const day = cur.getDay();
      const diffToMon = cur.getDate() - day + (day === 0 ? -6 : 1) - 7;
      const lastMon = new Date(cur.setDate(diffToMon));
      const lastSun = new Date(lastMon);
      lastSun.setDate(lastSun.getDate() + 6);
      sDate = toISO(lastMon);
      eDate = toISO(lastSun);
    } else if (preset === 'this_month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      sDate = toISO(first);
      eDate = todayStr;
    } else if (preset === 'last_month') {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      sDate = toISO(first);
      eDate = toISO(last);
    }

    setStartDate(sDate);
    setEndDate(eDate);
    handleGenerate(sDate, eDate, selectedVehicleId, selectedGroup, selectedGroupObj);
  };

  const scopeSummary = useMemo(() => getReportScopeSummary({
    vehicleId: selectedVehicleId,
    groupName: selectedGroup,
    groupObj: selectedGroupObj,
    selectedVehicle,
    vehicles
  }), [selectedVehicleId, selectedGroup, selectedGroupObj, selectedVehicle, vehicles]);

  // Metrics
  const totalDistance = useMemo(() => {
    return data.reduce((acc, row) => acc + (Number(row.distance_travelled) || 0), 0);
  }, [data]);

  const columns = ['#', 'Date', 'Vehicle Name', 'Start Odometer', 'End Odometer', 'Distance Travelled (km)', 'Start Location', 'End Location', 'Link'];

  // ── Single day: one row per vehicle. Date range: ONE combined row per vehicle (expandable to its days). ──
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [showVehicleDropdown, setShowVehicleDropdown] = useState(false);
  const isRange = !!startDate && !!endDate && startDate !== endDate;
  const [expandedKeys, setExpandedKeys] = useState(() => new Set());
  const toggleExpanded = (key) => setExpandedKeys(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // Distance of one day row: GPS distance (same number as History / mobile app), else odometer difference
  const rowDistance = (row) => {
    const sOdo = Number(row.start_odometer || 0);
    const eOdo = Number(row.end_odometer || 0);
    const d = Number(row.distance_travelled || 0);
    const odoDiff = (eOdo >= sOdo && (sOdo > 0 || eOdo > 0)) ? Math.round((eOdo - sOdo) * 100) / 100 : null;
    const odoAgrees = odoDiff !== null && (d <= 0 || Math.abs(odoDiff - d) <= Math.max(5, d * 0.1));
    return d > 0 ? Math.round(d * 100) / 100 : (odoAgrees ? odoDiff : d);
  };

  const groupedRows = useMemo(() => {
    if (!isRange) return [];
    const map = new Map();
    data.forEach((row) => {
      const key = String(row.vehicle_id || row.vehicle_name || 'unknown');
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    });
    const out = [];
    map.forEach((rows, key) => {
      const asc = [...rows].sort((a, b) => new Date(a.date) - new Date(b.date));
      const first = asc[0];
      const last = asc[asc.length - 1];
      // first day that actually has a start / last day that has an end (days without data have none)
      const firstWithStart = asc.find(r => Number(r.start_odometer || 0) > 0) || first;
      const lastWithEnd = [...asc].reverse().find(r => Number(r.end_odometer || 0) > 0) || last;
      const firstLoc = asc.find(r => r.start_lat != null && r.start_lng != null) || first;
      const lastLoc = [...asc].reverse().find(r => r.end_lat != null && r.end_lng != null) || last;
      out.push({
        key,
        vehicle_name: first.vehicle_name,
        org_name: first.org_name,
        fromDate: first.date,
        toDate: last.date,
        days: asc.length,
        start_odometer: firstWithStart.start_odometer,
        end_odometer: lastWithEnd.end_odometer,
        distance: Math.round(asc.reduce((acc, r) => acc + (rowDistance(r) || 0), 0) * 100) / 100,
        point_count: asc.reduce((acc, r) => acc + (Number(r.point_count) || 0), 0),
        start_lat: firstLoc.start_lat, start_lng: firstLoc.start_lng,
        end_lat: lastLoc.end_lat, end_lng: lastLoc.end_lng,
        rows: [...asc].reverse(), // newest day first, like the single-day view
      });
    });
    const q = vehicleSearch.trim().toLowerCase();
    return out
      .filter(g => !q || String(g.vehicle_name || '').toLowerCase().includes(q))
      .sort((a, b) => String(a.vehicle_name || '').localeCompare(String(b.vehicle_name || '')));
  }, [data, isRange, vehicleSearch]);

  const resolveExportAddress = async (lat, lng) => {
    if (lat == null || lng == null) return '-';
    try {
      const addr = await getAddressFromCoordinates(lat, lng);
      return addr || `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
    } catch {
      return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
    }
  };

  const buildMapLink = (row) => {
    const lat = row.end_lat ?? row.start_lat;
    const lng = row.end_lng ?? row.start_lng;
    return lat != null && lng != null ? `https://www.google.com/maps?q=${lat},${lng}` : '-';
  };

  const getExportSummary = () => [
    { label: 'Vehicle Name', value: scopeSummary.nameLabel },
    { label: 'Total Distance', value: `${totalDistance.toFixed(2)} km (${data.length} record${data.length === 1 ? '' : 's'})` },
    { label: 'From Date', value: startDate },
    { label: 'To Date', value: endDate },
  ];

  const getExportData = async () => {
    return Promise.all(data.map(async (row, idx) => ({
      '#': idx + 1,
      'Date': formatLocalDate(row.date),
      'Vehicle Name': row.vehicle_name || selectedVehicle?.name || '-',
      'Start Odometer': row.start_odometer || 0,
      'End Odometer': row.end_odometer || 0,
      'Distance Travelled (km)': Number(rowDistance(row) || 0).toFixed(2),
      'Start Location': await resolveExportAddress(row.start_lat, row.start_lng),
      'End Location': await resolveExportAddress(row.end_lat, row.end_lng),
      'Link': buildMapLink(row),
    })));
  };

  const renderDataRow = (row, rowKey, idx, numLabel, indented) => {
    const bg = indented ? '#F1F5F9' : (idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC');
    return (
                    <tr
                      key={rowKey}
                      style={{ background: bg, transition: 'background 0.15s ease' }}
                      onMouseEnter={e => e.currentTarget.style.background = '#ECFDF5'}
                      onMouseLeave={e => e.currentTarget.style.background = bg}
                    >
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 600, color: '#475569' }}>
                        {numLabel}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 600, color: '#0F172A', whiteSpace: 'nowrap' }}>
                        {formatLocalDate(row.date)}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 600, color: '#1E293B', whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.25' }}>
                        {row.vehicle_name || selectedVehicle?.name || '-'}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontFamily: 'monospace', color: '#334155' }}>
                        {row.start_odometer || 0}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontFamily: 'monospace', color: '#334155' }}>
                        {row.end_odometer || 0}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 700, color: '#059669' }}>
                        {(() => {
                          const s = Number(row.start_odometer || 0);
                          const e = Number(row.end_odometer || 0);
                          const d = Number(row.distance_travelled || 0);
                          const odoDiff = (e >= s && (s > 0 || e > 0)) ? Math.round((e - s) * 100) / 100 : null;
                          // If the device odometer is stuck/frozen (start == end) but the GPS distance is
                          // clearly larger, trust the GPS distance (same value as History / mobile app).
                          const odoAgrees = odoDiff !== null && (d <= 0 || Math.abs(odoDiff - d) <= Math.max(5, d * 0.1));
                          // Always prefer the GPS distance (same number as History, header total and exports);
                          // device odometers are whole-km so their difference can be off by a few km.
                          const calc = d > 0 ? Math.round(d * 100) / 100 : (odoAgrees ? odoDiff : d);
                          return `${calc} km`;
                        })()}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'left', color: '#475569', fontSize: '11px', maxWidth: '180px' }}>
                        <AddressCell lat={row.start_lat} lng={row.start_lng} />
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'left', color: '#475569', fontSize: '11px', maxWidth: '180px' }}>
                        <AddressCell lat={row.end_lat} lng={row.end_lng} />
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center' }}>
                        {(row.end_lat != null && row.end_lng != null) || (row.start_lat != null && row.start_lng != null) ? (
                          <a
                            href={`https://www.google.com/maps?q=${row.end_lat ?? row.start_lat},${row.end_lng ?? row.start_lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: '#2563EB', fontWeight: 700, fontSize: '11px', textDecoration: 'none' }}
                          >
                            Link
                          </a>
                        ) : '-'}
                      </td>
                    </tr>
    );
  };

  return (
    <div className="report-page-shell" style={{
      display: 'flex',
      flex: 1,
      height: '100%',
      minHeight: 0,
      overflow: 'hidden',
      background: '#F8FAFC',
      fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    }}>

      {/* ═══════════ LEFT: GROUP ACCORDION VEHICLE SIDEBAR ═══════════ */}
      <ReportGroupVehicleSidebar
        vehicles={vehicles}
        selectedVehicleId={selectedVehicleId}
        selectedGroupId={selectedGroup}
        showAllOption={true}
        onSelectVehicle={(id, meta) => {
          const next = parseSidebarVehicleSelection(id, meta);
          setSelectedVehicleId(next.vehicleId);
          setSelectedGroup(next.groupName);
          setSelectedGroupObj(next.groupObj);
          handleGenerate(startDate, endDate, next.vehicleId, next.groupName, next.groupObj);
        }}
        width="175px"
      />

      {/* ═══════════ RIGHT: EXCEL WORKSPACE ═══════════ */}
      <div className="report-workspace" style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#FFFFFF',
        padding: '10px 14px',
        overflow: 'hidden',
        gap: '6px'
      }}>

        {/* ── 1. Top Controls Bar: Date Pickers + Generate + Exports ── */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
          paddingBottom: '4px',
          borderBottom: '1px solid #E2E8F0',
          flexShrink: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {/* Start Date */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', border: '1px solid #CBD5E1', padding: '3px 8px', borderRadius: '5px', background: '#F8FAFC' }}>
              <Calendar size={13} color="#64748B" />
              <input
                type="date"
                value={startDate}
                onChange={e => { setStartDate(e.target.value); setActivePreset(''); }}
                style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: '11.5px', color: '#0F172A', cursor: 'pointer', fontWeight: 500 }}
              />
            </div>

            <span style={{ fontSize: '12px', color: '#94A3B8', fontWeight: 600 }}>→</span>

            {/* End Date */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', border: '1px solid #CBD5E1', padding: '3px 8px', borderRadius: '5px', background: '#F8FAFC' }}>
              <Calendar size={13} color="#64748B" />
              <input
                type="date"
                value={endDate}
                onChange={e => { setEndDate(e.target.value); setActivePreset(''); }}
                style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: '11.5px', color: '#0F172A', cursor: 'pointer', fontWeight: 500 }}
              />
            </div>

            {/* Generate Button */}
            <button
              onClick={() => handleGenerate(startDate, endDate, selectedVehicleId, selectedGroup, selectedGroupObj)}
              disabled={loading}
              style={{
                background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                color: '#FFFFFF',
                border: 'none',
                padding: '5px 16px',
                borderRadius: '999px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: loading ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 6px rgba(5,150,105,0.25)',
                transition: 'all 0.15s ease'
              }}
            >
              {loading ? <Loader2 size={12} className="animate-spin" /> : <Play size={10} fill="#FFFFFF" color="#FFFFFF" />}
              <span>Generate</span>
            </button>
          </div>

          {/* Export Icons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              onClick={async () => exportToExcel(await getExportData(), 'daily_distance_report')}
              disabled={data.length === 0}
              title="Download Excel Report"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: '#F0FDF4',
                border: '1px solid #DCFCE7',
                padding: '4px 10px',
                borderRadius: '6px',
                cursor: data.length ? 'pointer' : 'not-allowed',
                opacity: data.length ? 1 : 0.5
              }}
            >
              <FileSpreadsheet size={13} color="#16A34A" />
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#15803D' }}>Excel</span>
            </button>

            <button
              onClick={async () => exportToPDF(columns, await getExportData(), 'Daily Distance Report', 'daily_distance_report', getExportSummary())}
              disabled={data.length === 0}
              title="Download PDF Report"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: '#FEF2F2',
                border: '1px solid #FEE2E2',
                padding: '4px 10px',
                borderRadius: '6px',
                cursor: data.length ? 'pointer' : 'not-allowed',
                opacity: data.length ? 1 : 0.5
              }}
            >
              <FileText size={13} color="#DC2626" />
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#B91C1C' }}>PDF</span>
            </button>

            <button
              onClick={async () => exportToCSV(await getExportData(), 'daily_distance_report')}
              disabled={data.length === 0}
              title="Download CSV"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: '#F0FDF4',
                border: '1px solid #BBF7D0',
                padding: '4px 10px',
                borderRadius: '6px',
                cursor: data.length ? 'pointer' : 'not-allowed',
                opacity: data.length ? 1 : 0.5
              }}
            >
              <Download size={13} color="#059669" />
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#047857' }}>CSV</span>
            </button>
          </div>
        </div>

        {/* ── 2. Segmented Quick Date Pill Bar + Vehicle Search ── */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
          width: '100%',
          flexShrink: 0
        }}>
          <div style={{ position: 'relative', width: '260px' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 12px',
              borderRadius: '999px',
              border: '1.5px solid #064E3B',
              background: '#FFFFFF',
              boxShadow: showVehicleDropdown ? '0 0 0 3px rgba(6, 78, 59, 0.12)' : '0 1px 2px rgba(15, 23, 42, 0.05)',
              transition: 'box-shadow 0.15s ease'
            }}>
              <Search size={14} color="#064E3B" style={{ flexShrink: 0 }} />
              <input
                type="text"
                value={vehicleSearch}
                onFocus={() => setShowVehicleDropdown(true)}
                onBlur={() => setTimeout(() => setShowVehicleDropdown(false), 150)}
                onChange={(e) => {
                  setVehicleSearch(e.target.value);
                  setShowVehicleDropdown(true);
                }}
                placeholder="Search vehicle..."
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  color: '#0F172A',
                  width: '100%',
                }}
              />
              {vehicleSearch ? (
                <button
                  type="button"
                  onClick={() => setVehicleSearch('')}
                  style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', color: '#64748B' }}
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              ) : (
                <ChevronDown size={14} color="#64748B" style={{ flexShrink: 0, pointerEvents: 'none' }} />
              )}
            </div>
            {showVehicleDropdown && (
              <div style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: 0,
                width: '100%',
                maxHeight: '220px',
                overflowY: 'auto',
                background: '#FFFFFF',
                border: '1px solid #CBD5E1',
                borderRadius: '10px',
                boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                zIndex: 50,
                padding: '4px',
              }}>
                {Array.from(new Set((vehicles || []).map(v => v.name).filter(Boolean)))
                  .filter(name => !vehicleSearch.trim() || name.toLowerCase().includes(vehicleSearch.trim().toLowerCase()))
                  .map(name => (
                    <div
                      key={name}
                      onMouseDown={() => {
                        setVehicleSearch(name);
                        setShowVehicleDropdown(false);
                      }}
                      style={{
                        padding: '7px 10px',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: '#0F172A',
                        cursor: 'pointer',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#ECFDF5'; e.currentTarget.style.color = '#064E3B'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#0F172A'; }}
                    >
                      {name}
                    </div>
                  ))}
              </div>
            )}
          </div>
          <div style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: '6px',
            padding: '2px',
            background: 'transparent',
            borderRadius: '999px',
            width: 'fit-content',
            margin: '0 auto',
            flexShrink: 0
          }}>
          {[
            { id: 'today', label: 'Today' },
            { id: 'yesterday', label: 'Yesterday' },
            { id: 'this_week', label: 'This Week' },
            { id: 'last_week', label: 'Last Week' },
            { id: 'this_month', label: 'This Month' },
            { id: 'last_month', label: 'Last Month' }
          ].map(p => {
            const isActive = activePreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setQuickRange(p.id)}
                style={{
                  background: isActive ? '#064E3B' : '#E6F4EA',
                  border: 'none',
                  color: isActive ? '#FFFFFF' : '#334155',
                  fontSize: '11px',
                  fontWeight: isActive ? 800 : 600,
                  cursor: 'pointer',
                  padding: '5px 14px',
                  borderRadius: '999px',
                  boxShadow: isActive ? '0 2px 5px rgba(6,78,59,0.3)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              >
                {p.label}
              </button>
            );
          })}
          </div>
        </div>

        {/* ── 3. Executive Metadata Banner (Excel Sheet Format) ── */}
        <div style={{
          border: '1px solid #D1FAE5',
          background: '#F7FDF9',
          borderRadius: '8px',
          overflow: 'hidden',
          flexShrink: 0
        }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '11px', lineHeight: '1.25' }}>
            <tbody>
              {/* Row 1 */}
              <tr style={{ borderBottom: '1px solid #E2E8F0' }}>
                <td style={{ width: '14%', padding: '6px 10px', fontWeight: 800, color: '#064E3B', background: '#ECFDF5', borderRight: '1px solid #E2E8F0', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  Vehicle Name :
                </td>
                <td style={{ width: '36%', padding: '6px 10px', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #E2E8F0' }}>
                  {scopeSummary.nameLabel}
                </td>
                <td style={{ width: '14%', padding: '6px 10px', fontWeight: 800, color: '#064E3B', background: '#ECFDF5', borderRight: '1px solid #E2E8F0', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  Total Distance :
                </td>
                <td style={{ width: '36%', padding: '6px 10px', fontWeight: 800, color: '#059669' }}>
                  {totalDistance.toFixed(2)} km ({data.length} record{data.length === 1 ? '' : 's'})
                </td>
              </tr>
              {/* Row 2 */}
              <tr>
                <td style={{ padding: '6px 10px', fontWeight: 800, color: '#064E3B', background: '#ECFDF5', borderRight: '1px solid #E2E8F0', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  From Date :
                </td>
                <td style={{ padding: '6px 10px', color: '#0F172A', borderRight: '1px solid #E2E8F0', fontWeight: 600 }}>
                  {startDate}
                </td>
                <td style={{ padding: '6px 10px', fontWeight: 800, color: '#064E3B', background: '#ECFDF5', borderRight: '1px solid #E2E8F0', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  To Date :
                </td>
                <td style={{ padding: '6px 10px', color: '#0F172A', fontWeight: 600 }}>
                  {endDate}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* ── 4. Excel Format Data Table ── */}
        <div className="report-table-wrap" style={{
          flex: 1,
          minHeight: 0,
          border: '1px solid #CBD5E1',
          overflowY: 'auto',
          overflowX: 'hidden',
          background: '#FFFFFF'
        }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
              <tr style={{ background: '#064E3B', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', width: '45px', textAlign: 'center' }}>#</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Date</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Vehicle Name</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Start Odometer</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>End Odometer</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Distance Travelled (km)</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Start Location</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>End Location</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Link</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} style={{ padding: '40px', textAlign: 'center', border: '1px solid #CBD5E1' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: '#059669', fontSize: '12px', fontWeight: 600 }}>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Loading daily distance records...</span>
                    </div>
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: '40px 20px', textAlign: 'center', border: '1px solid #CBD5E1', background: '#FFFFFF' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                      <div style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '50%',
                        background: '#D1FAE5',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: '4px'
                      }}>
                        <Calendar size={22} color="#059669" />
                      </div>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#064E3B' }}>
                        No daily distance records found for the selected period.
                      </span>
                      <span style={{ fontSize: '11px', color: '#64748B' }}>
                        Try picking another date range or selecting another vehicle from the left menu.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                isRange ? groupedRows.map((g, gi) => {
                  const open = expandedKeys.has(g.key);
                  const gbg = '#ECFDF5';
                  const cell = { padding: '5px 8px', border: '1px solid #CBD5E1', textAlign: 'center' };
                  return (
                    <React.Fragment key={g.key}>
                      <tr
                        style={{ background: gbg, fontWeight: 700, cursor: 'pointer' }}
                        onClick={() => toggleExpanded(g.key)}
                        title={open ? 'Click to hide the days' : 'Click to show each day'}
                        onMouseEnter={e => e.currentTarget.style.background = '#D1FAE5'}
                        onMouseLeave={e => e.currentTarget.style.background = gbg}
                      >
                        <td style={{ ...cell, fontWeight: 600, color: '#475569' }}>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); toggleExpanded(g.key); }}
                            title={open ? 'Hide days' : 'Show each day'}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', color: '#064E3B', padding: '0 4px', fontWeight: 800 }}
                          >
                            {open ? '▼' : '▶'}
                          </button>
                          {gi + 1}
                        </td>
                        <td style={{ ...cell, color: '#0F172A', whiteSpace: 'nowrap' }}>
                          {formatLocalDate(g.fromDate)} → {formatLocalDate(g.toDate)}
                          <div style={{ fontSize: '10px', fontWeight: 600, color: '#64748B' }}>{g.days} day{g.days === 1 ? '' : 's'}</div>
                        </td>
                        <td style={{ ...cell, color: '#1E293B', whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.25' }}>{g.vehicle_name || selectedVehicle?.name || '-'}</td>
                        <td style={{ ...cell, fontFamily: 'monospace', color: '#334155' }}>{g.start_odometer || 0}</td>
                        <td style={{ ...cell, fontFamily: 'monospace', color: '#334155' }}>{g.end_odometer || 0}</td>
                        <td style={{ ...cell, fontWeight: 800, color: '#059669' }}>{g.distance} km</td>
                        <td style={{ ...cell, textAlign: 'left', color: '#475569', fontSize: '11px', maxWidth: '180px' }}><AddressCell lat={g.start_lat} lng={g.start_lng} /></td>
                        <td style={{ ...cell, textAlign: 'left', color: '#475569', fontSize: '11px', maxWidth: '180px' }}><AddressCell lat={g.end_lat} lng={g.end_lng} /></td>
                        <td style={cell}>
                          {(g.end_lat != null && g.end_lng != null) ? (
                            <a href={`https://www.google.com/maps?q=${g.end_lat},${g.end_lng}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: '#2563EB', fontWeight: 700, fontSize: '11px', textDecoration: 'none' }}>Link</a>
                          ) : '-'}
                        </td>
                      </tr>
                      {open && g.rows.map((row, ri) => renderDataRow(row, `${g.key}-${ri}`, ri, `${gi + 1}.${ri + 1}`, true))}
                    </React.Fragment>
                  );
                }) : data.map((row, idx) => renderDataRow(row, idx, idx, idx + 1, false))
              )}
            </tbody>
          </table>
        </div>

      </div>
    </div>
  );
};

export default DailyDistanceReportPage;
