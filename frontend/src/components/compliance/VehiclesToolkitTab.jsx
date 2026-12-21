import React, { useState } from 'react';
import axiosInstance from '../../api/axios';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function VehiclesToolkitTab({ rows = [], lists = {}, settings = {}, onSaved, onError }) {
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  const vehicleTypes = lists.vehicle_types || [];
  const cf1Label = settings.custom_field_1_label || 'Custom Field 1';
  const cf2Label = settings.custom_field_2_label || 'Custom Field 2';

  const startEdit = (row) => {
    setEditingId(row.vehicle_id);
    setForm({
      vehicle_type: row.vehicle_type || '',
      model_year: row.model_year || '',
      capacity_tonnes: row.capacity_tonnes ?? '',
      ownership_type: row.ownership_type || 'Own',
      usual_driver: row.usual_driver || '',
      odometer_now: row.odometer_now ?? 0,
      service_interval_km: row.service_interval_km ?? 25000,
      custom_field_1: row.custom_field_1 || '',
      custom_field_2: row.custom_field_2 || '',
    });
  };

  const handleSave = async (vehicleId) => {
    setSaving(true);
    try {
      await axiosInstance.put(`/api/vehicle-compliance/vehicles/${vehicleId}/profile`, form);
      setEditingId(null);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to update vehicle profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 className="font-semibold text-slate-800">Vehicles Master &amp; Service Tracker</h2>
          <p className="text-xs text-slate-500">
            Update odometer, vehicle type, model year, and service interval; spend &amp; due dates calculate automatically.
          </p>
        </div>
      </div>

      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="p-2.5 text-left">Vehicle No.</th>
            <th className="p-2.5 text-left">Type</th>
            <th className="p-2.5 text-right">Year</th>
            <th className="p-2.5 text-right">Cap (t)</th>
            <th className="p-2.5 text-left">Own / Attached</th>
            <th className="p-2.5 text-left">Usual Driver</th>
            <th className="p-2.5 text-right">Odometer Now</th>
            <th className="p-2.5 text-right">Service Every (km)</th>
            <th className="p-2.5 text-right">Diesel (₹)</th>
            <th className="p-2.5 text-right">Service &amp; Repairs (₹)</th>
            <th className="p-2.5 text-right">Tyres (₹)</th>
            <th className="p-2.5 text-right">Total Spent (₹)</th>
            <th className="p-2.5 text-right">Trips</th>
            <th className="p-2.5 text-right">Trip Freight</th>
            <th className="p-2.5 text-right">Trip Profit</th>
            <th className="p-2.5 text-right">Last Service</th>
            <th className="p-2.5 text-right">Next Service</th>
            <th className="p-2.5 text-right">Km to Service</th>
            <th className="p-2.5 text-center">Papers Due</th>
            <th className="p-2.5 text-left">Status</th>
            <th className="p-2.5 text-left">{cf1Label}</th>
            <th className="p-2.5 text-left">{cf2Label}</th>
            <th className="p-2.5 text-right">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan="23" className="p-6 text-center text-slate-400">No vehicles found</td></tr>
          ) : (
            rows.map((r) => {
              const isEdit = editingId === r.vehicle_id;
              return (
                <tr key={r.vehicle_id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="p-2.5 font-medium text-slate-900 whitespace-nowrap">{r.vehicle_number}</td>
                  <td className="p-2.5">
                    {isEdit ? (
                      <select
                        value={form.vehicle_type}
                        onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 text-xs"
                      >
                        <option value="">Select</option>
                        {vehicleTypes.map((vt) => (
                          <option key={vt} value={vt}>{vt}</option>
                        ))}
                      </select>
                    ) : (
                      r.vehicle_type || '-'
                    )}
                  </td>
                  <td className="p-2.5 text-right">
                    {isEdit ? (
                      <input
                        type="number"
                        value={form.model_year}
                        onChange={(e) => setForm({ ...form, model_year: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-16 text-right text-xs"
                      />
                    ) : (
                      r.model_year || '-'
                    )}
                  </td>
                  <td className="p-2.5 text-right">
                    {isEdit ? (
                      <input
                        type="number"
                        step="0.1"
                        value={form.capacity_tonnes}
                        onChange={(e) => setForm({ ...form, capacity_tonnes: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-16 text-right text-xs"
                      />
                    ) : (
                      r.capacity_tonnes ?? '-'
                    )}
                  </td>
                  <td className="p-2.5">
                    {isEdit ? (
                      <select
                        value={form.ownership_type}
                        onChange={(e) => setForm({ ...form, ownership_type: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 text-xs"
                      >
                        <option value="Own">Own</option>
                        <option value="Attached">Attached</option>
                      </select>
                    ) : (
                      r.ownership_type || 'Own'
                    )}
                  </td>
                  <td className="p-2.5">
                    {isEdit ? (
                      <input
                        type="text"
                        value={form.usual_driver}
                        onChange={(e) => setForm({ ...form, usual_driver: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-24 text-xs"
                      />
                    ) : (
                      r.usual_driver || '-'
                    )}
                  </td>
                  <td className="p-2.5 text-right">
                    {isEdit ? (
                      <input
                        type="number"
                        value={form.odometer_now}
                        onChange={(e) => setForm({ ...form, odometer_now: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-24 text-right text-xs"
                      />
                    ) : (
                      Number(r.odometer_now || 0).toLocaleString('en-IN')
                    )}
                  </td>
                  <td className="p-2.5 text-right">
                    {isEdit ? (
                      <input
                        type="number"
                        value={form.service_interval_km}
                        onChange={(e) => setForm({ ...form, service_interval_km: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-20 text-right text-xs"
                      />
                    ) : (
                      Number(r.service_interval_km || 25000).toLocaleString('en-IN')
                    )}
                  </td>
                  <td className="p-2.5 text-right">{fmtINR(r.diesel_cost)}</td>
                  <td className="p-2.5 text-right">{fmtINR(r.service_cost)}</td>
                  <td className="p-2.5 text-right">{fmtINR(r.tyre_cost)}</td>
                  <td className="p-2.5 text-right font-semibold">{fmtINR(r.total_spent)}</td>
                  <td className="p-2.5 text-right">{r.trip_count || 0}</td>
                  <td className="p-2.5 text-right text-blue-700">{fmtINR(r.trip_freight)}</td>
                  <td className={`p-2.5 text-right font-semibold ${(r.trip_profit || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {fmtINR(r.trip_profit)}
                  </td>
                  <td className="p-2.5 text-right">
                    {r.last_service_km !== null ? Number(r.last_service_km).toLocaleString('en-IN') : '-'}
                  </td>
                  <td className="p-2.5 text-right">
                    {r.next_service_km !== null ? Number(r.next_service_km).toLocaleString('en-IN') : '-'}
                  </td>
                  <td className="p-2.5 text-right font-medium">
                    {r.km_to_service !== null ? Number(r.km_to_service).toLocaleString('en-IN') : '-'}
                  </td>
                  <td className="p-2.5 text-center">
                    <span className={`px-2 py-0.5 rounded-full font-medium ${
                      r.papers_due_count > 0 ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {r.papers_due_count}
                    </span>
                  </td>
                  <td className="p-2.5 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded-full font-medium ${
                      r.status === 'Service now' || r.status === 'Papers due'
                        ? 'bg-rose-100 text-rose-800'
                        : r.status.startsWith('Service in') || r.status === 'Log a Periodic service'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {r.status}
                    </span>
                  </td>
                  <td className="p-2.5">
                    {isEdit ? (
                      <input
                        type="text"
                        value={form.custom_field_1}
                        onChange={(e) => setForm({ ...form, custom_field_1: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-24 text-xs"
                      />
                    ) : (
                      r.custom_field_1 || '-'
                    )}
                  </td>
                  <td className="p-2.5">
                    {isEdit ? (
                      <input
                        type="text"
                        value={form.custom_field_2}
                        onChange={(e) => setForm({ ...form, custom_field_2: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1 w-24 text-xs"
                      />
                    ) : (
                      r.custom_field_2 || '-'
                    )}
                  </td>
                  <td className="p-2.5 text-right whitespace-nowrap">
                    {isEdit ? (
                      <div className="flex gap-1 justify-end">
                        <button
                          disabled={saving}
                          onClick={() => handleSave(r.vehicle_id)}
                          className="bg-blue-600 text-white px-2 py-1 rounded text-xs hover:bg-blue-700"
                        >
                          Save
                        </button>
                        <button
                          onClick={() => setEditingId(null)}
                          className="bg-slate-200 text-slate-700 px-2 py-1 rounded text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => startEdit(r)}
                        className="text-blue-600 hover:underline font-medium"
                      >
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
