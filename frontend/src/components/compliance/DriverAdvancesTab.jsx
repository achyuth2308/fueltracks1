import React, { useState } from 'react';
import axiosInstance from '../../api/axios';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function DriverAdvancesTab({
  rows = [],
  drivers = [],
  lists = {},
  onSaved,
  onError,
}) {
  const paymentModes = lists.driver_payment_modes || ['Cash', 'UPI', 'Bank transfer', 'Salary cut'];
  const [form, setForm] = useState({
    entry_date: new Date().toISOString().slice(0, 10),
    driver_id: '',
    entry_type: 'Advance given',
    amount: '',
    payment_mode: paymentModes[0] || 'Cash',
    note: '',
  });
  const [driverFilter, setDriverFilter] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.driver_id || !form.amount) {
      onError?.('Driver and amount are required');
      return;
    }
    setSaving(true);
    try {
      await axiosInstance.post('/api/vehicle-compliance/driver-advances', form);
      setForm((prev) => ({ ...prev, amount: '', note: '' }));
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save advance entry');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this advance/recovery entry?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/driver-advances/${id}`);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete entry');
    }
  };

  const filtered = rows.filter((r) => !driverFilter || String(r.driver_id) === String(driverFilter));

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-slate-800">Record Advance / Recovery</h2>
            <p className="text-xs text-slate-500">
              Track advances given and recoveries. Salary cuts marked Paid in the Salary tab are also recorded here automatically.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Add Entry'}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <input
            type="date"
            required
            value={form.entry_date}
            onChange={(e) => setForm({ ...form, entry_date: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <select
            required
            value={form.driver_id}
            onChange={(e) => setForm({ ...form, driver_id: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            <option value="">Select Driver *</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>{d.driver_code} · {d.name}</option>
            ))}
          </select>
          <select
            value={form.entry_type}
            onChange={(e) => setForm({ ...form, entry_type: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            <option value="Advance given">Advance given</option>
            <option value="Recovered">Recovered</option>
          </select>
          <input
            type="number"
            min="0"
            required
            placeholder="Amount (₹) *"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <select
            value={form.payment_mode}
            onChange={(e) => setForm({ ...form, payment_mode: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            {paymentModes.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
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
          <div className="font-semibold text-sm text-slate-800">Advances &amp; Recovery Ledger ({filtered.length})</div>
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
                <th className="p-2.5 text-left">Type</th>
                <th className="p-2.5 text-right">Amount</th>
                <th className="p-2.5 text-left">Mode</th>
                <th className="p-2.5 text-left">Note</th>
                <th className="p-2.5 text-right">Running Balance</th>
                <th className="p-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">No advance entries yet.</td></tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="p-2.5 text-slate-700">{String(r.entry_date).slice(0, 10)}</td>
                    <td className="p-2.5 font-medium text-slate-900">{r.driver_code} · {r.driver_name}</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        r.entry_type === 'Advance given' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {r.entry_type}
                      </span>
                    </td>
                    <td className="p-2.5 text-right font-medium text-slate-800">{fmtINR(r.amount)}</td>
                    <td className="p-2.5 text-slate-600">{r.payment_mode}</td>
                    <td className="p-2.5 text-slate-500">{r.note || '—'}</td>
                    <td className="p-2.5 text-right font-semibold text-blue-700">{fmtINR(r.running_balance)}</td>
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
