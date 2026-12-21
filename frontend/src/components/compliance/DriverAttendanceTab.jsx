import React, { useState } from 'react';
import axiosInstance from '../../api/axios';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const STATUS_OPTIONS = ['On trip', 'Standby / Yard', 'Leave', 'Absent'];

export default function DriverAttendanceTab({
  rows = [],
  drivers = [],
  vehicles = [],
  onSaved,
  onError,
}) {
  const [form, setForm] = useState({
    attendance_date: new Date().toISOString().slice(0, 10),
    driver_id: '',
    status: 'On trip',
    vehicle_id: '',
    route_work: '',
    bhatta_amount: '',
    note: '',
  });
  const [driverFilter, setDriverFilter] = useState('');
  const [saving, setSaving] = useState(false);

  const handleDriverPick = (driverId) => {
    const drv = drivers.find((d) => String(d.id) === String(driverId));
    setForm((prev) => ({
      ...prev,
      driver_id: driverId,
      vehicle_id: drv?.vehicle_id || prev.vehicle_id,
      bhatta_amount: prev.status === 'On trip' && drv ? String(drv.bhatta_per_day || 0) : '0',
    }));
  };

  const handleStatusChange = (status) => {
    const drv = drivers.find((d) => String(d.id) === String(form.driver_id));
    setForm((prev) => ({
      ...prev,
      status,
      bhatta_amount: status === 'On trip' && drv ? String(drv.bhatta_per_day || 0) : '0',
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.driver_id) {
      onError?.('Please select a driver');
      return;
    }
    setSaving(true);
    try {
      await axiosInstance.post('/api/vehicle-compliance/driver-attendance', form);
      setForm((prev) => ({ ...prev, route_work: '', note: '' }));
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save attendance');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this attendance entry?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/driver-attendance/${id}`);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete attendance entry');
    }
  };

  const filtered = rows.filter((r) => !driverFilter || String(r.driver_id) === String(driverFilter));

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-slate-800">Mark Daily Attendance &amp; Bhatta</h2>
            <p className="text-xs text-slate-500">
              Bhatta auto-fills from the driver&apos;s daily rate when status is &quot;On trip&quot;. Marking the same date updates the day&apos;s entry.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Attendance'}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          <input
            type="date"
            required
            value={form.attendance_date}
            onChange={(e) => setForm({ ...form, attendance_date: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <select
            required
            value={form.driver_id}
            onChange={(e) => handleDriverPick(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            <option value="">Select Driver *</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>{d.driver_code} · {d.name}</option>
            ))}
          </select>
          <select
            value={form.status}
            onChange={(e) => handleStatusChange(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            {STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
          <select
            value={form.vehicle_id}
            onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            <option value="">Vehicle (Optional)</option>
            {vehicles.map((v) => (
              <option key={v.vehicle_id || v.id} value={v.vehicle_id || v.id}>
                {v.vehicle_number || v.plate || v.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Route / Work"
            value={form.route_work}
            onChange={(e) => setForm({ ...form, route_work: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <input
            type="number"
            min="0"
            placeholder="Bhatta (₹)"
            value={form.bhatta_amount}
            onChange={(e) => setForm({ ...form, bhatta_amount: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder="Note"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="font-semibold text-sm text-slate-800">Attendance Log ({filtered.length})</div>
          <select
            value={driverFilter}
            onChange={(e) => setDriverFilter(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="">All Drivers</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>{d.driver_code} · {d.name}</option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-2.5 text-left">Date</th>
                <th className="p-2.5 text-left">Driver</th>
                <th className="p-2.5 text-left">Status</th>
                <th className="p-2.5 text-left">Vehicle</th>
                <th className="p-2.5 text-left">Route / Work</th>
                <th className="p-2.5 text-right">Bhatta</th>
                <th className="p-2.5 text-left">Note</th>
                <th className="p-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">No attendance records yet.</td></tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="p-2.5 text-slate-700">{String(r.attendance_date).slice(0, 10)}</td>
                    <td className="p-2.5 font-medium text-slate-900">{r.driver_code} · {r.driver_name}</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        r.status === 'On trip' ? 'bg-emerald-100 text-emerald-800'
                          : r.status === 'Standby / Yard' ? 'bg-blue-100 text-blue-800'
                            : r.status === 'Leave' ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                      }`}>
                        {r.status}
                      </span>
                    </td>
                    <td className="p-2.5 text-slate-600">{r.vehicle_number || '—'}</td>
                    <td className="p-2.5 text-slate-600">{r.route_work || '—'}</td>
                    <td className="p-2.5 text-right font-medium text-slate-800">{fmtINR(r.bhatta_amount)}</td>
                    <td className="p-2.5 text-slate-500">{r.note || '—'}</td>
                    <td className="p-2.5 text-right">
                      <button type="button" onClick={() => handleDelete(r.id)} className="text-rose-600 hover:underline">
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
    </div>
  );
}
