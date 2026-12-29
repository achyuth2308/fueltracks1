import React from 'react';

/**
 * Renders a Combined / Sensor 1 / Sensor 2 (or Tank 1 / Tank 2) selector pill
 * strictly when a dual-sensor / dual-tank vehicle is active.
 */
export default function DualSensorToggle({ dualSensorInfo, selectedSensor, onChange }) {
  if (!dualSensorInfo?.hasTwoTanks) return null;
  const prefix = dualSensorInfo.isMultiTank ? 'Tank' : 'Sensor';
  const options = [
    { value: 'all', label: 'Combined' },
    { value: '1', label: `${prefix} 1` },
    { value: '2', label: `${prefix} 2` },
  ];

  return (
    <div className="mt-2.5 flex items-center gap-2 flex-wrap">
      <span className="text-[11px] font-bold text-slate-600">Fuel Sensor:</span>
      <div className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5">
        {options.map((opt) => {
          const active = String(selectedSensor) === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${
                active
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
