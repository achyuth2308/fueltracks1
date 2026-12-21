import React, { useEffect, useState } from 'react';
import axiosInstance from '../../api/axios';

function ListEditor({ title, items = [], onChange }) {
  const [draft, setDraft] = useState('');

  const addItem = () => {
    const val = draft.trim();
    if (!val || items.includes(val)) return;
    onChange([...items, val]);
    setDraft('');
  };

  const removeItem = (idx) => {
    onChange(items.filter((_, i) => i !== idx));
  };

  return (
    <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
      <div className="font-semibold text-sm text-slate-800">{title}</div>
      <div className="flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addItem())}
          placeholder={`Add ${title.toLowerCase()}...`}
          className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm flex-1"
        />
        <button
          type="button"
          onClick={addItem}
          className="bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-900"
        >
          Add
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {items.map((item, idx) => (
          <span
            key={`${item}-${idx}`}
            className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-800 px-2.5 py-1 rounded-full text-xs"
          >
            {item}
            <button
              type="button"
              onClick={() => removeItem(idx)}
              className="text-slate-400 hover:text-rose-600 font-bold"
              title="Remove"
            >
              ×
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ListsSettingsTab({ settings, lists, onSaved, onError }) {
  const [sForm, setSForm] = useState(settings || {});
  const [lForm, setLForm] = useState(lists || {});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (settings) setSForm(settings);
  }, [settings]);

  useEffect(() => {
    if (lists) setLForm(lists);
  }, [lists]);

  const handleSaveAll = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    try {
      await Promise.all([
        axiosInstance.put('/api/vehicle-compliance/settings', sForm),
        axiosInstance.put('/api/vehicle-compliance/lists', lForm),
      ]);
      setMsg('Settings & dropdown lists saved.');
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save settings & lists');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSaveAll} className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <h2 className="font-semibold text-slate-800">Toolkit Alert Thresholds &amp; Custom Headings</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="text-xs text-slate-600 space-y-1">
            <span>Company Name (Dashboard)</span>
            <input
              type="text"
              value={sForm.company_name || ''}
              onChange={(e) => setSForm({ ...sForm, company_name: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Papers due within (days)</span>
            <input
              type="number"
              value={sForm.papers_due_within_days ?? 30}
              onChange={(e) => setSForm({ ...sForm, papers_due_within_days: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Service due within (km)</span>
            <input
              type="number"
              value={sForm.service_due_within_km ?? 1000}
              onChange={(e) => setSForm({ ...sForm, service_due_within_km: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Plan tyre change at (% life used)</span>
            <input
              type="number"
              value={sForm.tyre_change_alert_pct ?? 90}
              onChange={(e) => setSForm({ ...sForm, tyre_change_alert_pct: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Custom Field 1 Heading</span>
            <input
              type="text"
              value={sForm.custom_field_1_label || ''}
              onChange={(e) => setSForm({ ...sForm, custom_field_1_label: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Custom Field 2 Heading</span>
            <input
              type="text"
              value={sForm.custom_field_2_label || ''}
              onChange={(e) => setSForm({ ...sForm, custom_field_2_label: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Chase POD after (days)</span>
            <input
              type="number"
              value={sForm.pod_chase_after_days ?? 7}
              onChange={(e) => setSForm({ ...sForm, pod_chase_after_days: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Recent Dashboard Window (days)</span>
            <input
              type="number"
              value={sForm.recent_window_days ?? 30}
              onChange={(e) => setSForm({ ...sForm, recent_window_days: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-600 space-y-1">
            <span>Target Profit Margin (%)</span>
            <input
              type="number"
              step="0.5"
              value={sForm.target_margin_pct ?? 12}
              onChange={(e) => setSForm({ ...sForm, target_margin_pct: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ListEditor
          title="Vehicle Types"
          items={lForm.vehicle_types || []}
          onChange={(v) => setLForm({ ...lForm, vehicle_types: v })}
        />
        <ListEditor
          title="Service Work Types"
          items={lForm.service_work_types || []}
          onChange={(v) => setLForm({ ...lForm, service_work_types: v })}
        />
        <ListEditor
          title="Tyre Positions"
          items={lForm.tyre_positions || []}
          onChange={(v) => setLForm({ ...lForm, tyre_positions: v })}
        />
        <ListEditor
          title="Paper / Document Types"
          items={lForm.paper_types || []}
          onChange={(v) => setLForm({ ...lForm, paper_types: v })}
        />
        <ListEditor
          title="Trip Expense Heads"
          items={lForm.trip_expense_heads || []}
          onChange={(v) => setLForm({ ...lForm, trip_expense_heads: v })}
        />
        <ListEditor
          title="Paid By Modes"
          items={lForm.paid_by_modes || []}
          onChange={(v) => setLForm({ ...lForm, paid_by_modes: v })}
        />
        <ListEditor
          title="Crew Roles (Driver Kit)"
          items={lForm.crew_roles || []}
          onChange={(v) => setLForm({ ...lForm, crew_roles: v })}
        />
        <ListEditor
          title="Driver Payment Modes"
          items={lForm.driver_payment_modes || []}
          onChange={(v) => setLForm({ ...lForm, driver_payment_modes: v })}
        />
      </div>

      <div className="flex items-center gap-4">
        <button
          disabled={saving}
          type="submit"
          className="bg-blue-600 text-white px-5 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Settings & Lists'}
        </button>
        {msg && <span className="text-sm text-emerald-700 font-medium">{msg}</span>}
      </div>
    </form>
  );
}
