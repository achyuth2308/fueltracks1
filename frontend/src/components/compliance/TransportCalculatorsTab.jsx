import React, { useMemo, useState } from 'react';
import { Calculator, Route, TrendingUp } from 'lucide-react';

const fmtINR = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const fmtNum = (n, d = 2) => Number(n || 0).toFixed(d);

function NumberField({ label, value, onChange, step = 'any', min = 0, hint }) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <input
        type="number"
        step={step}
        min={min}
        value={value}
        onChange={(e) => onChange(Number(e.target.value || 0))}
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      {hint && <p className="text-[11px] text-slate-400 mt-0.5">{hint}</p>}
    </div>
  );
}

function MetricCard({ label, value, sub, tone = 'slate' }) {
  const tones = {
    slate: 'border-slate-200 bg-white text-slate-900',
    blue: 'border-blue-200 bg-blue-50/70 text-blue-900',
    emerald: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50/70 text-amber-900',
    rose: 'border-rose-200 bg-rose-50/70 text-rose-900',
  };
  return (
    <div className={`rounded-xl border p-4 ${tones[tone] || tones.slate}`}>
      <div className="text-xs font-medium opacity-75">{label}</div>
      <div className="text-xl font-bold mt-1">{value}</div>
      {sub && <div className="text-[11px] opacity-75 mt-1">{sub}</div>}
    </div>
  );
}

export default function TransportCalculatorsTab() {
  const [subTab, setSubTab] = useState('trip-quote');

  // ── 1. Trip Cost, Freight Quote & Profit State ──
  const [trip, setTrip] = useState({
    loadedKm: 650,
    emptyReturnKm: 150,
    mileageKmPerL: 4.2,
    dieselPrice: 92,
    toll: 2800,
    bhatta: 1500,
    loadingUnloading: 1200,
    tyreUpkeepPerKm: 3.5,
    otherExpense: 500,
    targetMarginPct: 18,
    commissionPct: 3,
    gstPct: 5,
    detention: 0,
    quotedFreight: 32000,
  });

  const tripCalc = useMemo(() => {
    const totalKm = Math.max(1, trip.loadedKm + trip.emptyReturnKm);
    const dieselLitres = trip.mileageKmPerL > 0 ? totalKm / trip.mileageKmPerL : 0;
    const dieselCost = dieselLitres * trip.dieselPrice;
    const tyreUpkeepCost = totalKm * trip.tyreUpkeepPerKm;
    const totalCost =
      dieselCost +
      trip.toll +
      trip.bhatta +
      trip.loadingUnloading +
      tyreUpkeepCost +
      trip.otherExpense;

    const costPerKm = totalCost / totalKm;
    const denom = Math.max(0.05, 1 - (trip.targetMarginPct + trip.commissionPct) / 100);
    const recommendedQuote = totalCost / denom + trip.detention;
    const recommendedWithGst = recommendedQuote * (1 + trip.gstPct / 100);

    const actualCommission = (trip.quotedFreight * trip.commissionPct) / 100;
    const netProfit = trip.quotedFreight + trip.detention - actualCommission - totalCost;
    const netMarginPct = trip.quotedFreight > 0 ? (netProfit / trip.quotedFreight) * 100 : 0;

    return {
      totalKm,
      dieselLitres,
      dieselCost,
      tyreUpkeepCost,
      totalCost,
      costPerKm,
      recommendedQuote,
      recommendedWithGst,
      netProfit,
      netMarginPct,
    };
  }, [trip]);

  // ── 2. Load Planner & Route Compare State ──
  const [orderTonnes, setOrderTonnes] = useState(54);
  const [vehicleOptions, setVehicleOptions] = useState([
    { name: '6-Tyre (9 MT)', capacity: 9, tripCost: 14500 },
    { name: '10-Tyre (16 MT)', capacity: 16, tripCost: 22500 },
    { name: '12-Tyre (21 MT)', capacity: 21, tripCost: 27000 },
    { name: 'Trailer (32 MT)', capacity: 32, tripCost: 39000 },
  ]);

  const loadPlan = useMemo(() => {
    const mapped = vehicleOptions.map((v) => {
      const cap = Math.max(0.1, Number(v.capacity || 1));
      const trips = Math.ceil(Math.max(0, orderTonnes) / cap);
      const totalCost = trips * Number(v.tripCost || 0);
      const costPerTonne = orderTonnes > 0 ? totalCost / orderTonnes : 0;
      return { ...v, trips, totalCost, costPerTonne };
    });
    const best = mapped.reduce(
      (min, cur) => (cur.totalCost < min.totalCost ? cur : min),
      mapped[0]
    );
    return { mapped, bestName: best?.name };
  }, [orderTonnes, vehicleOptions]);

  const [routes, setRoutes] = useState([
    { name: 'NH Highway (Express)', km: 580, toll: 3100, days: 1.5, wearPerKm: 3.0, mileage: 4.5, dieselPrice: 92 },
    { name: 'State Highway (Bypass)', km: 540, toll: 1400, days: 2.0, wearPerKm: 4.5, mileage: 3.8, dieselPrice: 92 },
    { name: 'Mixed Corridor', km: 610, toll: 2100, days: 1.7, wearPerKm: 3.4, mileage: 4.2, dieselPrice: 92 },
  ]);

  const routeCalc = useMemo(() => {
    const evaluated = routes.map((r) => {
      const dieselCost = r.mileage > 0 ? (r.km / r.mileage) * r.dieselPrice : 0;
      const wearCost = r.km * r.wearPerKm;
      const total = dieselCost + Number(r.toll || 0) + wearCost;
      return { ...r, dieselCost, wearCost, total };
    });
    const best = evaluated.reduce((min, c) => (c.total < min.total ? c : min), evaluated[0]);
    return { evaluated, bestName: best?.name };
  }, [routes]);

  // ── 3. Per-Km, Break-Even & EMI State ──
  const [fin, setFin] = useState({
    monthlyKm: 7500,
    runningCostPerKm: 25,
    driverSalaryMonthly: 28000,
    insurancePermitMonthly: 9500,
    parkingAdminMonthly: 5500,
    loanPrincipal: 2400000,
    annualInterestPct: 9.5,
    tenureMonths: 48,
    downPayment: 500000,
    avgTripRevenue: 34000,
    avgTripVarCost: 21500,
  });

  const finCalc = useMemo(() => {
    const r = fin.annualInterestPct / 12 / 100;
    const n = Math.max(1, fin.tenureMonths);
    const emi =
      r > 0
        ? (fin.loanPrincipal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1)
        : fin.loanPrincipal / n;

    const totalFixed =
      emi + fin.driverSalaryMonthly + fin.insurancePermitMonthly + fin.parkingAdminMonthly;
    const fixedPerKm = fin.monthlyKm > 0 ? totalFixed / fin.monthlyKm : 0;
    const allInPerKm = fixedPerKm + fin.runningCostPerKm;

    const contribPerTrip = Math.max(1, fin.avgTripRevenue - fin.avgTripVarCost);
    const breakEvenTrips = Math.ceil(totalFixed / contribPerTrip);
    const emiCoverageTrips = Math.ceil(emi / contribPerTrip);
    const paybackMonths =
      fin.avgTripRevenue > fin.avgTripVarCost
        ? fin.downPayment / Math.max(1, contribPerTrip * breakEvenTrips - totalFixed + emi)
        : 0;

    return {
      emi,
      totalFixed,
      fixedPerKm,
      allInPerKm,
      contribPerTrip,
      breakEvenTrips,
      emiCoverageTrips,
      paybackMonths,
    };
  }, [fin]);

  return (
    <div className="space-y-5">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'trip-quote', label: 'Trip Cost, Quote & Profit', icon: Calculator },
          { id: 'load-route', label: 'Load & Route Planner', icon: Route },
          { id: 'breakeven-emi', label: 'Per-Km, Break-Even & EMI', icon: TrendingUp },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border transition ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: TRIP COST, QUOTE & PROFIT */}
      {subTab === 'trip-quote' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-semibold text-slate-800">Pre-Trip Cost &amp; Quotation Inputs</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <NumberField label="Loaded Distance (km)" value={trip.loadedKm} onChange={(v) => setTrip({ ...trip, loadedKm: v })} />
              <NumberField label="Empty Return (km)" value={trip.emptyReturnKm} onChange={(v) => setTrip({ ...trip, emptyReturnKm: v })} />
              <NumberField label="Mileage (km/L)" value={trip.mileageKmPerL} step="0.1" onChange={(v) => setTrip({ ...trip, mileageKmPerL: v })} />
              <NumberField label="Diesel Price (₹/L)" value={trip.dieselPrice} step="0.5" onChange={(v) => setTrip({ ...trip, dieselPrice: v })} />
              <NumberField label="Toll Charges (₹)" value={trip.toll} onChange={(v) => setTrip({ ...trip, toll: v })} />
              <NumberField label="Driver Bhatta (₹)" value={trip.bhatta} onChange={(v) => setTrip({ ...trip, bhatta: v })} />
              <NumberField label="Loading / Unloading (₹)" value={trip.loadingUnloading} onChange={(v) => setTrip({ ...trip, loadingUnloading: v })} />
              <NumberField label="Tyre & Upkeep (₹/km)" value={trip.tyreUpkeepPerKm} step="0.5" onChange={(v) => setTrip({ ...trip, tyreUpkeepPerKm: v })} />
              <NumberField label="Other Expenses (₹)" value={trip.otherExpense} onChange={(v) => setTrip({ ...trip, otherExpense: v })} />
              <NumberField label="Target Margin (%)" value={trip.targetMarginPct} onChange={(v) => setTrip({ ...trip, targetMarginPct: v })} />
              <NumberField label="Agent Commission (%)" value={trip.commissionPct} step="0.5" onChange={(v) => setTrip({ ...trip, commissionPct: v })} />
              <NumberField label="GST (%)" value={trip.gstPct} step="0.5" onChange={(v) => setTrip({ ...trip, gstPct: v })} />
              <NumberField label="Detention / Extra (₹)" value={trip.detention} onChange={(v) => setTrip({ ...trip, detention: v })} />
              <NumberField label="Your Quoted Freight (₹)" value={trip.quotedFreight} onChange={(v) => setTrip({ ...trip, quotedFreight: v })} />
            </div>
          </div>

          <div className="space-y-3">
            <MetricCard
              label="Total Estimated Trip Cost"
              value={fmtINR(tripCalc.totalCost)}
              sub={`${tripCalc.totalKm} total km • ₹${fmtNum(tripCalc.costPerKm)}/km • ${fmtNum(tripCalc.dieselLitres, 1)} L diesel`}
              tone="slate"
            />
            <MetricCard
              label="Recommended Freight Quote"
              value={fmtINR(tripCalc.recommendedQuote)}
              sub={`Incl. ${trip.gstPct}% GST: ${fmtINR(tripCalc.recommendedWithGst)}`}
              tone="blue"
            />
            <MetricCard
              label="Profit at Your Quoted Freight"
              value={fmtINR(tripCalc.netProfit)}
              sub={`Net Margin: ${fmtNum(tripCalc.netMarginPct, 1)}% (after ${trip.commissionPct}% commission)`}
              tone={tripCalc.netProfit >= 0 ? 'emerald' : 'rose'}
            />
          </div>
        </div>
      )}

      {/* TAB 2: LOAD & ROUTE PLANNER */}
      {subTab === 'load-route' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-slate-800">Load &amp; Fleet Capacity Planner</h3>
                <p className="text-xs text-slate-500">Find the minimum trips and lowest total cost for an order tonnage</p>
              </div>
              <div className="w-48">
                <NumberField label="Order Weight (MT / Tonnes)" value={orderTonnes} onChange={setOrderTonnes} />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                  <tr>
                    <th className="p-2.5 text-left">Vehicle Type</th>
                    <th className="p-2.5 text-right">Capacity (MT)</th>
                    <th className="p-2.5 text-right">Cost / Trip (₹)</th>
                    <th className="p-2.5 text-right">Trips Needed</th>
                    <th className="p-2.5 text-right">Total Cost</th>
                    <th className="p-2.5 text-right">Cost / MT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadPlan.mapped.map((v, idx) => {
                    const isBest = v.name === loadPlan.bestName;
                    return (
                      <tr key={v.name} className={isBest ? 'bg-emerald-50/70' : ''}>
                        <td className="p-2.5 font-medium text-slate-800">
                          {v.name}{' '}
                          {isBest && (
                            <span className="ml-1.5 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-emerald-100 text-emerald-800">
                              Cheapest
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            value={v.capacity}
                            onChange={(e) => {
                              const next = [...vehicleOptions];
                              next[idx] = { ...v, capacity: Number(e.target.value || 1) };
                              setVehicleOptions(next);
                            }}
                            className="w-20 border border-slate-300 rounded px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            value={v.tripCost}
                            onChange={(e) => {
                              const next = [...vehicleOptions];
                              next[idx] = { ...v, tripCost: Number(e.target.value || 0) };
                              setVehicleOptions(next);
                            }}
                            className="w-24 border border-slate-300 rounded px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="p-2.5 text-right font-semibold">{v.trips}</td>
                        <td className="p-2.5 text-right font-bold text-slate-900">{fmtINR(v.totalCost)}</td>
                        <td className="p-2.5 text-right text-slate-600">{fmtINR(v.costPerTonne)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="font-semibold text-slate-800">Route Comparison</h3>
              <p className="text-xs text-slate-500">Compare highway vs. bypass routes across fuel, toll, and road wear</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                  <tr>
                    <th className="p-2.5 text-left">Route</th>
                    <th className="p-2.5 text-right">Distance (km)</th>
                    <th className="p-2.5 text-right">Toll (₹)</th>
                    <th className="p-2.5 text-right">Mileage (km/L)</th>
                    <th className="p-2.5 text-right">Wear (₹/km)</th>
                    <th className="p-2.5 text-right">Days</th>
                    <th className="p-2.5 text-right">Total Route Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {routeCalc.evaluated.map((r, idx) => {
                    const isBest = r.name === routeCalc.bestName;
                    return (
                      <tr key={r.name} className={isBest ? 'bg-blue-50/60' : ''}>
                        <td className="p-2.5 font-medium text-slate-800">
                          {r.name}{' '}
                          {isBest && (
                            <span className="ml-1.5 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-blue-100 text-blue-800">
                              Best Cost
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            value={r.km}
                            onChange={(e) => {
                              const next = [...routes];
                              next[idx] = { ...routes[idx], km: Number(e.target.value || 0) };
                              setRoutes(next);
                            }}
                            className="w-20 border border-slate-300 rounded px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            value={r.toll}
                            onChange={(e) => {
                              const next = [...routes];
                              next[idx] = { ...routes[idx], toll: Number(e.target.value || 0) };
                              setRoutes(next);
                            }}
                            className="w-20 border border-slate-300 rounded px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            step="0.1"
                            value={r.mileage}
                            onChange={(e) => {
                              const next = [...routes];
                              next[idx] = { ...routes[idx], mileage: Number(e.target.value || 0.1) };
                              setRoutes(next);
                            }}
                            className="w-16 border border-slate-300 rounded px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            step="0.5"
                            value={r.wearPerKm}
                            onChange={(e) => {
                              const next = [...routes];
                              next[idx] = { ...routes[idx], wearPerKm: Number(e.target.value || 0) };
                              setRoutes(next);
                            }}
                            className="w-16 border border-slate-300 rounded px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="p-2.5 text-right text-slate-600">{r.days}d</td>
                        <td className="p-2.5 text-right font-bold text-slate-900">{fmtINR(r.total)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PER-KM, BREAK-EVEN & EMI */}
      {subTab === 'breakeven-emi' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-semibold text-slate-800">Monthly Fixed Costs, Running Cost &amp; Loan Inputs</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <NumberField label="Monthly Running (km)" value={fin.monthlyKm} onChange={(v) => setFin({ ...fin, monthlyKm: v })} />
              <NumberField label="Variable Running Cost (₹/km)" value={fin.runningCostPerKm} step="0.5" onChange={(v) => setFin({ ...fin, runningCostPerKm: v })} />
              <NumberField label="Driver Salary / Month (₹)" value={fin.driverSalaryMonthly} onChange={(v) => setFin({ ...fin, driverSalaryMonthly: v })} />
              <NumberField label="Insurance / Permit / Tax (₹/mo)" value={fin.insurancePermitMonthly} onChange={(v) => setFin({ ...fin, insurancePermitMonthly: v })} />
              <NumberField label="Parking / Admin (₹/mo)" value={fin.parkingAdminMonthly} onChange={(v) => setFin({ ...fin, parkingAdminMonthly: v })} />
              <NumberField label="Loan Principal (₹)" value={fin.loanPrincipal} onChange={(v) => setFin({ ...fin, loanPrincipal: v })} />
              <NumberField label="Interest Rate (% p.a.)" value={fin.annualInterestPct} step="0.25" onChange={(v) => setFin({ ...fin, annualInterestPct: v })} />
              <NumberField label="Loan Tenure (Months)" value={fin.tenureMonths} onChange={(v) => setFin({ ...fin, tenureMonths: v })} />
              <NumberField label="Down Payment (₹)" value={fin.downPayment} onChange={(v) => setFin({ ...fin, downPayment: v })} />
              <NumberField label="Avg Trip Freight (₹)" value={fin.avgTripRevenue} onChange={(v) => setFin({ ...fin, avgTripRevenue: v })} />
              <NumberField label="Avg Trip Variable Cost (₹)" value={fin.avgTripVarCost} onChange={(v) => setFin({ ...fin, avgTripVarCost: v })} />
            </div>
          </div>

          <div className="space-y-3">
            <MetricCard
              label="All-In Cost per km"
              value={`₹${fmtNum(finCalc.allInPerKm)}/km`}
              sub={`Fixed: ₹${fmtNum(finCalc.fixedPerKm)}/km + Variable: ₹${fmtNum(fin.runningCostPerKm)}/km`}
              tone="slate"
            />
            <MetricCard
              label="Monthly Loan EMI"
              value={fmtINR(finCalc.emi)}
              sub={`Total Fixed/mo: ${fmtINR(finCalc.totalFixed)} • EMI trips: ${finCalc.emiCoverageTrips}/mo`}
              tone="blue"
            />
            <MetricCard
              label="Break-Even Trips / Month"
              value={`${finCalc.breakEvenTrips} trips`}
              sub={`Contribution/trip: ${fmtINR(finCalc.contribPerTrip)}`}
              tone="emerald"
            />
          </div>
        </div>
      )}
    </div>
  );
}
