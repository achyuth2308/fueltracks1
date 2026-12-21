import React, { useMemo, useState } from 'react';
import axiosInstance from '../../api/axios';
import { buildWhatsAppUrl } from '../../utils/complianceExcel';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const STAGES = ['Planned', 'Assigned', 'Loaded', 'Dispatched', 'Delivered', 'Cancelled'];
const PAYMENT_TYPES = ['To be billed', 'To pay', 'Paid'];
const VEHICLE_TYPES = ['10-Wheeler', '12-Wheeler', '14-Wheeler', 'Trailer 40ft', 'Container 32ft', 'Tanker', 'LCV / Tempo', 'Other'];

const emptyForm = (defaultVehicleId = '') => {
  const today = new Date().toISOString().slice(0, 10);
  return {
    booking_code: '',
    booked_on: today,
    dispatch_on: today,
    party_name: '',
    from_location: '',
    to_location: '',
    material: '',
    weight_tonnes: '',
    vehicle_type: '',
    vehicle_id: defaultVehicleId,
    driver_name: '',
    estimated_freight: '',
    payment_type: 'To be billed',
    notes: '',
  };
};

const stageBadgeClass = (stage) => {
  switch (stage) {
    case 'Planned':
      return 'bg-slate-100 text-slate-700';
    case 'Assigned':
      return 'bg-blue-100 text-blue-700';
    case 'Loaded':
      return 'bg-amber-100 text-amber-800';
    case 'Dispatched':
      return 'bg-indigo-100 text-indigo-700';
    case 'Delivered':
      return 'bg-emerald-100 text-emerald-700';
    case 'Cancelled':
      return 'bg-rose-100 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
};

export default function DispatchPlanTab({
  rows = [],
  vehicles = [],
  selectedVehicleId = '',
  onSaved,
  onConverted,
  onError,
}) {
  const [form, setForm] = useState(() => emptyForm(selectedVehicleId));
  const [stageFilter, setStageFilter] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [convertingId, setConvertingId] = useState(null);

  const today = new Date().toISOString().slice(0, 10);

  const stats = useMemo(() => {
    const active = rows.filter((r) => ['Planned', 'Assigned', 'Loaded'].includes(r.stage));
    const dueToday = rows.filter(
      (r) => String(r.dispatch_on).slice(0, 10) === today && r.stage !== 'Cancelled'
    );
    const unassigned = active.filter((r) => !r.vehicle_id);
    const converted = rows.filter((r) => Boolean(r.trip_id));
    return {
      toDispatch: active.length,
      dueToday: dueToday.length,
      unassigned: unassigned.length,
      converted: converted.length,
    };
  }, [rows, today]);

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
      await axiosInstance.post('/api/vehicle-compliance/dispatch-bookings', form);
      setForm(emptyForm(selectedVehicleId));
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save booking');
    } finally {
      setSaving(false);
    }
  };

  const handleStageChange = async (id, stage) => {
    try {
      await axiosInstance.put(`/api/vehicle-compliance/dispatch-bookings/${id}`, { stage });
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to update booking stage');
    }
  };

  const handleConvertToTrip = async (row) => {
    if (!window.confirm(`Convert booking ${row.booking_code} (${row.party_name}) into an active Trip / LR?`)) {
      return;
    }
    setConvertingId(row.id);
    try {
      await axiosInstance.post(`/api/vehicle-compliance/dispatch-bookings/${row.id}/convert`, {});
      onSaved?.();
      onConverted?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to convert booking to trip');
    } finally {
      setConvertingId(null);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this dispatch booking?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/dispatch-bookings/${id}`);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete booking');
    }
  };

  const filtered = rows.filter((r) => {
    if (stageFilter && r.stage !== stageFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      const hay = `${r.booking_code} ${r.party_name || ''} ${r.from_location || ''} ${r.to_location || ''} ${r.material || ''} ${r.vehicle_number || ''} ${r.driver_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">To Dispatch (Queue)</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{stats.toDispatch}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Planned / Assigned / Loaded</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Today&apos;s Dispatches</div>
          <div className="text-2xl font-bold text-blue-700 mt-1">{stats.dueToday}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Scheduled for {today}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Needs Vehicle</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">{stats.unassigned}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Pending truck assignment</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Converted to LR</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{stats.converted}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Linked to Trips Register</div>
        </div>
      </div>

      {/* Add Booking Form */}
      <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-800">Pre-Dispatch Booking Queue</h2>
            <p className="text-xs text-slate-500">
              Log customer orders ahead of dispatch, assign a truck when ready, and convert to a Trip / LR in 1 click.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : '+ Add Booking'}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Booking ID (optional)</label>
            <input
              type="text"
              placeholder="Auto (BK-1001)"
              value={form.booking_code}
              onChange={(e) => setForm({ ...form, booking_code: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Booked On</label>
            <input
              type="date"
              value={form.booked_on}
              onChange={(e) => setForm({ ...form, booked_on: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Dispatch On *</label>
            <input
              type="date"
              required
              value={form.dispatch_on}
              onChange={(e) => setForm({ ...form, dispatch_on: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Party Name *</label>
            <input
              type="text"
              required
              placeholder="Customer / Consignor"
              value={form.party_name}
              onChange={(e) => setForm({ ...form, party_name: e.target.value })}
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
            <label className="block text-xs text-slate-500 mb-1">Material</label>
            <input
              type="text"
              placeholder="e.g. Steel, Cement"
              value={form.material}
              onChange={(e) => setForm({ ...form, material: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Weight (t)</label>
            <input
              type="number"
              step="0.01"
              value={form.weight_tonnes}
              onChange={(e) => setForm({ ...form, weight_tonnes: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Vehicle Needed</label>
            <select
              value={form.vehicle_type}
              onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              <option value="">Any</option>
              {VEHICLE_TYPES.map((vt) => <option key={vt} value={vt}>{vt}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Assign Vehicle</label>
            <select
              value={form.vehicle_id}
              onChange={(e) => handleVehiclePick(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              <option value="">Unassigned</option>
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
            <label className="block text-xs text-slate-500 mb-1">Est. Freight (₹)</label>
            <input
              type="number"
              step="0.01"
              value={form.estimated_freight}
              onChange={(e) => setForm({ ...form, estimated_freight: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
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
          <div className="md:col-span-2 lg:col-span-3">
            <label className="block text-xs text-slate-500 mb-1">Notes</label>
            <input
              type="text"
              placeholder="Loading point contact, special instructions..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            />
          </div>
        </div>
      </form>

      {/* Bookings Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-slate-800">Dispatch Queue ({filtered.length})</h3>
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Search booking, party, route..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            />
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
            >
              <option value="">All Stages</option>
              {STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 uppercase">
            <tr>
              <th className="px-3 py-2 text-left">Booking ID</th>
              <th className="px-3 py-2 text-left">Dispatch On</th>
              <th className="px-3 py-2 text-left">Party</th>
              <th className="px-3 py-2 text-left">Route</th>
              <th className="px-3 py-2 text-left">Material / Wt</th>
              <th className="px-3 py-2 text-left">Vehicle / Needed</th>
              <th className="px-3 py-2 text-right">Est. Freight</th>
              <th className="px-3 py-2 text-left">Payment</th>
              <th className="px-3 py-2 text-left">Stage</th>
              <th className="px-3 py-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                  No bookings in queue yet.
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const daysTo = Number(r.days_to_dispatch ?? 0);
                const isDone = ['Dispatched', 'Delivered', 'Cancelled'].includes(r.stage);
                let duePill = null;
                if (!isDone) {
                  if (daysTo === 0) duePill = <span className="ml-1.5 px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-medium">Today</span>;
                  else if (daysTo < 0) duePill = <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-medium">{Math.abs(daysTo)}d overdue</span>;
                  else duePill = <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">in {daysTo}d</span>;
                }

                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">
                      {r.booking_code}
                      <div className="text-[10px] font-normal text-slate-400">Booked {String(r.booked_on).slice(0, 10)}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {String(r.dispatch_on).slice(0, 10)}
                      {duePill}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">{r.party_name}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {[r.from_location, r.to_location].filter(Boolean).join(' → ') || '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.material || '—'}
                      {r.weight_tonnes > 0 ? <span className="text-slate-500"> · {r.weight_tonnes}t</span> : ''}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.vehicle_number ? (
                        <div>
                          <span className="font-medium text-slate-800">{r.vehicle_number}</span>
                          {r.driver_name && <div className="text-[10px] text-slate-500">{r.driver_name}</div>}
                        </div>
                      ) : (
                        <span className="text-amber-700">{r.vehicle_type || 'Unassigned'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-blue-700 whitespace-nowrap">
                      {fmtINR(r.estimated_freight)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.payment_type || 'To be billed'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <select
                        value={r.stage}
                        onChange={(e) => handleStageChange(r.id, e.target.value)}
                        className={`border border-slate-300 rounded px-1.5 py-0.5 text-xs font-medium ${stageBadgeClass(r.stage)}`}
                      >
                        {STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                      <a
                        href={buildWhatsAppUrl(
                          '',
                          `Dispatch Booking ${r.booking_code}\nDate: ${String(r.dispatch_on || '').slice(0, 10)}\nRoute: ${r.from_location || '—'} → ${r.to_location || '—'}\nParty: ${r.party_name || '—'}\nMaterial: ${r.material || '—'} (${r.weight_tonnes || 0}T)\nVehicle: ${r.vehicle_number || r.vehicle_type || '—'}\nStage: ${r.stage}`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-700 hover:underline font-medium"
                        title="Share Dispatch Booking on WhatsApp"
                      >
                        WhatsApp
                      </a>
                      {r.trip_id ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium text-[11px]">
                          LR: {r.converted_trip_code || `#${r.trip_id}`}
                        </span>
                      ) : r.stage !== 'Cancelled' ? (
                        <button
                          type="button"
                          disabled={convertingId === r.id}
                          onClick={() => handleConvertToTrip(r)}
                          className="px-2 py-1 bg-indigo-600 text-white rounded hover:bg-indigo-700 text-[11px] font-medium disabled:opacity-50"
                        >
                          {convertingId === r.id ? 'Converting...' : 'Convert to Trip / LR'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
