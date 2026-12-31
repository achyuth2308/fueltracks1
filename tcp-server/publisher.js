// ============================================================
// REDIS PUBLISHER
// Publishes parsed packets to Redis channels
// Updates live vehicle state cache
// ============================================================

const Redis = require('ioredis');

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = process.env.REDIS_PORT || 6379;

let publisher = null;
let connectedDevicesRef = null;

const PROTOCOL_PORT_MAP = {
  'BSTPL':      { port: 5000, model: 'BSTPL' },
  'BSTPL-17':   { port: 5000, model: 'BSTPL' },
  'BSTPL17IS':  { port: 5010, model: 'BSTPL-17IS' },
  'AIS140':     { port: 5001, model: 'AIS140' },
  'CONCOX':     { port: 5002, model: 'CONCOX' },
  'AIS140V2':   { port: 5003, model: 'AIS140 V2' },
  'VOLTY':      { port: 5004, model: 'VOLTY' },
  'FMB920':     { port: 5005, model: 'FMB 920' },
  'PT06':       { port: 5006, model: 'PT06' },
  'EC08':       { port: 5007, model: 'EC08' },
  'PN02':       { port: 5008, model: 'PN02' },
  'V54G':       { port: 5009, model: 'V5 4G' },
  'VOLTYFUEL':  { port: 5011, model: 'VOLTYFUEL' },
  'APMK':        { port: 5012, model: 'APMK' },
  'B20':         { port: 5013, model: 'B20' },
  'PET_TRACKER': { port: 5014, model: 'PET_TRACKER' },
  'EC401':       { port: 5015, model: 'EC401' },
};

function inferProtocolFromPacketType(packetType) {
  if (!packetType) return null;
  const pt = String(packetType).trim().toUpperCase();
  if (pt.startsWith('PET_TRACKER')) return 'PET_TRACKER';
  if (pt.startsWith('B20')) return 'B20';
  if (pt.startsWith('VOLTYFUEL')) return 'VOLTYFUEL';
  if (pt.startsWith('PN02')) return 'PN02';
  if (pt.startsWith('PT06')) return 'PT06';
  if (pt.startsWith('FMB920')) return 'FMB920';
  if (pt.startsWith('APMK')) return 'APMK';
  if (pt.startsWith('AIS140V2')) return 'AIS140V2';
  if (pt.startsWith('BSTPL$')) return 'BSTPL17IS';
  if (pt === '$10' || pt === '$11' || pt === '$LGN' || pt === '$HBT') return 'BSTPL-17';
  if (pt === '$NRM' || pt === '$ALT' || pt === '$EPB') return 'AIS140';
  if (pt.startsWith('CONCOX')) return 'CONCOX';
  if (pt.startsWith('EC08')) return 'EC08';
  return null;
}

function resolveTelemetrySource(imei, explicitProto, explicitPort, packetType) {
  const connectedProto = imei && connectedDevicesRef ? connectedDevicesRef.get(imei)?.protocolName : null;
  const rawProto = explicitProto || connectedProto || inferProtocolFromPacketType(packetType);
  const mapped = rawProto ? PROTOCOL_PORT_MAP[String(rawProto).toUpperCase()] : null;
  return {
    protocolName: rawProto || null,
    tcpPort: explicitPort || (mapped ? mapped.port : null),
    detectedDeviceModel: mapped ? mapped.model : null,
  };
}

/**
 * Initialize Redis publisher connection
 */
function init(connectedDevices = null) {
  if (connectedDevices) {
    connectedDevicesRef = connectedDevices;
  }
  publisher = new Redis({
    host: REDIS_HOST,
    port: REDIS_PORT,
    retryStrategy: (times) => {
      const delay = Math.min(times * 100, 3000);
      console.log(`[REDIS] Reconnecting in ${delay}ms... (attempt ${times})`);
      return delay;
    },
    maxRetriesPerRequest: null,
  });

  publisher.on('connect', () => {
    console.log(`[REDIS] Publisher connected to ${REDIS_HOST}:${REDIS_PORT}`);
  });

  publisher.on('error', (err) => {
    console.error('[REDIS] Publisher error:', err.message);
  });

  return publisher;
}

/**
 * Publish a parsed normal packet ($10) to Redis
 * 1. Publish to 'tracking' channel (for DB writer + Socket.io)
 * 2. Cache latest state in vehicle:state:{imei}
 * 3. Set online indicator with 90s TTL
 */
async function publishLocation(parsed) {
  if (!publisher) throw new Error('Redis publisher not initialized');

  let { imei, lat, lng, speed, fuel, fuel2, fuel3, fuel4, lls2, ble_fuel_2,
        ignition, voltage, direction,
        odometer, satellites, gsmSignal, battery, deviceTime, isLive,
        rawPacket, rawHex, packetType } = parsed;

  const actualRawHex = rawHex || rawPacket || parsed.rawString || null;

  // Validate coordinates — reject 0,0 or out-of-range values
  const isInvalidCoords = !lat || !lng
    || parseFloat(lat) === 0 && parseFloat(lng) === 0
    || Math.abs(parseFloat(lat)) > 90
    || Math.abs(parseFloat(lng)) > 180;

  // Virtual Ignition Fallback:
  // If the vehicle has speed > 0 (post-drift-filtering), it is moving.
  // We must assume the engine is ON, even if the physical ACC wire is broken or sending 0.
  // Tagged as INFERRED — this is a speed-based guess, NOT a real ACC wire reading.
  // Downstream (locationSubscriber) uses the flag to avoid treating it as fresh
  // ignition evidence: it cannot refresh evidence timers or fire ignition_on alerts.
  let ignitionInferred = false;
  if (ignition == null && parseFloat(speed) > 10) {
    ignition = true;
    ignitionInferred = true;
  }

  if (isInvalidCoords) {
    // Try to restore last known valid location from Redis cache
    let restored = false;
    try {
      const prevStateRaw = await publisher.get(`vehicle:state:${imei}`);
      if (prevStateRaw) {
        const prevState = JSON.parse(prevStateRaw);
        if (prevState && prevState.lat && prevState.lng
            && Math.abs(parseFloat(prevState.lat)) > 0.001
            && Math.abs(parseFloat(prevState.lng)) > 0.001) {
          lat = prevState.lat;
          lng = prevState.lng;
          restored = true;
        }
        // Always restore voltage from cache if missing in current packet
        if (!voltage && prevState && prevState.voltage) {
          voltage = prevState.voltage;
        }
      }
    } catch (e) {
      // Ignore JSON parse error on stale cache
    }

    if (!restored) {
      // No valid cached coords either.
      // STILL publish with null coords so ignition/voltage/status is updated.
      // Never fabricate coordinates — leave lat/lng null.
      lat = null;
      lng = null;
      console.warn(`[REDIS] No GPS fix and no cached location for ${imei} — publishing status-only.`);
    }
  }

  const sourceMeta = resolveTelemetrySource(imei, parsed.protocolName, parsed.tcpPort, packetType);

  const payload = JSON.stringify({
    imei,
    lat,
    lng,
    speed,
    fuel,
    fuel2: fuel2 !== undefined ? fuel2 : (lls2 !== undefined ? lls2 : ble_fuel_2),
    fuel3: fuel3 !== undefined ? fuel3 : null,
    fuel4: fuel4 !== undefined ? fuel4 : null,
    lls2: lls2 !== undefined ? lls2 : null,
    ble_fuel_2: ble_fuel_2 !== undefined ? ble_fuel_2 : null,
    ain: parsed.ain !== undefined ? parsed.ain : (parsed.ain1 !== undefined ? parsed.ain1 : (parsed.analog1 !== undefined ? parsed.analog1 : null)),
    ignition,
    ignitionInferred,
    voltage,
    direction,
    odometer,
    altitude: parsed.altitude !== undefined ? parsed.altitude : null,
    powerCut: parsed.powerCut !== undefined ? parsed.powerCut : null,
    satellites,
    gsmSignal,
    battery,
    rpm: parsed.obd?.engineRpm ?? parsed.rpm ?? null,
    temperature: parsed.obd?.coolantTempCelsius !== undefined ? parsed.obd.coolantTempCelsius : (parsed.temperature !== undefined ? parsed.temperature : null),
    coolantTemp: parsed.obd?.coolantTempCelsius !== undefined ? parsed.obd.coolantTempCelsius : null,
    throttle: parsed.obd?.throttlePercent !== undefined ? parsed.obd.throttlePercent : null,
    totalFuelLitres: parsed.obd?.totalFuelLitres !== undefined ? parsed.obd.totalFuelLitres : null,
    obd: parsed.obd || null,
    deviceTime,
    isLive,
    rawHex: actualRawHex,
    rawPacket: actualRawHex,
    packetType,
    protocolName: sourceMeta.protocolName,
    tcpPort: sourceMeta.tcpPort,
    detectedDeviceModel: sourceMeta.detectedDeviceModel,
    serverTime: new Date().toISOString(),
  });

  try {
    // 1. Publish to tracking channel
    await publisher.publish('tracking', payload);

    // 3. Set online indicator with 90-second TTL
    await publisher.set(
      `vehicle:online:${imei}`,
      '1',
      'EX', 90
    );

  } catch (err) {
    console.error(`[REDIS] Publish error for ${imei}:`, err.message);
  }
}

/**
 * Publish a heartbeat or health packet to Redis
 * Updates last_seen without creating a new GPS history point
 */
async function publishHeartbeat(imei, battery, gsmSignal, ignition, deviceTime, rawPacket, packetType) {
  if (!publisher) throw new Error('Redis publisher not initialized');

  try {
    const prevStateRaw = await publisher.get(`vehicle:state:${imei}`);
    const prevState = prevStateRaw ? JSON.parse(prevStateRaw) : {};
    // Strip converted fuel fields so subscriber never double-calibrates litres as raw ADC/voltage
    const {
      fuel: _f, raw_fuel: _rf, filteredFuel: _ff, tanks: _t, tanksTelemetry: _tt,
      ain: _ain, fuel2: _f2, fuel_2: _f2u, ble_fuel_2: _bf2, lls2: _l2, totalFuelLitres: _tfl,
      ...prevNonFuelState
    } = prevState;

    const sourceMeta = resolveTelemetrySource(imei, null, null, packetType);

    const payload = JSON.stringify({
      ...prevNonFuelState,
      imei: imei,
      battery: battery !== undefined ? battery : prevState.battery,
      gsmSignal: gsmSignal !== undefined ? gsmSignal : prevState.gsmSignal,
      ignition: ignition !== undefined ? ignition : prevState.ignition,
      // True only when the device's heartbeat packet itself carried a real
      // ACC/ignition bit (e.g. EC08 termInfo.acc). False for protocols whose
      // heartbeats report battery/GSM only — those must not override state.
      heartbeatIgnitionReported: typeof ignition === 'boolean',
      deviceTime: deviceTime || prevState.deviceTime,
      rawHex: rawPacket || prevState.rawHex,
      packetType: packetType || prevState.packetType,
      protocolName: sourceMeta.protocolName || prevState.protocolName || null,
      tcpPort: sourceMeta.tcpPort || prevState.tcpPort || null,
      detectedDeviceModel: sourceMeta.detectedDeviceModel || prevState.detectedDeviceModel || null,
      serverTime: new Date().toISOString(),
      isHeartbeat: true, // Special flag for subscriber
      isLive: true
    });

    // 1. Publish to tracking channel (Subscriber will handle isHeartbeat logic)
    await publisher.publish('tracking', payload);

    // 3. Set online indicator with 90-second TTL
    await publisher.set(
      `vehicle:online:${imei}`,
      '1',
      'EX', 90
    );
  } catch (err) {
    console.error(`[REDIS] Heartbeat publish error for ${imei}:`, err.message);
  }
}

/**
 * Publish a parsed alert packet ($11) to Redis
 */
async function publishAlert(parsed) {
  if (!publisher) throw new Error('Redis publisher not initialized');

  const alertType = (parsed.alertType || '').toLowerCase();
  const alertText = (parsed.alertText || '').toLowerCase();
  if (
    alertType === 'internal_battery_low' ||
    alertType === 'low_battery' ||
    alertType === 'low_battery_removed' ||
    alertType === 'sos_cleared' ||
    alertType === 'emergency_off' ||
    alertText.includes('low battery') ||
    alertText.includes('internal battery low') ||
    alertText.includes('internal battery charged')
  ) {
    return; // Drop noisy internal battery chatter and emergency clear packets
  }

  const payload = JSON.stringify({
    imei: parsed.imei,
    alertType: parsed.alertType,
    alertText: parsed.alertText,
    lat: parsed.lat,
    lng: parsed.lng,
    deviceTime: parsed.deviceTime,
    rawHex: parsed.rawPacket,
    packetType: parsed.packetType,
    serverTime: new Date().toISOString(),
  });

  try {
    await publisher.publish('alerts', payload);
  } catch (err) {
    console.error(`[REDIS] Alert publish error for ${parsed.imei}:`, err.message);
  }
}

/**
 * Publish raw message to a dedicated raw_logs channel.
 * Strips null bytes (\u0000) from the serialized payload before publishing —
 * PostgreSQL TEXT columns (and the Redis string round-trip) reject 0x00 bytes.
 */
async function publishRawMessage(parsed) {
  if (!publisher) return;
  // Build a safe, lean metadata object — exclude raw binary blobs to prevent
  // oversized or circular-reference JSON that would cause JSON.stringify to throw.
  const safeParsedJson = {
    packetType: parsed.packetType,
    imei: parsed.imei,
    lat: parsed.lat,
    lng: parsed.lng,
    speed: parsed.speed,
    direction: parsed.direction,
    ignition: parsed.ignition,
    ignitionInferred: parsed.ignitionInferred || null,
    voltage: parsed.voltage,
    battery: parsed.battery,
    gpsValid: parsed.gpsValid,
    satellites: parsed.satellites,
    deviceTime: parsed.deviceTime,
    alertType: parsed.alertType || null,
    alertText: parsed.alertText || null,
    isLive: parsed.isLive,
    odometer: parsed.odometer,
    fuel: parsed.fuel !== undefined ? parsed.fuel : null,
    serial: parsed.serial || parsed.serialData || parsed.rfid || null,
    rfid: parsed.rfid || null,
    error: parsed.error || null,
    ...(parsed.petTracker ? { petTracker: parsed.petTracker } : {}),
  };

  let rawPayload;
  try {
    rawPayload = JSON.stringify({
      imei: parsed.imei,
      packetType: parsed.packetType,
      rawHex: parsed.rawHex || parsed.rawPacket || parsed.rawString || null,
      rawString: parsed.rawString || parsed.rawPacket || null,
      deviceTime: parsed.deviceTime || new Date().toISOString(),
      odometer: parsed.odometer !== undefined && parsed.odometer !== null ? parsed.odometer : null,
      parsedJson: safeParsedJson,
      parsed: parsed.parsed !== false,
      error: parsed.error || null,
    });
  } catch (serErr) {
    console.error('[REDIS] Raw log serialization error:', serErr.message);
    return;
  }
  // Remove all null byte characters (0x00) which PostgreSQL UTF-8 rejects
  const payload = rawPayload.replace(/\0/g, '');
  try {
    await publisher.publish('raw_logs', payload);
  } catch (err) {
    console.error('[REDIS] Raw log publish error:', err.message);
  }
}

/**
 * Close Redis connection
 */
async function close() {
  if (publisher) {
    await publisher.quit();
    publisher = null;
  }
}

module.exports = { init, publishLocation, publishHeartbeat, publishAlert, publishRawMessage, close, getClient: () => publisher };
