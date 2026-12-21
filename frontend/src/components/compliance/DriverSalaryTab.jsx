import React, { useEffect, useState } from 'react';
import axiosInstance from '../../api/axios';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function DriverSalaryTab({
  rows = [],
  salaryMonth,
  onMonthChange,
  lists = {},
  onSaved,
  onError,
}) {
  const paymentModes = lists.driver_payment_modes || ['Cash', 'UPI', 'Bank transfer', 'Salary cut'];
  const [drafts, setDrafts] = useState({});
  const [savingId, setSavingId] = useState(null);

  useEffect(() => {
    const next = {};
    for (const r of rows) {
      next[r.driver_id] = {
        base_salary: Number(r.base_salary || 0),
        absent_days: Number(r.absent_days || 0),
        trip_days: Number(r.trip_days || 0),
        bhatta_total: Number(r.bhatta_total || 0),
        incentive: Number(r.incentive || 0),
        advance_cut: Number(r.advance_cut || 0),
        payment_mode: r.payment_mode || 'Bank transfer',
        note: r.note || '',
      };
    }
    setDrafts(next);
  }, [rows]);

  const updateDraft = (driverId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [driverId]: {
        ...(prev[driverId] || {}),
        [field]: value,
      },
    }));
  };

  const computeNet = (d) => {
    const base = Number(d?.base_salary || 0);
    const abs = Number(d?.absent_days || 0);
    const ded = Math.round(((base / 30) * abs) * 100) / 100;
    const bhatta = Number(d?.bhatta_total || 0);
    const inc = Number(d?.incentive || 0);
    const cut = Number(d?.advance_cut || 0);
    return {
      deduction: ded,
      net: Math.round((base - ded + bhatta + inc - cut) * 100) / 100,
    };
  };

  const handleSaveRow = async (row, statusOverride) => {
    const d = drafts[row.driver_id] || {};
    setSavingId(row.driver_id);
    try {
      await axiosInstance.post('/api/vehicle-compliance/driver-salaries', {
        driver_id: row.driver_id,
        salary_month: salaryMonth,
        base_salary: d.base_salary,
        absent_days: d.absent_days,
        trip_days: d.trip_days,
        bhatta_total: d.bhatta_total,
        incentive: d.incentive,
        advance_cut: d.advance_cut,
        payment_mode: d.payment_mode,
        note: d.note,
        status: statusOverride || row.status || 'To pay',
      });
      onSaved?.();
    } catch (err) {
      onError?.(err.response?.data?.message || 'Failed to save salary');
    } finally {
      setSavingId(null);
    }
  };

  const totalNet = rows.reduce((sum, r) => sum + computeNet(drafts[r.driver_id] || r).net, 0);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold text-slate-800">Monthly Driver Payroll</h2>
          <p className="text-xs text-slate-500">
            Absent days and Bhatta auto-load from Attendance. Marking &quot;Paid&quot; with an Advance Cut automatically records a Recovery in Advances.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs text-slate-600 flex items-center gap-2">
            <span>Month:</span>
            <input
              type="month"
              value={salaryMonth}
              onChange={(e) => onMonthChange?.(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
            />
          </label>
          <div className="bg-slate-100 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-800">
            Total Net Pay: {fmtINR(totalNet)}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="p-2.5 text-left">Driver</th>
              <th className="p-2.5 text-right">Base Salary</th>
              <th className="p-2.5 text-right">Absent Days</th>
              <th className="p-2.5 text-right">Deduction</th>
              <th className="p-2.5 text-right">Trip Days</th>
              <th className="p-2.5 text-right">Bhatta</th>
              <th className="p-2.5 text-right">Incentive</th>
              <th className="p-2.5 text-right">Adv Bal</th>
              <th className="p-2.5 text-right">Adv Cut</th>
              <th className="p-2.5 text-right">Net Pay</th>
              <th className="p-2.5 text-left">Status</th>
              <th className="p-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr><td colSpan={12} className="p-6 text-center text-slate-400">No drivers found. Add drivers in the Drivers tab first.</td></tr>
            ) : (
              rows.map((r) => {
                const d = drafts[r.driver_id] || {};
                const { deduction, net } = computeNet(d);
                const isPaid = r.status === 'Paid';
                return (
                  <tr key={r.driver_id} className="hover:bg-slate-50">
                    <td className="p-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {r.driver_code} · {r.driver_name}
                      <div className="text-[11px] text-slate-400 font-normal">{r.role}</div>
                    </td>
                    <td className="p-2 text-right">
                      <input
                        type="number"
                        value={d.base_salary ?? 0}
                        onChange={(e) => updateDraft(r.driver_id, 'base_salary', e.target.value)}
                        className="border rounded px-1.5 py-1 w-20 text-right text-xs"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <input
                        type="number"
                        step="0.5"
                        value={d.absent_days ?? 0}
                        onChange={(e) => updateDraft(r.driver_id, 'absent_days', e.target.value)}
                        className="border rounded px-1.5 py-1 w-14 text-right text-xs"
                      />
                    </td>
                    <td className="p-2.5 text-right text-rose-600">{fmtINR(deduction)}</td>
                    <td className="p-2.5 text-right">{d.trip_days ?? 0}</td>
                    <td className="p-2 text-right">
                      <input
                        type="number"
                        value={d.bhatta_total ?? 0}
                        onChange={(e) => updateDraft(r.driver_id, 'bhatta_total', e.target.value)}
                        className="border rounded px-1.5 py-1 w-20 text-right text-xs"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <input
                        type="number"
                        value={d.incentive ?? 0}
                        onChange={(e) => updateDraft(r.driver_id, 'incentive', e.target.value)}
                        className="border rounded px-1.5 py-1 w-20 text-right text-xs"
                      />
                    </td>
                    <td className="p-2.5 text-right text-amber-700">{fmtINR(r.current_advance_balance)}</td>
                    <td className="p-2 text-right">
                      <input
                        type="number"
                        value={d.advance_cut ?? 0}
                        onChange={(e) => updateDraft(r.driver_id, 'advance_cut', e.target.value)}
                        className="border rounded px-1.5 py-1 w-20 text-right text-xs"
                      />
                    </td>
                    <td className="p-2.5 text-right font-bold text-slate-900">{fmtINR(net)}</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        isPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {r.status || 'To pay'}
                      </span>
                    </td>
                    <td className="p-2.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        disabled={savingId === r.driver_id}
                        onClick={() => handleSaveRow(r, r.status || 'To pay')}
                        className="text-blue-600 hover:underline disabled:opacity-50"
                      >
                        Save
                      </button>
                      {!isPaid && (
                        <button
                          type="button"
                          disabled={savingId === r.driver_id}
                          onClick={() => handleSaveRow(r, 'Paid')}
                          className="text-emerald-700 font-medium hover:underline disabled:opacity-50"
                        >
                          Mark Paid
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
    </div>
  );
}
