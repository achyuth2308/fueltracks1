import React, { useMemo } from 'react';
import {
  FileSpreadsheet, FileText, FileCode, Loader2, Calendar,
  Gauge, Droplets, TrendingUp, Truck, ChevronRight, ChevronDown
} from 'lucide-react';
import TelematicsDatePicker from '../../components/ui/TelematicsDatePicker';
import ReportGroupVehicleSidebar from '../../components/reports/ReportGroupVehicleSidebar';
import DualSensorToggle from '../../components/reports/DualSensorToggle';
import { exportToExcel, exportToCSV, exportToPDF } from '../../utils/exportUtils';
import { useFuelBreakdownReport, formatDisplayDate } from '../../hooks/useFuelBreakdownReport';

const formatHMS = (seconds) => {
  if (!seconds || seconds <= 0 || isNaN(seconds)) return '00:00:00';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const KmplMileageReportPage = () => {
  const {
    startDate,
    endDate,
    selectedVehicle,
    setSelectedVehicle,
    selectedGroup,
    selectedSensor,
    setSelectedSensor,
    dualSensorInfo,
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
  } = useFuelBreakdownReport('/api/reports/kmpl-mileage', 'KMPL mileage report');

  const summary = useMemo(() => {
    const totalDistance = rows.reduce((sum, r) => sum + (parseFloat(r.distance_travelled) || 0), 0);
    const totalConsumed = rows.reduce((sum, r) => sum + (parseFloat(r.consumption) || 0), 0);
    const avgKmpl = totalConsumed > 0 ? totalDistance / totalConsumed : 0;
    return {
      avgKmpl: avgKmpl.toFixed(2),
      totalDistance: Math.round(totalDistance * 10) / 10,
      totalConsumed: Math.round(totalConsumed * 10) / 10,
    };
  }, [rows]);

  const buildExportRows = () =>
    rows.map((r) => ({
      'Vehicle Number': r.plate || r.vehicle_name || `Vehicle ${r.vehicle_id}`,
      'Category': r.vehicle_category || 'Moving',
      'Distance (km)': r.distance_travelled != null ? Number(r.distance_travelled).toFixed(1) : '0.0',
      'Running Time': formatHMS(r.running_seconds),
      'Fuel Consumed (L)': r.consumption != null ? Number(r.consumption).toFixed(1) : '0.0',
      'Mileage (KMPL)': r.kmpl != null ? Number(r.kmpl).toFixed(2) : '0.00',
      'LPH (L/hr)': r.lph != null ? Number(r.lph).toFixed(2) : '0.00',
      'Avg Speed (km/h)': r.avg_speed != null ? Number(r.avg_speed).toFixed(1) : '0.0',
      'Status': (parseFloat(r.distance_travelled) || 0) > 0 ? 'Active' : 'No Data',
    }));

  const getSummaryRows = () => {
    const veh = selectedVehicle && selectedVehicle !== 'all'
      ? fuelVehicles.find((v) => String(v.id) === String(selectedVehicle))
      : null;
    const vehicleLabel = veh ? (veh.name || veh.plate || String(selectedVehicle)) : 'All Vehicles';
    return [
      { label: 'Vehicle', value: vehicleLabel },
      { label: 'Average Mileage', value: `${summary.avgKmpl} km/L` },
      { label: 'Total Distance', value: `${summary.totalDistance} km` },
      { label: 'Total Fuel Consumed', value: `${summary.totalConsumed} L` },
    ];
  };

  const handleExportExcel = () => exportToExcel(
    buildExportRows(),
    `Mileage_Report_${startDate}_to_${endDate}`,
    `Mileage Report (${startDate} to ${endDate})`,
    getSummaryRows()
  );
  const handleExportCSV = () => exportToCSV(buildExportRows(), `Mileage_Report_${startDate}_to_${endDate}`);
  const handleExportPDF = () => {
    const exportRows = buildExportRows();
    exportToPDF(
      Object.keys(exportRows[0] || {}),
      exportRows,
      `Mileage Report (${startDate} to ${endDate})`,
      `Mileage_Report_${startDate}_to_${endDate}`,
      getSummaryRows()
    );
  };

  return (
    <div className="flex h-full overflow-hidden bg-slate-50">
      <ReportGroupVehicleSidebar
        vehicles={fuelVehicles}
        groups={groups}
        selectedVehicleId={selectedVehicle}
        selectedGroupId={selectedGroup}
        showAllOption={true}
        onSelectVehicle={handleSidebarSelect}
      />
      <div className="flex-1 p-4 space-y-3.5 overflow-y-auto">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-blue-600" />
              Mileage Report
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={handleExportExcel} disabled={rows.length === 0} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">
              <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
            </button>
            <button onClick={handleExportCSV} disabled={rows.length === 0} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-700 text-white hover:bg-slate-800 disabled:opacity-50">
              <FileCode className="w-3.5 h-3.5" /> CSV
            </button>
            <button onClick={handleExportPDF} disabled={rows.length === 0} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50">
              <FileText className="w-3.5 h-3.5" /> PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-blue-600 px-4 py-3 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-black">Avg Fleet KMPL</p>
              <p className="text-xl font-extrabold text-blue-600 leading-tight mt-0.5">{summary.avgKmpl} km/L</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-emerald-600 px-4 py-3 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-black">Total Distance</p>
              <p className="text-xl font-extrabold text-black leading-tight mt-0.5">{summary.totalDistance} km</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-600">
              <Gauge className="w-4 h-4" />
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-amber-500 px-4 py-3 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-black">Total Fuel Consumed</p>
              <p className="text-xl font-extrabold text-amber-600 leading-tight mt-0.5">{summary.totalConsumed} L</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-amber-50 flex items-center justify-center text-amber-600">
              <Droplets className="w-4 h-4" />
            </div>
          </div>
        </div>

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
              <TelematicsDatePicker value={startDate} onChange={handleStartDateChange} />
            </div>
            <div>
              <label className="block text-xs font-bold text-black mb-1">End Date</label>
              <TelematicsDatePicker value={endDate} onChange={handleEndDateChange} />
            </div>
            <div>
              <label className="block text-xs font-bold text-black mb-1">Vehicle / Device</label>
              <select
                value={selectedVehicle}
                onChange={(e) => setSelectedVehicle(e.target.value)}
                className="w-full h-8 px-2.5 text-xs font-bold rounded-lg border border-slate-300 bg-white text-black focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">All Fuel Vehicles</option>
                {fuelVehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.plate || v.name || `Vehicle ${v.id}`}</option>
                ))}
              </select>
            </div>
            <div>
              <button onClick={fetchReport} disabled={loading} className="w-full h-8 inline-flex items-center justify-center gap-1.5 px-5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50">
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Calendar className="w-3.5 h-3.5" />}
                Generate
              </button>
            </div>
          </div>
          <DualSensorToggle dualSensorInfo={dualSensorInfo} selectedSensor={selectedSensor} onChange={setSelectedSensor} />
        </div>

        {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>}

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
                  <th className="py-2.5 px-3">Vehicle / Date</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3 text-right">Distance</th>
                  <th className="py-2.5 px-3 text-center">Running Time</th>
                  <th className="py-2.5 px-3 text-right">Fuel Consumed</th>
                  <th className="py-2.5 px-3 text-right">Mileage KMPL</th>
                  <th className="py-2.5 px-3 text-right">LPH</th>
                  <th className="py-2.5 px-3 text-right">Avg Speed</th>
                  <th className="py-2.5 px-3 text-center">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-black">
                      <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                      Loading KMPL mileage...
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-black">No KMPL mileage data found for the selected filters.</td>
                  </tr>
                ) : (
                  rows.map((r, idx) => {
                    const vId = r.vehicle_id || `row-${idx}`;
                    const isExpanded = selectedVehicle !== 'ALL' || Boolean(expandedVehicles[vId]);
                    const isLoadingDays = Boolean(loadingBreakdowns[vId]);
                    const dayRows = dailyBreakdowns[`${vId}|${startDate}|${endDate}|${selectedSensor}`] || [];
                    const isActive = (parseFloat(r.distance_travelled) || 0) > 0;
                    return (
                      <React.Fragment key={vId}>
                        <tr
                          onClick={() => selectedVehicle === 'ALL' && toggleVehicle(vId)}
                          className={`bg-slate-100 hover:bg-slate-200/70 border-t border-slate-300 transition-colors ${selectedVehicle === 'ALL' ? 'cursor-pointer select-none' : ''}`}
                        >
                          <td className="py-2.5 px-3 font-bold text-black text-xs whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              {selectedVehicle === 'ALL' && (
                                isExpanded ? <ChevronDown className="w-4 h-4 text-black" /> : <ChevronRight className="w-4 h-4 text-black" />
                              )}
                              <Truck className="w-3.5 h-3.5 text-blue-600" />
                              {r.plate || r.vehicle_name || `Vehicle ${r.vehicle_id}`}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-black whitespace-nowrap capitalize">{r.vehicle_category || 'Moving'}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-black whitespace-nowrap">{r.distance_travelled != null ? `${Number(r.distance_travelled).toFixed(1)} km` : '0.0 km'}</td>
                          <td className="py-2.5 px-3 text-center font-mono text-black whitespace-nowrap">{formatHMS(r.running_seconds)}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-amber-600 font-semibold whitespace-nowrap">{r.consumption != null ? `${Number(r.consumption).toFixed(1)} L` : '0.0 L'}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-blue-600 whitespace-nowrap">{r.kmpl != null ? `${Number(r.kmpl).toFixed(2)} km/L` : '0.00 km/L'}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-600 whitespace-nowrap">{r.lph != null ? `${Number(r.lph).toFixed(2)} L/hr` : '0.00 L/hr'}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-black whitespace-nowrap">{r.avg_speed != null ? `${Number(r.avg_speed).toFixed(1)} km/h` : '0.0 km/h'}</td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            {selectedVehicle === 'ALL' ? (
                              <span className="text-xs font-semibold text-blue-700">{isExpanded ? 'Hide details' : 'View details →'}</span>
                            ) : (
                              <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-black'}`}>
                                {isActive ? 'Active' : 'No Data'}
                              </span>
                            )}
                          </td>
                        </tr>
                        {isExpanded && (
                          isLoadingDays ? (
                            <tr>
                              <td colSpan={9} className="py-4 px-6 text-center text-slate-600 bg-white">
                                <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-blue-600" />
                                Loading date-wise breakdown...
                              </td>
                            </tr>
                          ) : dayRows.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="py-3 px-6 text-center text-slate-500 bg-white">
                                No daily records found for this date range.
                              </td>
                            </tr>
                          ) : (
                            dayRows.map((dRow) => {
                              const dActive = (parseFloat(dRow.distance_travelled) || 0) > 0;
                              return (
                                <tr key={`${vId}-day-${dRow.date}`} className="bg-white hover:bg-slate-50 transition-colors">
                                  <td className="py-2 px-3 pl-8 font-mono font-semibold text-slate-800 whitespace-nowrap border-l-2 border-l-blue-500">
                                    {formatDisplayDate(dRow.date)}
                                  </td>
                                  <td className="py-2 px-3 text-slate-600 whitespace-nowrap capitalize">{dRow.vehicle_category || r.vehicle_category || 'Moving'}</td>
                                  <td className="py-2 px-3 text-right font-mono text-black whitespace-nowrap">{dRow.distance_travelled != null ? `${Number(dRow.distance_travelled).toFixed(1)} km` : '0.0 km'}</td>
                                  <td className="py-2 px-3 text-center font-mono text-black whitespace-nowrap">{formatHMS(dRow.running_seconds)}</td>
                                  <td className="py-2 px-3 text-right font-mono text-amber-600 font-semibold whitespace-nowrap">{dRow.consumption != null ? `${Number(dRow.consumption).toFixed(1)} L` : '0.0 L'}</td>
                                  <td className="py-2 px-3 text-right font-mono font-bold text-blue-600 whitespace-nowrap">{dRow.kmpl != null ? `${Number(dRow.kmpl).toFixed(2)} km/L` : '0.00 km/L'}</td>
                                  <td className="py-2 px-3 text-right font-mono font-bold text-amber-600 whitespace-nowrap">{dRow.lph != null ? `${Number(dRow.lph).toFixed(2)} L/hr` : '0.00 L/hr'}</td>
                                  <td className="py-2 px-3 text-right font-mono text-black whitespace-nowrap">{dRow.avg_speed != null ? `${Number(dRow.avg_speed).toFixed(1)} km/h` : '0.0 km/h'}</td>
                                  <td className="py-2 px-3 text-center whitespace-nowrap">
                                    <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${dActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-black'}`}>
                                      {dActive ? 'Active' : 'No Data'}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })
                          )
                        )}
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

export default KmplMileageReportPage;
