const reportRepository = require('../repositories/reportRepository');
const db = require('../../../config/db');
const fuelFilterEngine = require('../../../services/fuelFilterEngine');
const { getAddress } = require('../../../utils/geocodeUtils');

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
        SELECT vg.vehicle_id 
        FROM vehicle_groups vg
        JOIN user_groups ug ON vg.group_id = ug.group_id
        JOIN vehicles v ON vg.vehicle_id = v.id
        WHERE ug.user_id = $1 AND v.is_active = true
      `, [userId]);
      const allowedIds = res.rows.map(r => r.vehicle_id);

      if (cleanVehicleId) {
        return allowedIds.filter(id => id === cleanVehicleId);
      }
      if (explicitIds && explicitIds.length > 0) {
        const idSet = new Set(explicitIds);
        return allowedIds.filter(id => idSet.has(id));
      }
      if (groupId && isUuid(groupId)) {
        const gRes = await db.query('SELECT vehicle_id FROM vehicle_groups WHERE group_id = $1', [groupId]);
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
      const res = await db.query('SELECT vehicle_id FROM vehicle_groups WHERE group_id = $1', [groupId]);
      candidates = res.rows.map(r => r.vehicle_id);
    } else if (orgId) {
      const res = await db.query('SELECT id as vehicle_id FROM vehicles WHERE org_id = $1 AND is_active = true', [orgId]);
      candidates = res.rows.map(r => r.vehicle_id);
    } else if (isSuperAdmin) {
      const res = await db.query('SELECT id as vehicle_id FROM vehicles WHERE is_active = true');
      candidates = res.rows.map(r => r.vehicle_id);
    }

    return candidates;
  }

  async getVehicleDetails(vehicleIds) {
    if (!vehicleIds || vehicleIds.length === 0) return {};
    // Get basic details to attach to report rows
    const placeholders = vehicleIds.map((_, i) => `$${i + 1}`).join(',');
    const query = `
      SELECT v.id, v.name, v.plate, o.name as org_name,
             v.driver_name, v.driver_phone,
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
      return dailyTrips.map(dt => ({
        ...dt,
        vehicle_id: vId,
        vehicle_name: vInfo.name,
        plate: vInfo.plate,
        org_name: vInfo.org_name
      }));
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

      return data.map(d => {
        const dist = Math.max(0, parseFloat(d.distance_travelled) || 0);
        let startOdo = parseFloat(d.start_odometer) || 0;
        let endOdo   = parseFloat(d.end_odometer)   || 0;
        const hasRawOdo = startOdo > 0 || endOdo > 0;

        if (hasRawOdo) {
          if (baseline > 0) {
            const snapshot = parseFloat(vInfo.snapshot) || 0;
            startOdo = Math.round((baseline + Math.max(0, startOdo - snapshot)) * 100) / 100;
            endOdo   = Math.round((baseline + Math.max(0, endOdo   - snapshot)) * 100) / 100;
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
      points.forEach(p => p.odometer = baseline + Math.max(0, (p.odometer || 0) - snapshot));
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
      const stoppages = await reportRepository.getStoppages(vId, startDate, endDate);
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

  _computeVehicleConsolidatedSummary(v, vIntervals = [], vPoints = null, startDate, endDate, past = null) {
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
      ? fuelFilterEngine.processVehicleFuelHistory(vPoints, { ...v, metadata: meta })
      : null;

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

    const effectiveStartFuel = filteredFuel && filteredFuel.start_fuel != null ? filteredFuel.start_fuel : startFuel;
    const effectiveEndFuel = filteredFuel && filteredFuel.end_fuel != null ? filteredFuel.end_fuel : endFuel;
    const liveRefill = filteredFuel ? filteredFuel.total_refill : Math.round(totalRefill * 10) / 10;
    const liveTheft = filteredFuel ? filteredFuel.total_theft : Math.round(totalTheft * 10) / 10;
    const liveConsumed = (effectiveStartFuel != null && effectiveEndFuel != null && !v.is_dispenser)
      ? Math.max(0, Math.round((effectiveStartFuel + liveRefill - effectiveEndFuel - liveTheft) * 100) / 100)
      : (filteredFuel ? filteredFuel.consumption : finalConsumed);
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
      refill_lat: (filteredFuel && filteredFuel.refill_lat) || null,
      refill_lng: (filteredFuel && filteredFuel.refill_lng) || null,
      refuels: (filteredFuel && filteredFuel.refuels) || [],
      thefts: (filteredFuel && filteredFuel.thefts) || [],
      intervals: finalIntervals
    };
  }

  async getConsolidatedReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, includeToday = false) {
    const data = await reportRepository.getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId);
    if (!data || data.length === 0) return [];

    const hasFuelCap = (v) => {
      const meta = this._parseMeta(v.metadata);
      const sensorNum = String(meta.sensorNo || meta.sensorNumber || '').trim();
      return (
        v.is_dispenser ||
        v.is_generator ||
        meta.hasFuel === true ||
        meta.hasFuel === 'true' ||
        meta.fuel_sensor === true ||
        meta.has_fuel_sensor === true ||
        meta.hasFuelSensor === true ||
        meta.hasFuelSensor === 'YES' ||
        meta.fuelSensor === true ||
        meta.fuelSensor === 'YES' ||
        meta.fuelCalibration != null ||
        meta.fuelConfig != null ||
        (sensorNum !== '' && sensorNum !== '0') ||
        parseFloat(meta.fuelCapacity || meta.tankSize || meta.tank_size || meta.tankCapacity || 0) > 0 ||
        (v.vehicle_name && (
          v.vehicle_name.toLowerCase().includes('fuel') ||
          v.vehicle_name.toLowerCase().includes('sensor') ||
          v.vehicle_name.toLowerCase().includes('tank') ||
          v.vehicle_name.toLowerCase().includes('fmb') ||
          v.vehicle_name.toLowerCase().includes('fkpcm')
        ))
      );
    };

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

    const [intervalsMap, pointsMap] = await Promise.all([
      shouldFetchIntervals
        ? reportRepository.getVehicleIntervals(allVehicleIds, intervalStart, win.effectiveEndDate)
        : Promise.resolve({}),
      fuelVehicleIds.length > 0
        ? reportRepository.getGpsPointsForVehicles(fuelVehicleIds, startDate, win.effectiveEndDate)
        : Promise.resolve({})
    ]);

    const zeroPastFallback = rolledAllClosedDays ? {
      total_km: 0, moving_time_sec: 0, idle_time_sec: 0, parked_time_sec: 0,
      max_speed: 0, avg_speed: 0, start_odometer: 0, end_odometer: 0
    } : null;

    return data.map(v => {
      const vIntervals = intervalsMap[v.vehicle_id] || [];
      const vPoints = pointsMap ? pointsMap[v.vehicle_id] : null;
      const past = pastSummariesMap ? (pastSummariesMap[v.vehicle_id] || zeroPastFallback) : null;
      return this._computeVehicleConsolidatedSummary(v, vIntervals, vPoints, startDate, win.effectiveEndDate, past);
    });
  }

  async getConsolidatedDailyBreakdown(orgId, role, userId, startDate, endDate, vehicleId, groupId, includeToday = false) {
    const data = await reportRepository.getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId);
    if (!data || data.length === 0) return [];

    const win = this._resolveConsolidatedWindow(startDate, endDate, includeToday);
    if (win.empty) {
      return [];
    }

    const targetVehicle = data[0];
    const vId = targetVehicle.vehicle_id;

    // Fetch pre-computed daily summary rows in < 2ms and fuel points on reportPool
    const [{ byDate: summaryByDate, rolledDates }, pointsMap] = await Promise.all([
      win.startIstStr <= win.closedEndIstStr
        ? reportRepository.getDailySummaryRowsForVehicle(vId, win.startIstStr, win.closedEndIstStr)
        : Promise.resolve({ byDate: {}, rolledDates: new Set() }),
      reportRepository.getGpsPointsForVehicles([vId], startDate, win.effectiveEndDate)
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

      const dayPoints = allPoints.filter(p => {
        const t = new Date(p.device_time).getTime();
        return t >= dStart && t <= dEnd;
      });

      const summary = this._computeVehicleConsolidatedSummary(
        targetVehicle,
        dayIntervals,
        dayPoints,
        new Date(dStart).toISOString(),
        new Date(dEnd).toISOString(),
        dayPast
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

  async getDashboardStats(orgId) {
    // Dashboard stats:
    // Today's boundaries
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const filters = { orgId }; // For superadmin, orgId might be null, resolveVehicles handles it? 
    // Wait, if no orgId, resolveVehicles returns []. We need a way to get all vehicles.
    let vehicleIds = [];
    if (orgId) {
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

  async _getFuelEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, eventType) {
    const data = await reportRepository.getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId);
    if (!data || data.length === 0) return [];

    const hasFuelCap = (v) => {
      const meta = this._parseMeta(v.metadata);
      return (
        meta.hasFuel === true ||
        meta.hasFuel === 'true' ||
        meta.fuel_sensor === true ||
        meta.has_fuel_sensor === true ||
        meta.hasFuelSensor === true ||
        meta.hasFuelSensor === 'YES' ||
        meta.fuelSensor === true ||
        meta.fuelSensor === 'YES' ||
        meta.fuelCalibration != null ||
        meta.fuelConfig != null ||
        parseFloat(meta.fuelCapacity || meta.tankSize || meta.tank_size || meta.tankCapacity || 0) > 0 ||
        (v.vehicle_name && (
          v.vehicle_name.toLowerCase().includes('fuel') ||
          v.vehicle_name.toLowerCase().includes('tanker') ||
          v.vehicle_name.toLowerCase().includes('diesel')
        ))
      );
    };

    const targetVehicles = (vehicleId && vehicleId !== 'ALL' && vehicleId !== 'All')
      ? data
      : data.filter(hasFuelCap);

    if (targetVehicles.length === 0) return [];

    const vehicleIds = targetVehicles.map(v => v.vehicle_id);
    const pointsMap = await reportRepository.getGpsPointsForVehicles(vehicleIds, startDate, endDate);

    const isTheft = eventType === 'theft';
    const allEvents = [];
    for (const v of targetVehicles) {
      const pts = pointsMap[v.vehicle_id] || [];
      if (pts.length === 0) continue;

      const meta = this._parseMeta(v.metadata);
      // Pass full vehicle object with parsed metadata so fuelFilterEngine preserves calibrationPoints & thresholds
      const result = fuelFilterEngine.processVehicleFuelHistory(pts, { ...v, metadata: meta });
      const rawEvents = isTheft ? result?.thefts : result?.refuels;

      if (Array.isArray(rawEvents)) {
        for (const ev of rawEvents) {
          allEvents.push({
            id: isTheft ? `${v.vehicle_id}-theft-${ev.id}` : `${v.vehicle_id}-${ev.id}`,
            vehicle_id: v.vehicle_id,
            vehicle_name: v.vehicle_name || v.plate || `Vehicle ${v.vehicle_id}`,
            plate: v.plate || v.vehicle_name || '',
            startTime: ev.startTime,
            endTime: ev.endTime,
            startFuel: ev.startFuel,
            endFuel: ev.endFuel,
            liters: ev.liters,
            durationMin: ev.durationMin,
            odometer: ev.odometer,
            lat: ev.lat,
            lng: ev.lng,
            engineOn: ev.engineOn
          });
        }
      }
    }

    allEvents.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));
    return allEvents;
  }

  async getFuelRefillEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId) {
    return this._getFuelEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, 'refill');
  }

  async getFuelTheftEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId) {
    return this._getFuelEventsReport(orgId, role, userId, startDate, endDate, vehicleId, groupId, 'theft');
  }
}

module.exports = new ReportService();
