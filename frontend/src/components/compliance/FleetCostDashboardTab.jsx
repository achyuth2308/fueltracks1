import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function FleetCostDashboardTab({ dashboard, loading }) {
  if (loading && !dashboard) {
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">Loading Fleet Cost Dashboard...</div>;
  }
  if (!dashboard) {
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500">No dashboard data available.</div>;
  }

  const {
    settings = {},
    lists = {},
    kpis = {},
    monthlySeries = [],
    byVehicle = [],
    repairsByWork = [],
    nextRenewals = [],
    papersBoard = [],
  } = dashboard;

  const paperTypes = lists.paper_types || [];

  return (
    <div className="space-y-6">
      {/* 6 Top KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Diesel (30 days)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(kpis.diesel_30d)}</div>
          <div className="text-xs text-slate-400 mt-0.5">{Number(kpis.litres_30d || 0).toLocaleString('en-IN')} L</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Service &amp; Repairs (30d)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(kpis.repairs_30d)}</div>
          <div className="text-xs text-slate-400 mt-0.5">All: {fmtINR(kpis.repairs_all)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Fleet Mileage (30d)</div>
          <div className="text-lg font-bold text-blue-700 mt-1">
            {kpis.fleet_mileage_30d ? `${kpis.fleet_mileage_30d} km/L` : '—'}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">{kpis.vehicle_count || 0} vehicles</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Tyres (All logged)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{fmtINR(kpis.tyres_all)}</div>
          <div className="text-xs text-slate-400 mt-0.5">Total tyre spend</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Service Due</div>
          <div className={`text-lg font-bold mt-1 ${kpis.service_due_count > 0 ? 'text-amber-600' : 'text-emerald-700'}`}>
            {kpis.service_due_count || 0}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">Within {Number(settings.service_due_within_km || 1000).toLocaleString('en-IN')} km</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Papers Due</div>
          <div className={`text-lg font-bold mt-1 ${kpis.papers_due_count > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
            {kpis.papers_due_count || 0}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">Within {settings.papers_due_within_days || 30} days</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-4 lg:col-span-2">
          <h3 className="font-semibold text-slate-800 text-sm mb-3">Last 6 Months Spend (Diesel, Repairs &amp; Tyres)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip formatter={(v) => fmtINR(v)} />
                <Legend />
                <Bar dataKey="diesel" name="Diesel" stackId="a" fill="#2563eb" />
                <Bar dataKey="repairs" name="Service & Repairs" stackId="a" fill="#f59e0b" />
                <Bar dataKey="tyres" name="Tyres" stackId="a" fill="#10b981" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <h3 className="font-semibold text-slate-800 text-sm mb-3">Repairs by Work Type</h3>
          {repairsByWork.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-400">No service jobs logged yet</div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={repairsByWork} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis dataKey="work_type" type="category" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => fmtINR(v)} />
                  <Bar dataKey="total_cost" name="Total ₹" fill="#f59e0b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Month by Month & By Vehicle Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm text-slate-800">
            Month by Month (6 Months)
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs">
              <tr>
                <th className="p-2.5 text-left">Month</th>
                <th className="p-2.5 text-right">Diesel</th>
                <th className="p-2.5 text-right">Repairs</th>
                <th className="p-2.5 text-right">Tyres</th>
                <th className="p-2.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {monthlySeries.map((m) => (
                <tr key={m.ym} className="border-t border-slate-100">
                  <td className="p-2.5 font-medium">{m.label}</td>
                  <td className="p-2.5 text-right">{fmtINR(m.diesel)}</td>
                  <td className="p-2.5 text-right">{fmtINR(m.repairs)}</td>
                  <td className="p-2.5 text-right">{fmtINR(m.tyres)}</td>
                  <td className="p-2.5 text-right font-semibold">{fmtINR(m.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm text-slate-800">
            Next Renewals
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs">
              <tr>
                <th className="p-2.5 text-left">Vehicle</th>
                <th className="p-2.5 text-left">Paper</th>
                <th className="p-2.5 text-left">Due Date</th>
                <th className="p-2.5 text-right">Days Left</th>
                <th className="p-2.5 text-left">Status</th>
              </tr>
            </thead>
            <tbody>
              {nextRenewals.length === 0 ? (
                <tr><td colSpan="5" className="p-6 text-center text-slate-400">No documents logged</td></tr>
              ) : (
                nextRenewals.map((d) => (
                  <tr key={d.id} className="border-t border-slate-100">
                    <td className="p-2.5 font-medium">{d.vehicle_number}</td>
                    <td className="p-2.5">{d.doc_type}</td>
                    <td className="p-2.5">{d.expiry_date ? String(d.expiry_date).slice(0, 10) : '-'}</td>
                    <td className="p-2.5 text-right">{d.days_left ?? '-'}</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        d.status === 'expired'
                          ? 'bg-rose-100 text-rose-800'
                          : d.status === 'expiring_soon'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {d.days_left < 0
                          ? 'Renewal passed'
                          : d.status === 'expiring_soon'
                          ? `Renew in ${d.days_left}d`
                          : 'Valid'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* By Vehicle Summary */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm text-slate-800">
          Spend &amp; Service Status by Vehicle
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="p-2.5 text-left">Vehicle No.</th>
              <th className="p-2.5 text-left">Type</th>
              <th className="p-2.5 text-right">Odometer</th>
              <th className="p-2.5 text-right">Diesel</th>
              <th className="p-2.5 text-right">Service &amp; Repairs</th>
              <th className="p-2.5 text-right">Tyres</th>
              <th className="p-2.5 text-right">Total Spent</th>
              <th className="p-2.5 text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {byVehicle.map((v) => (
              <tr key={v.vehicle_id} className="border-t border-slate-100">
                <td className="p-2.5 font-medium">{v.vehicle_number}</td>
                <td className="p-2.5">{v.vehicle_type || '-'}</td>
                <td className="p-2.5 text-right">{Number(v.odometer_now || 0).toLocaleString('en-IN')} km</td>
                <td className="p-2.5 text-right">{fmtINR(v.diesel_cost)}</td>
                <td className="p-2.5 text-right">{fmtINR(v.service_cost)}</td>
                <td className="p-2.5 text-right">{fmtINR(v.tyre_cost)}</td>
                <td className="p-2.5 text-right font-semibold">{fmtINR(v.total_spent)}</td>
                <td className="p-2.5 text-xs font-medium">{v.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Papers Board Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm text-slate-800">
          Papers Board (Compliance Matrix)
        </div>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="p-2.5 text-left">Vehicle No.</th>
              {paperTypes.map((pt) => (
                <th key={pt} className="p-2.5 text-center">{pt}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {papersBoard.map((row) => (
              <tr key={row.vehicle_id} className="border-t border-slate-100">
                <td className="p-2.5 font-medium text-slate-800">{row.vehicle_number}</td>
                {paperTypes.map((pt) => {
                  const cell = row.cells?.[pt];
                  if (!cell) {
                    return <td key={pt} className="p-2.5 text-center text-slate-300">—</td>;
                  }
                  const badge =
                    cell.status === 'expired'
                      ? 'bg-rose-100 text-rose-800'
                      : cell.status === 'expiring_soon'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800';
                  return (
                    <td key={pt} className="p-2.5 text-center">
                      <span className={`px-2 py-0.5 rounded-full font-medium ${badge}`}>
                        {cell.days_left < 0 ? `${Math.abs(cell.days_left)}d ago` : `${cell.days_left}d`}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
