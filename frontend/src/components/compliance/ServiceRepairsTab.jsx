import React, { useState } from 'react';
import axiosInstance from '../../api/axios';

const API_BASE = import.meta.env.VITE_API_URL || '';
const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function ServiceRepairsTab({ vehicles = [], rows = [], lists = {}, onSaved, onDelete, onError }) {
  const workTypes = lists.service_work_types || [
    'Periodic service',
    'Engine work',
    'Clutch and gearbox',
    'Brakes',
    'Suspension and springs',
    'Electrical',
    'Body and painting',
    'Battery',
    'Other',
  ];

  const [form, setForm] = useState({
    vehicle_id: '',
    service_date: new Date().toISOString().slice(0, 10),
    odometer: '',
    work_type: workTypes[0] || 'Periodic service',
    garage: '',
    parts_cost: '',
    labour_cost: '',
    notes: '',
    file: null,
  });
  const [saving, setSaving] = useState(false);

  const computedTotal = (Number(form.parts_cost || 0) + Number(form.labour_cost || 0)).toFixed(2);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => {
        if (v !== null && v !== undefined && v !== '') fd.append(k, v);
      });
      await axiosInstance.post('/api/vehicle-compliance/services', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setForm({
        ...form,
        odometer: '',
        garage: '',
        parts_cost: '',
        labour_cost: '',
        notes: '',
        file: null,
      });
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save service job');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <h2 className="font-semibold text-slate-800">Log Service / Repair Job Card</h2>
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
            value={form.service_date}
            onChange={(e) => setForm({ ...form, service_date: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Odometer (km)"
            value={form.odometer}
            onChange={(e) => setForm({ ...form, odometer: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <select
            value={form.work_type}
            onChange={(e) => setForm({ ...form, work_type: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          >
            {workTypes.map((wt) => (
              <option key={wt} value={wt}>{wt}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Garage / Workshop"
            value={form.garage}
            onChange={(e) => setForm({ ...form, garage: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Parts (₹)"
            value={form.parts_cost}
            onChange={(e) => setForm({ ...form, parts_cost: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Labour (₹)"
            value={form.labour_cost}
            onChange={(e) => setForm({ ...form, labour_cost: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <div className="border border-slate-200 bg-slate-50 rounded-lg px-3 py-2 text-sm text-slate-700 flex items-center justify-between">
            <span className="text-xs text-slate-500">Total:</span>
            <span className="font-semibold">₹{computedTotal}</span>
          </div>
          <input
            type="text"
            placeholder="Notes"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm md:col-span-2"
          />
          <input
            type="file"
            onChange={(e) => setForm({ ...form, file: e.target.files?.[0] || null })}
            className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm md:col-span-2"
          />
        </div>
        <button
          disabled={saving}
          type="submit"
          className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Service Job'}
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="p-3 text-left">Date</th>
              <th className="p-3 text-left">Vehicle No.</th>
              <th className="p-3 text-right">Odometer</th>
              <th className="p-3 text-left">Work</th>
              <th className="p-3 text-left">Garage</th>
              <th className="p-3 text-right">Parts (₹)</th>
              <th className="p-3 text-right">Labour (₹)</th>
              <th className="p-3 text-right">Total (₹)</th>
              <th className="p-3 text-left">Bill</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan="10" className="p-6 text-center text-slate-400">No service jobs logged</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="p-3">{String(r.service_date).slice(0, 10)}</td>
                  <td className="p-3 font-medium">{r.vehicle_number}</td>
                  <td className="p-3 text-right">{r.odometer ? Number(r.odometer).toLocaleString('en-IN') : '-'}</td>
                  <td className="p-3">{r.work_type}</td>
                  <td className="p-3">{r.garage || '-'}</td>
                  <td className="p-3 text-right">{fmtINR(r.parts_cost)}</td>
                  <td className="p-3 text-right">{fmtINR(r.labour_cost)}</td>
                  <td className="p-3 text-right font-semibold">{fmtINR(r.total_cost)}</td>
                  <td className="p-3">
                    {r.receipt_url ? (
                      <a href={`${API_BASE}${r.receipt_url}`} target="_blank" rel="noreferrer" className="text-blue-600 underline text-xs">
                        View
                      </a>
                    ) : '-'}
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
