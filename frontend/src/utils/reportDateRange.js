import { useEffect, useRef } from 'react';

// One date range shared by every report page (per browser tab):
//  - default is TODAY for all reports, YESTERDAY for the two consolidated reports (Vehicle / Fuel Consolidated)
//  - as soon as the user picks a different date in ANY report, that range becomes the starting range of every report
const KEY = 'ft_report_range_v1';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayDayStr = () => isoDay(new Date());
export const yesterdayDayStr = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return isoDay(d);
};

export const getSharedReportRange = () => {
  try {
    const o = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (o && DAY_RE.test(o.start) && DAY_RE.test(o.end)) return o;
  } catch (_) { /* storage unavailable */ }
  return null;
};

export const saveSharedReportRange = (start, end) => {
  const s = String(start || '').slice(0, 10);
  const e = String(end || '').slice(0, 10);
  if (!DAY_RE.test(s) || !DAY_RE.test(e)) return;
  try { sessionStorage.setItem(KEY, JSON.stringify({ start: s, end: e })); } catch (_) { /* ignore */ }
};

// kind: 'today' (default) | 'yesterday' (consolidated reports). A range the user already picked wins over both.
export const initialReportRange = (kind = 'today') => {
  const shared = getSharedReportRange();
  if (shared) return shared;
  const d = kind === 'yesterday' ? yesterdayDayStr() : todayDayStr();
  return { start: d, end: d };
};

export const initialPreset = (kind = 'today') => {
  const { start, end } = initialReportRange(kind);
  if (start === end && start === todayDayStr()) return 'today';
  if (start === end && start === yesterdayDayStr()) return 'yesterday';
  return '';
};

// Call inside a report page with its current start/end. Saves only when the user changes them (not on first render).
export const useReportRangePersist = (start, end) => {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    saveSharedReportRange(start, end);
  }, [start, end]);
};
