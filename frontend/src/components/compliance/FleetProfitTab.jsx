import React, { useEffect, useState } from 'react';
import axiosInstance from '../../api/axios';
import { exportWorkbook } from '../../utils/complianceExcel';
import ComplianceExcelModal from './ComplianceExcelModal';

const FIXED_COST_HEADS = [
  'Vehicle EMI',
  'Insurance',
  'Road tax and permits',
  'Driver salary',
  'Helper salary',
  'Parking',
  'Office share',
  'GPS tracker',
  'Other',
];

const fmtINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function FleetProfitTab({
  analytics,
  fixedCosts = [],
  pnlRows = [],
  pnlTotals = { revenue: 0, expense: 0, net: 0 },
  vehicles = [],
  selectedVehicleId = '',
  monthsWindow = 6,
  fromDate = '',
  toDate = '',
  onFromDateChange,
  onToDateChange,
  onMonthsChange,
  onRefresh,
  onError,
}) {
  const [subView, setSubView] = useState('dashboard'); // 'dashboard' | 'fixed-costs' | 'date-pnl'
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [form, setForm] = useState({
    vehicle_id: selectedVehicleId || '',
    cost_head: 'Vehicle EMI',
    billing_cycle: 'monthly',
    amount: '',
    effective_from: '',
    effective_to: '',
    is_active: true,
    notes: '',
  });

  useEffect(() => {
    if (!editingId) {
      setForm((prev) => ({ ...prev, vehicle_id: selectedVehicleId || '' }));
    }
  }, [selectedVehicleId, editingId]);

  const kpis = analytics?.kpis || {};
  const months = analytics?.months || [];
  const vehicleRows = analytics?.vehicles || [];
  const costBreakdown = analytics?.cost_breakdown || [];
  const heatmap = analytics?.heatmap || { months: [], rows: [] };
  const insights = analytics?.insights || [];
  const targetMargin = Number(analytics?.target_margin_pct ?? 12);

  const previewMonthly =
    form.billing_cycle === 'yearly'
      ? Number(form.amount || 0) / 12
      : Number(form.amount || 0);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      vehicle_id: selectedVehicleId || '',
      cost_head: 'Vehicle EMI',
      billing_cycle: 'monthly',
      amount: '',
      effective_from: '',
      effective_to: '',
      is_active: true,
      notes: '',
    });
  };

  const handleSaveFixedCost = async (e) => {
    e.preventDefault();
    if (!form.vehicle_id) {
      onError?.('Please select a vehicle for the fixed cost.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        amount: Number(form.amount || 0),
        effective_from: form.effective_from || null,
        effective_to: form.effective_to || null,
      };
      if (editingId) {
        await axiosInstance.put(`/api/vehicle-compliance/fixed-costs/${editingId}`, payload);
      } else {
        await axiosInstance.post('/api/vehicle-compliance/fixed-costs', payload);
      }
      resetForm();
      await onRefresh?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save fixed cost');
    } finally {
      setSaving(false);
    }
  };

  const handleEditFixedCost = (row) => {
    setEditingId(row.id);
    setForm({
      vehicle_id: row.vehicle_id || '',
      cost_head: row.cost_head || 'Vehicle EMI',
      billing_cycle: row.billing_cycle || 'monthly',
      amount: row.amount ?? '',
      effective_from: row.effective_from ? String(row.effective_from).slice(0, 10) : '',
      effective_to: row.effective_to ? String(row.effective_to).slice(0, 10) : '',
      is_active: row.is_active !== false,
      notes: row.notes || '',
    });
  };

  const handleDeleteFixedCost = async (id) => {
    if (!window.confirm('Delete this fixed cost entry?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/fixed-costs/${id}`);
      await onRefresh?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete fixed cost');
    }
  };

  const statusBadge = (status) => {
    if (status === 'On Target' || status === 'Profit') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    }
    if (status === 'Below Target') {
      return 'bg-amber-50 text-amber-700 border-amber-200';
    }
    if (status === 'Loss') {
      return 'bg-rose-50 text-rose-700 border-rose-200';
    }
    return 'bg-slate-50 text-slate-600 border-slate-200';
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation & Period Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg bg-slate-100 p-1">
          {[
            { id: 'dashboard', label: 'Fleet Profit & Heatmap' },
            { id: 'fixed-costs', label: `Fixed Costs (${fixedCosts.length})` },
            { id: 'date-pnl', label: 'Date-Range P&L' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubView(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${
                subView === item.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {subView === 'dashboard' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Window:</span>
            {[3, 6, 12].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onMonthsChange?.(m)}
                className={`px-2.5 py-1 rounded-md border font-medium ${
                  monthsWindow === m
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {m}M
              </button>
            ))}
            <button
              type="button"
              onClick={() =>
                exportWorkbook(
                  [
                    {
                      name: 'Month by Month',
                      rows: months.map((m) => ({
                        Month: m.label,
                        Km: m.km_run,
                        Trips: m.trips,
                        Revenue: m.revenue,
                        Diesel: m.diesel,
                        'Toll & Bhatta': m.toll + m.bhatta,
                        'Repairs & Tyres': m.repairs_tyres,
                        Other: m.other_running,
                        Fixed: m.fixed_cost,
                        'Total Cost': m.total_cost,
                        'Net Profit': m.net_profit,
                        'Profit/km': m.profit_per_km,
                        'Margin %': m.margin_pct,
                        Status: m.status,
                      })),
                    },
                    {
                      name: 'Vehicles by Profit',
                      rows: vehicleRows.map((v) => ({
                        Vehicle: v.vehicle_number,
                        Type: v.vehicle_type || '',
                        Driver: v.driver_name || '',
                        'Fixed/Mo': v.monthly_fixed_cost,
                        Km: v.km_run,
                        Revenue: v.revenue,
                        'Running Cost': v.total_cost - v.fixed_cost,
                        'Fixed Cost': v.fixed_cost,
                        'Net Profit': v.net_profit,
                        'Profit/km': v.profit_per_km,
                        'Margin %': v.margin_pct,
                        Status: v.status,
                      })),
                    },
                    {
                      name: 'Profit Heatmap',
                      rows: heatmap.rows.map((r) => {
                        const rowObj = { Vehicle: r.vehicle_number };
                        for (const m of heatmap.months) rowObj[m.label] = r.cells?.[m.key] || 0;
                        rowObj.Total = r.total_profit;
                        return rowObj;
                      }),
                    },
                  ],
                  `fleet-profit-${monthsWindow}m.xlsx`
                )
              }
              className="ml-2 px-3 py-1 rounded-md border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50"
            >
              Export Excel
            </button>
          </div>
        )}
      </div>

      {/* VIEW 1: FLEET PROFIT DASHBOARD & HEATMAP */}
      {subView === 'dashboard' && (
        <div className="space-y-6">
          {/* 6 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Total Revenue</div>
              <div className="text-xl font-bold text-emerald-700 mt-1">{fmtINR(kpis.total_revenue)}</div>
              <div className="text-[11px] text-slate-400 mt-1">Trips + Revenues</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Total Costs</div>
              <div className="text-xl font-bold text-rose-700 mt-1">{fmtINR(kpis.total_cost)}</div>
              <div className="text-[11px] text-slate-400 mt-1">
                Run {fmtINR(kpis.running_cost)} + Fix {fmtINR(kpis.fixed_cost)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Net Profit</div>
              <div className={`text-xl font-bold mt-1 ${(kpis.net_profit || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {fmtINR(kpis.net_profit)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Margin {kpis.margin_pct ?? 0}% (Target {targetMargin}%)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Profit / km</div>
              <div className={`text-xl font-bold mt-1 ${(kpis.profit_per_km || 0) >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                ₹{Number(kpis.profit_per_km || 0).toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {Number(kpis.total_km || 0).toLocaleString('en-IN')} km logged
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">
                This Month ({kpis.current_month_label || 'Now'})
              </div>
              <div className={`text-xl font-bold mt-1 ${(kpis.current_month_profit || 0) >= 0 ? 'text-blue-700' : 'text-rose-700'}`}>
                {fmtINR(kpis.current_month_profit)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Day {kpis.current_month_days_elapsed || 0} of {kpis.current_month_days_total || 30} · Last: {fmtINR(kpis.last_month_profit)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Best Vehicle</div>
              <div className="text-base font-bold text-slate-900 mt-1 truncate">
                {kpis.best_vehicle?.vehicle_number || '—'}
              </div>
              <div className="text-[11px] text-emerald-700 mt-1">
                {kpis.best_vehicle
                  ? `${fmtINR(kpis.best_vehicle.net_profit)} (${kpis.best_vehicle.margin_pct}%)`
                  : 'No activity yet'}
              </div>
            </div>
          </div>

          {/* Insights + Where the Money Goes */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="text-sm font-semibold text-slate-800">Where the Money Goes</div>
              <div className="space-y-2.5">
                {costBreakdown.map((c) => (
                  <div key={c.key} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700">{c.label}</span>
                      <span className="text-slate-600">
                        {fmtINR(c.amount)} ({c.pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${Math.min(100, c.pct)}%`, backgroundColor: c.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="text-sm font-semibold text-slate-800">Fleet Profit Insights</div>
              {insights.length === 0 ? (
                <div className="text-xs text-slate-400">Add trips, expenses, or fixed costs to generate insights.</div>
              ) : (
                <ul className="space-y-2 text-xs text-slate-700">
                  {insights.map((msg, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-slate-50 border border-slate-100 rounded-lg p-2.5">
                      <span className="text-blue-600 font-bold">•</span>
                      <span>{msg}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Month by Month Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-800">Month by Month P&amp;L</div>
              <div className="text-xs text-slate-500">Current month fixed costs are prorated by days elapsed</div>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Month</th>
                  <th className="p-2.5 text-right">Km</th>
                  <th className="p-2.5 text-right">Trips</th>
                  <th className="p-2.5 text-right">Revenue</th>
                  <th className="p-2.5 text-right">Diesel</th>
                  <th className="p-2.5 text-right">Toll &amp; Bhatta</th>
                  <th className="p-2.5 text-right">Repairs &amp; Tyres</th>
                  <th className="p-2.5 text-right">Other</th>
                  <th className="p-2.5 text-right">Fixed</th>
                  <th className="p-2.5 text-right">Total Cost</th>
                  <th className="p-2.5 text-right">Profit</th>
                  <th className="p-2.5 text-right">₹/km</th>
                  <th className="p-2.5 text-right">Margin</th>
                  <th className="p-2.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.key} className="border-t border-slate-100">
                    <td className="p-2.5 font-medium text-slate-800">{m.label}</td>
                    <td className="p-2.5 text-right">{Number(m.km_run || 0).toLocaleString('en-IN')}</td>
                    <td className="p-2.5 text-right">{m.trips}</td>
                    <td className="p-2.5 text-right text-emerald-700">{fmtINR(m.revenue)}</td>
                    <td className="p-2.5 text-right">{fmtINR(m.diesel)}</td>
                    <td className="p-2.5 text-right">{fmtINR(m.toll + m.bhatta)}</td>
                    <td className="p-2.5 text-right">{fmtINR(m.repairs_tyres)}</td>
                    <td className="p-2.5 text-right">{fmtINR(m.other_running)}</td>
                    <td className="p-2.5 text-right text-violet-700">{fmtINR(m.fixed_cost)}</td>
                    <td className="p-2.5 text-right font-medium">{fmtINR(m.total_cost)}</td>
                    <td className={`p-2.5 text-right font-bold ${m.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {fmtINR(m.net_profit)}
                    </td>
                    <td className="p-2.5 text-right">₹{Number(m.profit_per_km || 0).toFixed(1)}</td>
                    <td className="p-2.5 text-right">{m.margin_pct}%</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${statusBadge(m.status)}`}>
                        {m.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Vehicles by Profit Leaderboard */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-800">Vehicles by Profit</div>
              <div className="text-xs text-slate-500">Target margin: {targetMargin}%</div>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Vehicle</th>
                  <th className="p-2.5 text-left">Type / Driver</th>
                  <th className="p-2.5 text-right">Fixed / Mo</th>
                  <th className="p-2.5 text-right">Km</th>
                  <th className="p-2.5 text-right">Revenue</th>
                  <th className="p-2.5 text-right">Running Cost</th>
                  <th className="p-2.5 text-right">Fixed Cost</th>
                  <th className="p-2.5 text-right">Net Profit</th>
                  <th className="p-2.5 text-right">₹/km</th>
                  <th className="p-2.5 text-right">Margin</th>
                  <th className="p-2.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {vehicleRows.length === 0 ? (
                  <tr><td colSpan="11" className="p-6 text-center text-slate-400">No vehicles found</td></tr>
                ) : (
                  vehicleRows.map((v) => {
                    const running = v.total_cost - v.fixed_cost;
                    return (
                      <tr key={v.vehicle_id} className="border-t border-slate-100">
                        <td className="p-2.5 font-semibold text-slate-800">{v.vehicle_number}</td>
                        <td className="p-2.5 text-slate-500">
                          {[v.vehicle_type, v.driver_name].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="p-2.5 text-right text-violet-700">{fmtINR(v.monthly_fixed_cost)}</td>
                        <td className="p-2.5 text-right">{Number(v.km_run || 0).toLocaleString('en-IN')}</td>
                        <td className="p-2.5 text-right text-emerald-700">{fmtINR(v.revenue)}</td>
                        <td className="p-2.5 text-right">{fmtINR(running)}</td>
                        <td className="p-2.5 text-right text-violet-700">{fmtINR(v.fixed_cost)}</td>
                        <td className={`p-2.5 text-right font-bold ${v.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {fmtINR(v.net_profit)}
                        </td>
                        <td className="p-2.5 text-right">₹{Number(v.profit_per_km || 0).toFixed(1)}</td>
                        <td className="p-2.5 text-right">{v.margin_pct}%</td>
                        <td className="p-2.5">
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${statusBadge(v.status)}`}>
                            {v.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Profit Heatmap (Vehicle x Month) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-100">
              <div className="text-sm font-semibold text-slate-800">Profit Heatmap (Vehicle × Month)</div>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Vehicle</th>
                  {heatmap.months.map((m) => (
                    <th key={m.key} className="p-2.5 text-right">{m.label}</th>
                  ))}
                  <th className="p-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {heatmap.rows.length === 0 ? (
                  <tr><td colSpan={heatmap.months.length + 2} className="p-6 text-center text-slate-400">No data</td></tr>
                ) : (
                  heatmap.rows.map((r) => (
                    <tr key={r.vehicle_id} className="border-t border-slate-100">
                      <td className="p-2.5 font-medium text-slate-800">{r.vehicle_number}</td>
                      {heatmap.months.map((m) => {
                        const val = Number(r.cells?.[m.key] || 0);
                        const cellCls =
                          val > 0
                            ? 'bg-emerald-50 text-emerald-800 font-medium'
                            : val < 0
                              ? 'bg-rose-50 text-rose-800 font-medium'
                              : 'text-slate-400';
                        return (
                          <td key={m.key} className={`p-2.5 text-right ${cellCls}`}>
                            {val === 0 ? '—' : fmtINR(val)}
                          </td>
                        );
                      })}
                      <td className={`p-2.5 text-right font-bold ${r.total_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {fmtINR(r.total_profit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: FIXED COSTS SETUP */}
      {subView === 'fixed-costs' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveFixedCost} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-800">
                  {editingId ? 'Edit Monthly / Yearly Fixed Cost' : 'Add Vehicle Fixed Cost (EMI, Insurance, Salary, Permits)'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Driver salary here allocates fixed monthly vehicle overhead to Fleet P&amp;L (separate from Driver Attendance/Payroll).
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!editingId && (
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Import Excel / CSV
                  </button>
                )}
                {editingId && (
                  <button type="button" onClick={resetForm} className="text-xs text-slate-500 hover:text-slate-800">
                    Cancel Edit
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="text-xs text-slate-600 space-y-1">
                <span>Vehicle *</span>
                <select
                  required
                  value={form.vehicle_id}
                  onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">Select vehicle...</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate || v.vehicle_number || v.name || v.id}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-slate-600 space-y-1">
                <span>Cost Head *</span>
                <select
                  value={form.cost_head}
                  onChange={(e) => setForm({ ...form, cost_head: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                >
                  {FIXED_COST_HEADS.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-slate-600 space-y-1">
                <span>Billing Cycle</span>
                <select
                  value={form.billing_cycle}
                  onChange={(e) => setForm({ ...form, billing_cycle: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                >
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly (÷ 12 per month)</option>
                </select>
              </label>

              <label className="text-xs text-slate-600 space-y-1">
                <span>Amount (₹) *</span>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  placeholder="e.g. 45000"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="text-xs text-slate-600 space-y-1">
                <span>Effective From (optional)</span>
                <input
                  type="date"
                  value={form.effective_from}
                  onChange={(e) => setForm({ ...form, effective_from: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="text-xs text-slate-600 space-y-1">
                <span>Effective To (optional)</span>
                <input
                  type="date"
                  value={form.effective_to}
                  onChange={(e) => setForm({ ...form, effective_to: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="text-xs text-slate-600 space-y-1 sm:col-span-2">
                <span>Notes</span>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Bank EMI, policy renewal, driver fixed pay..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  />
                  <span>Active in monthly P&amp;L</span>
                </label>
                <span>
                  Monthly allocation: <strong className="text-violet-700">{fmtINR(previewMonthly)}/mo</strong>
                </span>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingId ? 'Update Fixed Cost' : 'Add Fixed Cost'}
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Vehicle</th>
                  <th className="p-3 text-left">Cost Head</th>
                  <th className="p-3 text-left">Cycle</th>
                  <th className="p-3 text-right">Billed Amount</th>
                  <th className="p-3 text-right">Per Month</th>
                  <th className="p-3 text-left">Effective</th>
                  <th className="p-3 text-left">Status</th>
                  <th className="p-3 text-left">Notes</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {fixedCosts.length === 0 ? (
                  <tr><td colSpan="9" className="p-6 text-center text-slate-400">No fixed costs added yet</td></tr>
                ) : (
                  fixedCosts.map((fc) => (
                    <tr key={fc.id} className="border-t border-slate-100">
                      <td className="p-3 font-medium">{fc.vehicle_number}</td>
                      <td className="p-3">{fc.cost_head}</td>
                      <td className="p-3 capitalize">{fc.billing_cycle}</td>
                      <td className="p-3 text-right">{fmtINR(fc.amount)}</td>
                      <td className="p-3 text-right font-semibold text-violet-700">{fmtINR(fc.per_month_amount)}/mo</td>
                      <td className="p-3 text-slate-500">
                        {fc.effective_from ? String(fc.effective_from).slice(0, 10) : 'Always'}
                        {fc.effective_to ? ` → ${String(fc.effective_to).slice(0, 10)}` : ''}
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${fc.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                          {fc.is_active ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td className="p-3 text-slate-500 max-w-xs truncate">{fc.notes || '—'}</td>
                      <td className="p-3 text-right space-x-2">
                        <button type="button" onClick={() => handleEditFixedCost(fc)} className="text-blue-600 hover:underline">
                          Edit
                        </button>
                        <button type="button" onClick={() => handleDeleteFixedCost(fc.id)} className="text-rose-600 hover:underline">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 3: DATE-RANGE P&L */}
      {subView === 'date-pnl' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3 bg-white border border-slate-200 rounded-xl p-3">
            <span className="text-xs font-medium text-slate-600">Date Range:</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => onFromDateChange?.(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs bg-white"
              title="From Date"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => onToDateChange?.(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs bg-white"
              title="To Date"
            />
            {(fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  onFromDateChange?.('');
                  onToDateChange?.('');
                }}
                className="text-xs text-blue-600 hover:underline"
              >
                Clear Dates
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Total Revenue (Trips + Revenues)</div>
              <div className="text-2xl font-bold text-emerald-700">{fmtINR(pnlTotals.revenue)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Total Expenditure (Running + Prorated Fixed)</div>
              <div className="text-2xl font-bold text-rose-700">{fmtINR(pnlTotals.expense)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Net Profit / Loss</div>
              <div className={`text-2xl font-bold ${pnlTotals.net >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {fmtINR(pnlTotals.net)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs">
                <tr>
                  <th className="p-3 text-left">Vehicle</th>
                  <th className="p-3 text-right">Revenue</th>
                  <th className="p-3 text-right">Diesel</th>
                  <th className="p-3 text-right">Service &amp; Repairs</th>
                  <th className="p-3 text-right">Tyres</th>
                  <th className="p-3 text-right">Toll &amp; Bhatta</th>
                  <th className="p-3 text-right">Compliance</th>
                  <th className="p-3 text-right">Other</th>
                  <th className="p-3 text-right">Fixed</th>
                  <th className="p-3 text-right">Total Expense</th>
                  <th className="p-3 text-right">Net P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {pnlRows.length === 0 ? (
                  <tr><td colSpan="11" className="p-6 text-center text-slate-400">No vehicle data</td></tr>
                ) : (
                  pnlRows.map((row) => (
                    <tr key={row.vehicle_id} className="border-t border-slate-100">
                      <td className="p-3 font-medium">{row.vehicle_number || row.vehicle_id}</td>
                      <td className="p-3 text-right text-emerald-700">{fmtINR(row.total_revenue)}</td>
                      <td className="p-3 text-right">{fmtINR(row.diesel_cost)}</td>
                      <td className="p-3 text-right">{fmtINR(row.service_cost)}</td>
                      <td className="p-3 text-right">{fmtINR(row.tyre_cost)}</td>
                      <td className="p-3 text-right">{fmtINR(row.toll_bhatta_cost)}</td>
                      <td className="p-3 text-right">{fmtINR(row.compliance_cost)}</td>
                      <td className="p-3 text-right">{fmtINR(row.other_expenditure)}</td>
                      <td className="p-3 text-right text-violet-700">{fmtINR(row.fixed_cost)}</td>
                      <td className="p-3 text-right font-medium">{fmtINR(row.total_expense)}</td>
                      <td className={`p-3 text-right font-bold ${row.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {fmtINR(row.net_profit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ComplianceExcelModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Vehicle Fixed Costs (Excel / CSV)"
        sampleFilename="fixed-costs-template.xlsx"
        sampleRows={[
          {
            vehicle_number: vehicles[0]?.plate || vehicles[0]?.name || 'MH12FT1001',
            cost_head: 'Vehicle EMI',
            billing_cycle: 'monthly',
            amount: 42000,
            notes: 'Bank loan EMI',
          },
          {
            vehicle_number: vehicles[0]?.plate || vehicles[0]?.name || 'MH12FT1001',
            cost_head: 'Insurance',
            billing_cycle: 'yearly',
            amount: 48000,
            notes: 'Annual policy',
          },
        ]}
        onImportRows={async (parsedRows) => {
          const byNum = new Map();
          for (const v of vehicles) {
            const keys = [v.plate, v.vehicle_number, v.name].filter(Boolean);
            for (const k of keys) byNum.set(String(k).trim().toUpperCase(), v.id);
          }
          let successCount = 0;
          let failedCount = 0;
          for (const r of parsedRows) {
            const vNum = String(r.vehicle_number || r['Vehicle No.'] || r.vehicle || '').trim().toUpperCase();
            const vid = byNum.get(vNum);
            if (!vid) {
              failedCount++;
              continue;
            }
            try {
              await axiosInstance.post('/api/vehicle-compliance/fixed-costs', {
                vehicle_id: vid,
                cost_head: r.cost_head || r['Cost Head'] || 'Other',
                billing_cycle: String(r.billing_cycle || r.cycle || 'monthly').toLowerCase() === 'yearly' ? 'yearly' : 'monthly',
                amount: Number(r.amount || r.Amount || 0),
                notes: r.notes || r.Note || '',
                is_active: true,
              });
              successCount++;
            } catch {
              failedCount++;
            }
          }
          await onRefresh?.();
          return {
            successCount,
            failedCount,
            message: `Imported ${successCount} fixed cost rows${failedCount ? ` (${failedCount} skipped: vehicle not matched or invalid)` : ''}.`,
          };
        }}
      />
    </div>
  );
}
