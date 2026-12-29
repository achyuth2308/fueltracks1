import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { initialReportRange, initialPreset, useReportRangePersist } from '../../utils/reportDateRange';
import {
  FileSpreadsheet, FileText, FileCode, Loader2, Calendar,
  ShieldAlert, MapPin, Clock, Gauge, AlertTriangle, CheckCircle2,
  Truck, ChevronDown, ChevronRight
} from 'lucide-react';
import axiosInstance from '../../api/axios';
import * as vehicleApi from '../../api/vehicleApi';
import TelematicsDatePicker from '../../components/ui/TelematicsDatePicker';
import AddressText from '../../components/ui/AddressText';
import { exportToExcel, exportToCSV, exportToPDF } from '../../utils/exportUtils';
import { getLocalDateString } from '../../utils/dateUtils';
import { hasVehicleFuelCapability } from '../../utils/licenseUtils';
import { getVehicleTanksInfo } from '../../utils/tankUtils';
import { useSocket } from '../../hooks/useSocket';
import ReportGroupVehicleSidebar from '../../components/reports/ReportGroupVehicleSidebar';
import DualSensorToggle from '../../components/reports/DualSensorToggle';

const formatDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

const formatTimeOnly = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

const getDefaultStartDate = () => {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return getLocalDateString(d);
};

const FuelTheftReportPage = () => {
  const [startDate, setStartDate] = useState(() => initialReportRange('today').start);
  const [endDate, setEndDate] = useState(() => initialReportRange('today').end);
  useReportRangePersist(startDate, endDate);
  const [selectedVehicle, setSelectedVehicle] = useState('ALL');
  const [selectedGroup, setSelectedGroup] = useState('All');
  const [selectedSensor, setSelectedSensor] = useState('all');
  const [vehicles, setVehicles] = useState([]);
  const [groups, setGroups] = useState([]);
  const [allEvents, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedVehicles, setExpandedVehicles] = useState({});

  const toggleVehicle = (vehicleId) => {
    setExpandedVehicles((prev) => ({ ...prev, [vehicleId]: !prev[vehicleId] }));
  };

  useEffect(() => {
    const loadVehicles = async () => {
      try {
        const [vRes, gRes] = await Promise.all([
          vehicleApi.getVehicles(),
          axiosInstance.get('/api/admin/groups').catch(() => ({ data: { data: [] } })),
        ]);
        const list = vRes?.data?.data || vRes?.data || vRes || [];
        setVehicles(Array.isArray(list) ? list : []);
        const gList = gRes?.data?.data || gRes?.data || [];
        setGroups(Array.isArray(gList) ? gList : []);
      } catch (err) {
        console.error('Failed to load vehicles:', err);
      }
    };
    loadVehicles();
  }, []);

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
  const events = useMemo(() => {
    const ids = new Set(fuelVehicles.map((v) => String(v.id)));
    return allEvents.filter((r) => ids.has(String(r.vehicle_id)));
  }, [allEvents, fuelVehicles]);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        startDate: `${startDate}T00:00:00+05:30`,
        endDate: `${endDate}T23:59:59.999+05:30`,
      });
      if (selectedVehicle && selectedVehicle !== 'ALL') {
        params.append('vehicleId', selectedVehicle);
      } else if (selectedGroup && selectedGroup !== 'All') {
        const grp = groups.find((g) => g.name === selectedGroup || String(g.id) === String(selectedGroup));
        if (grp?.id) params.append('groupId', grp.id);
      }
      if (selectedSensor === '1' || selectedSensor === '2') {
        params.append('sensor', selectedSensor);
      }
      const res = await axiosInstance.get(`/api/reports/fuel-theft?${params.toString()}`);
      const rows = Array.isArray(res?.data?.data) ? res.data.data : [];
      const eventRows = rows.filter((ev) => ev && (ev.startTime || ev.liters != null));
      if (rows.length > 0 && eventRows.length === 0) {
        setError('Backend server returned legacy summary data instead of theft events. Please restart the backend server to apply the updated report routes.');
      }
      setEvents(eventRows);
    } catch (err) {
      console.error('Failed to fetch fuel theft report:', err);
      setError(err?.response?.data?.error || 'Failed to load fuel theft report');
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, selectedVehicle, selectedGroup, selectedSensor, groups]);

  const { socket } = useSocket();

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  useEffect(() => {
    if (!socket) return;
    const onAlert = (alert) => {
      const type = String(alert?.alertType || alert?.alert_type || '').toLowerCase();
      if (!type.includes('theft')) return;
      const today = getLocalDateString(new Date());
      if (endDate >= today) {
        fetchReport();
      }
    };
    socket.on('alert:new', onAlert);
    return () => socket.off('alert:new', onAlert);
  }, [socket, endDate, fetchReport]);

  const groupedEvents = useMemo(() => {
    const map = {};
    events.forEach((ev) => {
      const key = ev.vehicle_id || ev.plate || ev.vehicle_name;
      if (!map[key]) {
        map[key] = {
          vehicleId: key,
          vehicleName: ev.plate || ev.vehicle_name,
          totalLiters: 0,
          totalDurationMin: 0,
          engineOnCount: 0,
          lastTheftTime: ev.startTime,
          events: [],
        };
      }
      map[key].totalLiters = Math.round((map[key].totalLiters + (parseFloat(ev.liters) || 0)) * 10) / 10;
      map[key].totalDurationMin += parseInt(ev.durationMin || 0, 10);
      if (ev.engineOn) map[key].engineOnCount += 1;
      if (ev.startTime && (!map[key].lastTheftTime || new Date(ev.startTime) > new Date(map[key].lastTheftTime))) {
        map[key].lastTheftTime = ev.startTime;
      }
      map[key].events.push(ev);
    });
    return Object.values(map)
      .map((g) => ({
        ...g,
        events: [...g.events].sort((a, b) => new Date(a.startTime) - new Date(b.startTime)),
      }))
      .sort((a, b) => a.vehicleName.localeCompare(b.vehicleName));
  }, [events]);

  const summary = useMemo(() => {
    const totalThefts = events.length;
    const totalFuelLost = events.reduce((sum, ev) => sum + (parseFloat(ev.liters) || 0), 0);
    const affectedVehicles = groupedEvents.length;
    return {
      totalThefts,
      totalFuelLost: Math.round(totalFuelLost * 10) / 10,
      affectedVehicles,
    };
  }, [events, groupedEvents]);

  const buildExportRows = () =>
    groupedEvents.flatMap((g) => g.events).map((ev) => ({
      'Vehicle Number': ev.plate || ev.vehicle_name,
      'Start Time': formatDateTime(ev.startTime),
      'End Time': formatDateTime(ev.endTime),
      'Duration (min)': ev.durationMin ?? '—',
      'Before Drop (L)': ev.startFuel ?? '—',
      'After Drop (L)': ev.endFuel ?? '—',
      'Fuel Lost (-L)': ev.liters ?? 0,
      'Odometer (km)': ev.odometer != null ? Math.round(ev.odometer) : '—',
      'Engine Status': ev.engineOn ? 'Engine On' : 'Engine Off',
      'GPS Coordinates': ev.lat && ev.lng ? `${Number(ev.lat).toFixed(5)}, ${Number(ev.lng).toFixed(5)}` : '—',
    }));

  const getSummaryRows = () => {
    const veh = selectedVehicle && selectedVehicle !== 'all'
      ? fuelVehicles.find((v) => String(v.id) === String(selectedVehicle))
      : null;
    const vehicleLabel = veh ? (veh.name || veh.plate || String(selectedVehicle)) : 'All Vehicles';
    return [
      { label: 'Vehicle', value: vehicleLabel },
      { label: 'Total Theft Events', value: summary.totalThefts },
      { label: 'Total Fuel Lost', value: `${summary.totalFuelLost} L` },
      { label: 'Affected Vehicles', value: summary.affectedVehicles },
    ];
  };

  const handleExportExcel = () => exportToExcel(
    buildExportRows(),
    `Fuel_Theft_Report_${startDate}_to_${endDate}`,
    `Fuel Theft Report (${startDate} to ${endDate})`,
    getSummaryRows()
  );
  const handleExportCSV = () => exportToCSV(buildExportRows(), `Fuel_Theft_Report_${startDate}_to_${endDate}`);
  const handleExportPDF = () => {
    const exportRows = buildExportRows();
    exportToPDF(
      Object.keys(exportRows[0] || {}),
      exportRows,
      `Fuel Theft Report (${startDate} to ${endDate})`,
      `Fuel_Theft_Report_${startDate}_to_${endDate}`,
      getSummaryRows()
    );
  };

  const applyPreset = (days) => {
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
  };

  return (
    <div className="flex h-full overflow-hidden bg-slate-50">
      <ReportGroupVehicleSidebar
        vehicles={fuelVehicles}
        groups={groups}
        selectedVehicleId={selectedVehicle}
        selectedGroupId={selectedGroup}
        showAllOption={true}
        onSelectVehicle={(id, meta) => {
          if (meta?.isAllInGroup) {
            setSelectedGroup(meta.groupName || 'All');
            setSelectedVehicle('ALL');
          } else {
            setSelectedGroup('All');
            setSelectedVehicle(id || 'ALL');
          }
        }}
      />
      <div className="flex-1 p-4 space-y-3.5 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-rose-600" />
            Fuel Theft Report
          </h1>
        </div>

        {/* Export Options */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportExcel}
            disabled={events.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
          </button>
          <button
            onClick={handleExportCSV}
            disabled={events.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-700 text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <FileCode className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            onClick={handleExportPDF}
            disabled={events.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" /> PDF
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-rose-600 px-4 py-3 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-black">Total Theft Events</p>
            <p className="text-xl font-extrabold text-black leading-tight mt-0.5">{summary.totalThefts}</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-rose-50 flex items-center justify-center text-rose-600">
            <ShieldAlert className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-red-600 px-4 py-3 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-black">Total Fuel Lost</p>
            <p className="text-xl font-extrabold text-rose-600 leading-tight mt-0.5">-{summary.totalFuelLost} L</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-rose-50 flex items-center justify-center text-rose-600">
            <AlertTriangle className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-amber-500 px-4 py-3 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-black">Affected Vehicles</p>
            <p className="text-xl font-extrabold text-black leading-tight mt-0.5">{summary.affectedVehicles}</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-amber-50 flex items-center justify-center text-amber-600">
            <Truck className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-sm space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-black mr-1">Quick Range:</span>
          <button onClick={() => applyPreset(0)} className="px-2.5 py-1 text-xs font-bold rounded-md bg-slate-100 hover:bg-slate-200 text-black">Today</button>
          <button onClick={() => applyPreset(1)} className="px-2.5 py-1 text-xs font-bold rounded-md bg-slate-100 hover:bg-slate-200 text-black">Yesterday</button>
          <button onClick={() => applyPreset(7)} className="px-2.5 py-1 text-xs font-bold rounded-md bg-slate-100 hover:bg-slate-200 text-black">Last 7 Days</button>
          <button onClick={() => applyPreset(30)} className="px-2.5 py-1 text-xs font-bold rounded-md bg-slate-100 hover:bg-slate-200 text-black">Last 30 Days</button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-bold text-black mb-1">Start Date</label>
            <TelematicsDatePicker value={startDate} onChange={setStartDate} />
          </div>
          <div>
            <label className="block text-xs font-bold text-black mb-1">End Date</label>
            <TelematicsDatePicker value={endDate} onChange={setEndDate} />
          </div>
          <div>
            <label className="block text-xs font-bold text-black mb-1">Vehicle / Device</label>
            <select
              value={selectedVehicle}
              onChange={(e) => setSelectedVehicle(e.target.value)}
              className="w-full h-8 px-2.5 text-xs font-bold rounded-lg border border-slate-300 bg-white text-black focus:outline-none focus:ring-2 focus:ring-rose-500"
            >
              <option value="ALL">All Fuel Vehicles</option>
              {fuelVehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plate || v.name || `Vehicle ${v.id}`}
                </option>
              ))}
            </select>
          </div>
          <div>
            <button
              onClick={fetchReport}
              disabled={loading}
              className="w-full h-8 inline-flex items-center justify-center gap-1.5 px-5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Calendar className="w-3.5 h-3.5" />}
              Generate
            </button>
          </div>
        </div>
        <DualSensorToggle dualSensorInfo={dualSensorInfo} selectedSensor={selectedSensor} onChange={setSelectedSensor} />
      </div>

      {/* Error */}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
          {error}
        </div>
      )}

      {/* Detailed Theft Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
                <th className="py-2.5 px-3">Vehicle Number</th>
                <th className="py-2.5 px-3">Start & End Time</th>
                <th className="py-2.5 px-3">Duration</th>
                <th className="py-2.5 px-3">Before → After</th>
                <th className="py-2.5 px-3 text-right">Fuel Lost</th>
                <th className="py-2.5 px-3 text-right">Odometer</th>
                <th className="py-2.5 px-3">Engine Status</th>
                <th className="py-2.5 px-3">Location</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-black">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-rose-600" />
                    Loading theft events...
                  </td>
                </tr>
              ) : events.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-black">
                    No fuel theft events found for the selected filters.
                  </td>
                </tr>
              ) : (
                groupedEvents.map((group) => {
                  const isExpanded = selectedVehicle !== 'ALL' || Boolean(expandedVehicles[group.vehicleId]);
                  return (
                    <React.Fragment key={group.vehicleId}>
                      {selectedVehicle === 'ALL' && (
                        <tr
                          onClick={() => toggleVehicle(group.vehicleId)}
                          className="bg-slate-100 hover:bg-slate-200/70 border-t border-slate-300 cursor-pointer select-none transition-colors"
                        >
                          <td className="py-2.5 px-3 font-bold text-black text-xs whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-black" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-black" />
                              )}
                              <Truck className="w-3.5 h-3.5 text-rose-600" />
                              {group.vehicleName}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-black whitespace-nowrap">
                            Last: {formatDateTime(group.lastTheftTime)}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-black whitespace-nowrap">
                            {group.totalDurationMin} min
                          </td>
                          <td className="py-2.5 px-3 text-xs font-semibold text-black whitespace-nowrap">
                            {group.events.length} {group.events.length === 1 ? 'theft' : 'thefts'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-rose-600 font-mono text-xs whitespace-nowrap">
                            -{group.totalLiters} L
                          </td>
                          <td className="py-2.5 px-3" />
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-800">
                              <AlertTriangle className="w-3 h-3" /> Theft Detected
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-xs font-semibold text-rose-700">
                            {isExpanded ? 'Hide details' : 'View details →'}
                          </td>
                        </tr>
                      )}
                      {isExpanded && group.events.map((ev) => (
                        <tr key={ev.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-2.5 px-3 font-semibold text-black whitespace-nowrap">
                            {selectedVehicle === 'ALL' ? '' : (ev.plate || ev.vehicle_name)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-black">
                            <div>{formatDateTime(ev.startTime)}</div>
                            <div className="text-[11px] text-black">to {formatTimeOnly(ev.endTime)}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-black">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 text-black" />
                              {ev.durationMin ?? 0} min
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono text-black">
                            {ev.startFuel} L → {ev.endFuel} L
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-right font-bold text-rose-600 font-mono">
                            -{ev.liters} L
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-right text-black font-mono">
                            {ev.odometer != null ? (
                              <span className="inline-flex items-center gap-1">
                                <Gauge className="w-3 h-3 text-black" />
                                {Math.round(ev.odometer).toLocaleString()} km
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {ev.engineOn ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">
                                <AlertTriangle className="w-3 h-3" /> Engine On
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-800">
                                <CheckCircle2 className="w-3 h-3" /> Engine Off
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 min-w-[200px]">
                            {ev.lat && ev.lng ? (
                              <div className="flex items-center gap-2">
                                <div className="text-black truncate max-w-[180px]">
                                  <AddressText lat={ev.lat} lng={ev.lng} />
                                </div>
                                <a
                                  href={`https://www.google.com/maps?q=${ev.lat},${ev.lng}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Open in Google Maps"
                                  className="text-rose-600 hover:text-rose-800 shrink-0"
                                >
                                  <MapPin className="w-3.5 h-3.5" />
                                </a>
                              </div>
                            ) : (
                              <span className="text-black">No GPS</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
    </div>
  );
};

export default FuelTheftReportPage;
