import React, { useState, useEffect } from 'react';
import { initialReportRange, initialPreset, useReportRangePersist } from '../../utils/reportDateRange';
import { Loader2, Zap, FileSpreadsheet, FileText, Download, ExternalLink } from 'lucide-react';
import axiosInstance from '../../api/axios';
import * as vehicleApi from '../../api/vehicleApi';
import ReportGroupVehicleSidebar from '../../components/reports/ReportGroupVehicleSidebar';
import { exportToExcel, exportToPDF, exportToCSV } from '../../utils/exportUtils';
import { getAddressFromCoordinates } from '../../utils/geocodeUtils';
import {
  parseSidebarVehicleSelection,
  appendReportScopeParams,
  getReportScopeSummary
} from '../../utils/reportScopeUtils';

const formatDuration = (ms) => {
  if (ms === null || ms === undefined || ms <= 0) return '';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
};

const formatDateTime12 = (dateInput) => {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '-';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds} ${day}-${month}-${year}`;
};

const formatHeaderTime12 = (dateStr, timeStr) => {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length < 3) return '-';
  const [year, month, day] = parts;
  let timePart = '12:00 AM';
  if (timeStr) {
    const [h, m] = timeStr.split(':');
    let hours = parseInt(h, 10);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    const strHours = String(hours ? hours : 12).padStart(2, '0');
    timePart = `${strHours}:${m} ${ampm}`;
  }
  return `${timePart} ${day}-${month}-${year}`;
};

const getTodayDateStr = () => new Date().toISOString().split('T')[0];

const IgnitionReportPage = () => {
  const [loading, setLoading] = useState(false);
  const [vehicles, setVehicles] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState('All');
  const [selectedGroupObj, setSelectedGroupObj] = useState(null);
  const [reportData, setReportData] = useState(null);
  const [addresses, setAddresses] = useState({});

  const [filters, setFilters] = useState({
    vehicleId: '',
    startDate: initialReportRange('today').start,
    startTime: '00:00',
    endDate: initialReportRange('today').end,
    endTime: '23:59'
  });
  useReportRangePersist(filters.startDate, filters.endDate);

  // Fetch Vehicles on mount safely
  useEffect(() => {
    vehicleApi.getVehicles({ t: Date.now() })
      .then(res => {
        let vList = [];
        if (Array.isArray(res)) vList = res;
        else if (res && res.success && Array.isArray(res.data)) vList = res.data;
        else if (res && Array.isArray(res.data)) vList = res.data;

        if (vList.length > 0) {
          setVehicles(vList);
          const initialVId = vList[0].id;
          setFilters(prev => {
            const next = {
              ...prev,
              vehicleId: prev.vehicleId || initialVId
            };
            fetchReport(next);
            return next;
          });
        }
      })
      .catch(console.error);
  }, []);

  const fetchReport = async (customFilters = null, overrideGroup = null, overrideGroupObj = null) => {
    const activeFilters = customFilters || filters;
    const activeGroup = overrideGroup !== null ? overrideGroup : selectedGroup;
    const activeGroupObj = overrideGroup !== null ? overrideGroupObj : selectedGroupObj;
    if (!activeFilters.vehicleId || !activeFilters.startDate || !activeFilters.endDate) {
      alert("Please select a vehicle.");
      return;
    }
    setLoading(true);
    try {
      const startIso = `${activeFilters.startDate}T${activeFilters.startTime || '00:00'}:00`;
      const endIso = `${activeFilters.endDate}T${activeFilters.endTime || '23:59'}:59`;

      const params = new URLSearchParams();
      params.append('startDate', startIso);
      params.append('endDate', endIso);
      const isAll = activeFilters.vehicleId === 'ALL' || activeFilters.vehicleId === 'All';
      if (isAll) {
        appendReportScopeParams(params, {
          vehicleId: 'ALL',
          groupName: activeGroup,
          groupObj: activeGroupObj,
          vehicles
        });
      }

      const targetId = isAll ? 'ALL' : activeFilters.vehicleId;
      const res = await axiosInstance.get(`/api/vehicles/${targetId}/ignition-report?${params.toString()}`);
      if (res.data.success) {
        const data = res.data.data;
        if (data && data.events && data.events.length > 0 && data.events[0].status === 'OFF') {
          data.events = data.events.slice(1);
        }
        setReportData(data);

        if (data.events && data.events.length > 0) {
          const uniqueCoords = Array.from(
            new Set(data.events.filter(e => e.lat && e.lng).map(e => `${e.lat},${e.lng}`))
          );

          const newAddresses = {};
          await Promise.all(
            uniqueCoords.map(async (coordKey) => {
              const [lat, lng] = coordKey.split(',');
              const addr = await getAddressFromCoordinates(parseFloat(lat), parseFloat(lng));
              newAddresses[coordKey] = addr;
            })
          );

          setAddresses(prev => ({ ...prev, ...newAddresses }));
        }
      }
    } catch (err) {
      console.error('Report fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickPreset = (preset) => {
    const now = new Date();
    let sDate = new Date();
    let eDate = new Date();

    if (preset === 'today') {
      sDate = now;
      eDate = now;
    } else if (preset === 'yesterday') {
      sDate.setDate(now.getDate() - 1);
      eDate.setDate(now.getDate() - 1);
    } else if (preset === 'thisWeek') {
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1);
      sDate = new Date(now.setDate(diff));
      eDate = new Date();
    } else if (preset === 'lastWeek') {
      const day = now.getDay();
      const diff = now.getDate() - day - 6;
      sDate = new Date(now.setDate(diff));
      eDate = new Date(sDate);
      eDate.setDate(sDate.getDate() + 6);
    } else if (preset === 'thisMonth') {
      sDate = new Date(now.getFullYear(), now.getMonth(), 1);
      eDate = new Date();
    } else if (preset === 'lastMonth') {
      sDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      eDate = new Date(now.getFullYear(), now.getMonth(), 0);
    }

    const sStr = sDate.toISOString().split('T')[0];
    const eStr = eDate.toISOString().split('T')[0];

    const updatedFilters = {
      ...filters,
      startDate: sStr,
      startTime: '00:00',
      endDate: eStr,
      endTime: '23:59'
    };
    setFilters(updatedFilters);
    fetchReport(updatedFilters);
  };

  const prepareRowRenderSpecs = (rawEvents) => {
    if (!rawEvents || !rawEvents.length) return [];
    const events = (rawEvents.length > 0 && rawEvents[0].status === 'OFF') ? rawEvents.slice(1) : rawEvents;
    const sessions = [];
    let i = 0;
    while (i < events.length) {
      const ev = events[i];
      if (ev.status === 'ON' && i + 1 < events.length && events[i + 1].status === 'OFF' && (!ev.vehicleId || !events[i + 1].vehicleId || ev.vehicleId === events[i + 1].vehicleId)) {
        const nextEv = events[i + 1];
        const durationText = formatDuration(nextEv.durationMs);

        sessions.push([
          {
            ev: ev,
            renderDurationCell: true,
            durationRowSpan: 2,
            durationText: durationText,
            isOngoing: false
          },
          {
            ev: nextEv,
            renderDurationCell: false,
            durationRowSpan: 0,
            durationText: '',
            isOngoing: false
          }
        ]);

        i += 2;
      } else {
        const isOngoingOn = ev.status === 'ON' && (ev.isOngoing || (!ev.vehicleId && i === events.length - 1));
        sessions.push([
          {
            ev: ev,
            renderDurationCell: true,
            durationRowSpan: 1,
            durationText: ev.durationMs ? formatDuration(ev.durationMs) : '',
            isOngoing: isOngoingOn
          }
        ]);
        i += 1;
      }
    }

    // Order newest/present sessions first, then earlier dates
    return sessions.reverse().flat();
  };

  const selectedVehicleObj = vehicles.find(v => v.id === filters.vehicleId);
  const scopeSummary = getReportScopeSummary({
    vehicleId: filters.vehicleId,
    groupName: selectedGroup,
    groupObj: selectedGroupObj,
    selectedVehicle: selectedVehicleObj,
    vehicles
  });

  const getExportData = () => {
    if (!reportData || !reportData.events) return [];
    const rowSpecs = prepareRowRenderSpecs(reportData.events);
    return rowSpecs.map(spec => {
      const ev = spec.ev;
      const coordKey = `${ev.lat},${ev.lng}`;
      const addr = addresses[coordKey] || (ev.lat && ev.lng ? `${ev.lat?.toFixed(5)}, ${ev.lng?.toFixed(5)}` : '-');
      const durValue = spec.renderDurationCell
        ? (spec.isOngoing ? (spec.durationText ? `${spec.durationText} (Still Running)` : 'Still Running') : spec.durationText)
        : (ev.durationMs ? formatDuration(ev.durationMs) : '');
      return {
        ...(scopeSummary.isMulti ? { 'Vehicle Name': ev.vehicleName || ev.vehiclePlate || '-' } : {}),
        'Date & Time': formatDateTime12(ev.time),
        'Engine Status': spec.isOngoing ? 'ON (Still Running)' : ev.status,
        'Duration': durValue,
        'Address': addr,
        'G-Map': (ev.lat && ev.lng) ? `https://www.google.com/maps?q=${ev.lat},${ev.lng}` : '-',
        'Latitude': ev.lat || '',
        'Longitude': ev.lng || ''
      };
    });
  };

  return (
    <div className="report-page-shell" style={{
      display: 'flex',
      flexDirection: 'row',
      width: '100%',
      height: '100%',
      minHeight: 0,
      overflow: 'hidden',
      background: '#F8FAFC',
      fontFamily: "'Inter', sans-serif",
      color: '#0F172A'
    }}>
      {/* ═══════════ LEFT: GROUP ACCORDION VEHICLE SIDEBAR ═══════════ */}
      <ReportGroupVehicleSidebar
        vehicles={vehicles}
        selectedVehicleId={filters.vehicleId}
        selectedGroupId={selectedGroup}
        showAllOption={true}
        onSelectVehicle={(id, meta) => {
          const next = parseSidebarVehicleSelection(id, meta);
          setSelectedGroup(next.groupName);
          setSelectedGroupObj(next.groupObj);
          const newF = { ...filters, vehicleId: next.vehicleId };
          setFilters(newF);
          fetchReport(newF, next.groupName, next.groupObj);
        }}
        width="175px"
      />

      {/* ═══════════ RIGHT: REPORT WORKSPACE ═══════════ */}
      <div className="report-workspace" style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#FFFFFF',
        padding: '10px 14px',
        overflow: 'hidden',
        height: '100%',
        minHeight: 0,
        gap: '10px',
        boxSizing: 'border-box'
      }}>
        {/* Filters Control Bar */}
        <div style={{ background: '#FFFFFF', padding: '10px 14px', border: '1px solid #CBD5E1', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '8px', flexShrink: 0 }}>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Start Date & Time */}
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              <input type="date" value={filters.startDate} onChange={e => setFilters({ ...filters, startDate: e.target.value })} style={{ padding: '6px 9px', borderRadius: '4px', border: '1px solid #CBD5E1', outline: 'none', fontSize: '12px', background: '#FFF' }} />
              <input type="time" value={filters.startTime} onChange={e => setFilters({ ...filters, startTime: e.target.value })} style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid #CBD5E1', outline: 'none', fontSize: '12px', background: '#FFF' }} />
            </div>

            <span style={{ color: '#94A3B8', fontSize: '12px', fontWeight: 600 }}>to</span>

            {/* End Date & Time */}
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              <input type="date" value={filters.endDate} onChange={e => setFilters({ ...filters, endDate: e.target.value })} style={{ padding: '6px 9px', borderRadius: '4px', border: '1px solid #CBD5E1', outline: 'none', fontSize: '12px', background: '#FFF' }} />
              <input type="time" value={filters.endTime} onChange={e => setFilters({ ...filters, endTime: e.target.value })} style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid #CBD5E1', outline: 'none', fontSize: '12px', background: '#FFF' }} />
            </div>

            {/* Submit Button */}
            <button onClick={() => fetchReport()} disabled={loading} style={{ padding: '6px 18px', borderRadius: '999px', background: 'linear-gradient(135deg, #059669 0%, #047857 100%)', color: '#FFFFFF', border: 'none', fontWeight: 700, fontSize: '12px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px', boxShadow: '0 2px 6px rgba(5,150,105,0.25)' }}>
              {loading ? <Loader2 size={13} className="animate-spin" /> : null}
              Submit
            </button>
          </div>

          {/* Quick Presets Bar */}
          <div style={{ display: 'flex', gap: '14px', alignItems: 'center', paddingTop: '6px', borderTop: '1px solid #F1F5F9' }}>
            {[
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'thisWeek', label: 'This Week' },
              { id: 'lastWeek', label: 'Last Week' },
              { id: 'thisMonth', label: 'This Month' },
              { id: 'lastMonth', label: 'Last Month' }
            ].map(p => (
              <button key={p.id} onClick={() => handleQuickPreset(p.id)} style={{ background: 'none', border: 'none', color: '#047857', fontSize: '12px', fontWeight: 700, cursor: 'pointer', padding: 0, textDecoration: 'none' }} onMouseEnter={e => e.target.style.textDecoration = 'underline'} onMouseLeave={e => e.target.style.textDecoration = 'none'}>
                {p.label}
              </button>
            ))}
          </div>
        </div>

      {/* Main Content Area */}
      {reportData && (
        <div style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          
          {/* Top Export Actions */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexShrink: 0 }}>
            <button title="Export to Excel" onClick={() => exportToExcel(getExportData(), 'Engine_ON_Report')} disabled={!reportData.events?.length} style={{ padding: '5px 12px', borderRadius: '4px', background: '#22C55E', color: '#FFF', border: 'none', cursor: reportData.events?.length ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, opacity: reportData.events?.length ? 1 : 0.5 }}>
              <FileSpreadsheet size={15} /> Excel
            </button>
            <button title="Export to CSV" onClick={() => exportToCSV(getExportData(), 'Engine_ON_Report')} disabled={!reportData.events?.length} style={{ padding: '5px 12px', borderRadius: '4px', background: '#10B981', color: '#FFF', border: 'none', cursor: reportData.events?.length ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, opacity: reportData.events?.length ? 1 : 0.5 }}>
              <FileText size={15} /> CSV
            </button>
            <button title="Export to PDF" onClick={() => exportToPDF(scopeSummary.isMulti ? ['Vehicle Name', 'Date & Time', 'Engine Status', 'Duration', 'Address', 'G-Map'] : ['Date & Time', 'Engine Status', 'Duration', 'Address', 'G-Map'], getExportData(), 'Engine ON Report', 'Engine_ON_Report', [
              { label: 'Vehicle Name / Id', value: scopeSummary.isMulti ? `${scopeSummary.nameLabel} / ${scopeSummary.idLabel}` : `${selectedVehicleObj?.name} / ${selectedVehicleObj?.name}` },
              { label: 'Total Duration', value: formatDuration(reportData.summary?.totalRunningMs) || '00:00:00' },
              { label: 'From Date & Time', value: formatHeaderTime12(filters.startDate, filters.startTime) },
              { label: 'To Date & Time', value: formatHeaderTime12(filters.endDate, filters.endTime) },
              { label: 'Engine ON', value: reportData.vehicleInfo?.engineOnDetection || 'Voltage + Ignition ( 26.0 )' },
            ])} disabled={!reportData.events?.length} style={{ padding: '5px 12px', borderRadius: '4px', background: '#EF4444', color: '#FFF', border: 'none', cursor: reportData.events?.length ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, opacity: reportData.events?.length ? 1 : 0.5 }}>
              <Download size={15} /> PDF
            </button>
          </div>

          {/* Summary Box */}
          <div className="report-meta-banner" style={{ width: '100%', border: '1px solid #00A3AD', borderRadius: '2px', overflow: 'hidden', background: '#FFFFFF', flexShrink: 0 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <tbody>
                <tr style={{ borderBottom: '1px solid #E0F2FE' }}>
                  <td style={{ background: '#E0F2FE', padding: '8px 12px', width: '20%', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #BAE6FD' }}>Vehicle Name / Id</td>
                  <td style={{ padding: '8px 12px', width: '30%', fontWeight: 700, color: '#334155', borderRight: '1px solid #BAE6FD' }}>{scopeSummary.isMulti ? `${scopeSummary.nameLabel} / ${scopeSummary.idLabel}` : `${selectedVehicleObj?.name} / ${selectedVehicleObj?.name}`}</td>
                  <td style={{ background: '#E0F2FE', padding: '8px 12px', width: '20%', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #BAE6FD' }}>Total Duration</td>
                  <td style={{ padding: '8px 12px', width: '30%', fontWeight: 700, color: '#0F172A' }}>{formatDuration(reportData.summary?.totalRunningMs) || '00:00:00'}</td>
                </tr>
                <tr style={{ borderBottom: '1px solid #E0F2FE' }}>
                  <td style={{ background: '#E0F2FE', padding: '8px 12px', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #BAE6FD' }}>From Date & Time</td>
                  <td style={{ padding: '8px 12px', color: '#334155', borderRight: '1px solid #BAE6FD' }}>{formatHeaderTime12(filters.startDate, filters.startTime)}</td>
                  <td style={{ background: '#E0F2FE', padding: '8px 12px', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #BAE6FD' }}>To Date & Time</td>
                  <td style={{ padding: '8px 12px', color: '#334155' }}>{formatHeaderTime12(filters.endDate, filters.endTime)}</td>
                </tr>
                <tr>
                  <td style={{ background: '#E0F2FE', padding: '8px 12px', fontWeight: 700, color: '#0F172A', borderRight: '1px solid #BAE6FD' }}>Engine ON</td>
                  <td colSpan={3} style={{ padding: '8px 12px', color: '#334155' }}>{reportData.vehicleInfo?.engineOnDetection || 'Voltage + Ignition ( 26.0 )'}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Engine ON Events Main Data Table */}
          <div className="report-table-wrap" style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', border: '1px solid #CBD5E1', borderRadius: '2px', background: '#FFFFFF' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'center' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                <tr style={{ background: '#064E3B', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
                  {scopeSummary.isMulti && (
                    <th style={{ padding: '8px 12px', borderRight: '1px solid rgba(255,255,255,0.15)', fontWeight: 800, color: '#FFFFFF', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em', width: '16%' }}>Vehicle Name</th>
                  )}
                  <th style={{ padding: '8px 12px', borderRight: '1px solid rgba(255,255,255,0.15)', fontWeight: 800, color: '#FFFFFF', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em', width: '20%' }}>Date & Time</th>
                  <th style={{ padding: '8px 12px', borderRight: '1px solid rgba(255,255,255,0.15)', fontWeight: 800, color: '#FFFFFF', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em', width: '12%' }}>Engine Status</th>
                  <th style={{ padding: '8px 12px', borderRight: '1px solid rgba(255,255,255,0.15)', fontWeight: 800, color: '#FFFFFF', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em', width: '15%' }}>Duration</th>
                  <th style={{ padding: '8px 12px', borderRight: '1px solid rgba(255,255,255,0.15)', fontWeight: 800, color: '#FFFFFF', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em', width: '43%' }}>Address</th>
                  <th style={{ padding: '8px 12px', fontWeight: 800, color: '#FFFFFF', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em', width: '10%' }}>G-Map</th>
                </tr>
              </thead>
              <tbody>
                {reportData.events && reportData.events.length > 0 ? (
                  (() => {
                    const rowSpecs = prepareRowRenderSpecs(reportData.events);
                    return rowSpecs.map((spec, idx) => {
                      const ev = spec.ev;
                      const coordKey = `${ev.lat},${ev.lng}`;
                      const addressText = addresses[coordKey] || (ev.lat && ev.lng ? 'Loading address...' : '-');

                      return (
                        <tr key={idx} style={{ borderBottom: '1px solid #E2E8F0', background: idx % 2 === 0 ? '#FFFFFF' : '#F9FAFB' }}>
                          {scopeSummary.isMulti && (
                            <td style={{ padding: '8px 12px', borderRight: '1px solid #E2E8F0', color: '#0F172A', fontWeight: 700 }}>
                              {ev.vehicleName || ev.vehiclePlate || '-'}
                            </td>
                          )}
                          <td style={{ padding: '8px 12px', borderRight: '1px solid #E2E8F0', color: '#1E293B', fontWeight: 500 }}>
                            {formatDateTime12(ev.time)}
                          </td>
                          <td style={{ padding: '8px 12px', borderRight: '1px solid #E2E8F0', fontWeight: 800, color: spec.isOngoing ? '#16A34A' : (ev.status === 'ON' ? '#1E293B' : '#64748B') }}>
                            {spec.isOngoing ? (
                              <span style={{ color: '#16A34A', fontWeight: 800 }}>
                                ON <span style={{ fontSize: '11px', fontWeight: 700 }}>(Still Running)</span>
                              </span>
                            ) : ev.status}
                          </td>
                          {spec.renderDurationCell && (
                            <td
                              rowSpan={spec.durationRowSpan}
                              style={{
                                padding: '8px 12px',
                                borderRight: '1px solid #E2E8F0',
                                color: spec.isOngoing ? '#16A34A' : '#0F172A',
                                fontWeight: spec.isOngoing ? 800 : 600,
                                fontFamily: 'monospace',
                                verticalAlign: 'middle'
                              }}
                            >
                              {spec.isOngoing ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                  {spec.durationText && <span>{spec.durationText}</span>}
                                  <span style={{ color: '#16A34A', fontFamily: "'Inter', sans-serif", fontSize: '11.5px', fontWeight: 800 }}>
                                    Still Running
                                  </span>
                                </div>
                              ) : spec.durationText}
                            </td>
                          )}
                          <td style={{ padding: '8px 12px', borderRight: '1px solid #E2E8F0', textAlign: 'left', color: '#334155' }}>
                            {addressText}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            {ev.lat && ev.lng ? (
                              <a href={`https://www.google.com/maps?q=${ev.lat},${ev.lng}`} target="_blank" rel="noreferrer" style={{ color: '#0284C7', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                Link <ExternalLink size={12} />
                              </a>
                            ) : '-'}
                          </td>
                        </tr>
                      );
                    });
                  })()
                ) : (
                  <tr>
                    <td colSpan={scopeSummary.isMulti ? 6 : 5} style={{ padding: '30px', color: '#64748B', fontSize: '13px', background: '#FFF' }}>
                      <Zap size={28} style={{ margin: '0 auto 6px', opacity: 0.3 }} />
                      <div>No Engine ON events found for <strong>{scopeSummary.isMulti ? scopeSummary.nameLabel : selectedVehicleObj?.name}</strong> in the selected date range.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

        </div>
      )}
      </div>
    </div>
  );
};

export default IgnitionReportPage;
