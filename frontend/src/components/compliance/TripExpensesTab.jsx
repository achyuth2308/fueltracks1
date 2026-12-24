import React, { useState } from 'react';
import axiosInstance from '../../api/axios';
import SearchableSelect from '../ui/SearchableSelect';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function TripExpensesTab({
  rows = [],
  trips = [],
  summary = {},
  lists = {},
  onSaved,
  onError,
}) {
  const expenseHeads = lists.trip_expense_heads || ['Repair on road', 'Tyre puncture', 'Parking', 'Weighbridge', 'Extra loading', 'Extra diesel', 'Other'];
  const paidByModes = lists.paid_by_modes || ['Cash', 'UPI', 'Driver advance'];

  const [form, setForm] = useState({
    expense_date: new Date().toISOString().slice(0, 10),
    trip_id: '',
    expense_head: expenseHeads[0] || 'Repair on road',
    amount: '',
    paid_by: paidByModes[0] || 'Cash',
    note: '',
  });
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.trip_id) {
      onError?.('Please select a Trip ID');
      return;
    }
    setSaving(true);
    try {
      await axiosInstance.post('/api/vehicle-compliance/trip-expenses', form);
      setForm((prev) => ({ ...prev, amount: '', note: '' }));
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to add trip expense');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this trip expense entry?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/trip-expenses/${id}`);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete trip expense');
    }
  };

  return (
    <div className="space-y-6">
      {/* 6 Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Entries (30d)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{summary.entries_30d || 0}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Amount (30d)</div>
          <div className="text-lg font-bold text-blue-700 mt-1">{fmtINR(summary.amount_30d)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Road Repairs (all)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(summary.road_repairs_all)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Punctures (all)</div>
          <div className="text-lg font-bold text-amber-700 mt-1">{summary.punctures_count_all || 0}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Driver Advance (all)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(summary.driver_advance_all)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">All Time ({summary.all_time_count || 0})</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(summary.all_time_amount)}</div>
        </div>
      </div>

      {/* Add Trip Expense Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-slate-800">Log Extra Road Expense</h2>
            <p className="text-xs text-slate-500">Amounts logged here automatically add to Extra Log (₹) on the matching Trip.</p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : '+ Add Expense'}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Date *</label>
            <input
              type="date"
              required
              value={form.expense_date}
              onChange={(e) => setForm({ ...form, expense_date: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-500 mb-1">Trip ID *</label>
            <SearchableSelect
              value={form.trip_id}
              onChange={(val) => setForm({ ...form, trip_id: val })}
              options={trips.map((t) => ({
                value: t.id,
                label: `${t.trip_code} · ${t.vehicle_number} · ${[t.from_location, t.to_location].filter(Boolean).join('→') || t.party_name || ''}`,
              }))}
              placeholder="Select trip..."
              searchPlaceholder="Search trip or vehicle..."
              emptyMessage="No matching trips"
              usePortal={true}
              listMaxHeight="320px"
              searchIconSize={16}
              searchBoxStyle={{ padding: '8px 12px', gap: '8px', borderRadius: '8px' }}
              searchInputStyle={{ fontSize: '14px' }}
              triggerStyle={{
                padding: '6px 10px',
                fontSize: '14px',
                borderRadius: '8px',
                color: form.trip_id ? '#0F172A' : '#64748B',
              }}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Expense Head *</label>
            <select
              value={form.expense_head}
              onChange={(e) => setForm({ ...form, expense_head: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              {expenseHeads.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Amount (₹) *</label>
            <input
              type="number"
              step="0.01"
              required
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Paid By</label>
            <select
              value={form.paid_by}
              onChange={(e) => setForm({ ...form, paid_by: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              {paidByModes.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div className="col-span-2 md:col-span-6">
            <label className="block text-xs text-slate-500 mb-1">Note</label>
            <input
              type="text"
              placeholder="Optional note (e.g. Tyre shop name, breakdown location)"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
        </div>
      </form>

      {/* Expenses Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
            <tr>
              <th className="px-3 py-2 text-left">Date</th>
              <th className="px-3 py-2 text-left">Trip ID</th>
              <th className="px-3 py-2 text-left">Vehicle</th>
              <th className="px-3 py-2 text-left">Expense Head</th>
              <th className="px-3 py-2 text-right">Amount (₹)</th>
              <th className="px-3 py-2 text-left">Paid By</th>
              <th className="px-3 py-2 text-left">Note</th>
              <th className="px-3 py-2 text-left">Month</th>
              <th className="px-3 py-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-slate-400">No trip expenses logged yet.</td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 whitespace-nowrap">{String(r.expense_date).slice(0, 10)}</td>
                  <td className="px-3 py-2 font-medium text-slate-800">{r.trip_code}</td>
                  <td className="px-3 py-2">{r.vehicle_number}</td>
                  <td className="px-3 py-2">{r.expense_head}</td>
                  <td className="px-3 py-2 text-right font-semibold">{fmtINR(r.amount)}</td>
                  <td className="px-3 py-2">{r.paid_by}</td>
                  <td className="px-3 py-2 text-slate-500">{r.note || '—'}</td>
                  <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.month_label}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleDelete(r.id)}
                      className="text-red-600 hover:underline text-xs"
                    >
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
