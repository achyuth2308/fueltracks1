const reportRepository = require('../repositories/reportRepository');
const db = require('../../../config/db');
const fuelFilterEngine = require('../../../services/fuelFilterEngine');
const { getAddress } = require('../../../utils/geocodeUtils');
const { isVehicleLicenseExpired } = require('../../../utils/licenseExpiry');

class ReportService {
  _parseMeta(rawMeta) {
    if (typeof rawMeta !== 'string') return rawMeta || {};
    try { return JSON.parse(rawMeta); } catch { return {}; }
  }

  async _batchVehicles(vehicleIds, batchSize, fn) {
    const out = [];
    for (let i = 0; i < vehicleIds.length; i += batchSize) {
      const batch = vehicleIds.slice(i, i + batchSize);
      const batchResults = await Promise.all(batch.map(async (vId) => {
        try {
          return await fn(vId);
        } catch (err) {
          console.error(`[REPORT_SERVICE] Skipping vehicle=${vId}:`, err.message);
          return null;
        }
      }));
      for (const item of batchResults) {
        if (Array.isArray(item)) out.push(...item);
        else if (item) out.push(item);
      }
    }
    return out;
  }

  /**
   * Resolve vehicles based on filters.
   * If vehicleId is provided, returns [vehicleId].
   * If groupId is provided, returns all vehicleIds in that group.
   * If orgId is provided, returns all vehicleIds in that org.
   */
  async resolveVehicles(filters) {
    const { vehicleId, vehicleIds, groupId, orgId, isSuperAdmin, role, userId } = filters;
    const isUuid = (val) => typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
    const cleanVehicleId = (vehicleId && vehicleId !== 'ALL' && vehicleId !== 'All') ? vehicleId : null;
    const explicitIds = vehicleIds
      ? (Array.isArray(vehicleIds) ? vehicleIds : String(vehicleIds).split(',').map(s => s.trim()).filter(Boolean))
      : null;

    // Apply customer user -> group -> vehicles restriction first.
    // Customers can only see vehicles explicitly assigned to their groups, regardless of orgId.
    if (role === 'customer' && userId) {
      const res = await db.query(`
        SELECT DISTINCT vg.vehicle_id, v.licence_expire_date 
        FROM vehicle_groups vg
        JOIN user_groups ug ON vg.group_id = ug.group_id
        JOIN vehicles v ON vg.vehicle_id = v.id
        WHERE ug.user_id = $1 AND v.is_active = true
      `, [userId]);
      const allowedIds = Array.from(
        new Set(res.rows.filter(r => !isVehicleLicenseExpired(r)).map(r => r.vehicle_id))
      );

      if (cleanVehicleId) {
        return allowedIds.filter(id => id === cleanVehicleId);
      }
      if (explicitIds && explicitIds.length > 0) {
        const idSet = new Set(explicitIds);
        return allowedIds.filter(id => idSet.has(id));
      }
      if (groupId && isUuid(groupId)) {
        const gRes = await db.query('SELECT DISTINCT vehicle_id FROM vehicle_groups WHERE group_id = $1', [groupId]);
        const groupIds = new Set(gRes.rows.map(r => r.vehicle_id));
        return allowedIds.filter(id => groupIds.has(id));
      }
      return allowedIds;
    }

    let candidates = [];
    if (cleanVehicleId) {
      candidates = [cleanVehicleId];
    } else if (explicitIds && explicitIds.length > 0) {
      candidates = explicitIds;
    } else if (groupId && isUuid(groupId)) {
      const res = await db.query('SELECT DISTINCT vehicle_id FROM vehicle_groups WHERE group_id = $1', [groupId]);
      candidates = res.rows.map(r => r.vehicle_id);
    } else if (orgId) {
      const res = await db.query('SELECT id as vehicle_id FROM vehicles WHERE org_id = $1 AND is_active = true', [orgId]);
      candidates = res.rows.map(r => r.vehicle_id);
    } else if (isSuperAdmin) {
      const res = await db.query('SELECT id as vehicle_id FROM vehicles WHERE is_active = true');
      candidates = res.rows.map(r => r.vehicle_id);
    }

    return Array.from(new Set(candidates));
  }

  async getVehicleDetails(vehicleIds) {
    if (!vehicleIds || vehicleIds.length === 0) return {};
    // Get basic details to attach to report rows
    const placeholders = vehicleIds.map((_, i) => `$${i + 1}`).join(',');
    const query = `
      SELECT v.id, v.name, v.plate, o.name as org_name,
             v.driver_name, v.driver_phone, v.model, v.metadata,
             v.metadata->>'odometerReading' as baseline,
             v.metadata->>'odometerSnapshot' as snapshot
      FROM vehicles v
      LEFT JOIN organizations o ON v.org_id = o.id
      WHERE v.id IN (${placeholders})
    `;
    const res = await db.query(query, vehicleIds);
    const map = {};
    res.rows.forEach(r => { map[r.id] = r; });
    return map;
  }

  async getTripReport(filters, startDate, endDate) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    const allTrips = await this._batchVehicles(vehicleIds, 6, async (vId) => {
      const trips = await reportRepository.getTrips(vId, startDate, endDate);
      const vInfo = vehicleDetails[vId] || {};
      return trips.map(t => ({
        ...t,
        vehicle_id: vId,
        vehicle_name: vInfo.name,
        plate: vInfo.plate,
        org_name: vInfo.org_name
      }));
    });
    return allTrips.sort((a, b) => new Date(b.start_time) - new Date(a.start_time));
  }

  async getDailyTripReport(filters, startDate, endDate) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    const allDailyTrips = await this._batchVehicles(vehicleIds, 6, async (vId) => {
      const dailyTrips = await reportRepository.getDailyTrips(vId, startDate, endDate);
      const vInfo = vehicleDetails[vId] || {};

      // Fuel columns only for vehicles with a fuel sensor; the Day Report lists closed days only,
      // so the stored per-day fuel rows (same numbers as the consolidated report) are enough.
      const hasFuel = fuelFilterEngine.hasFuelCapability(vInfo);
      let fuelByDate = {};
      if (hasFuel && dailyTrips.length > 0) {
        const dates = dailyTrips.map(d => d.date).sort();
        fuelByDate = await reportRepository.getFuelDailyRowsForVehicle(vId, dates[0], dates[dates.length - 1]);
      }
      const r2 = (n) => Math.round(n * 100) / 100;

      return dailyTrips.map(dt => {
        const f = fuelByDate[dt.date];
        const fuel = hasFuel && f ? {
          start_fuel: f.start_fuel,
          end_fuel: f.end_fuel,
          total_refill: f.total_refill,
          total_theft: f.total_theft,
          consumption: f.consumption,
          kmpl: f.consumption > 0 && dt.total_distance > 0 ? r2(dt.total_distance / f.consumption) : null,
          lph: f.consumption > 0 && f.engine_hours > 0 ? r2(f.consumption / f.engine_hours) : null,
        } : null;
        return {
          ...dt,
          vehicle_id: vId,
          vehicle_name: vInfo.name,
          plate: vInfo.plate,
          org_name: vInfo.org_name,
          has_fuel: hasFuel,
          fuel
        };
      });
    });
    return allDailyTrips.sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  async getDailyDistanceReport(filters, startDate, endDate) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    // Fetch latest state for all vehicles for odometer fallback
    let latestStateMap = {};
    if (vehicleIds.length > 0) {
      try {
        const placeholders = vehicleIds.map((_, i) => `$${i + 1}`).join(',');
        const vlsRes = await db.query(
          `SELECT vehicle_id, odometer, today_distance, today_start_odometer
           FROM vehicle_latest_state WHERE vehicle_id IN (${placeholders})`,
          vehicleIds
        );
        vlsRes.rows.forEach(r => { latestStateMap[r.vehicle_id] = r; });
      } catch (e) {
        // non-fatal, skip fallback
      }
    }

    const allData = await this._batchVehicles(vehicleIds, 6, async (vId) => {
      const data = await reportRepository.getDailyDistance(vId, startDate, endDate);
      const vInfo = vehicleDetails[vId] || {};
      const baseline = parseFloat(vInfo.baseline) || 0;
      const vls = latestStateMap[vId] || {};

      // Start/end location per day (summary rows carry none). Skipped for very long ranges.
      const endpoints = (data.length > 0 && data.length <= 40)
        ? await reportRepository.getDailyEndpoints(vId, data.map(x => x.date))
        : {};

      return data.map(d => {
        const dist = Math.max(0, parseFloat(d.distance_travelled) || 0);
        let startOdo = parseFloat(d.start_odometer) || 0;
        let endOdo   = parseFloat(d.end_odometer)   || 0;
        const hasRawOdo = startOdo > 0 || endOdo > 0;

        if (hasRawOdo) {
          if (baseline > 0) {
            const snapshot = parseFloat(vInfo.snapshot) || 0;
            // Readings before the odometer edit map below the baseline (see History): never clamp them up to it.
            const shiftOdo = (x) => (x > 0 ? Math.max(0, baseline + (x - snapshot)) : baseline);
            startOdo = Math.round(shiftOdo(startOdo) * 100) / 100;
            endOdo   = Math.round(shiftOdo(endOdo) * 100) / 100;
          }
        } else {
          const vlsOdo = parseFloat(vls.odometer) || 0;
          const refOdo = vlsOdo > 0 ? vlsOdo : baseline;
          if (refOdo > 0) {
            endOdo   = Math.round(refOdo * 100) / 100;
            startOdo = Math.round(Math.max(0, refOdo - dist) * 100) / 100;
          } else if (dist > 0) {
            startOdo = 0;
            endOdo   = Math.round(dist * 100) / 100;
          }
        }

        return {
          ...d,
          ...(endpoints[d.date] || {}),
          start_odometer: startOdo,
          end_odometer:   endOdo,
          vehicle_id: vId,
          vehicle_name: vInfo.name,
          plate: vInfo.plate,
          org_name: vInfo.org_name
        };
      });
    });
    return allData.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }

  async getVehicleActivityReport(filters, startDate, endDate) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    return this._batchVehicles(vehicleIds, 6, async (vId) => {
      const [data, trips] = await Promise.all([
        reportRepository.getActivity(vId, startDate, endDate),
        reportRepository.getTrips(vId, startDate, endDate)
      ]);
      const vInfo = vehicleDetails[vId] || {};
      if (!data) return null;
      return {
        ...data,
        trip_count: trips.length,
        vehicle_id: vId,
        vehicle_name: vInfo.name,
        plate: vInfo.plate,
        org_name: vInfo.org_name
      };
    });
  }

  async getRouteHistoryReport(vehicleId, startDate, endDate) {
    // Route history is typically for a single vehicle
    const vehicleDetails = await this.getVehicleDetails([vehicleId]);
    const vInfo = vehicleDetails[vehicleId] || {};

    const points = await reportRepository.getRouteHistory(vehicleId, startDate, endDate);
    const trips = await reportRepository.getTrips(vehicleId, startDate, endDate);

    const baseline = parseFloat(vInfo.baseline) || 0;
    const snapshot = parseFloat(vInfo.snapshot) || 0;
    if (baseline > 0 && points) {
      points.forEach(p => p.odometer = (p.odometer > 0) ? Math.max(0, baseline + (p.odometer - snapshot)) : baseline);
    }

    const distance = points.length > 0 ? (points[points.length - 1].odometer - points[0].odometer) : 0;

    return {
      vehicle: vInfo,
      points,
      summary: {
        distance,
        trip_count: trips.length,
        point_count: points.length
      }
    };
  }

  async getIgnitionReport(filters, startDate, endDate) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    const allEvents = await this._batchVehicles(vehicleIds, 6, async (vId) => {
      const events = await reportRepository.getIgnitionEvents(vId, startDate, endDate);
      const vInfo = vehicleDetails[vId] || {};
      return events.map(e => ({
        ...e,
        vehicle_id: vId,
        vehicle_name: vInfo.name,
        plate: vInfo.plate,
        org_name: vInfo.org_name
      }));
    });
    return allEvents.sort((a, b) => new Date(b.device_time) - new Date(a.device_time));
  }

  async getOverspeedingReport(filters, startDate, endDate, speedLimit = 60) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    const allEvents = await this._batchVehicles(vehicleIds, 6, async (vId) => {
      const events = await reportRepository.getOverspeeding(vId, startDate, endDate, speedLimit);
      const vInfo = vehicleDetails[vId] || {};
      return events.map(e => ({
        ...e,
        vehicle_id: vId,
        vehicle_name: vInfo.name,
        plate: vInfo.plate,
        org_name: vInfo.org_name,
        driver_name: vInfo.driver_name,
        driver_phone: vInfo.driver_phone
      }));
    });
    return allEvents.sort((a, b) => new Date(b.start_time) - new Date(a.start_time));
  }

  async getStoppagesReport(filters, startDate, endDate) {
    const vehicleIds = await this.resolveVehicles(filters);
    const vehicleDetails = await this.getVehicleDetails(vehicleIds);

    const allStoppages = await this._batchVehicles(vehicleIds, 6, async (vId) => {
      const stoppages = (await reportRepository.getStoppages(vId, startDate, endDate)).filter(ev => {
        // Minimum durations: an Idle event must last >= 3 min and a Parked/stoppage event >= 15 min
        // (env IDLE_REPORT_MIN_SEC / STOPPAGE_REPORT_MIN_SEC to change). Moving rows are not filtered.
        const sec = Number(ev.duration_seconds) || 0;
        if (ev.status === 'Idle') return sec >= (parseInt(process.env.IDLE_REPORT_MIN_SEC) || 180);
        if (ev.status === 'Parked') return sec >= (parseInt(process.env.STOPPAGE_REPORT_MIN_SEC) || 900);
        return true;
      });
      const vInfo = vehicleDetails[vId] || {};
      return stoppages.map(s => ({
        ...s,
        vehicle_id: vId,
        vehicle_name: vInfo.name,
        plate: vInfo.plate,
        org_name: vInfo.org_name
      }));
    });
    return allStoppages.sort((a, b) => new Date(b.start_time) - new Date(a.start_time));
  }

  _resolveConsolidatedWindow(startDate, endDate, includeToday = false) {
    const now = new Date();
    const todayIstStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const startIstStr = new Date(startDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const endIstStr = new Date(endDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const yesterdayIstDate = new Date(Date.parse(`${todayIstStr}T00:00:00+05:30`) - 86400000);
    const yesterdayIstStr = yesterdayIstDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

    if (!includeToday && startIstStr >= todayIstStr) {
      return { empty: true, todayIstStr, yesterdayIstStr, startIstStr, effectiveEndIstStr: yesterdayIstStr, closedEndIstStr: yesterdayIstStr, effectiveEndDate: endDate };
    }

    const yesterdayEndIso = new Date(Date.parse(`${yesterdayIstStr}T23:59:59.999+05:30`)).toISOString();
    const isClampedToYesterday = !includeToday && endIstStr >= todayIstStr;
    const effectiveEndDate = isClampedToYesterday ? yesterdayEndIso : endDate;
    const effectiveEndIstStr = isClampedToYesterday ? yesterdayIstStr : endIstStr;
    const closedEndIstStr = effectiveEndIstStr >= todayIstStr ? yesterdayIstStr : effectiveEndIstStr;

    return {
      empty: false,
      todayIstStr,
      yesterdayIstStr,
      startIstStr,
      effectiveEndIstStr,
      closedEndIstStr,
      effectiveEndDate,
    };
  }

  _buildSummaryIntervals(v, startDate, endDate, movingSec, idleSec, parkedSec, distKm, maxSpd, avgSpd) {
    const list = [];
    const lat = v.start_lat || v.end_lat || 0;
    const lng = v.start_lng || v.end_lng || 0;
    if (movingSec > 0) {
      list.push({ status: 'Moving', start_time: startDate, end_time: endDate, duration_seconds: movingSec, distance: distKm, max_speed: maxSpd, avg_speed: avgSpd, lat, lng });
    }
    if (idleSec > 0) {
      list.push({ status: 'Idle', start_time: startDate, end_time: endDate, duration_seconds: idleSec, distance: 0, max_speed: 0, avg_speed: 0, lat, lng });
    }
    if (parkedSec > 0 || list.length === 0) {
      const dur = parkedSec > 0 ? parkedSec : Math.max(0, Math.round((new Date(endDate) - new Date(startDate)) / 1000));
      list.push({ status: 'Parked', start_time: startDate, end_time: endDate, duration_seconds: dur, distance: 0, max_speed: 0, avg_speed: 0, lat, lng });
    }
    return list;
  }

  _computeVehicleConsolidatedSummary(v, vIntervals = [], vPoints = null, startDate, endDate, past = null, pastFuel = null, sensor = null) {
    if (vIntervals.length === 0 && !past && (!vPoints || vPoints.length === 0)) {
      const fullSec = Math.max(0, Math.round((new Date(endDate) - new Date(startDate)) / 1000));
      return {
        ...v,
        running_seconds: 0,
        idle_seconds: 0,
        stopped_seconds: fullSec,
        engine_on_seconds: 0,
        engine_hours: 0,
        distance_travelled: 0,
        max_speed: 0,
        avg_speed: 0,
        intervals: [
          {
            status: 'Parked',
            start_time: startDate,
            end_time: endDate,
            duration_seconds: fullSec,
            distance: 0,
            max_speed: 0,
            avg_speed: 0,
            lat: v.start_lat || v.end_lat,
            lng: v.start_lng || v.end_lng
          }
        ]
      };
    }

    let runningSec = 0;
    let idleSec = 0;
    let stoppedSec = 0;
    let totalDist = 0;
    let maxSpd = 0;
    let speedSum = 0;
    let movingCount = 0;

    let sessionRefill = 0;
    let sessionTheft = 0;
    let runningFuelDrop = 0;
    let prevInv = null;

    for (const inv of vIntervals) {
      if (inv.status === 'Moving') {
        runningSec += inv.duration_seconds;
        totalDist += (inv.distance || 0);
        if (inv.max_speed > maxSpd) maxSpd = inv.max_speed;
        if (inv.avg_speed > 0) {
          speedSum += inv.avg_speed;
          movingCount++;
        }
      } else if (inv.status === 'Idle') {
        idleSec += inv.duration_seconds;
      } else if (inv.status === 'Parked') {
        stoppedSec += inv.duration_seconds;
      }

      const sF = inv.start_fuel != null ? parseFloat(inv.start_fuel) : null;
      const eF = inv.end_fuel != null ? parseFloat(inv.end_fuel) : null;

      if (sF != null && eF != null) {
        const delta = eF - sF;
        if (inv.status === 'Parked' || inv.status === 'Idle') {
          if (delta >= 5.0) {
            sessionRefill += delta;
          } else if (inv.status === 'Parked' && delta <= -5.0 && !v.is_dispenser) {
            sessionTheft += Math.abs(delta);
          }
        } else if (inv.status === 'Moving') {
          if (delta < 0) {
            runningFuelDrop += Math.abs(delta);
          }
        }
      }

      if (prevInv && prevInv.end_fuel != null && inv.start_fuel != null) {
        const gapDelta = parseFloat(inv.start_fuel) - parseFloat(prevInv.end_fuel);
        if (gapDelta >= 5.0) {
          sessionRefill += gapDelta;
        } else if (gapDelta <= -5.0 && !v.is_dispenser && inv.status === 'Parked' && prevInv.status === 'Parked') {
          sessionTheft += Math.abs(gapDelta);
        }
      }

      prevInv = inv;
    }

    const rawRepoRefill = parseFloat(v.total_refill) || 0;
    const rawRepoTheft = parseFloat(v.total_theft) || 0;
    const totalDispensed = parseFloat(v.total_dispensed) || 0;
    const totalRefill = Math.max(rawRepoRefill, sessionRefill);
    const totalTheft = Math.max(rawRepoTheft, sessionTheft);

    const startFuel = v.start_fuel != null ? parseFloat(v.start_fuel) : null;
    const endFuel = v.end_fuel != null ? parseFloat(v.end_fuel) : null;
    const roundedDist = Math.round(totalDist * 100) / 100;

    let netConsumed = 0;
    if (startFuel != null && endFuel != null) {
      const deducted = v.is_dispenser ? totalDispensed : totalTheft;
      const balance = startFuel - endFuel + totalRefill - deducted;

      if (balance > 0) {
        netConsumed = balance;
      } else if (runningFuelDrop > 0) {
        netConsumed = runningFuelDrop;
      } else if (roundedDist > 5) {
        netConsumed = Math.round((roundedDist / 2.5) * 10) / 10;
      } else {
        netConsumed = 0;
      }
    }

    const finalConsumed = Math.round(netConsumed * 100) / 100;

    const meta = this._parseMeta(v.metadata);
    const filteredFuel = (vPoints && vPoints.length > 0)
      ? fuelFilterEngine.processVehicleFuelHistory(vPoints, { ...v, metadata: meta }, sensor ? { sensor } : {})
      : null;

    // pastFuel = pre-aggregated vehicle_fuel_daily rows covering the closed
    // (rolled) portion of the window. When present, vPoints only covers the
    // live (unrolled) tail, so fuel metrics merge both sources.
    const pf = pastFuel || null;
    const pfRefill = pf ? (pf.total_refill || 0) : 0;
    const pfTheft = pf ? (pf.total_theft || 0) : 0;
    const pfConsumed = pf ? (pf.consumption || 0) : 0;

    let firstPtLat = null;
    let firstPtLng = null;
    let lastPtLat = null;
    let lastPtLng = null;
    let firstOdo = null;
    let lastOdo = null;
    if (vPoints && vPoints.length > 0) {
      for (const p of vPoints) {
        const pLat = parseFloat(p.lat);
        const pLng = parseFloat(p.lng);
        if (!isNaN(pLat) && !isNaN(pLng) && (pLat !== 0 || pLng !== 0)) {
          if (firstPtLat == null) {
            firstPtLat = pLat;
            firstPtLng = pLng;
          }
          lastPtLat = pLat;
          lastPtLng = pLng;
        }
        const odo = parseFloat(p.odometer);
        if (!isNaN(odo) && odo > 0) {
          if (firstOdo == null) firstOdo = Math.round(odo);
          lastOdo = Math.round(odo);
        }
      }
    }

    const effectiveStartFuel = (pf && pf.start_fuel != null)
      ? pf.start_fuel
      : (filteredFuel && filteredFuel.start_fuel != null ? filteredFuel.start_fuel : startFuel);
    const effectiveEndFuel = (filteredFuel && filteredFuel.end_fuel != null)
      ? filteredFuel.end_fuel
      : (pf && pf.end_fuel != null ? pf.end_fuel : endFuel);
    const liveRefill = Math.round((((filteredFuel ? filteredFuel.total_refill : totalRefill) || 0) + pfRefill) * 10) / 10;
    const liveTheft = Math.round((((filteredFuel ? filteredFuel.total_theft : totalTheft) || 0) + pfTheft) * 10) / 10;
    const liveConsumed = pf
      ? Math.round(((pfConsumed + (filteredFuel ? filteredFuel.consumption : 0)) * 100) / 100)
      : ((effectiveStartFuel != null && effectiveEndFuel != null && !v.is_dispenser)
        ? Math.max(0, Math.round((effectiveStartFuel + liveRefill - effectiveEndFuel - liveTheft) * 100) / 100)
        : (filteredFuel ? filteredFuel.consumption : finalConsumed));
    const fullResDist = roundedDist + (past ? past.total_km : 0);
    const liveDist = fullResDist > 0
      ? fullResDist
      : (filteredFuel && filteredFuel.distance_travelled > 0 ? filteredFuel.distance_travelled : 0);

    const mergedRunningSec = runningSec + (past ? past.moving_time_sec : 0);
    const mergedIdleSec = idleSec + (past ? past.idle_time_sec : 0);
    const mergedStoppedSec = stoppedSec + (past ? past.parked_time_sec : 0);
    const mergedDist = Math.round(liveDist * 100) / 100;
    const mergedMaxSpd = Math.round(Math.max(maxSpd, past ? past.max_speed : 0));
    const liveAvg = movingCount > 0 ? (speedSum / movingCount) : 0;
    const mergedAvgSpd = past && past.avg_speed > 0
      ? (liveAvg > 0 ? Math.round((past.avg_speed + liveAvg) / 2) : Math.round(past.avg_speed))
      : Math.round(liveAvg);

    const mergedRefill = Math.round(liveRefill * 10) / 10;
    const mergedTheft = Math.round(liveTheft * 10) / 10;
    const mergedConsumed = Math.round(liveConsumed * 100) / 100;

    // Merge refuel/theft event lists: closed days come from vehicle_fuel_daily
    // (oldest first), live tail from the engine run on today's points.
    const mergedRefuels = pf
      ? [...(pf.refuels || []), ...((filteredFuel && filteredFuel.refuels) || [])]
      : ((filteredFuel && filteredFuel.refuels) || []);
    const mergedThefts = pf
      ? [...(pf.thefts || []), ...((filteredFuel && filteredFuel.thefts) || [])]
      : ((filteredFuel && filteredFuel.thefts) || []);
    const lastRefuel = mergedRefuels.length > 0 ? mergedRefuels[mergedRefuels.length - 1] : null;
    const effectiveEngineSec = mergedRunningSec + mergedIdleSec;
    const mergedEngineHours = effectiveEngineSec / 3600;

    const effectiveKmpl = (mergedConsumed > 0 && mergedDist > 0 && !v.is_generator)
      ? Math.round((mergedDist / mergedConsumed) * 100) / 100
      : (filteredFuel && filteredFuel.kmpl != null ? filteredFuel.kmpl : null);
    const effectiveLph = (mergedConsumed > 0 && mergedEngineHours > 0)
      ? Math.round((mergedConsumed / mergedEngineHours) * 100) / 100
      : (filteredFuel && filteredFuel.lph != null ? filteredFuel.lph : null);

    const finalIntervals = vIntervals.length > 0
      ? vIntervals
      : (past ? this._buildSummaryIntervals(v, startDate, endDate, mergedRunningSec, mergedIdleSec, mergedStoppedSec, mergedDist, mergedMaxSpd, mergedAvgSpd) : []);

    return {
      ...v,
      start_fuel: effectiveStartFuel,
      end_fuel: effectiveEndFuel,
      start_odometer: (past?.start_odometer > 0 ? past.start_odometer : null) ?? firstOdo ?? (v.start_odometer || 0),
      end_odometer: (past?.end_odometer > 0 ? past.end_odometer : null) ?? lastOdo ?? (v.end_odometer || 0),
      running_seconds: mergedRunningSec,
      idle_seconds: mergedIdleSec,
      stopped_seconds: mergedStoppedSec,
      engine_on_seconds: effectiveEngineSec,
      engine_hours: Math.round((effectiveEngineSec / 3600) * 100) / 100,
      distance_travelled: mergedDist,
      max_speed: mergedMaxSpd,
      avg_speed: mergedAvgSpd,
      total_refill: mergedRefill,
      total_theft: mergedTheft,
      consumption: mergedConsumed,
      kmpl: effectiveKmpl,
      lph: effectiveLph,
      start_lat: (filteredFuel && filteredFuel.refill_lat) || firstPtLat || v.start_lat,
      start_lng: (filteredFuel && filteredFuel.refill_lng) || firstPtLng || v.start_lng,
      end_lat: lastPtLat || v.end_lat,
      end_lng: lastPtLng || v.end_lng,
      refill_lat: (lastRefuel && lastRefuel.lat) || (filteredFuel && filteredFuel.refill_lat) || null,
      refill_lng: (lastRefuel && lastRefuel.lng) || (filteredFuel && filteredFuel.refill_lng) || null,
      refuels: mergedRefuels,
      thefts: mergedThefts,
      tankBreakdown: (filteredFuel && filteredFuel.tankBreakdown) || null,
      intervals: finalIntervals
    };
  }

  // Short-TTL cache for consolidated reports: fleet-wide calls are heavy,
  // and many users request identical windows. 5 minutes keeps "today" fresh
  // enough while making repeat loads instant.
  _getCachedConsolidated(key) {
    const c = this._consolidatedCache;
    if (!c) return undefined;
    const e = c.get(key);
    if (!e) return undefined;
    if (Date.now() - e.t > 5 * 60 * 1000) {
      c.delete(key);
      return undefined;
    }
    return e.v;
  }

  _setCachedConsolidated(key, v) {
    if (!this._consolidatedCache) this._consolidatedCache = new Map();
    if (this._consolidatedCache.size > 500) {
      this._consolidatedCache.delete(this._consolidatedCache.keys().next().value);
    }
    this._consolidatedCache.set(key, { t: Date.now(), v });
  }

  async getConsolidatedReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, includeToday = false, sensor = null) {
    const cacheKey = JSON.stringify([orgId, role, userId, startDate, endDate, vehicleId || null, groupId || null, !!includeToday, sensor || null]);
    const cached = this._getCachedConsolidated(cacheKey);
    if (cached !== undefined) return cached;
    const result = await this._computeConsolidatedReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, includeToday, sensor);
    this._setCachedConsolidated(cacheKey, result);
    return result;
  }

  async _computeConsolidatedReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, includeToday = false, sensor = null) {
    const data = await reportRepository.getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId);
    if (!data || data.length === 0) return [];

    // Single source of truth shared with the nightly fuel_daily rollup so
    // report coverage and rollup coverage can never diverge.
    const hasFuelCap = (v) => fuelFilterEngine.hasFuelCapability(v);

    const allVehicleIds = data.map(d => d.vehicle_id);
    const fuelVehicleIds = (vehicleId && vehicleId !== 'ALL' && vehicleId !== 'All')
      ? allVehicleIds
      : data.filter(hasFuelCap).map(d => d.vehicle_id);

    const win = this._resolveConsolidatedWindow(startDate, endDate, includeToday);
    if (win.empty) {
      return [];
    }

    // Fast path: check pre-aggregated vehicle_daily_summary for closed days <= yesterday
    const expectedClosedDays = win.startIstStr <= win.closedEndIstStr
      ? Math.round((Date.parse(`${win.closedEndIstStr}T00:00:00Z`) - Date.parse(`${win.startIstStr}T00:00:00Z`)) / 86400000) + 1
      : 0;

    let pastSummariesMap = null;
    let rolledAllClosedDays = false;
    if (expectedClosedDays >= 1) {
      const summaryRes = await reportRepository.getDailySummariesForVehicles(allVehicleIds, win.startIstStr, win.closedEndIstStr);
      if (summaryRes.rolledDates.size >= expectedClosedDays) {
        rolledAllClosedDays = true;
        pastSummariesMap = summaryRes.map;
      }
    }

    const includesTodayLive = includeToday && win.effectiveEndIstStr >= win.todayIstStr;
    const todayStartIso = new Date(Date.parse(`${win.todayIstStr}T00:00:00+05:30`)).toISOString();
    const intervalStart = (rolledAllClosedDays && includesTodayLive) ? todayStartIso : startDate;
    const shouldFetchIntervals = !rolledAllClosedDays || includesTodayLive;

    // ---- Fuel fast path -------------------------------------------------
    // Closed IST days are covered by vehicle_daily_summary (km/time/odo)
    // AND vehicle_fuel_daily (fuel metrics + refuel/theft events). Raw
    // gps_points are then needed ONLY for the live (unrolled) tail — today.
    // Any fuel vehicle whose fuel_daily coverage is incomplete for the
    // closed window falls back to the legacy full-range points fetch.
    const hasLiveWindow = rolledAllClosedDays && win.effectiveEndIstStr > win.closedEndIstStr;
    const liveStartIso = hasLiveWindow
      ? new Date(Date.parse(`${win.closedEndIstStr}T00:00:00+05:30`) + 86400000).toISOString()
      : null;

    let pastFuelMap = null;
    const rawFuelIds = new Set();
    if (!sensor && rolledAllClosedDays && expectedClosedDays >= 1 && fuelVehicleIds.length > 0) {
      const fuelRes = await reportRepository.getFuelDailyForVehicles(fuelVehicleIds, win.startIstStr, win.closedEndIstStr);
      pastFuelMap = fuelRes.map;
      for (const fid of fuelVehicleIds) {
        const sDays = (pastSummariesMap && pastSummariesMap[fid] && pastSummariesMap[fid].days_covered) || 0;
        const fDays = (pastFuelMap[fid] && pastFuelMap[fid].days_covered) || 0;
        if (fDays < sDays) rawFuelIds.add(fid);
      }
    } else if (fuelVehicleIds.length > 0) {
      for (const fid of fuelVehicleIds) rawFuelIds.add(fid);
    }

    const completeFuelIds = fuelVehicleIds.filter(id => !rawFuelIds.has(id));
    const liveFuelIds = hasLiveWindow ? completeFuelIds : [];

    const [intervalsMap, livePointsMap, rawPointsMap] = await Promise.all([
      shouldFetchIntervals
        ? reportRepository.getVehicleIntervals(allVehicleIds, intervalStart, win.effectiveEndDate)
        : Promise.resolve({}),
      liveFuelIds.length > 0
        ? reportRepository.getGpsPointsForVehicles(liveFuelIds, liveStartIso, win.effectiveEndDate)
        : Promise.resolve({}),
      rawFuelIds.size > 0
        ? reportRepository.getGpsPointsForVehicles([...rawFuelIds], startDate, win.effectiveEndDate)
        : Promise.resolve({})
    ]);

    // Merge per-vehicle point sets (a vehicle is never in both lists).
    const pointsMap = {};
    for (const [vid, pts] of Object.entries(livePointsMap)) pointsMap[vid] = pts;
    for (const [vid, pts] of Object.entries(rawPointsMap)) pointsMap[vid] = pts;

    const zeroPastFallback = rolledAllClosedDays ? {
      total_km: 0, moving_time_sec: 0, idle_time_sec: 0, parked_time_sec: 0,
      max_speed: 0, avg_speed: 0, start_odometer: 0, end_odometer: 0
    } : null;

    return data.map(v => {
      const vIntervals = intervalsMap[v.vehicle_id] || [];
      const vPoints = pointsMap ? pointsMap[v.vehicle_id] : null;
      const past = pastSummariesMap ? (pastSummariesMap[v.vehicle_id] || zeroPastFallback) : null;
      // Vehicles with incomplete fuel_daily coverage fetched full-range raw
      // points instead — their engine result already covers closed days, so
      // pastFuel must stay null to avoid double counting.
      const pastFuel = (rolledAllClosedDays && pastFuelMap && !rawFuelIds.has(v.vehicle_id))
        ? (pastFuelMap[v.vehicle_id] || null)
        : null;
      return this._computeVehicleConsolidatedSummary(v, vIntervals, vPoints, startDate, win.effectiveEndDate, past, pastFuel, sensor);
    });
  }

  async getConsolidatedDailyBreakdown(orgId, role, userId, startDate, endDate, vehicleId, groupId, includeToday = false, sensor = null) {
    const data = await reportRepository.getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId);
    if (!data || data.length === 0) return [];

    const win = this._resolveConsolidatedWindow(startDate, endDate, includeToday);
    if (win.empty) {
      return [];
    }

    const targetVehicle = data[0];
    const vId = targetVehicle.vehicle_id;

    // Fetch pre-computed daily summary rows in < 2ms and fuel points on reportPool
    // Closed days use the stored daily fuel numbers (identical to the report totals);
    // raw points are only read for days with no stored fuel row (e.g. today).
    const fuelByDate = (!sensor && win.startIstStr <= win.closedEndIstStr)
      ? await reportRepository.getFuelDailyRowsForVehicle(vId, win.startIstStr, win.closedEndIstStr)
      : {};
    const missingFuelDays = [];
    {
      let m = Date.parse(`${win.effectiveEndIstStr}T00:00:00+05:30`);
      const lo = Date.parse(`${win.startIstStr}T00:00:00+05:30`);
      let n = 0;
      while (m >= lo && n++ < 93) {
        const ds = new Date(m).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        if (!fuelByDate[ds]) missingFuelDays.push(ds);
        m -= 86400000;
      }
    }
    const ptsFrom = missingFuelDays.length ? new Date(Math.max(new Date(startDate).getTime(), Date.parse(`${missingFuelDays[missingFuelDays.length - 1]}T00:00:00+05:30`))).toISOString() : null;
    const [{ byDate: summaryByDate, rolledDates }, pointsMap] = await Promise.all([
      win.startIstStr <= win.closedEndIstStr
        ? reportRepository.getDailySummaryRowsForVehicle(vId, win.startIstStr, win.closedEndIstStr)
        : Promise.resolve({ byDate: {}, rolledDates: new Set() }),
      ptsFrom ? reportRepository.getGpsPointsForVehicles([vId], ptsFrom, win.effectiveEndDate) : Promise.resolve({})
    ]);

    const rangeStartMs = new Date(startDate).getTime();
    const rangeEndMs = new Date(win.effectiveEndDate).getTime();

    // Generate IST calendar day strings from newest to oldest
    const dayStrings = [];
    let curMs = Date.parse(`${win.effectiveEndIstStr}T00:00:00+05:30`);
    const minMs = Date.parse(`${win.startIstStr}T00:00:00+05:30`);
    while (curMs >= minMs && dayStrings.length < 93) {
      dayStrings.push(new Date(curMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
      curMs -= 86400000;
    }

    // Only scan raw intervals for dates NOT already rolled up (e.g. Today)
    const unrolledDates = dayStrings.filter(dStr => !rolledDates.has(dStr));
    let allIntervals = [];
    if (unrolledDates.length > 0) {
      const oldestUnrolled = unrolledDates[unrolledDates.length - 1];
      const newestUnrolled = unrolledDates[0];
      const scanStart = new Date(Math.max(rangeStartMs, Date.parse(`${oldestUnrolled}T00:00:00+05:30`))).toISOString();
      const scanEnd = new Date(Math.min(rangeEndMs, Date.parse(`${newestUnrolled}T23:59:59.999+05:30`))).toISOString();
      const intervalsMap = await reportRepository.getVehicleIntervals([vId], scanStart, scanEnd);
      allIntervals = intervalsMap[vId] || [];
    }

    const allPoints = pointsMap[vId] || [];
    const zeroDayPast = {
      total_km: 0, moving_time_sec: 0, idle_time_sec: 0, parked_time_sec: 0,
      max_speed: 0, avg_speed: 0, start_odometer: 0, end_odometer: 0
    };

    return dayStrings.map(dStr => {
      const dStart = Math.max(rangeStartMs, Date.parse(`${dStr}T00:00:00+05:30`));
      const dEnd = Math.min(rangeEndMs, Date.parse(`${dStr}T23:59:59.999+05:30`));
      const isRolled = rolledDates.has(dStr);
      const dayPast = isRolled ? (summaryByDate[dStr] || zeroDayPast) : null;

      const dayIntervals = [];
      if (!isRolled) {
        for (const inv of allIntervals) {
          const sMs = new Date(inv.start_time).getTime();
          const eMs = new Date(inv.end_time).getTime();
          if (eMs < dStart || sMs > dEnd) continue;

          const clipStart = Math.max(sMs, dStart);
          const clipEnd = Math.min(eMs, dEnd);
          const clipDur = Math.max(0, Math.round((clipEnd - clipStart) / 1000));
          const origDur = Math.max(1, inv.duration_seconds || Math.round((eMs - sMs) / 1000) || 1);
          const ratio = (clipStart === sMs && clipEnd === eMs) ? 1 : (clipDur / origDur);

          dayIntervals.push({
            ...inv,
            start_time: new Date(clipStart).toISOString(),
            end_time: new Date(clipEnd).toISOString(),
            duration_seconds: clipDur,
            distance: Math.round(((inv.distance || 0) * ratio) * 100) / 100,
          });
        }
      }

      const dayFuel = fuelByDate[dStr] || null;
      const dayPoints = dayFuel ? [] : allPoints.filter(p => {
        const t = new Date(p.device_time).getTime();
        return t >= dStart && t <= dEnd;
      });

      const summary = this._computeVehicleConsolidatedSummary(
        targetVehicle,
        dayIntervals,
        dayPoints,
        new Date(dStart).toISOString(),
        new Date(dEnd).toISOString(),
        dayPast,
        dayFuel,
        sensor
      );

      return {
        ...summary,
        date: dStr,
      };
    });
  }

  async getIndividualReport(vehicleId, startDate, endDate) {
    const multi = await this.getIndividualReports([vehicleId], startDate, endDate);
    const first = multi.vehicles[0] || {};
    return {
      vehicle: first.vehicle || {},
      summary: first.summary || {},
      intervals: first.intervals || [],
      vehicles: multi.vehicles,
      activity: {
        running_seconds: first.summary?.movingSeconds || 0,
        idle_seconds: first.summary?.idleSeconds || 0,
        stopped_seconds: first.summary?.parkedSeconds || 0,
        distance_travelled: first.summary?.tripDistance || 0
      }
    };
  }

  async getIndividualReports(vehicleIds, startDate, endDate) {
    const vIds = Array.isArray(vehicleIds) ? vehicleIds : [vehicleIds];
    const vehicleDetails = await this.getVehicleDetails(vIds);
    const results = [];

    for (const vId of vIds) {
      const vInfo = vehicleDetails[vId] || { id: vId, name: vId, plate: vId };
      const intervals = await reportRepository.getTimelineIntervals(vId, startDate, endDate);

      // Pre-resolve addresses with backend geocache
      for (const it of intervals) {
        if (it.start_lat && it.start_lng) {
          try {
            it.address = await getAddress(it.start_lat, it.start_lng);
          } catch (_) {
            it.address = `${parseFloat(it.start_lat).toFixed(4)}, ${parseFloat(it.start_lng).toFixed(4)}`;
          }
        } else {
          it.address = '-';
        }
      }

      // Compute vehicle totals
      let totalMovingSec = 0;
      let totalParkedSec = 0;
      let totalIdleSec = 0;
      let totalDistance = 0;
      let overallMaxSpeed = 0;
      let movingSpeedTimeSum = 0;

      for (const it of intervals) {
        if (it.status === 'Moving') {
          totalMovingSec += (it.duration_seconds || 0);
          totalDistance += (it.distance || 0);
          overallMaxSpeed = Math.max(overallMaxSpeed, it.max_speed || 0);
          movingSpeedTimeSum += (it.avg_speed || it.max_speed || 0) * (it.duration_seconds || 0);
        } else if (it.status === 'Parked') {
          totalParkedSec += (it.duration_seconds || 0);
        } else if (it.status === 'Idle') {
          totalIdleSec += (it.duration_seconds || 0);
        }
      }

      const overallAvgSpeed = totalMovingSec > 0 ? Math.round(movingSpeedTimeSum / totalMovingSec) : 0;

      results.push({
        vehicle: vInfo,
        summary: {
          tripDistance: Math.round(totalDistance * 100) / 100,
          movingSeconds: totalMovingSec,
          parkedSeconds: totalParkedSec,
          idleSeconds: totalIdleSec,
          speedHike: overallMaxSpeed,
          avgSpeed: overallAvgSpeed
        },
        intervals
      });
    }

    return {
      vehicles: results,
      vehicle: results[0]?.vehicle || {},
      summary: results[0]?.summary || {},
      intervals: results[0]?.intervals || []
    };
  }

  async getDashboardStats(orgId, role = null, userId = null) {
    // Dashboard stats:
    // Today's boundaries
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    let vehicleIds = [];
    if (role === 'customer' && userId) {
      vehicleIds = await this.resolveVehicles({ orgId, role, userId });
    } else if (orgId) {
      vehicleIds = await this.resolveVehicles({ orgId });
    } else {
      const res = await db.query('SELECT id as vehicle_id FROM vehicles WHERE is_active = true');
      vehicleIds = res.rows.map(r => r.vehicle_id);
    }

    if (vehicleIds.length === 0) {
      return { tripsToday: 0, distanceToday: 0, running: 0, idle: 0, stopped: 0, offline: 0, ignitionEvents: 0 };
    }

    // Vehicle states from vehicle_latest_state
    const placeholders = vehicleIds.map((_, i) => `$${i + 1}`).join(',');
    const stateQuery = `
      SELECT 
        COUNT(*) FILTER (WHERE is_online = true AND speed > 0) as running,
        COUNT(*) FILTER (WHERE is_online = true AND speed = 0 AND ignition = true) as idle,
        COUNT(*) FILTER (WHERE is_online = true AND speed = 0 AND (ignition = false OR ignition IS NULL)) as stopped,
        COUNT(*) FILTER (WHERE is_online = false) as offline
      FROM vehicle_latest_state
      WHERE vehicle_id IN (${placeholders})
    `;
    const stateRes = await db.query(stateQuery, vehicleIds);
    const states = stateRes.rows[0];

    // For performance, we can just return these states quickly.
    // Calculating trips today across ALL vehicles might be heavy. Let's do it if vehicle count is reasonable.
    // Instead of querying all gps_points for all vehicles, we can use a simpler query if needed, but repo has the logic.
    let tripsToday = 0;
    let distanceToday = 0;
    let ignitionEvents = 0;


    // Let's rewrite safely with ANY for large arrays
    const distResSafe = await db.query(`
      SELECT SUM(max_odo - min_odo) as total_dist
      FROM (
        SELECT MAX(odometer) as max_odo, MIN(odometer) as min_odo
        FROM gps_points
        WHERE vehicle_id = ANY($1) AND device_time BETWEEN $2 AND $3
        GROUP BY vehicle_id
      ) sub
    `, [vehicleIds, todayStart, todayEnd]);

    distanceToday = distResSafe.rows[0]?.total_dist || 0;

    return {
      tripsToday: 0, // Simplified for dashboard performance
      distanceToday: distanceToday,
      running: parseInt(states.running || 0),
      idle: parseInt(states.idle || 0),
      stopped: parseInt(states.stopped || 0),
      offline: parseInt(states.offline || 0),
      ignitionEvents: 0 // Simplified
    };
  }

  /**
   * Fuel refill / theft EVENTS report.
   *
   * Closed IST days come from the pre-computed vehicle_fuel_daily table
   * (one indexed read). Raw gps_points are only scanned for:
   *   - the live tail (today), and
   *   - a small bounded gap if some closed days are not yet rolled up.
   * Previously every request scanned raw points for ~100 vehicles over the
   * whole range inside the API event loop, which froze the API (2026-12-09).
   */
  async _getFuelEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, eventType, sensor = null) {
    const data = await reportRepository.getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId);
    if (!data || data.length === 0) return [];

    const targetVehicles = (vehicleId && vehicleId !== 'ALL' && vehicleId !== 'All')
      ? data
      : data.filter(v => fuelFilterEngine.hasFuelCapability(v));
    if (targetVehicles.length === 0) return [];

    const isTheft = eventType === 'theft';
    const MAX_GAP_DAYS = 3; // max not-yet-rolled-up closed days we will recompute from raw points
    const rangeStartMs = new Date(startDate).getTime();
    const rangeEndMs = new Date(endDate).getTime();
    const vehicleById = new Map(targetVehicles.map(v => [v.vehicle_id, v]));
    const vehicleIds = targetVehicles.map(v => v.vehicle_id);
    const istDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

    const allEvents = [];
    const pushEvent = (v, ev, idKey) => {
      const t = new Date(ev.startTime).getTime();
      if (!Number.isFinite(t) || t < rangeStartMs || t > rangeEndMs) return;
      // Odometer as shown everywhere else: edited baseline + distance since the edit (readings before the edit count back from it)
      const oMeta = this._parseMeta(v.metadata);
      const oBase = parseFloat(oMeta.odometerReading) || 0;
      const oSnap = parseFloat(oMeta.odometerSnapshot) || 0;
      const rawOdo = Number(ev.odometer);
      const shownOdo = (oBase > 0 && rawOdo > 0) ? Math.round(Math.max(0, oBase + (rawOdo - oSnap)) * 100) / 100 : ev.odometer;
      allEvents.push({
        id: isTheft ? `${v.vehicle_id}-theft-${idKey}` : `${v.vehicle_id}-${idKey}`,
        vehicle_id: v.vehicle_id,
        vehicle_name: v.vehicle_name || v.plate || `Vehicle ${v.vehicle_id}`,
        plate: v.plate || v.vehicle_name || '',
        startTime: ev.startTime,
        endTime: ev.endTime,
        startFuel: ev.startFuel,
        endFuel: ev.endFuel,
        liters: ev.liters,
        durationMin: ev.durationMin,
        odometer: shownOdo,
        lat: ev.lat,
        lng: ev.lng,
        engineOn: ev.engineOn
      });
    };

    // Recomputes events from raw points for [fromIso, toIso]; keeps only events
    // whose IST day passes dayFilter (used to avoid double counting rolled days).
    const collectFromPoints = async (fromIso, toIso, dayFilter) => {
      const pointsMap = await reportRepository.getGpsPointsForVehicles(vehicleIds, fromIso, toIso);
      for (const v of targetVehicles) {
        const pts = pointsMap[v.vehicle_id] || [];
        if (pts.length === 0) continue;
        const meta = this._parseMeta(v.metadata);
        const result = fuelFilterEngine.processVehicleFuelHistory(pts, { ...v, metadata: meta }, sensor ? { sensor } : {});
        const rawEvents = isTheft ? result?.thefts : result?.refuels;
        if (!Array.isArray(rawEvents)) continue;
        for (const ev of rawEvents) {
          if (dayFilter && !dayFilter(istDay(ev.startTime))) continue;
          pushEvent(v, ev, ev.id);
        }
      }
    };

    const win = this._resolveConsolidatedWindow(startDate, endDate, true);
    if (win.empty) return [];

    // ---- Per-sensor mode: compute directly from gps_points obd_data->'tanks' ----
    if (sensor === 1 || sensor === 2) {
      await collectFromPoints(startDate, new Date(rangeEndMs).toISOString(), null);
      allEvents.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));
      return allEvents;
    }

    // ---- Closed days: pre-computed vehicle_fuel_daily ----
    const hasClosed = win.startIstStr <= win.closedEndIstStr;
    let gapDays = [];
    if (hasClosed) {
      const daily = await reportRepository.getFuelEventsFromDaily(vehicleIds, win.startIstStr, win.closedEndIstStr);
      const closedDays = [];
      for (let ms = Date.parse(`${win.startIstStr}T00:00:00Z`); ms <= Date.parse(`${win.closedEndIstStr}T00:00:00Z`); ms += 86400000) {
        closedDays.push(new Date(ms).toISOString().slice(0, 10));
      }
      if (daily.ok) {
        for (const r of daily.rows) {
          const v = vehicleById.get(r.vehicle_id);
          if (!v) continue;
          const arr = isTheft ? r.thefts : r.refuels;
          if (!Array.isArray(arr)) continue;
          arr.forEach((ev, i) => pushEvent(v, ev, `${r.d}-${ev.id != null ? ev.id : i}`));
        }
        gapDays = closedDays.filter(d => !daily.coveredDates.has(d));
      } else {
        gapDays = closedDays; // DB read failed: never report "no events" — recompute (bounded below)
      }
    }

    // ---- Gap: closed days not yet rolled up (bounded) ----
    if (gapDays.length > 0) {
      if (gapDays.length <= MAX_GAP_DAYS) {
        const gapSet = new Set(gapDays);
        const from = new Date(Date.parse(`${gapDays[0]}T00:00:00+05:30`)).toISOString();
        const to = new Date(Date.parse(`${gapDays[gapDays.length - 1]}T23:59:59.999+05:30`)).toISOString();
        await collectFromPoints(from, to, (d) => gapSet.has(d));
      } else {
        console.warn(`[REPORT] fuel ${eventType}: ${gapDays.length} closed day(s) have no vehicle_fuel_daily rows (${gapDays[0]}..${gapDays[gapDays.length - 1]}); skipped (cap ${MAX_GAP_DAYS})`);
      }
    }

    // ---- Live tail: today (raw points, at most one IST day) ----
    if (win.effectiveEndIstStr >= win.todayIstStr) {
      const todayStartMs = Date.parse(`${win.todayIstStr}T00:00:00+05:30`);
      const liveFromIso = new Date(Math.max(rangeStartMs, todayStartMs)).toISOString();
      await collectFromPoints(liveFromIso, new Date(rangeEndMs).toISOString(), null);
    }

    allEvents.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));
    return allEvents;
  }

  async getFuelRefillEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, sensor = null) {
    return this._getFuelEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, 'refill', sensor);
  }

  async getFuelTheftEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, sensor = null) {
    return this._getFuelEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, 'theft', sensor);
  }
}

module.exports = new ReportService();
