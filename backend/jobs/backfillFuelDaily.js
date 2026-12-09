// ============================================================
// FUEL DAILY BACKFILL JOB (backfillFuelDaily.js)
// One-off/resumable backfill of vehicle_fuel_daily for past IST dates.
// Runs fuelFilterEngine per vehicle-day on FULL day's gps_points — the
// same computation the nightly rollup now performs — so consolidated
// reports can serve closed days entirely from pre-aggregated tables.
//
// Env:
//   FUEL_BACKFILL_DAYS         days back from yesterday (default 35)
//   FUEL_BACKFILL_CONCURRENCY  parallel vehicle workers (default 4)
//   FUEL_BACKFILL_DATE         single IST date 'YYYY-MM-DD' (overrides DAYS)
//   FUEL_BACKFILL_FROM         start IST date 'YYYY-MM-DD' (with UNTIL)
//   FUEL_BACKFILL_UNTIL        end IST date 'YYYY-MM-DD' (with FROM)
//
// Idempotent: upserts by (vehicle_id, report_date). Safe to re-run.
// Read-only against gps_points — no deletes, zero data-loss surface.
// ============================================================

const env = require('../config/env');
const fuelDailyService = require('../services/fuelDailyService');

const DAYS_BACK = parseInt(process.env.FUEL_BACKFILL_DAYS, 10) || 35;
const CONCURRENCY = parseInt(process.env.FUEL_BACKFILL_CONCURRENCY, 10) || 4;
const SINGLE_DATE = process.env.FUEL_BACKFILL_DATE || null;
const FROM_DATE = process.env.FUEL_BACKFILL_FROM || null;
const UNTIL_DATE = process.env.FUEL_BACKFILL_UNTIL || null;

function istDateStr(offsetDays = 0) {
  const d = new Date(Date.now() + (5.5 * 60 * 60 * 1000) + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

function buildDateList() {
  if (SINGLE_DATE) return [SINGLE_DATE];
  if (FROM_DATE && UNTIL_DATE) {
    const out = [];
    let cur = Date.parse(`${FROM_DATE}T00:00:00Z`);
    const end = Date.parse(`${UNTIL_DATE}T00:00:00Z`);
    while (cur <= end) {
      out.push(new Date(cur).toISOString().slice(0, 10));
      cur += 86400000;
    }
    return out;
  }
  // Yesterday backwards (today is still live, rollup handles it tomorrow).
  const out = [];
  for (let i = -1; i >= -DAYS_BACK; i--) out.push(istDateStr(i));
  return out;
}

async function main() {
  const dates = buildDateList();
  console.log(`[FUEL-BACKFILL] Start: ${dates.length} IST dates (${dates[dates.length - 1]} .. ${dates[0]}), concurrency=${CONCURRENCY}`);

  const vRes = await fuelDailyService.fuelQuery(
    `SELECT id, name, model, metadata FROM vehicles WHERE is_active = TRUE`
  );
  const vehicles = vRes.rows.filter(v => fuelDailyService.hasFuelCapability({
    ...v,
    metadata: typeof v.metadata === 'string' ? (() => { try { return JSON.parse(v.metadata); } catch { return {}; } })() : v.metadata,
    vehicle_name: v.name
  }));
  console.log(`[FUEL-BACKFILL] ${vehicles.length} fuel-capable vehicles of ${vRes.rows.length} active`);

  let done = 0;
  let errors = 0;
  let noData = 0;
  const t0 = Date.now();

  for (const dateStr of dates) {
    let dDone = 0;
    for (let i = 0; i < vehicles.length; i += CONCURRENCY) {
      const batch = vehicles.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async (veh) => {
        try {
          const r = await fuelDailyService.computeFuelDay(veh, dateStr);
          if (r.status === 'ERROR') errors++;
          else if (r.status === 'NO_DATA' || r.status === 'NO_FUEL_CAPABILITY') noData++;
        } catch (_) {
          errors++;
        }
        done++;
        dDone++;
      }));
      if (dDone % 200 < CONCURRENCY) {
        const elapsedMin = ((Date.now() - t0) / 60000).toFixed(1);
        console.log(`[FUEL-BACKFILL] ${dateStr}: ${dDone}/${vehicles.length} vehicles | total ${done} | ${errors} errors | ${elapsedMin}min`);
      }
    }
    console.log(`[FUEL-BACKFILL] Date ${dateStr} complete (${errors} cumulative errors)`);
  }

  console.log(`[FUEL-BACKFILL] DONE in ${((Date.now() - t0) / 60000).toFixed(1)}min — ${done} vehicle-days, ${errors} errors, ${noData} no-data/skipped`);
  process.exit(errors > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('[FUEL-BACKFILL] Fatal:', err);
  process.exit(1);
});
