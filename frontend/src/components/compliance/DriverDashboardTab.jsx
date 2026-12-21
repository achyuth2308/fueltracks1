import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const PIE_COLORS = ['#10b981', '#2563eb', '#f59e0b', '#ef4444', '#64748b'];

function LicenceBadge({ status, days }) {
  if (status === 'expired') {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-rose-100 text-rose-800">Expired</span>;
  }
  if (status === 'expiring_soon') {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">Renew in {days}d</span>;
  }
  if (status === 'active') {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">Valid ({days}d)</span>;
  }
  return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">Not set</span>;
}

function DutyCell({ status }) {
  const map = {
    'On trip': 'bg-emerald-100 text-emerald-800',
    'Standby / Yard': 'bg-blue-100 text-blue-800',
    Leave: 'bg-amber-100 text-amber-800',
    Absent: 'bg-rose-100 text-rose-800',
  };
  const short = {
    'On trip': 'Trip',
    'Standby / Yard': 'Yard',
    Leave: 'Leave',
    Absent: 'Abs',
  };
  if (!status || status === '—') return <span className="text-slate-300">—</span>;
  return (
    <span className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-medium ${map[status] || 'bg-slate-100 text-slate-700'}`}>
      {short[status] || status}
    </span>
  );
}

export default function DriverDashboardTab({ dashboard, loading }) {
  if (loading && !dashboard) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
        Loading Driver Dashboard...
      </div>
    );
  }
  if (!dashboard) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
        No driver dashboard data available.
      </div>
    );
  }

  const {
    kpis = {},
    dailySeries = [],
    todayBreakdown = [],
    advanceByDriver = [],
    licenceRenewals = [],
    days7 = [],
    dutyCalendar = [],
    insights = [],
  } = dashboard;

  return (
    <div className="space-y-6">
      {/* 6 Top KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Active Crew</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{kpis.total_crew || 0}</div>
          <div className="text-xs text-slate-400 mt-0.5">Drivers &amp; helpers</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">On Trip Today</div>
          <div className="text-lg font-bold text-emerald-700 mt-1">{kpis.on_trip_today || 0}</div>
          <div className="text-xs text-slate-400 mt-0.5">Marked on duty</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Leave / Absent Today</div>
          <div className="text-lg font-bold text-amber-700 mt-1">{kpis.leave_absent_today || 0}</div>
          <div className="text-xs text-slate-400 mt-0.5">Off duty</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Licences Due</div>
          <div className={`text-lg font-bold mt-1 ${(kpis.licence_due_count || 0) > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {kpis.licence_due_count || 0}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">Expired or due soon</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Advance Balance</div>
          <div className="text-lg font-bold text-blue-700 mt-1">{fmtINR(kpis.total_advance_balance)}</div>
          <div className="text-xs text-slate-400 mt-0.5">Outstanding recovery</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">This Month Payroll</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(kpis.monthly_payroll_total)}</div>
          <div className="text-xs text-slate-400 mt-0.5">{kpis.unpaid_salaries_count || 0} to pay</div>
        </div>
      </div>

      {/* Dynamic Insights */}
      {insights.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-1">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-800">Key Insights</div>
          {insights.map((msg, idx) => (
            <div key={idx} className="text-sm text-amber-900">• {msg}</div>
          ))}
        </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-sm font-semibold text-slate-800 mb-3">7-Day Attendance Trend</div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="on_trip" name="On trip" stackId="a" fill="#10b981" />
                <Bar dataKey="standby" name="Standby" stackId="a" fill="#2563eb" />
                <Bar dataKey="leave_absent" name="Leave/Absent" stackId="a" fill="#f59e0b" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-sm font-semibold text-slate-800 mb-3">Today&apos;s Status Breakdown</div>
          <div className="h-56">
            {todayBreakdown.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">No crew added yet</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={todayBreakdown} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={42} outerRadius={75} label>
                    {todayBreakdown.map((_, idx) => (
                      <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-sm font-semibold text-slate-800 mb-3">Advance Balance by Driver</div>
          <div className="h-56">
            {advanceByDriver.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">No outstanding advances</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={advanceByDriver} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val) => fmtINR(val)} />
                  <Bar dataKey="balance" name="Advance ₹" fill="#2563eb" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Tables: Licence Renewals + 7-Day Duty Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm text-slate-800">
            Licence Renewals (Soonest First)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Driver</th>
                  <th className="p-2.5 text-left">Licence No.</th>
                  <th className="p-2.5 text-left">Valid Till</th>
                  <th className="p-2.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {licenceRenewals.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-slate-400">No licence dates recorded</td></tr>
                ) : (
                  licenceRenewals.map((d) => (
                    <tr key={d.id}>
                      <td className="p-2.5 font-medium text-slate-800">{d.driver_code} · {d.name}</td>
                      <td className="p-2.5 text-slate-600">{d.licence_no || '—'}</td>
                      <td className="p-2.5 text-slate-600">{String(d.licence_valid_till || '').slice(0, 10)}</td>
                      <td className="p-2.5"><LicenceBadge status={d.licence_status} days={d.days_to_expiry} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm text-slate-800">
            7-Day Crew Duty Calendar
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Crew</th>
                  {days7.map((day) => (
                    <th key={day} className="p-2 text-center">{day.slice(5)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dutyCalendar.length === 0 ? (
                  <tr><td colSpan={8} className="p-4 text-center text-slate-400">No active crew</td></tr>
                ) : (
                  dutyCalendar.map((row) => (
                    <tr key={row.driver_id}>
                      <td className="p-2.5 font-medium text-slate-800 whitespace-nowrap">{row.driver_code} · {row.name}</td>
                      {days7.map((day) => (
                        <td key={day} className="p-2 text-center"><DutyCell status={row.cells?.[day]} /></td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
