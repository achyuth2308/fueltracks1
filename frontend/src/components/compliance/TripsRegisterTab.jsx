import React, { useState } from 'react';
import axiosInstance from '../../api/axios';
import { generateLrBiltyPdf } from '../../utils/transportDocsPdf';
import { buildWhatsAppUrl, exportWorkbook } from '../../utils/complianceExcel';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const POD_OPTIONS = ['Pending', 'Sent to party', 'Received'];
const PAYMENT_TYPES = ['To be billed', 'To pay', 'Paid'];
const MILESTONE_STATUSES = ['Loaded', 'In transit', 'Reached', 'Unloaded', 'Delivered'];

const emptyForm = (defaultVehicleId = '') => ({
  trip_code: '',
  trip_date: new Date().toISOString().slice(0, 10),
  vehicle_id: defaultVehicleId,
  driver_name: '',
  from_location: '',
  to_location: '',
  distance_km: '',
  party_name: '',
  load_tonnes: '',
  freight_amount: '',
  advance_amount: '',
  diesel_amount: '',
  toll_amount: '',
  bhatta_other_amount: '',
  pod_status: 'Pending',
  payment_type: 'To be billed',
  custom_field_1: '',
  custom_field_2: '',
});

export default function TripsRegisterTab({
  rows = [],
  vehicles = [],
  selectedVehicleId = '',
  settings = {},
  onSaved,
  onError,
}) {
  const [form, setForm] = useState(() => emptyForm(selectedVehicleId));
  const [podFilter, setPodFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  // Delivery Milestones Modal State
  const [milestoneTrip, setMilestoneTrip] = useState(null);
  const [milestones, setMilestones] = useState([]);
  const [loadingMilestones, setLoadingMilestones] = useState(false);
  const [milestoneForm, setMilestoneForm] = useState({
    milestone_date: new Date().toISOString().slice(0, 10),
    status: 'In transit',
    place: '',
    note: '',
  });
  const [savingMilestone, setSavingMilestone] = useState(false);

  const cf1Label = settings.custom_field_1_label || 'Custom Field 1';
  const cf2Label = settings.custom_field_2_label || 'Custom Field 2';

  const handleVehiclePick = (vehicleId) => {
    const v = vehicles.find((x) => String(x.vehicle_id) === String(vehicleId));
    setForm((prev) => ({
      ...prev,
      vehicle_id: vehicleId,
      driver_name: prev.driver_name || v?.usual_driver || '',
    }));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axiosInstance.post('/api/vehicle-compliance/trips', form);
      setForm(emptyForm(selectedVehicleId));
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save trip');
    } finally {
      setSaving(false);
    }
  };

  const handlePodChange = async (tripId, podStatus) => {
    try {
      await axiosInstance.put(`/api/vehicle-compliance/trips/${tripId}`, { pod_status: podStatus });
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to update POD status');
    }
  };

  const handlePaymentTypeChange = async (tripId, paymentType) => {
    try {
      await axiosInstance.put(`/api/vehicle-compliance/trips/${tripId}`, { payment_type: paymentType });
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to update payment type');
    }
  };

  const openMilestones = async (trip) => {
    setMilestoneTrip(trip);
    setMilestoneForm({
      milestone_date: new Date().toISOString().slice(0, 10),
      status: trip.delivery_status === 'Delivered' ? 'Delivered' : 'In transit',
      place: '',
      note: '',
    });
    setLoadingMilestones(true);
    try {
      const res = await axiosInstance.get(`/api/vehicle-compliance/trips/${trip.id}/milestones`);
      setMilestones(res.data?.data || []);
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to load milestones');
    } finally {
      setLoadingMilestones(false);
    }
  };

  const handleAddMilestone = async (e) => {
    e.preventDefault();
    if (!milestoneTrip) return;
    setSavingMilestone(true);
    try {
      await axiosInstance.post(`/api/vehicle-compliance/trips/${milestoneTrip.id}/milestones`, milestoneForm);
      const res = await axiosInstance.get(`/api/vehicle-compliance/trips/${milestoneTrip.id}/milestones`);
      setMilestones(res.data?.data || []);
      setMilestoneForm((prev) => ({ ...prev, place: '', note: '' }));
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to add milestone');
    } finally {
      setSavingMilestone(false);
    }
  };

  const handleDeleteMilestone = async (milestoneId) => {
    if (!milestoneTrip) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/trip-milestones/${milestoneId}`);
      const res = await axiosInstance.get(`/api/vehicle-compliance/trips/${milestoneTrip.id}/milestones`);
      setMilestones(res.data?.data || []);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete milestone');
    }
  };

  const handleDelete = async (tripId) => {
    if (!window.confirm('Delete this trip and its linked road expenses?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/trips/${tripId}`);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete trip');
    }
  };

  const filtered = rows.filter((r) => {
    if (podFilter && r.pod_status !== podFilter) return false;
    if (paymentFilter && (r.payment_type || 'To be billed') !== paymentFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      const hay = `${r.trip_code} ${r.vehicle_number} ${r.driver_name || ''} ${r.from_location || ''} ${r.to_location || ''} ${r.party_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Add Trip Form */}
      <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-slate-800">Log New Trip &amp; Freight</h2>
            <p className="text-xs text-slate-500">Leave Trip ID blank to auto-generate (e.g. TR-1001). Extra road costs from Trip Expenses auto-sum here.</p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : '+ Add Trip'}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Trip ID (optional)</label>
            <input
              type="text"
              placeholder="Auto (TR-1001)"
              value={form.trip_code}
              onChange={(e) => setForm({ ...form, trip_code: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Date *</label>
            <input
              type="date"
              required
              value={form.trip_date}
              onChange={(e) => setForm({ ...form, trip_date: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Vehicle</label>
            <select
              value={form.vehicle_id}
              onChange={(e) => handleVehiclePick(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              <option value="">Select vehicle</option>
              {vehicles.map((v) => (
                <option key={v.vehicle_id} value={v.vehicle_id}>{v.vehicle_number}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Driver</label>
            <input
              type="text"
              value={form.driver_name}
              onChange={(e) => setForm({ ...form, driver_name: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">From</label>
            <input
              type="text"
              value={form.from_location}
              onChange={(e) => setForm({ ...form, from_location: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">To</label>
            <input
              type="text"
              value={form.to_location}
              onChange={(e) => setForm({ ...form, to_location: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Km</label>
            <input
              type="number"
              step="0.1"
              value={form.distance_km}
              onChange={(e) => setForm({ ...form, distance_km: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Party</label>
            <input
              type="text"
              value={form.party_name}
              onChange={(e) => setForm({ ...form, party_name: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Load (t)</label>
            <input
              type="number"
              step="0.01"
              value={form.load_tonnes}
              onChange={(e) => setForm({ ...form, load_tonnes: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Freight (₹)</label>
            <input
              type="number"
              step="0.01"
              value={form.freight_amount}
              onChange={(e) => setForm({ ...form, freight_amount: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Advance (₹)</label>
            <input
              type="number"
              step="0.01"
              value={form.advance_amount}
              onChange={(e) => setForm({ ...form, advance_amount: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1" title="Leave 0 if fuel fills are already logged in 1. Diesel Log">
              Diesel (₹) <span className="text-[10px] text-slate-400">(0 if in Diesel Log)</span>
            </label>
            <input
              type="number"
              step="0.01"
              placeholder="0 if in Diesel Log"
              value={form.diesel_amount}
              onChange={(e) => setForm({ ...form, diesel_amount: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Toll (₹)</label>
            <input
              type="number"
              step="0.01"
              value={form.toll_amount}
              onChange={(e) => setForm({ ...form, toll_amount: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Bhatta &amp; Other (₹)</label>
            <input
              type="number"
              step="0.01"
              value={form.bhatta_other_amount}
              onChange={(e) => setForm({ ...form, bhatta_other_amount: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">POD Status</label>
            <select
              value={form.pod_status}
              onChange={(e) => setForm({ ...form, pod_status: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              {POD_OPTIONS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Payment Type</label>
            <select
              value={form.payment_type}
              onChange={(e) => setForm({ ...form, payment_type: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              {PAYMENT_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">{cf1Label}</label>
            <input
              type="text"
              value={form.custom_field_1}
              onChange={(e) => setForm({ ...form, custom_field_1: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">{cf2Label}</label>
            <input
              type="text"
              value={form.custom_field_2}
              onChange={(e) => setForm({ ...form, custom_field_2: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
        </div>
      </form>

      {/* Trips Register Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-slate-800">Trips Register ({filtered.length})</h3>
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Search trip, party, route..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            />
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            >
              <option value="">All Payment Types</option>
              {PAYMENT_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <select
              value={podFilter}
              onChange={(e) => setPodFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            >
              <option value="">All PODs</option>
              {POD_OPTIONS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <button
              type="button"
              onClick={() =>
                exportWorkbook(
                  [
                    {
                      name: 'Trips Register',
                      rows: filtered.map((r) => ({
                        'Trip ID': r.trip_code || `#${r.id}`,
                        Date: String(r.trip_date || '').slice(0, 10),
                        Vehicle: r.vehicle_number || '',
                        Driver: r.driver_name || '',
                        From: r.from_location || '',
                        To: r.to_location || '',
                        Km: r.distance_km || 0,
                        Party: r.party_name || '',
                        'Load (t)': r.load_tonnes || 0,
                        Freight: r.freight_amount || 0,
                        Advance: r.advance_amount || 0,
                        'To Collect': r.to_collect || 0,
                        Diesel: r.diesel_amount || 0,
                        Toll: r.toll_amount || 0,
                        Bhatta: r.bhatta_other_amount || 0,
                        'Extra Log': r.extra_log_amount || 0,
                        Profit: r.profit || 0,
                        'Payment Type': r.payment_type || '',
                        'POD Status': r.pod_status || '',
                        'Delivery Status': r.delivery_status || '',
                      })),
                    },
                  ],
                  'trips-register.xlsx'
                )
              }
              className="border border-slate-300 bg-white text-slate-700 rounded-lg px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
            >
              Export Excel
            </button>
          </div>
        </div>

        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 uppercase">
            <tr>
              <th className="px-3 py-2 text-left">Trip ID</th>
              <th className="px-3 py-2 text-left">Date</th>
              <th className="px-3 py-2 text-left">Vehicle</th>
              <th className="px-3 py-2 text-left">Driver</th>
              <th className="px-3 py-2 text-left">Route</th>
              <th className="px-3 py-2 text-right">Km</th>
              <th className="px-3 py-2 text-left">Party</th>
              <th className="px-3 py-2 text-right">Load (t)</th>
              <th className="px-3 py-2 text-right">Freight</th>
              <th className="px-3 py-2 text-right">Advance</th>
              <th className="px-3 py-2 text-right">Diesel</th>
              <th className="px-3 py-2 text-right">Toll</th>
              <th className="px-3 py-2 text-right">Bhatta</th>
              <th className="px-3 py-2 text-right">Extra Log</th>
              <th className="px-3 py-2 text-right">Expenses</th>
              <th className="px-3 py-2 text-right">Profit</th>
              <th className="px-3 py-2 text-right">To Collect</th>
              <th className="px-3 py-2 text-left">Payment</th>
              <th className="px-3 py-2 text-left">POD</th>
              <th className="px-3 py-2 text-left">Delivery / Transit</th>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-left">{cf1Label}</th>
              <th className="px-3 py-2 text-left">{cf2Label}</th>
              <th className="px-3 py-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={24} className="px-4 py-8 text-center text-slate-400">No trips logged yet.</td>
              </tr>
            ) : (
              filtered.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{r.trip_code}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{String(r.trip_date).slice(0, 10)}</td>
                  <td className="px-3 py-2 font-medium whitespace-nowrap">{r.vehicle_number}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.driver_name || '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{[r.from_location, r.to_location].filter(Boolean).join(' → ') || '—'}</td>
                  <td className="px-3 py-2 text-right">{r.distance_km}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.party_name || '—'}</td>
                  <td className="px-3 py-2 text-right">{r.load_tonnes}</td>
                  <td className="px-3 py-2 text-right font-medium text-blue-700">{fmtINR(r.freight_amount)}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(r.advance_amount)}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(r.diesel_amount)}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(r.toll_amount)}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(r.bhatta_other_amount)}</td>
                  <td className="px-3 py-2 text-right text-amber-700">{fmtINR(r.extra_log_amount)}</td>
                  <td className="px-3 py-2 text-right font-medium">{fmtINR(r.total_expenses)}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${r.profit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {fmtINR(r.profit)}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">{fmtINR(r.to_collect)}</td>
                  <td className="px-3 py-2">
                    <select
                      value={r.payment_type || 'To be billed'}
                      onChange={(e) => handlePaymentTypeChange(r.id, e.target.value)}
                      className="border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white"
                    >
                      {PAYMENT_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={r.pod_status}
                      onChange={(e) => handlePodChange(r.id, e.target.value)}
                      className="border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white"
                    >
                      {POD_OPTIONS.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      r.delivery_status === 'Delivered'
                        ? 'bg-emerald-100 text-emerald-700'
                        : r.delivery_status === 'In transit' || r.delivery_status === 'Reached'
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-slate-100 text-slate-700'
                    }`}>
                      {r.delivery_status || 'Booked'}
                    </span>
                    {r.transit_days != null && (
                      <div className="text-[10px] text-slate-500 mt-0.5">{r.transit_days}d transit</div>
                    )}
                    {r.latest_milestone_place && r.transit_days == null && (
                      <div className="text-[10px] text-slate-500 mt-0.5">@ {r.latest_milestone_place}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      r.is_pod_chase
                        ? 'bg-red-100 text-red-700'
                        : r.pod_status === 'Received'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                    }`}>
                      {r.status_label}
                    </span>
                  </td>
                  <td className="px-3 py-2">{r.custom_field_1 || '—'}</td>
                  <td className="px-3 py-2">{r.custom_field_2 || '—'}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                    <a
                      href={buildWhatsAppUrl(
                        '',
                        `LR / Trip ${r.trip_code || `#${r.id}`}\nVehicle: ${r.vehicle_number || '—'}\nRoute: ${r.from_location || '—'} → ${r.to_location || '—'}\nParty: ${r.party_name || '—'}\nDriver: ${r.driver_name || '—'}\nFreight: ${fmtINR(r.freight_amount)}\nStatus: ${r.delivery_status || 'Booked'}`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald-700 hover:underline font-medium"
                      title="Share LR summary on WhatsApp"
                    >
                      WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => openMilestones(r)}
                      className="text-blue-600 hover:underline font-medium"
                      title="Log transit & delivery milestones (useful for non-GPS trucks)"
                    >
                      Milestones{r.milestone_count > 0 ? ` (${r.milestone_count})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => generateLrBiltyPdf(r)}
                      className="text-indigo-600 hover:underline font-medium"
                      title="Download A4 LR / Bilty PDF"
                    >
                      Print LR
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(r.id)}
                      className="text-red-600 hover:underline"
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

      {/* Delivery Milestones Modal */}
      {milestoneTrip && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-semibold text-slate-900">
                  Delivery Milestones · {milestoneTrip.trip_code}
                </h3>
                <p className="text-xs text-slate-500">
                  {[milestoneTrip.from_location, milestoneTrip.to_location].filter(Boolean).join(' → ') || 'Route'} · {milestoneTrip.vehicle_number}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMilestoneTrip(null)}
                className="text-slate-500 hover:text-slate-800 text-sm font-medium"
              >
                Close ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <form onSubmit={handleAddMilestone} className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={milestoneForm.milestone_date}
                    onChange={(e) => setMilestoneForm({ ...milestoneForm, milestone_date: e.target.value })}
                    className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Update</label>
                  <select
                    value={milestoneForm.status}
                    onChange={(e) => setMilestoneForm({ ...milestoneForm, status: e.target.value })}
                    className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                  >
                    {MILESTONE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Place / Hub</label>
                  <input
                    type="text"
                    placeholder="City / Toll / Unload point"
                    value={milestoneForm.place}
                    onChange={(e) => setMilestoneForm({ ...milestoneForm, place: e.target.value })}
                    className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Note</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      placeholder="Remarks"
                      value={milestoneForm.note}
                      onChange={(e) => setMilestoneForm({ ...milestoneForm, note: e.target.value })}
                      className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                    />
                    <button
                      type="submit"
                      disabled={savingMilestone}
                      className="px-2.5 py-1 bg-blue-600 text-white rounded text-xs font-medium hover:bg-blue-700 disabled:opacity-50 shrink-0"
                    >
                      {savingMilestone ? '...' : '+ Add'}
                    </button>
                  </div>
                </div>
              </form>

              <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg">
                {loadingMilestones ? (
                  <div className="p-6 text-center text-xs text-slate-400">Loading milestones...</div>
                ) : milestones.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No milestones logged yet. Add checkpoints above (especially useful for hired/non-GPS trucks).
                  </div>
                ) : (
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-left">Update</th>
                        <th className="px-3 py-2 text-left">Place</th>
                        <th className="px-3 py-2 text-left">Note</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {milestones.map((m) => (
                        <tr key={m.id}>
                          <td className="px-3 py-2 whitespace-nowrap">{String(m.milestone_date).slice(0, 10)}</td>
                          <td className="px-3 py-2 font-medium text-slate-800">{m.status}</td>
                          <td className="px-3 py-2">{m.place || '—'}</td>
                          <td className="px-3 py-2 text-slate-500">{m.note || '—'}</td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteMilestone(m.id)}
                              className="text-red-600 hover:underline"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
