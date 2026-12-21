import React, { useState } from 'react';
import axiosInstance from '../../api/axios';
import ComplianceExcelModal from './ComplianceExcelModal';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const emptyDriver = {
  driver_code: '',
  name: '',
  role: 'Driver',
  phone: '',
  licence_no: '',
  licence_valid_till: '',
  joined_on: '',
  monthly_salary: '',
  bhatta_per_day: '',
  vehicle_id: '',
  custom_field_1: '',
  custom_field_2: '',
};

function LicenceBadge({ status, days }) {
  if (status === 'expired') {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-rose-100 text-rose-800">Expired</span>;
  }
  if (status === 'expiring_soon') {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">Renew in {days}d</span>;
  }
  if (status === 'active') {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">Valid</span>;
  }
  return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">—</span>;
}

export default function DriversMasterTab({
  rows = [],
  vehicles = [],
  lists = {},
  settings = {},
  onSaved,
  onError,
}) {
  const crewRoles = lists.crew_roles || ['Driver', 'Helper', 'Driver cum helper'];
  const cf1Label = settings.custom_field_1_label || 'Custom Field 1';
  const cf2Label = settings.custom_field_2_label || 'Custom Field 2';

  const [form, setForm] = useState(emptyDriver);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await axiosInstance.post('/api/vehicle-compliance/drivers', form);
      setForm(emptyDriver);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to add driver');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (row) => {
    setEditingId(row.id);
    setEditForm({
      driver_code: row.driver_code || '',
      name: row.name || '',
      role: row.role || 'Driver',
      phone: row.phone || '',
      licence_no: row.licence_no || '',
      licence_valid_till: row.licence_valid_till ? String(row.licence_valid_till).slice(0, 10) : '',
      joined_on: row.joined_on ? String(row.joined_on).slice(0, 10) : '',
      monthly_salary: row.monthly_salary ?? 0,
      bhatta_per_day: row.bhatta_per_day ?? 0,
      vehicle_id: row.vehicle_id || '',
      custom_field_1: row.custom_field_1 || '',
      custom_field_2: row.custom_field_2 || '',
    });
  };

  const saveEdit = async (id) => {
    setSaving(true);
    try {
      await axiosInstance.put(`/api/vehicle-compliance/drivers/${id}`, editForm);
      setEditingId(null);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to update driver');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this driver and their attendance/advance/salary history?')) return;
    try {
      await axiosInstance.delete(`/api/vehicle-compliance/drivers/${id}`);
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to delete driver');
    }
  };

  const filtered = rows.filter((r) => {
    if (roleFilter && r.role !== roleFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      const hay = `${r.driver_code} ${r.name} ${r.phone || ''} ${r.licence_no || ''} ${r.vehicle_number || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-slate-800">Add Driver / Crew Member</h2>
            <p className="text-xs text-slate-500">Leave Driver ID blank to auto-generate (DRV-01, DRV-02...)</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="border border-slate-300 bg-white text-slate-700 px-3 py-2 rounded-lg text-xs font-medium hover:bg-slate-50"
            >
              Import Excel / CSV
            </button>
            <button
              type="submit"
              disabled={saving}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Add Crew Member'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <input
            type="text"
            placeholder="Driver ID (auto)"
            value={form.driver_code}
            onChange={(e) => setForm({ ...form, driver_code: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Full Name *"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            {crewRoles.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Phone"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder="Licence No."
            value={form.licence_no}
            onChange={(e) => setForm({ ...form, licence_no: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <label className="text-[11px] text-slate-500 flex flex-col">
            <span>Licence Valid Till</span>
            <input
              type="date"
              value={form.licence_valid_till}
              onChange={(e) => setForm({ ...form, licence_valid_till: e.target.value })}
              className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-800"
            />
          </label>
          <label className="text-[11px] text-slate-500 flex flex-col">
            <span>Joined On</span>
            <input
              type="date"
              value={form.joined_on}
              onChange={(e) => setForm({ ...form, joined_on: e.target.value })}
              className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-800"
            />
          </label>
          <input
            type="number"
            min="0"
            placeholder="Salary / Month (₹)"
            value={form.monthly_salary}
            onChange={(e) => setForm({ ...form, monthly_salary: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <input
            type="number"
            min="0"
            placeholder="Bhatta / Day (₹)"
            value={form.bhatta_per_day}
            onChange={(e) => setForm({ ...form, bhatta_per_day: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <select
            value={form.vehicle_id}
            onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            <option value="">Assigned Vehicle (Optional)</option>
            {vehicles.map((v) => (
              <option key={v.vehicle_id || v.id} value={v.vehicle_id || v.id}>
                {v.vehicle_number || v.plate || v.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder={cf1Label}
            value={form.custom_field_1}
            onChange={(e) => setForm({ ...form, custom_field_1: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder={cf2Label}
            value={form.custom_field_2}
            onChange={(e) => setForm({ ...form, custom_field_2: e.target.value })}
            className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
          />
        </div>
      </form>

      {/* Crew Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="font-semibold text-sm text-slate-800">Drivers &amp; Crew Register ({filtered.length})</div>
          <div className="flex gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="">All Roles</option>
              {crewRoles.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Search name, ID, phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-2.5 text-left">ID</th>
                <th className="p-2.5 text-left">Name</th>
                <th className="p-2.5 text-left">Role</th>
                <th className="p-2.5 text-left">Phone</th>
                <th className="p-2.5 text-left">Licence</th>
                <th className="p-2.5 text-left">Vehicle</th>
                <th className="p-2.5 text-right">Salary/Mo</th>
                <th className="p-2.5 text-right">Bhatta/Day</th>
                <th className="p-2.5 text-right">Trip Days</th>
                <th className="p-2.5 text-left">Today</th>
                <th className="p-2.5 text-right">Advance Bal</th>
                <th className="p-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={12} className="p-6 text-center text-slate-400">No drivers found. Add your first crew member above.</td></tr>
              ) : (
                filtered.map((r) =>
                  editingId === r.id ? (
                    <tr key={r.id} className="bg-blue-50/40">
                      <td className="p-2"><input value={editForm.driver_code} onChange={(e) => setEditForm({ ...editForm, driver_code: e.target.value })} className="border rounded px-1.5 py-1 w-20 text-xs" /></td>
                      <td className="p-2"><input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="border rounded px-1.5 py-1 w-28 text-xs" /></td>
                      <td className="p-2">
                        <select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })} className="border rounded px-1.5 py-1 text-xs">
                          {crewRoles.map((role) => <option key={role} value={role}>{role}</option>)}
                        </select>
                      </td>
                      <td className="p-2"><input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="border rounded px-1.5 py-1 w-24 text-xs" /></td>
                      <td className="p-2">
                        <div className="flex flex-col gap-1">
                          <input value={editForm.licence_no} onChange={(e) => setEditForm({ ...editForm, licence_no: e.target.value })} className="border rounded px-1.5 py-1 w-24 text-xs" placeholder="Lic No" />
                          <input type="date" value={editForm.licence_valid_till} onChange={(e) => setEditForm({ ...editForm, licence_valid_till: e.target.value })} className="border rounded px-1.5 py-1 text-xs" />
                        </div>
                      </td>
                      <td className="p-2">
                        <select value={editForm.vehicle_id} onChange={(e) => setEditForm({ ...editForm, vehicle_id: e.target.value })} className="border rounded px-1.5 py-1 text-xs">
                          <option value="">None</option>
                          {vehicles.map((v) => <option key={v.vehicle_id || v.id} value={v.vehicle_id || v.id}>{v.vehicle_number || v.plate || v.name}</option>)}
                        </select>
                      </td>
                      <td className="p-2"><input type="number" value={editForm.monthly_salary} onChange={(e) => setEditForm({ ...editForm, monthly_salary: e.target.value })} className="border rounded px-1.5 py-1 w-20 text-xs text-right" /></td>
                      <td className="p-2"><input type="number" value={editForm.bhatta_per_day} onChange={(e) => setEditForm({ ...editForm, bhatta_per_day: e.target.value })} className="border rounded px-1.5 py-1 w-16 text-xs text-right" /></td>
                      <td className="p-2 text-right">{r.trip_days_this_month}</td>
                      <td className="p-2">{r.today_status}</td>
                      <td className="p-2 text-right">{fmtINR(r.advance_balance)}</td>
                      <td className="p-2 text-right space-x-1 whitespace-nowrap">
                        <button type="button" onClick={() => saveEdit(r.id)} className="text-emerald-700 font-medium hover:underline">Save</button>
                        <button type="button" onClick={() => setEditingId(null)} className="text-slate-500 hover:underline">Cancel</button>
                      </td>
                    </tr>
                  ) : (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono text-slate-700">{r.driver_code}</td>
                      <td className="p-2.5 font-medium text-slate-900">{r.name}</td>
                      <td className="p-2.5 text-slate-600">{r.role}</td>
                      <td className="p-2.5 text-slate-600">{r.phone || '—'}</td>
                      <td className="p-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-600">{r.licence_no || '—'}</span>
                          <LicenceBadge status={r.licence_status} days={r.days_to_expiry} />
                        </div>
                      </td>
                      <td className="p-2.5 text-slate-600">{r.vehicle_number || '—'}</td>
                      <td className="p-2.5 text-right">{fmtINR(r.monthly_salary)}</td>
                      <td className="p-2.5 text-right">{fmtINR(r.bhatta_per_day)}</td>
                      <td className="p-2.5 text-right font-medium">{r.trip_days_this_month}</td>
                      <td className="p-2.5 text-slate-700">{r.today_status}</td>
                      <td className={`p-2.5 text-right font-medium ${Number(r.advance_balance) > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                        {fmtINR(r.advance_balance)}
                      </td>
                      <td className="p-2.5 text-right space-x-2 whitespace-nowrap">
                        <button type="button" onClick={() => startEdit(r)} className="text-blue-600 hover:underline">Edit</button>
                        <button type="button" onClick={() => handleDelete(r.id)} className="text-rose-600 hover:underline">Delete</button>
                      </td>
                    </tr>
                  )
                )
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ComplianceExcelModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Drivers / Crew (Excel / CSV)"
        sampleFilename="drivers-template.xlsx"
        sampleRows={[
          {
            name: 'Ramesh Patil',
            role: 'Driver',
            phone: '9876543210',
            monthly_salary: 22000,
            daily_bhatta: 500,
            license_number: 'MH1220190012345',
          },
        ]}
        onImportRows={async (parsedRows) => {
          let successCount = 0;
          let failedCount = 0;
          for (const r of parsedRows) {
            const name = String(r.name || r.driver_name || r['Driver Name'] || '').trim();
            if (!name) {
              failedCount++;
              continue;
            }
            try {
              await axiosInstance.post('/api/vehicle-compliance/drivers', {
                name,
                role: r.role || 'Driver',
                phone: String(r.phone || ''),
                monthly_salary: Number(r.monthly_salary || 0),
                daily_bhatta: Number(r.daily_bhatta || 0),
                license_number: r.license_number || '',
              });
              successCount++;
            } catch {
              failedCount++;
            }
          }
          await onSaved?.();
          return {
            successCount,
            failedCount,
            message: `Imported ${successCount} drivers${failedCount ? ` (${failedCount} skipped)` : ''}.`,
          };
        }}
      />
    </div>
  );
}
