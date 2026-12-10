import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { initialReportRange, initialPreset, useReportRangePersist } from '../../utils/reportDateRange';
import CustomDatePicker from '../../components/ui/CustomDatePicker';
import { formatLocalTime, formatLocalDate } from '../../utils/dateUtils';
import { getAddressFromCoordinates } from '../../utils/geocodeUtils';
import { Search, Loader2, Calendar, FileSpreadsheet, FileText, Download, Play, Gauge, ExternalLink } from 'lucide-react';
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

const formatDuration = (seconds) => {
  if (!seconds || isNaN(seconds)) return '00:00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

const OverspeedingReportPage = () => {
  const todayStr = getTodayDateStr();
  const [vehicles, setVehicles] = useState([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [searchVehicle, setSearchVehicle] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('All');
  const [selectedGroupObj, setSelectedGroupObj] = useState(null);

  const [startDate, setStartDate] = useState(() => initialReportRange('today').start);
  const [endDate, setEndDate] = useState(() => initialReportRange('today').end);
  useReportRangePersist(startDate, endDate);
  const [speedLimit, setSpeedLimit] = useState('60');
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
  const handleGenerate = useCallback(async (sDate, eDate, vId, sLimit, gName, gObj) => {
    const curStart = sDate || startDate;
    const curEnd = eDate || endDate;
    const curVId = vId !== undefined ? vId : selectedVehicleId;
    const curGroup = gName !== undefined ? gName : selectedGroup;
    const curGroupObj = gObj !== undefined ? gObj : selectedGroupObj;
    const rawLimit = sLimit !== undefined ? sLimit : speedLimit;
    const curLimit = Number(rawLimit) > 0 ? Number(rawLimit) : 60;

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
      params.append('speedLimit', curLimit);
      appendReportScopeParams(params, {
        vehicleId: curVId,
        groupName: curGroup,
        groupObj: curGroupObj,
        vehicles
      });

      const res = await axiosInstance.get(`/api/reports/overspeeding?${params.toString()}`);
      if (res.data?.success) {
        const rawList = res.data.data || [];
        // Show the rows immediately; resolve addresses in the background (never block the report on geocoding)
        const baseRows = rawList.map(row => ({ ...row, address: row.address || '-' }));
        setData(baseRows);
        baseRows.forEach((row, idx) => {
          if (row.address !== '-' || !row.lat || !row.lng) return;
          Promise.resolve(getAddressFromCoordinates(row.lat, row.lng)).then(addr => {
            if (!addr) return;
            setData(prev => (prev && prev[idx] && prev[idx].start_time === row.start_time && prev[idx].vehicle_id === row.vehicle_id)
              ? prev.map((r, i) => (i === idx ? { ...r, address: addr } : r)) : prev);
          }).catch(() => {});
        });
      } else {
        setData([]);
      }
    } catch (err) {
      console.error('Failed to load overspeeding report:', err);
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, selectedVehicleId, selectedGroup, selectedGroupObj, vehicles, speedLimit]);

  // Initial fetch on vehicle load
  useEffect(() => {
    if (selectedVehicleId) {
      handleGenerate(startDate, endDate, selectedVehicleId, speedLimit);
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
    handleGenerate(sDate, eDate, selectedVehicleId, speedLimit, selectedGroup, selectedGroupObj);
  };

  const scopeSummary = useMemo(() => getReportScopeSummary({
    vehicleId: selectedVehicleId,
    groupName: selectedGroup,
    groupObj: selectedGroupObj,
    selectedVehicle,
    vehicles
  }), [selectedVehicleId, selectedGroup, selectedGroupObj, selectedVehicle, vehicles]);

  const columns = ['#', 'Vehicle Name', 'Date & Time', 'Speed (km/h)', 'Speed Limit (km/h)', 'OverSpeed Duration', 'Location', 'G-Map', 'Distance Covered (km)', 'Driver Name', 'Driver Phone'];

  const getExportData = () => {
    return data.map((row, idx) => ({
      '#': idx + 1,
      'Vehicle Name': row.vehicle_name || selectedVehicle?.name || '-',
      'Date & Time': formatLocalTime(row.start_time || row.date),
      'Speed (km/h)': row.max_speed || 0,
      'Speed Limit (km/h)': speedLimit,
      'OverSpeed Duration': formatDuration(row.duration_seconds || 0),
      'Location': row.address || '-',
      'G-Map': (row.lat && row.lng) ? `https://www.google.com/maps?q=${row.lat},${row.lng}` : '-',
      'Distance Covered (km)': (row.distance || 0).toFixed(2),
      'Driver Name': row.driver_name || '-',
      'Driver Phone': row.driver_phone || '-'
    }));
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
          handleGenerate(startDate, endDate, next.vehicleId, speedLimit, next.groupName, next.groupObj);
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

        {/* ── 1. Top Controls Bar: Dates + Speed Limit + Generate + Exports ── */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
          paddingBottom: '4px',
          borderBottom: '1px solid #E2E8F0'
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

            {/* Speed Limit Input */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', border: '1px solid #CBD5E1', padding: '3px 8px', borderRadius: '5px', background: '#F8FAFC' }}>
              <Gauge size={13} color="#EF4444" />
              <span style={{ fontSize: '11px', fontWeight: 600, color: '#475569' }}>Limit:</span>
              <input
                type="number"
                min="20"
                max="200"
                value={speedLimit}
                onChange={e => {
                  const val = e.target.value.replace(/^0+(?=\d)/, '');
                  setSpeedLimit(val === '' ? '' : val);
                }}
                onBlur={() => {
                  if (speedLimit === '' || Number(speedLimit) <= 0) {
                    setSpeedLimit('60');
                  }
                }}
                style={{ width: '45px', border: 'none', outline: 'none', background: 'transparent', fontSize: '11.5px', color: '#0F172A', fontWeight: 700 }}
              />
              <span style={{ fontSize: '11px', color: '#64748B' }}>km/h</span>
            </div>

            {/* Generate Button */}
            <button
              onClick={() => handleGenerate(startDate, endDate, selectedVehicleId, speedLimit, selectedGroup, selectedGroupObj)}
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
              onClick={() => exportToExcel(getExportData(), 'overspeeding_report')}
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
              onClick={() => exportToPDF(columns, getExportData(), 'Overspeeding Report', 'overspeeding_report')}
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
              onClick={() => exportToCSV(getExportData(), 'overspeeding_report')}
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

        {/* ── 2. Segmented Quick Date Pill Bar ── */}
        <div style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '6px',
          padding: '2px',
          background: 'transparent',
          borderRadius: '999px',
          width: 'fit-content',
          margin: '0 auto'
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

        {/* ── 3. Executive Metadata Banner (Excel Sheet Format) ── */}
        <div className="report-meta-banner" style={{
          border: '1px solid #CBD5E1',
          background: '#FFFFFF',
          overflow: 'hidden'
        }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '11px', lineHeight: '1.25' }}>
            <tbody>
              {/* Row 1 */}
              <tr style={{ borderBottom: '1px solid #CBD5E1' }}>
                <td style={{ width: '14%', padding: '5px 8px', fontWeight: 800, color: '#F8FAFC', background: '#1E293B', borderRight: '1px solid #334155', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  Vehicle Group
                </td>
                <td style={{ width: '36%', padding: '5px 8px', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #CBD5E1' }}>
                  {scopeSummary.groupLabel}
                </td>
                <td style={{ width: '14%', padding: '5px 8px', fontWeight: 800, color: '#F8FAFC', background: '#1E293B', borderRight: '1px solid #334155', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  Vehicle Name
                </td>
                <td style={{ width: '36%', padding: '5px 8px', fontWeight: 700, color: '#0F172A' }}>
                  {scopeSummary.nameLabel}
                </td>
              </tr>
              {/* Row 2 */}
              <tr style={{ borderBottom: '1px solid #CBD5E1' }}>
                <td style={{ padding: '5px 8px', fontWeight: 800, color: '#F8FAFC', background: '#1E293B', borderRight: '1px solid #334155', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  Vehicle Id
                </td>
                <td style={{ padding: '5px 8px', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #CBD5E1', fontFamily: 'monospace' }}>
                  {scopeSummary.idLabel}
                </td>
                <td style={{ padding: '5px 8px', fontWeight: 800, color: '#F8FAFC', background: '#1E293B', borderRight: '1px solid #334155', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  Total Overspeed Events
                </td>
                <td style={{ padding: '5px 8px', fontWeight: 800, color: data.length > 0 ? '#DC2626' : '#059669' }}>
                  {data.length} violations (Limit: {speedLimit} km/h)
                </td>
              </tr>
              {/* Row 3 */}
              <tr>
                <td style={{ padding: '5px 8px', fontWeight: 800, color: '#F8FAFC', background: '#1E293B', borderRight: '1px solid #334155', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  From Date
                </td>
                <td style={{ padding: '5px 8px', color: '#0F172A', borderRight: '1px solid #CBD5E1', fontWeight: 600 }}>
                  {startDate}
                </td>
                <td style={{ padding: '5px 8px', fontWeight: 800, color: '#F8FAFC', background: '#1E293B', borderRight: '1px solid #334155', textTransform: 'uppercase', fontSize: '10.5px', letterSpacing: '0.03em' }}>
                  To Date
                </td>
                <td style={{ padding: '5px 8px', color: '#0F172A', fontWeight: 600 }}>
                  {endDate}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* ── 4. Excel Format Data Table ── */}
        <div className="report-table-wrap" style={{
          flex: 1,
          border: '1px solid #CBD5E1',
          overflowY: 'auto',
          overflowX: 'hidden',
          background: '#FFFFFF'
        }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
              <tr style={{ background: '#064E3B', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', width: '32px', textAlign: 'center' }}>#</th>
                {scopeSummary.isMulti && (
                  <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Vehicle Name</th>
                )}
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Date & Time</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>OverSpeed (km/h)</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Duration</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Location</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Distance (km)</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center', width: '48px' }}>G-Map</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Driver Name</th>
                <th style={{ background: '#064E3B', color: '#FFFFFF', fontWeight: 800, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', padding: '8px 8px', border: '1px solid rgba(255,255,255,0.15)', textAlign: 'center' }}>Driver Mobile</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={scopeSummary.isMulti ? 10 : 9} style={{ padding: '40px', textAlign: 'center', border: '1px solid #CBD5E1' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: '#059669', fontSize: '12px', fontWeight: 600 }}>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Loading overspeeding records...</span>
                    </div>
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={scopeSummary.isMulti ? 10 : 9} style={{ padding: '30px', textAlign: 'center', color: '#64748B', border: '1px solid #CBD5E1', fontSize: '12px' }}>
                    No overspeeding events recorded for the selected criteria.
                  </td>
                </tr>
              ) : (
                data.map((row, idx) => {
                  const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
                  const gMapUrl = row.lat && row.lng ? `https://www.google.com/maps?q=${row.lat},${row.lng}` : null;
                  return (
                    <tr
                      key={idx}
                      style={{ background: bg, transition: 'background 0.15s ease' }}
                      onMouseEnter={e => e.currentTarget.style.background = '#ECFDF5'}
                      onMouseLeave={e => e.currentTarget.style.background = bg}
                    >
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 600, color: '#475569' }}>
                        {idx + 1}
                      </td>
                      {scopeSummary.isMulti && (
                        <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 700, color: '#1E293B', whiteSpace: 'nowrap' }}>
                          {row.vehicle_name || row.plate || '-'}
                        </td>
                      )}
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 600, color: '#0F172A', whiteSpace: 'nowrap' }}>
                        {formatLocalTime(row.start_time || row.date)}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 800, color: '#DC2626' }}>
                        {row.max_speed || 0}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', color: '#475569' }}>
                        {formatDuration(row.duration_seconds || 0)}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'left', color: '#1E293B', whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.25' }}>
                        {row.address || '-'}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 600, color: '#059669' }}>
                        {(row.distance || 0).toFixed(2)}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center' }}>
                        {gMapUrl ? (
                          <a
                            href={gMapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: '#2563EB', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                          >
                            <span>Link</span>
                            <ExternalLink size={10} />
                          </a>
                        ) : '-'}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', color: '#1E293B' }}>
                        {row.driver_name || '-'}
                      </td>
                      <td style={{ padding: '4px 8px', border: '1px solid #CBD5E1', textAlign: 'center', color: '#475569' }}>
                        {row.driver_phone || '-'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

      </div>
    </div>
  );
};

export default OverspeedingReportPage;
