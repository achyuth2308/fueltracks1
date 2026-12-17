import React, { useCallback, useEffect, useState } from 'react';
import axiosInstance from '../../api/axios';

/**
 * OBD Fuel panel (isolated module). Talks only to /api/obd-fuel/*.
 * The level shown is an ESTIMATE: starting level minus the fuel the engine reports using.
 */
const fmt = (n, d = 1) => (n == null || Number.isNaN(Number(n)) ? '-' : Number(n).toFixed(d));
const ago = (iso) => {
  if (!iso) return 'never';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return `${Math.round(s)} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

const ObdFuelPanel = ({ vehicleId }) => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [tank, setTank] = useState('');
  const [fuelType, setFuelType] = useState('Diesel');
  const [startLevel, setStartLevel] = useState('full');
  const [litres, setLitres] = useState('');

  const load = useCallback(async () => {
    if (!vehicleId) return;
    try {
      const res = await axiosInstance.get(`/api/obd-fuel/state/${vehicleId}`);
      setData(res.data?.data || null);
      setError(null);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not load OBD fuel.');
    } finally {
      setLoading(false);
    }
  }, [vehicleId]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    setMessage(null);
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const call = async (path, body, okMsg) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await axiosInstance.post(`/api/obd-fuel/${path}/${vehicleId}`, body);
      setMessage(okMsg);
      setLitres('');
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || 'Request failed.');
    } finally {
      setSaving(false);
    }
  };

  const submitSetup = (e) => {
    e.preventDefault();
    call(
      'setup',
      {
        tankCapacity: Number(tank),
        fuelType,
        currentLevel: startLevel === 'full' ? 'full' : Number(startLevel)
      },
      'OBD fuel set up.'
    );
  };

  const box = 'bg-white border border-slate-200 rounded-xl p-4 mb-4 shadow-sm';
  const input = 'border border-slate-300 rounded-md px-2 py-1 text-sm w-28';
  const btn = 'px-3 py-1.5 rounded-md text-xs font-bold bg-emerald-600 text-white disabled:opacity-50';
  const btn2 = 'px-3 py-1.5 rounded-md text-xs font-bold bg-slate-700 text-white disabled:opacity-50';

  if (loading) return <div className={box}>Loading OBD fuel…</div>;

  const needsSetup = data && data.needsSetup;

  return (
    <div className={box}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-black text-slate-800">OBD Fuel (estimated)</h3>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">ESTIMATE</span>
      </div>

      {error && <div className="text-xs text-rose-600 mb-2">{error}</div>}
      {message && <div className="text-xs text-emerald-700 mb-2">{message}</div>}

      {needsSetup && (
        <form onSubmit={submitSetup} className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold text-slate-700">
            Tank size (L)
            <input className={`${input} block`} type="number" min="1" step="0.1" required value={tank} onChange={(e) => setTank(e.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Fuel type
            <select className={`${input} block`} value={fuelType} onChange={(e) => setFuelType(e.target.value)}>
              <option>Diesel</option>
              <option>Petrol</option>
              <option>CNG</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            Fuel now (L or "full")
            <input className={`${input} block`} required value={startLevel} onChange={(e) => setStartLevel(e.target.value)} />
          </label>
          <button className={btn} disabled={saving} type="submit">Start tracking</button>
          <div className="text-[11px] text-slate-500 w-full">
            Enter this once. After that the level is worked out from the fuel the engine reports using.
          </div>
        </form>
      )}

      {data && !needsSetup && (
        <>
          <div className="flex flex-wrap items-end gap-6 mb-3">
            <div>
              <div className="text-3xl font-black text-slate-900">
                {fmt(data.levelLitres)} <span className="text-base font-bold text-slate-500">L</span>
              </div>
              <div className="text-xs text-slate-500">
                {fmt(data.levelPercent)}% of {fmt(data.tankCapacity, 0)} L · {data.status}
              </div>
            </div>
            <div className="text-xs text-slate-600 space-y-0.5">
              <div>Used since last confirmed: <b>{fmt(data.usedSinceConfirmedLitres, 2)} L</b></div>
              <div>Total used while tracked: <b>{fmt(data.totalUsedLitres, 2)} L</b></div>
              <div>Last packet: <b>{ago(data.lastPacketTime)}</b> · source: <b>{data.source || '-'}</b></div>
              <div>Last confirmed: <b>{ago(data.lastConfirmedAt)}</b></div>
            </div>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden mb-3">
            <div
              className={`h-full ${Number(data.levelPercent) <= 15 ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${Math.min(100, Math.max(2, Number(data.levelPercent) || 0))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn} disabled={saving} onClick={() => call('entry', { type: 'FULL' }, 'Marked as filled to full.')}>
              Filled up (full)
            </button>
            <input className={input} type="number" min="0" step="0.1" placeholder="litres" value={litres} onChange={(e) => setLitres(e.target.value)} />
            <button className={btn2} disabled={saving || !litres} onClick={() => call('entry', { type: 'REFILL', litres: Number(litres) }, 'Refill added.')}>
              Add refill
            </button>
            <button className={btn2} disabled={saving || !litres} onClick={() => call('entry', { type: 'LEVEL', litres: Number(litres) }, 'Level corrected.')}>
              Set actual level
            </button>
          </div>
          <div className="text-[11px] text-slate-500 mt-2">
            Estimated from the engine's fuel-used counter. It can't see fuel added or removed, so confirm after refuelling.
          </div>
        </>
      )}
    </div>
  );
};

export default ObdFuelPanel;
