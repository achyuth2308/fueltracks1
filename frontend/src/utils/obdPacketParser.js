/**
 * B20 OBD-II GPS Tracker (JT808 / GB/T 19056) Packet Parser
 * Client-side high performance bitwise parser for OBD Telemetry Terminal.
 * 
 * Supports:
 * - 0x0200 Location & OBD Telemetry
 * - 0x0002 Heartbeat / Keep-Alive
 * - 0x0100 Terminal Registration
 * - Tag 0x01, 0x02, 0x30, 0x31, 0xE3, 0x94, 0x91
 * - Tag 0xF3 Comprehensive OBD-II Live Parameters Block
 */

/**
 * Unescape JT808 byte sequences:
 * 0x7D 0x02 -> 0x7E
 * 0x7D 0x01 -> 0x7D
 */
export function unescapeHex(hexStr) {
  if (!hexStr || typeof hexStr !== 'string') return [];
  const clean = hexStr.replace(/\s+/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 2) {
    bytes.push(parseInt(clean.substr(i, 2), 16));
  }

  const unescaped = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x7D && i + 1 < bytes.length) {
      if (bytes[i + 1] === 0x02) {
        unescaped.push(0x7E);
        i++;
      } else if (bytes[i + 1] === 0x01) {
        unescaped.push(0x7D);
        i++;
      } else {
        unescaped.push(bytes[i]);
      }
    } else {
      unescaped.push(bytes[i]);
    }
  }
  return unescaped;
}

/**
 * Helper to read big-endian numbers from byte array
 */
function readUInt16BE(arr, offset) {
  if (offset + 1 >= arr.length) return 0;
  return ((arr[offset] << 8) | arr[offset + 1]) >>> 0;
}

function readUInt32BE(arr, offset) {
  if (offset + 3 >= arr.length) return 0;
  return (
    ((arr[offset] << 24) |
      (arr[offset + 1] << 16) |
      (arr[offset + 2] << 8) |
      arr[offset + 3]) >>> 0
  );
}

function bytesToHex(arr, start, end) {
  return arr.slice(start, end).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function computeChecksum(arr) {
  let xor = 0;
  for (let i = 0; i < arr.length; i++) {
    xor ^= arr[i];
  }
  return xor;
}

/**
 * Convert 6-byte BCD YYMMDDhhmmss (JT808 GMT+8 Beijing Time) to UTC ISO string.
 */
function parseBcdDateUtc(b6) {
  try {
    const hex = b6.map(b => b.toString(16).padStart(2, '0')).join('');
    if (hex.length !== 12) return null;
    const yy = parseInt(hex.substring(0, 2), 10);
    const mo = parseInt(hex.substring(2, 4), 10);
    const dd = parseInt(hex.substring(4, 6), 10);
    const hh = parseInt(hex.substring(6, 8), 10);
    const mm = parseInt(hex.substring(8, 10), 10);
    const ss = parseInt(hex.substring(10, 12), 10);

    const year = 2000 + (isNaN(yy) ? 26 : yy);
    const month = Math.max(1, Math.min(12, isNaN(mo) ? 1 : mo)) - 1;
    const day = Math.max(1, Math.min(31, isNaN(dd) ? 1 : dd));
    const hours = Math.max(0, Math.min(23, isNaN(hh) ? 0 : hh));
    const mins = Math.max(0, Math.min(59, isNaN(mm) ? 0 : mm));
    const secs = Math.max(0, Math.min(59, isNaN(ss) ? 0 : ss));

    const rawUtcMs = Date.UTC(year, month, day, hours, mins, secs);
    const nowMs = Date.now();
    const gmt8ConvertedMs = rawUtcMs - (8 * 3600 * 1000);
    const finalMs = Math.abs(rawUtcMs - nowMs) < Math.abs(gmt8ConvertedMs - nowMs) ? rawUtcMs : gmt8ConvertedMs;
    return new Date(finalMs).toISOString();
  } catch (_) {
    return null;
  }
}

/**
 * Parse an incoming B20 / JT808 Hex Packet into structured OBD telemetry
 * @param {string} rawHex 
 * @returns {object|null}
 */
export function parseObdPacket(rawHex) {
  if (!rawHex || typeof rawHex !== 'string') return null;
  const cleanHex = rawHex.replace(/\s+/g, '').toUpperCase();
  const rawBytes = [];
  for (let i = 0; i < cleanHex.length; i += 2) {
    const byte = parseInt(cleanHex.substr(i, 2), 16);
    if (!isNaN(byte)) rawBytes.push(byte);
  }
  if (rawBytes.length < 15) return null;

  const hasDelimiters = rawBytes[0] === 0x7E && rawBytes[rawBytes.length - 1] === 0x7E;
  const innerRaw = hasDelimiters ? rawBytes.slice(1, rawBytes.length - 1) : rawBytes;
  const unescaped = [];
  for (let i = 0; i < innerRaw.length; i++) {
    if (innerRaw[i] === 0x7D && i + 1 < innerRaw.length) {
      if (innerRaw[i + 1] === 0x02) {
        unescaped.push(0x7E);
        i++;
      } else if (innerRaw[i + 1] === 0x01) {
        unescaped.push(0x7D);
        i++;
      } else {
        unescaped.push(innerRaw[i]);
      }
    } else {
      unescaped.push(innerRaw[i]);
    }
  }

  if (unescaped.length < 13) return null;

  // Verify JT808 XOR checksum when framed
  if (hasDelimiters) {
    const payloadLen = unescaped.length - 1;
    const expectedCrc = unescaped[payloadLen];
    const calculatedCrc = computeChecksum(unescaped.slice(0, payloadLen));
    if (expectedCrc !== calculatedCrc) return null;
  }

  const msgId = readUInt16BE(unescaped, 0);
  const bodyProps = readUInt16BE(unescaped, 2);
  const bodyLen = bodyProps & 0x03ff;

  const terminalId = bytesToHex(unescaped, 4, 10);
  const seqNum = readUInt16BE(unescaped, 10);

  const bodyStart = 12;
  const bodyEnd = bodyStart + bodyLen;
  const body = unescaped.slice(bodyStart, bodyEnd);

  const result = {
    rawHex: cleanHex,
    msgIdHex: '0x' + msgId.toString(16).padStart(4, '0').toUpperCase(),
    msgIdNum: msgId,
    packetType: getMsgTypeName(msgId),
    terminalId,
    seqNum,
    timestamp: new Date().toISOString(),

    // Fuel metrics
    fuelRemainingL: null,
    fuelLevelPct: null,
    tripFuelL: null,
    totalFuelL: null,
    instantFuelL100km: null,
    avgFuelL100km: null,
    auxFuelL: null,
    fuelRailPressureKpa: null,

    // Engine & ECU
    engineRpm: null,
    ecuWheelSpeedKmh: null,
    throttlePct: null,
    engineLoadPct: null,
    coolantTempC: null,
    intakeAirTempC: null,
    manifoldPressureKpa: null,
    mafGps: null,

    // Power & Electrical
    batteryVoltageV: null,
    obdVoltageV: null,
    backupBatteryPct: null,
    chargingState: 'Unknown',

    // Mileage & Timers
    clusterOdometerKm: null,
    gpsOdometerKm: null,
    tripDistanceKm: null,
    totalEngineRunTimeSec: null,
    engineIdleTimeSec: null,
    continuousDriveTimeSec: null,

    // Driver Behavior & ECU Health
    dtcCount: 0,
    dtcCodes: [],
    rapidAccelCount: 0,
    rapidDecelCount: 0,
    harshCornerCount: 0,
    powerCutAlert: false,
    vin: null,
    ecuProtocol: null,

    // Telematics & GPS
    ignition: false,
    gpsValid: false,
    lat: null,
    lng: null,
    altitudeM: null,
    gpsSpeedKmh: null,
    headingDeg: null,
    satellites: null,
    gsmSignal: null,
    deviceTimeStr: null,
  };

  // 0x0001 / 0x0002 / 0x0100 / 0x0102 control frames
  if (msgId === 0x0002) {
    result.packetType = 'HEARTBEAT';
    return result;
  }
  if (msgId === 0x0100) {
    result.packetType = 'REGISTRATION';
    return result;
  }
  if (msgId === 0x0102) {
    result.packetType = 'AUTHENTICATION';
    return result;
  }
  if (msgId === 0x0001) {
    result.packetType = 'TERMINAL_RESPONSE';
    return result;
  }

  // 0x0200: Location & OBD Telemetry
  if (msgId === 0x0200 && body.length >= 28) {
    result.packetType = 'LOCATION_OBD';

    const alarmFlag = readUInt32BE(body, 0);
    const status = readUInt32BE(body, 4);

    result.powerCutAlert = !!(alarmFlag & 0x0080);
    result.ignition = !!(status & 0x01);
    result.gpsValid = !!(status & 0x02);
    const isSouth = !!(status & 0x04);
    const isWest = !!(status & 0x08);

    let lat = readUInt32BE(body, 8) / 1000000;
    let lng = readUInt32BE(body, 12) / 1000000;
    if (isSouth) lat = -lat;
    if (isWest) lng = -lng;
    result.lat = Number(lat.toFixed(6));
    result.lng = Number(lng.toFixed(6));

    result.altitudeM = readUInt16BE(body, 16);
    result.gpsSpeedKmh = Number((readUInt16BE(body, 18) / 10).toFixed(1));
    result.headingDeg = readUInt16BE(body, 20);

    const utcIso = parseBcdDateUtc(body.slice(22, 28));
    if (utcIso) {
      result.deviceTimeIso = utcIso;
      result.deviceTimeStr = utcIso.replace('T', ' ').slice(0, 19);
    }

    // Extended Attributes (TLV)
    let off = 28;
    while (off + 1 < body.length) {
      const tag = body[off];
      const len = body[off + 1];
      const valStart = off + 2;
      const valEnd = valStart + len;
      if (valEnd > body.length) break;
      const val = body.slice(valStart, valEnd);

      // Tag 0x01: Total Mileage / Odometer (0.1 km)
      if (tag === 0x01 && len >= 4) {
        result.gpsOdometerKm = Number((readUInt32BE(val, 0) / 10).toFixed(1));
      }
      // Tag 0x02: Trip Fuel Burned (0.1 Litres, mirrors 0xF3 -> 0x0102/0x0103)
      else if (tag === 0x02 && len >= 2) {
        const tripFuelL = Number((readUInt16BE(val, 0) / 10).toFixed(1));
        if (result.tripFuelL == null) result.tripFuelL = tripFuelL;
      }
      // Tag 0x30: GSM Signal RSSI (0-31)
      else if (tag === 0x30 && len >= 1) {
        result.gsmSignal = val[0];
      }
      // Tag 0x31: GNSS Satellites Count
      else if (tag === 0x31 && len >= 1) {
        result.satellites = val[0];
      }
      // Tag 0xE3: Battery Percentage & Voltage
      else if (tag === 0xE3 && len >= 4) {
        result.backupBatteryPct = Math.min(100, readUInt16BE(val, 0));
        const vRaw = readUInt16BE(val, 2);
        if (vRaw > 0) {
          result.batteryVoltageV = vRaw > 100 ? Number((vRaw / 100).toFixed(2)) : Number(vRaw.toFixed(2));
          result.chargingState = result.batteryVoltageV > 13.0 ? 'Charging (Alternator Healthy)' : 'Battery Discharging';
        }
      }
      // Tag 0x94: VIN
      else if (tag === 0x94 && len > 0) {
        result.vin = String.fromCharCode(...val).replace(/\0/g, '').trim();
      }
      // Tag 0xF3: Custom OBD-II Diagnostic Block (163 bytes)
      else if (tag === 0xF3 && len > 0) {
        parseF3SubTags(val, result);
      }
      // Tag 0x91: Standard 34-byte OBD diagnostic block
      else if (tag === 0x91 && len >= 34) {
        parse91SubTags(val, result);
      }
      // Tag 0x95: Error Code String
      else if (tag === 0x95 && len > 0) {
        const errStr = String.fromCharCode(...val).replace(/\0/g, '').trim();
        if (errStr) result.errorCode = errStr;
      }

      off += 2 + len;
    }
  }

  return result;
}

/**
 * Parse Tag 0xF3 CAN-bus OBD sub-tags
 */
function parseF3SubTags(val, result) {
  let off = 0;
  while (off + 2 < val.length) {
    const subTag = readUInt16BE(val, off);
    const len = val[off + 2];
    const subValStart = off + 3;
    const subValEnd = subValStart + len;
    if (subValEnd > val.length) break;
    const subVal = val.slice(subValStart, subValEnd);

    switch (subTag) {
      case 0x0002: // ECU Wheel Speed (0.1 km/h)
        if (len >= 2) result.ecuWheelSpeedKmh = Number((readUInt16BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0003: // Engine RPM (1 RPM)
        if (len >= 2) result.engineRpm = readUInt16BE(subVal, 0);
        break;

      case 0x0004: // OBD Voltage (mV)
        if (len >= 2) result.obdVoltageV = Number((readUInt16BE(subVal, 0) / 1000).toFixed(2));
        break;

      case 0x0005: // Cluster Odometer (0.1 km)
        if (len >= 4) result.clusterOdometerKm = Number((readUInt32BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0006: // Instant Fuel Consumption (0.1 L/100km)
        if (len >= 2) result.instantFuelL100km = Number((readUInt16BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0007: // Average Fuel Economy (0.1 L/100km)
        if (len >= 2) result.avgFuelL100km = Number((readUInt16BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0008: // Throttle / Engine Load (%)
        if (len >= 1) result.throttlePct = subVal[0];
        break;

      case 0x0009: // Engine Coolant Temp (°C, offset -40)
        if (len >= 2) result.coolantTempC = readUInt16BE(subVal, 0) - 40;
        break;

      case 0x000B: // Intake Manifold Absolute Pressure (MAP, kPa)
        if (len >= 2) result.manifoldPressureKpa = readUInt16BE(subVal, 0);
        break;

      case 0x000C: // Intake Air Temperature (°C, offset -40)
        if (len >= 2) result.intakeAirTempC = readUInt16BE(subVal, 0) - 40;
        break;

      case 0x000D: // Mass Air Flow Rate (MAF, 0.01 g/s) — NOT tank fuel remaining
        if (len >= 2) result.mafGps = Number((readUInt16BE(subVal, 0) / 100).toFixed(2));
        break;

      case 0x000E: // Engine Load (%) — 0..100 valid; reject >100 sentinel values (e.g. 192/193)
        if (len >= 1 && subVal[0] <= 100) {
          result.engineLoadPct = subVal[0];
        }
        break;

      case 0x0100: // Current Trip Distance (0.1 km)
        if (len >= 2) result.tripDistanceKm = Number((readUInt16BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0101: // Total Mileage / Odometer (0.1 km)
        if (len >= 4) {
          const odo = Number((readUInt32BE(subVal, 0) / 10).toFixed(1));
          if (odo > 0 && result.clusterOdometerKm == null) result.clusterOdometerKm = odo;
        }
        break;

      case 0x0102: // Trip Fuel Consumed (0.1 Litres)
        if (len >= 2) result.tripFuelL = Number((readUInt16BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0103: // Total / Cumulative Fuel Consumed (0.1 Litres)
        if (len >= 4) result.totalFuelL = Number((readUInt32BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x0104: // Tracker Internal Backup Battery (%)
        if (len >= 2) result.backupBatteryPct = Number((readUInt16BE(subVal, 0) / 10).toFixed(1));
        break;

      case 0x010D: // Engine Idle Time (Seconds)
        if (len >= 2) result.engineIdleTimeSec = readUInt16BE(subVal, 0);
        break;

      case 0x010E: // Total Engine Running Time (Seconds)
        if (len >= 2) result.totalEngineRunTimeSec = readUInt16BE(subVal, 0);
        break;

      case 0x010F: // Continuous Drive Time (Seconds)
        if (len >= 2) result.continuousDriveTimeSec = readUInt16BE(subVal, 0);
        break;

      case 0x0110: // Fuel Rail Pressure (0.01 kPa)
        if (len >= 2) result.fuelRailPressureKpa = Number((readUInt16BE(subVal, 0) / 100).toFixed(2));
        break;

      case 0x0112: // Rapid Acceleration Event Counter
        if (len >= 2) result.rapidAccelCount = readUInt16BE(subVal, 0);
        break;

      case 0x0113: // Rapid Deceleration / Harsh Braking
        if (len >= 2) result.rapidDecelCount = readUInt16BE(subVal, 0);
        break;

      case 0x0116: // Harsh Cornering
        if (len >= 2) result.harshCornerCount = readUInt16BE(subVal, 0);
        break;

      case 0x0050: // VIN Number (17 bytes)
        if (len > 0) {
          const vinStr = String.fromCharCode(...subVal).replace(/\0/g, '').trim();
          if (vinStr.length > 5) result.vin = vinStr;
        }
        break;

      case 0x0051: // Active DTC Fault Code List (empty when 0 faults)
        {
          const dtcStr = String.fromCharCode(...subVal).replace(/\0/g, '').trim();
          if (!dtcStr) {
            result.dtcCount = 0;
            result.dtcCodes = [];
          } else {
            const codes = dtcStr.split(/[,;\s]+/).filter(Boolean);
            result.dtcCodes = codes;
            result.dtcCount = codes.length;
          }
        }
        break;

      case 0x0052: // Vendor OBD Status Word (NOT literal active DTC count)
        result.milStatusRaw = len >= 4 ? readUInt32BE(subVal, 0) : null;
        break;

      default:
        break;
    }

    off += 3 + len;
  }
}

/**
 * Parse Tag 0x91 standard 34-byte OBD diagnostic block
 */
function parse91SubTags(val, result) {
  if (val.length < 34) return;
  result.obdVoltageV = Number((readUInt16BE(val, 0) / 10).toFixed(1));
  result.engineRpm = Math.round(readUInt16BE(val, 2) / 10);
  result.ecuWheelSpeedKmh = val[4];
  result.throttlePct = Math.round((val[5] * 100) / 255);
  result.engineLoadPct = Math.round((val[6] * 100) / 255);
  result.coolantTempC = val[7] - 40;
  result.instantFuelL100km = Number((readUInt16BE(val, 8) / 100).toFixed(2));
  result.avgFuelL100km = Number((readUInt16BE(val, 10) / 100).toFixed(2));
  result.tripDistanceKm = Number((readUInt16BE(val, 12) / 100).toFixed(2));
  result.clusterOdometerKm = Number((readUInt32BE(val, 14) / 100).toFixed(2));
  result.tripFuelL = Number((readUInt16BE(val, 18) / 100).toFixed(2));
  result.totalFuelL = Number((readUInt16BE(val, 20) / 100).toFixed(2));
  result.dtcCount = val[22];
  result.rapidAccelCount = val[23];
  result.rapidDecelCount = val[24];
  result.totalEngineRunTimeSec = readUInt16BE(val, 25);
  result.engineIdleTimeSec = readUInt16BE(val, 27);
  result.advanceAngleDeg = val[29];
  result.mafGps = Number((readUInt16BE(val, 30) / 100).toFixed(2));
  result.intakeAirTempC = val[32] - 40;
  result.manifoldPressureKpa = val[33];
}

function getMsgTypeName(id) {
  switch (id) {
    case 0x0100: return 'TERMINAL_REGISTRATION';
    case 0x0102: return 'TERMINAL_AUTHENTICATION';
    case 0x0002: return 'HEARTBEAT';
    case 0x0200: return 'LOCATION_OBD_TELEMETRY';
    default: return `0x${id.toString(16).padStart(4, '0').toUpperCase()}`;
  }
}
