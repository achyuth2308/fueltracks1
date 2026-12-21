import React, { useState } from 'react';
import axiosInstance from '../../api/axios';
import { exportWorkbook } from '../../utils/complianceExcel';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function DieselLogTab({ vehicles = [], rows = [], onSaved, onDelete, onError }) {
  const [form, setForm] = useState({
    vehicle_id: '',
    log_date: new Date().toISOString().slice(0, 10),
    odometer: '',
    litres: '',
    rate_per_litre: '',
    pump_place: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const computedAmount =
    form.litres && form.rate_per_litre
      ? (Number(form.litres) * Number(form.rate_per_litre)).toFixed(2)
      : '0.00';

  const totalLitres = rows.reduce((s, r) => s + Number(r.litres || 0), 0);
  const totalAmount = rows.reduce((s, r) => s + Number(r.total_amount || 0), 0);
  const totalKm = rows.reduce((s, r) => s + Number(r.km_since_last_fill || 0), 0);
  const mileageLitres = rows.reduce((s, r) => s + (r.km_since_last_fill ? Number(r.litres || 0) : 0), 0);
  const avgMileage = mileageLitres > 0 ? (totalKm / mileageLitres).toFixed(2) : '—';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axiosInstance.post('/api/vehicle-compliance/diesel-logs', {
        ...form,
        total_amount: Number(computedAmount),
      });
      setForm({
        ...form,
        odometer: '',
        litres: '',
        rate_per_litre: '',
        pump_place: '',
        notes: '',
      });
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save diesel log');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Litres</div>
          <div className="text-lg font-bold text-slate-900">{totalLitres.toLocaleString('en-IN')} L</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Diesel Spend</div>
          <div className="text-lg font-bold text-slate-900">{fmtINR(totalAmount)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Avg Mileage</div>
          <div className="text-lg font-bold text-blue-700">{avgMileage === '—' ? '—' : `${avgMileage} km/L`}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Logged Fills</div>
          <div className="text-lg font-bold text-slate-900">{rows.length}</div>
        </div>
      </div>

      {/* Add Diesel Entry Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <h2 className="font-semibold text-slate-800">Log Diesel Fill &amp; Mileage</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            required
            value={form.vehicle_id}
            onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">Select Vehicle *</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>{v.plate || v.name || v.id}</option>
            ))}
          </select>
          <input
            type="date"
            required
            value={form.log_date}
            onChange={(e) => setForm({ ...form, log_date: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            required
            placeholder="Odometer (km) *"
            value={form.odometer}
            onChange={(e) => setForm({ ...form, odometer: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            required
            placeholder="Litres *"
            value={form.litres}
            onChange={(e) => setForm({ ...form, litres: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            required
            placeholder="Rate (₹/L) *"
            value={form.rate_per_litre}
            onChange={(e) => setForm({ ...form, rate_per_litre: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <div className="border border-slate-200 bg-slate-50 rounded-lg px-3 py-2 text-sm text-slate-700 flex items-center justify-between">
            <span className="text-xs text-slate-500">Amount:</span>
            <span className="font-semibold">₹{computedAmount}</span>
          </div>
          <input
            type="text"
            placeholder="Pump / Place"
            value={form.pump_place}
            onChange={(e) => setForm({ ...form, pump_place: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Notes"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <button
          disabled={saving}
          type="submit"
          className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Diesel Entry'}
        </button>
      </form>

      {/* Diesel Log Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-semibold text-slate-800 text-sm">Diesel Log ({rows.length})</h3>
          <button
            type="button"
            onClick={() =>
              exportWorkbook(
                [
                  {
                    name: 'Diesel Log',
                    rows: rows.map((r) => ({
                      Date: String(r.log_date || '').slice(0, 10),
                      'Vehicle No.': r.vehicle_number || '',
                      Odometer: r.odometer || 0,
                      Litres: r.litres || 0,
                      'Rate (₹/L)': r.rate_per_litre || 0,
                      'Amount (₹)': r.total_amount || 0,
                      'Pump / Place': r.pump_place || '',
                      'Km Since Last Fill': r.km_since_last_fill ?? '',
                      'Mileage (km/L)': r.mileage_kmpl ?? '',
                      Notes: r.notes || '',
                    })),
                  },
                ],
                'diesel-log.xlsx'
              )
            }
            className="border border-slate-300 bg-white text-slate-700 rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
          >
            Export Excel
          </button>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="p-3 text-left">Date</th>
              <th className="p-3 text-left">Vehicle No.</th>
              <th className="p-3 text-right">Odometer</th>
              <th className="p-3 text-right">Litres</th>
              <th className="p-3 text-right">Rate (₹/L)</th>
              <th className="p-3 text-right">Amount (₹)</th>
              <th className="p-3 text-left">Pump / Place</th>
              <th className="p-3 text-right">Km Since Last Fill</th>
              <th className="p-3 text-right">Mileage (km/L)</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan="10" className="p-6 text-center text-slate-400">No diesel entries logged</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="p-3">{String(r.log_date).slice(0, 10)}</td>
                  <td className="p-3 font-medium">{r.vehicle_number}</td>
                  <td className="p-3 text-right">{Number(r.odometer || 0).toLocaleString('en-IN')}</td>
                  <td className="p-3 text-right">{Number(r.litres || 0).toFixed(2)}</td>
                  <td className="p-3 text-right">₹{Number(r.rate_per_litre || 0).toFixed(2)}</td>
                  <td className="p-3 text-right font-semibold">{fmtINR(r.total_amount)}</td>
                  <td className="p-3">{r.pump_place || '-'}</td>
                  <td className="p-3 text-right">
                    {r.km_since_last_fill !== null && r.km_since_last_fill !== undefined
                      ? Number(r.km_since_last_fill).toLocaleString('en-IN')
                      : '-'}
                  </td>
                  <td className="p-3 text-right font-medium text-blue-700">
                    {r.mileage_kmpl !== null && r.mileage_kmpl !== undefined ? `${Number(r.mileage_kmpl).toFixed(2)}` : '-'}
                  </td>
                  <td className="p-3 text-right">
                    <button onClick={() => onDelete?.(r.id)} className="text-rose-600 hover:underline text-xs">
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
  );
}
