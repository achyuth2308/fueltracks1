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
const PIE_COLORS = ['#2563eb', '#f59e0b', '#8b5cf6', '#ef4444', '#10b981'];
const DAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function TripDashboardTab({ dashboard, loading }) {
  if (loading && !dashboard) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
        Loading Trip Dashboard...
      </div>
    );
  }
  if (!dashboard) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">
        No trip dashboard data available.
      </div>
    );
  }

  const {
    settings = {},
    kpis = {},
    weeklySeries = [],
    byVehicle = [],
    freightBreakdown = [],
    podPending = [],
    calendarWeeks = [],
    insights = [],
  } = dashboard;

  const recentDays = settings.recent_window_days || 30;
  const activeVehicles = byVehicle.filter((v) => v.trip_count > 0);

  return (
    <div className="space-y-6">
      {/* 6 Top KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Trips ({recentDays}d)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{kpis.trips_30d || 0}</div>
          <div className="text-xs text-slate-400 mt-0.5">Last {recentDays} days</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Freight ({recentDays}d)</div>
          <div className="text-lg font-bold text-blue-700 mt-1">{fmtINR(kpis.freight_30d)}</div>
          <div className="text-xs text-slate-400 mt-0.5">Gross billing</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Profit ({recentDays}d)</div>
          <div className={`text-lg font-bold mt-1 ${(kpis.profit_30d || 0) >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
            {fmtINR(kpis.profit_30d)}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">{kpis.profit_pct_30d || 0}% of freight</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Profit / km ({recentDays}d)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">₹{Number(kpis.profit_per_km_30d || 0).toFixed(2)}</div>
          <div className="text-xs text-slate-400 mt-0.5">Net margin per km</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">To Collect (All)</div>
          <div className="text-lg font-bold text-amber-700 mt-1">{fmtINR(kpis.to_collect_all)}</div>
          <div className="text-xs text-slate-400 mt-0.5">Freight - Advance</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">POD Pending</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{kpis.pod_pending_count || 0}</div>
          <div className={`text-xs mt-0.5 ${(kpis.pod_chase_count || 0) > 0 ? 'text-red-600 font-medium' : 'text-slate-400'}`}>
            {kpis.pod_chase_count || 0} to chase
          </div>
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

      {/* 3 Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">Freight &amp; Profit by Week (6 weeks)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeklySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => fmtINR(v)} />
                <Legend />
                <Bar dataKey="freight" name="Freight" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="profit" name="Profit" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">Profit by Vehicle</h3>
          <div className="h-64">
            {activeVehicles.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">No vehicle trips yet</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activeVehicles}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="vehicle_number" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => fmtINR(v)} />
                  <Bar dataKey="trip_profit" name="Profit" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">Where the Freight Goes ({recentDays}d)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={freightBreakdown.filter((x) => x.amount > 0)}
                  dataKey="amount"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={75}
                  label={({ name, pct }) => `${name} (${pct}%)`}
                >
                  {freightBreakdown.map((_, idx) => (
                    <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(v) => fmtINR(v)} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Tables Row 1: By Vehicle & Where the Freight Goes */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-800">Trip Profitability by Vehicle</h3>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
              <tr>
                <th className="px-3 py-2 text-left">Vehicle</th>
                <th className="px-3 py-2 text-right">Trips</th>
                <th className="px-3 py-2 text-right">Km</th>
                <th className="px-3 py-2 text-right">Freight</th>
                <th className="px-3 py-2 text-right">Expenses</th>
                <th className="px-3 py-2 text-right">Profit</th>
                <th className="px-3 py-2 text-right">Profit/km</th>
                <th className="px-3 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {byVehicle.map((v) => (
                <tr key={v.vehicle_id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-medium text-slate-800">{v.vehicle_number}</td>
                  <td className="px-3 py-2 text-right">{v.trip_count}</td>
                  <td className="px-3 py-2 text-right">{Number(v.trip_km || 0).toLocaleString('en-IN')}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(v.trip_freight)}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(v.trip_expenses)}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${v.trip_profit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {fmtINR(v.trip_profit)}
                  </td>
                  <td className="px-3 py-2 text-right">{v.trip_profit_per_km !== null ? `₹${v.trip_profit_per_km}` : '—'}</td>
                  <td className="px-3 py-2 text-xs">{v.trip_status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-800">Where the Freight Goes</h3>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
              <tr>
                <th className="px-3 py-2 text-left">Component</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {freightBreakdown.map((item) => (
                <tr key={item.name}>
                  <td className="px-3 py-2 font-medium text-slate-800">{item.name}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(item.amount)}</td>
                  <td className="px-3 py-2 text-right text-slate-500">{item.pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tables Row 2: POD Pending & Trips by Week & 6-Week Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-800">POD Pending (Oldest First)</h3>
          </div>
          {podPending.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400">All PODs received</div>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 text-left">Trip</th>
                  <th className="px-3 py-2 text-left">Party</th>
                  <th className="px-3 py-2 text-right">To Collect</th>
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {podPending.map((t) => (
                  <tr key={t.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-800">{t.trip_code}</div>
                      <div className="text-xs text-slate-400">{String(t.trip_date).slice(0, 10)} · {t.vehicle_number}</div>
                    </td>
                    <td className="px-3 py-2 text-slate-700">{t.party_name || '—'}</td>
                    <td className="px-3 py-2 text-right font-medium">{fmtINR(t.to_collect)}</td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${t.is_pod_chase ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
                        {t.status_label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-800">Trips by Week (6 weeks)</h3>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
              <tr>
                <th className="px-3 py-2 text-left">Week</th>
                <th className="px-3 py-2 text-right">Trips</th>
                <th className="px-3 py-2 text-right">Freight</th>
                <th className="px-3 py-2 text-right">Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {weeklySeries.map((w) => (
                <tr key={w.week}>
                  <td className="px-3 py-2 font-medium text-slate-800">{w.week}</td>
                  <td className="px-3 py-2 text-right">{w.trips}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(w.freight)}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${w.profit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {fmtINR(w.profit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">6-Week Trip Calendar (Sun–Sat)</h3>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-slate-500 mb-1">
            {DAY_HEADERS.map((d) => (
              <div key={d} className="font-medium py-1">{d}</div>
            ))}
          </div>
          <div className="space-y-1">
            {calendarWeeks.map((wk, wi) => (
              <div key={wi} className="grid grid-cols-7 gap-1">
                {wk.days.map((day) => (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.count} trip(s)`}
                    className={`rounded-md p-1.5 text-center border text-xs ${
                      day.isToday
                        ? 'border-blue-600 bg-blue-50 font-bold'
                        : day.count > 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900 font-semibold'
                          : 'border-slate-100 bg-slate-50 text-slate-400'
                    }`}
                  >
                    <div>{day.dayNum}</div>
                    <div className="text-[10px]">{day.count > 0 ? `${day.count}t` : '·'}</div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
