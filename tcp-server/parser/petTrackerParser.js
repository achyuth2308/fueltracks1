// ============================================================
// ZHONGXUN TOPIN ZX303 PET TRACKER BINARY PROTOCOL PARSER
// Protocol Spec: pet_tracker_protocol_zx303.md
// Dedicated Port: PET_TRACKER_TCP_PORT (default 5014)
//
// Framing:
//   [0x78 0x78] [LengthOrWifiCount: 1B] [Proto: 1B] [Payload: N bytes] [0x0D 0x0A]
//
// Supported Protocol Numbers:
//   0x01 - Login (8-byte BCD IMEI + 1B SW version)
//   0x08 - Heartbeat keep-alive
//   0x10 - GPS Positioning (binary datetime, lat/lng * 30000', speed, status/course)
//   0x11 - Offline (stored) GPS Positioning, same layout as 0x10
//   0x13 - Status / Battery (4B spec & 7B extended firmware formats)
//   0x14 - Device Hibernation / Sleep notification
//   0x17 - Offline Wi-Fi + LBS positioning (byte[2] = wifiCount)
//   0x30 - Time synchronization request
//   0x56 - Collar removal / wear alarm
//   0x57 - Settings sync request
//   0x69 - Online Wi-Fi + LBS positioning (byte[2] = wifiCount)
//   0x81 - Charge complete
//   0x82 - Charging connected
//   0x83 - Charge disconnected
//   0x86 - Overspeed alarm
//   0x94 - Vibration alarm
//   0x98 - SMS upload interval sync
//   0x99 - SOS alarm
// ============================================================

'use strict';

const START_BYTE_1 = 0x78;
const START_BYTE_2 = 0x78;
const ALT_START_BYTE_1 = 0x87; // Spec doc typo in 0x82/0x83 examples (8778 01 82/83 0D0A)
const STOP_BYTE_1 = 0x0D;
const STOP_BYTE_2 = 0x0A;

const PROTO_LOGIN = 0x01;
const PROTO_HEARTBEAT = 0x08;
const PROTO_GPS = 0x10;
const PROTO_GPS_OFFLINE = 0x11;
const PROTO_STATUS = 0x13;
const PROTO_HIBERNATE = 0x14;
const PROTO_OFFLINE_WIFI_LBS = 0x17;
const PROTO_TIME_SYNC = 0x30;
const PROTO_OFF_ALARM = 0x56;
const PROTO_SETTINGS_SYNC = 0x57;
const PROTO_WIFI_LBS = 0x69;
const PROTO_CHARGE_COMPLETE = 0x81;
const PROTO_CHARGE_CONNECTED = 0x82;
const PROTO_CHARGE_DISCONNECTED = 0x83;
const PROTO_OVERSPEED_ALARM = 0x86;
const PROTO_VIBRATION_ALARM = 0x94;
const PROTO_INTERVAL_SYNC = 0x98;
const PROTO_SOS_ALARM = 0x99;

/**
 * Decode 8-byte packed BCD buffer into a 15-digit IMEI string.
 * Spec example: 0x0123456789012345 -> "123456789012345".
 */
function parseBcdImei(buf) {
  if (!buf || buf.length !== 8) return null;
  let hex = '';
  for (let i = 0; i < 8; i++) {
    hex += buf[i].toString(16).padStart(2, '0');
  }
  if (!/^\d{16}$/.test(hex)) return null;
  return hex.startsWith('0') ? hex.slice(1) : hex;
}

/**
 * Decode a single packed BCD byte (e.g., 0x16 -> 16).
 */
function fromBcdByte(b) {
  const high = (b >> 4) & 0x0F;
  const low = b & 0x0F;
  if (high > 9 || low > 9) return null;
  return high * 10 + low;
}

/**
 * Parse 6-byte binary timestamp used in 0x10 GPS packets (YY MM DD hh mm ss as hex values).
 */
function parseBinaryTimestamp(buf) {
  if (!buf || buf.length < 6) return null;
  const year = 2000 + buf[0];
  const month = buf[1];
  const day = buf[2];
  const hour = buf[3];
  const minute = buf[4];
  const second = buf[5];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Parse 6-byte BCD timestamp used in 0x69 / 0x17 Wi-Fi+LBS packets (YYMMDDHHmmss).
 */
function parseBcdTimestamp(buf) {
  if (!buf || buf.length < 6) return null;
  const yy = fromBcdByte(buf[0]);
  const month = fromBcdByte(buf[1]);
  const day = fromBcdByte(buf[2]);
  const hour = fromBcdByte(buf[3]);
  const minute = fromBcdByte(buf[4]);
  const second = fromBcdByte(buf[5]);
  if (yy === null || month === null || day === null || hour === null || minute === null || second === null) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const ms = Date.UTC(2000 + yy, month - 1, day, hour, minute, second);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Compute expected byte length for 0x17 / 0x69 variable-length Wi-Fi + LBS packets.
 * Returns:
 *   - positive integer if full frame length is determined
 *   - -1 if buffer needs more bytes to determine length
 *   - null if structure does not match valid 0x17 / 0x69 framing
 */
// Wi-Fi/LBS frames may carry one alarm byte before 0D0A (vendor protocol V1.2).
// pos = where the LBS data ends. Returns frame length, -1 (need more bytes) or null.
function wifiTailLength(buffer, offset, pos) {
  const stopAt = (p) => buffer[p] === STOP_BYTE_1 && buffer[p + 1] === STOP_BYTE_2;
  if (pos + 2 > buffer.length) return -1;
  if (stopAt(pos)) return pos + 2 - offset;
  if (pos + 3 > buffer.length) return -1;
  if (stopAt(pos + 1)) return pos + 3 - offset;
  return null;
}

function computeWifiLbsFrameLength(buffer, offset) {
  const wifiCount = buffer[offset + 2];
  // 2(header) + 1(wifiCount) + 1(proto) + 6(time) + wifiCount*7
  const lbsCountPos = offset + 10 + wifiCount * 7;
  if (lbsCountPos >= buffer.length) return -1;

  // Server time-echo ACK: 7878 00 (69|17) <6B time> 0D0A (12 bytes total)
  if (
    wifiCount === 0 &&
    buffer[lbsCountPos] === STOP_BYTE_1 &&
    lbsCountPos + 1 < buffer.length &&
    buffer[lbsCountPos + 1] === STOP_BYTE_2
  ) {
    return 12;
  }

  const lbsCount = buffer[lbsCountPos];
  if (lbsCount === 0) {
    // Check both no-MCC/MNC (direct 0D0A) and 3-byte MCC/MNC followed by 0D0A (+ optional alarm)
    const directStop = lbsCountPos + 1;
    if (directStop + 2 > buffer.length) return -1;
    if (buffer[directStop] === STOP_BYTE_1 && buffer[directStop + 1] === STOP_BYTE_2) {
      return directStop + 2 - offset;
    }
    return wifiTailLength(buffer, offset, lbsCountPos + 4);
  }

  // lbsCount > 0: 1(lbsCount) + 3(MCC+MNC) + lbsCount*5(LAC:2B + CellID:2B + MCISS:1B) [+ alarm] + 0D0A
  return wifiTailLength(buffer, offset, lbsCountPos + 1 + 3 + lbsCount * 5);
}

/**
 * Find next stop sequence (0x0D 0x0A) starting from `startIndex` within `maxEnd`.
 */
function findStopMarker(buffer, startIndex, maxEnd) {
  const limit = Math.min(buffer.length - 1, maxEnd);
  for (let i = startIndex; i < limit; i++) {
    if (buffer[i] === STOP_BYTE_1 && buffer[i + 1] === STOP_BYTE_2) {
      return i;
    }
  }
  return -1;
}

/**
 * Extract complete ZX303 binary frames from an accumulated TCP Buffer.
 * Handles TCP stream fragmentation and concatenated frames cleanly.
 *
 * @param {Buffer} buffer
 * @returns {{ frames: Buffer[], remainder: Buffer }}
 */
function extractPetTrackerFrames(buffer) {
  const frames = [];
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { frames, remainder: Buffer.alloc(0) };
  }

  let offset = 0;

  while (offset + 6 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];

    const isPrimaryHeader = b0 === START_BYTE_1 && b1 === START_BYTE_2;
    const isAltChargeHeader =
      b0 === ALT_START_BYTE_1 &&
      b1 === START_BYTE_2 &&
      offset + 6 <= buffer.length &&
      buffer[offset + 2] === 0x01 &&
      (buffer[offset + 3] === PROTO_CHARGE_CONNECTED || buffer[offset + 3] === PROTO_CHARGE_DISCONNECTED) &&
      buffer[offset + 4] === STOP_BYTE_1 &&
      buffer[offset + 5] === STOP_BYTE_2;

    if (!isPrimaryHeader && !isAltChargeHeader) {
      offset++;
      continue;
    }

    const lenOrWifiCount = buffer[offset + 2];
    const proto = buffer[offset + 3];

    // Special variable-length Wi-Fi + LBS frames (0x69 / 0x17) where byte[2] = wifiCount
    if (proto === PROTO_WIFI_LBS || proto === PROTO_OFFLINE_WIFI_LBS) {
      const wifiFrameLen = computeWifiLbsFrameLength(buffer, offset);
      if (wifiFrameLen === -1) {
        // Incomplete TCP packet — preserve remainder for next chunk
        break;
      }
      if (wifiFrameLen !== null) {
        frames.push(buffer.slice(offset, offset + wifiFrameLen));
        offset += wifiFrameLen;
        continue;
      }
    }

    // GPS frames: the length byte does not count altitude(2) + alarm(1), and the data itself can
    // contain 0D0A (time, coordinates), so take the size from the fixed layout: 27 bytes, or 24 without them.
    if ((proto === PROTO_GPS || proto === PROTO_GPS_OFFLINE) && lenOrWifiCount !== 0) {
      const stopAt = (n) => buffer[offset + n] === STOP_BYTE_1 && buffer[offset + n + 1] === STOP_BYTE_2;
      let gpsLen = 0;
      if (stopAt(25)) gpsLen = 27;
      else if (stopAt(22) && (offset + 24 === buffer.length || buffer[offset + 24] === START_BYTE_1)) gpsLen = 24;
      else if (buffer.length - offset < 27) break; // wait for the rest
      if (gpsLen) {
        frames.push(buffer.slice(offset, offset + gpsLen));
        offset += gpsLen;
        continue;
      }
    }

    // Standard length-based frame: 2(start) + 1(len) + len + 2(stop)
    const specFrameLen = 3 + lenOrWifiCount + 2;
    if (specFrameLen >= 6 && offset + specFrameLen <= buffer.length) {
      if (
        buffer[offset + specFrameLen - 2] === STOP_BYTE_1 &&
        buffer[offset + specFrameLen - 1] === STOP_BYTE_2
      ) {
        frames.push(buffer.slice(offset, offset + specFrameLen));
        offset += specFrameLen;
        continue;
      }
    }

    // Check known real-hardware deviations (e.g. Annex 0x01 login where len byte is 0x0D but frame is 15B)
    if (proto === PROTO_LOGIN && offset + 15 <= buffer.length && buffer[offset + 13] === STOP_BYTE_1 && buffer[offset + 14] === STOP_BYTE_2) {
      frames.push(buffer.slice(offset, offset + 15));
      offset += 15;
      continue;
    }

    // Check if specFrameLen simply needs more data to arrive
    if (specFrameLen >= 6 && offset + specFrameLen > buffer.length && specFrameLen <= 256) {
      const stopBefore = findStopMarker(buffer, offset + 4, buffer.length);
      if (stopBefore === -1) {
        break;
      }
    }

    // Bounded fallback scan for 0x0D 0x0A for non-standard length header quirks
    const fallbackStop = findStopMarker(buffer, offset + 4, offset + 256);
    if (fallbackStop !== -1) {
      const candidateLen = fallbackStop + 2 - offset;
      frames.push(buffer.slice(offset, offset + candidateLen));
      offset += candidateLen;
      continue;
    }

    if (buffer.length - offset < 256) {
      // Wait for terminator in next chunk
      break;
    }

    offset++;
  }

  return {
    frames,
    remainder: buffer.slice(offset),
  };
}

/**
 * Decode 0x10 (live) and 0x11 (stored while offline) GPS Positioning packets.
 */
function decodeGpsPayload(frame, imei) {
  if (frame.length < 24) return null;
  const rawTimeBytes = Buffer.from(frame.slice(4, 10));
  const deviceTime = parseBinaryTimestamp(rawTimeBytes);

  const gpsInfoByte = frame[10];
  const gpsDataLen = (gpsInfoByte >> 4) & 0x0F;
  const satellites = gpsInfoByte & 0x0F;

  const rawLat = frame.readUInt32BE(11);
  const rawLng = frame.readUInt32BE(15);
  const speed = frame[19];

  const byte0 = frame[20];
  const byte1 = frame[21];
  const gpsPositioned = Boolean(byte0 & 0x10);
  const isWest = Boolean(byte0 & 0x08);
  const isNorth = Boolean(byte0 & 0x04);
  const direction = ((byte0 & 0x03) << 8) | byte1;

  const latAbs = rawLat / 1800000;
  const lngAbs = rawLng / 1800000;
  const lat = gpsPositioned && rawLat !== 0
    ? Number((isNorth ? latAbs : -latAbs).toFixed(6))
    : null;
  const lng = gpsPositioned && rawLng !== 0
    ? Number((isWest ? -lngAbs : lngAbs).toFixed(6))
    : null;

  const hasAltitude = frame.length >= 27;

  return {
    proto: frame[3],
    altitude: hasAltitude ? frame.readUInt16BE(22) : null,
    alarmFlags: hasAltitude ? frame[24] : null,
    packetType: frame[3] === PROTO_GPS_OFFLINE ? 'PET_TRACKER_GPS_OFFLINE' : 'PET_TRACKER_GPS',
    imei: imei || null,
    gpsValid: gpsPositioned && lat !== null && lng !== null ? 'A' : 'V',
    gpsPositioned,
    gpsDataLen,
    satellites,
    lat,
    lng,
    speed,
    direction,
    ignition: speed > 0,
    ignitionInferred: true,
    deviceTime: deviceTime || new Date().toISOString(),
    rawTimeBytes,
    isHeartbeat: false,
    isLive: frame[3] !== PROTO_GPS_OFFLINE,
  };
}

/**
 * Decode 0x13 Status packet (supports both 4B spec format and 7B annex extended format).
 */
function decodeStatusPayload(frame, imei) {
  // Payload sits between index 4 and frame.length - 2 (0D0A)
  const payloadLen = frame.length - 6;
  let battery = null;
  let softwareVersion = null;
  let timezone = null;
  let uploadIntervalMin = null;
  let gsmSignal = null;

  if (payloadLen >= 7 && frame[2] === 0x08 && frame[4] === 0x00) {
    // Extended annex format: 7878 08 13 [b0] [bat] [step/gsm?] [b3] [tz] [b5] [b6] 0D0A
    battery = Math.min(100, Math.max(0, frame[5]));
    gsmSignal = frame[6] <= 100 ? frame[6] : null;
    timezone = frame.readInt8(8);
  } else if (payloadLen >= 4) {
    // Spec 4-byte format: [battery%] [swVersion] [timezone] [uploadIntervalMin]
    battery = Math.min(100, Math.max(0, frame[4]));
    softwareVersion = frame[5];
    timezone = frame.readInt8(6);
    uploadIntervalMin = frame[7];
    if (payloadLen >= 5 && frame[8] <= 100) gsmSignal = frame[8];
  } else if (payloadLen >= 1) {
    battery = Math.min(100, Math.max(0, frame[4]));
  }

  return {
    proto: PROTO_STATUS,
    packetType: 'PET_TRACKER_STATUS',
    imei: imei || null,
    battery,
    gsmSignal,
    softwareVersion,
    timezone,
    uploadIntervalMin,
    deviceTime: new Date().toISOString(),
    isHeartbeat: true,
    isLive: true,
    petTracker: {
      battery,
      softwareVersion,
      timezone,
      uploadIntervalMin,
    },
  };
}

/**
 * Decode 0x69 / 0x17 Wi-Fi + LBS positioning packets.
 */
function decodeWifiLbsPayload(frame, imei, proto) {
  if (frame.length < 13) return null;
  const wifiCount = frame[2];
  const rawTimeBytes = Buffer.from(frame.slice(4, 10));
  const deviceTime = parseBcdTimestamp(rawTimeBytes);

  const wifiAccessPoints = [];
  let pos = 10;
  for (let i = 0; i < wifiCount && pos + 7 <= frame.length - 2; i++) {
    const macParts = [];
    for (let m = 0; m < 6; m++) {
      macParts.push(frame[pos + m].toString(16).padStart(2, '0').toUpperCase());
    }
    const rssiByte = frame[pos + 6];
    wifiAccessPoints.push({
      macAddress: macParts.join(':'),
      signalStrength: rssiByte > 127 ? rssiByte - 256 : -rssiByte,
      rawRssi: rssiByte,
    });
    pos += 7;
  }

  let lbsCount = 0;
  let mcc = null;
  let mnc = null;
  const cellTowers = [];

  if (pos < frame.length - 2) {
    lbsCount = frame[pos];
    pos += 1;
    if (pos + 3 <= frame.length - 2) {
      mcc = frame.readUInt16BE(pos);
      mnc = frame[pos + 2];
      pos += 3;
    }
    for (let c = 0; c < lbsCount && pos + 5 <= frame.length - 2; c++) {
      const lac = frame.readUInt16BE(pos);
      const cellId = frame.readUInt16BE(pos + 2);
      const signalStrength = frame[pos + 4];
      cellTowers.push({ mcc, mnc, lac, cellId, signalStrength });
      pos += 5;
    }
  }

  const alarmFlags = pos === frame.length - 3 ? frame[pos] : null;

  return {
    proto,
    alarmFlags,
    packetType: proto === PROTO_OFFLINE_WIFI_LBS ? 'PET_TRACKER_OFFLINE_WIFI_LBS' : 'PET_TRACKER_WIFI_LBS',
    imei: imei || null,
    isOffline: proto === PROTO_OFFLINE_WIFI_LBS,
    deviceTime: deviceTime || new Date().toISOString(),
    rawTimeBytes,
    wifiCount,
    wifiAccessPoints,
    lbsCount,
    mcc,
    mnc,
    cellTowers,
    isHeartbeat: true,
    isLive: proto !== PROTO_OFFLINE_WIFI_LBS,
    petTracker: {
      wifiCount,
      wifiAccessPoints,
      lbsCount,
      mcc,
      mnc,
      cellTowers,
      isOffline: proto === PROTO_OFFLINE_WIFI_LBS,
    },
  };
}

/**
 * Parse a single complete ZX303 pet tracker binary frame.
 *
 * @param {Buffer} frame
 * @param {string|null} sessionImei
 * @returns {object|null}
 */
function parsePetTrackerFrame(frame, sessionImei = null) {
  if (!Buffer.isBuffer(frame) || frame.length < 6) return null;
  const validStart =
    (frame[0] === START_BYTE_1 && frame[1] === START_BYTE_2) ||
    (frame[0] === ALT_START_BYTE_1 && frame[1] === START_BYTE_2);
  if (!validStart || frame[frame.length - 2] !== STOP_BYTE_1 || frame[frame.length - 1] !== STOP_BYTE_2) {
    return null;
  }

  const proto = frame[3];
  const rawHex = frame.toString('hex').toUpperCase();
  const base = {
    protocolName: 'PET_TRACKER',
    rawHex,
    rawPacket: rawHex,
    rawString: rawHex,
    parsed: true,
  };

  switch (proto) {
    case PROTO_LOGIN: {
      if (frame.length === 6) {
        return {
          ...base,
          proto,
          packetType: 'PET_TRACKER_LOGIN_ACK',
          isAck: true,
          accepted: true,
          deviceTime: new Date().toISOString(),
        };
      }
      if (frame.length < 14) return null;
      const imei = parseBcdImei(frame.slice(4, 12));
      if (!imei) return null;
      const softwareVersion = frame.length >= 15 ? frame[12] : null;
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_LOGIN',
        imei,
        softwareVersion,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };
    }

    case PROTO_HEARTBEAT:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_HEARTBEAT',
        imei: sessionImei,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };

    case PROTO_GPS:
    case PROTO_GPS_OFFLINE: {
      if (frame.length === 12 && frame[2] === 0x00) {
        return {
          ...base,
          proto,
          packetType: 'PET_TRACKER_GPS_ACK',
          isAck: true,
          deviceTime: parseBinaryTimestamp(frame.slice(4, 10)) || new Date().toISOString(),
        };
      }
      const gps = decodeGpsPayload(frame, sessionImei);
      return gps ? { ...base, ...gps } : null;
    }

    case PROTO_STATUS:
      if (frame.length === 6) {
        return {
          ...base,
          proto,
          packetType: 'PET_TRACKER_STATUS_ACK',
          isAck: true,
          deviceTime: new Date().toISOString(),
        };
      }
      return { ...base, ...decodeStatusPayload(frame, sessionImei) };

    case PROTO_OFFLINE_WIFI_LBS:
    case PROTO_WIFI_LBS: {
      if (frame.length === 12 && frame[2] === 0x00) {
        return {
          ...base,
          proto,
          packetType: proto === PROTO_OFFLINE_WIFI_LBS ? 'PET_TRACKER_OFFLINE_WIFI_LBS_ACK' : 'PET_TRACKER_WIFI_LBS_ACK',
          isAck: true,
          deviceTime: parseBcdTimestamp(frame.slice(4, 10)) || new Date().toISOString(),
        };
      }
      const wl = decodeWifiLbsPayload(frame, sessionImei, proto);
      return wl ? { ...base, ...wl } : null;
    }

    case PROTO_HIBERNATE:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_HIBERNATE',
        imei: sessionImei,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
        petTracker: { hibernating: true },
      };

    case PROTO_TIME_SYNC:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_TIME_SYNC',
        imei: sessionImei,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };

    case PROTO_OFF_ALARM: {
      const flag = frame.length >= 7 ? frame[4] : 0;
      const wearing = flag === 1;
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_OFF_ALARM',
        imei: sessionImei,
        wearing,
        alertType: wearing ? 'pet_collar_on' : 'pet_collar_off',
        alertText: wearing ? 'Pet Collar Worn' : 'Pet Collar Removed (Off Alarm)',
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };
    }

    case PROTO_SETTINGS_SYNC:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_SETTINGS_SYNC',
        imei: sessionImei,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };

    case PROTO_CHARGE_COMPLETE:
      // Same number, two meanings: length 01 = charge complete, length 02 = low battery.
      if (frame[2] === 0x02) {
        return {
          ...base,
          proto,
          packetType: 'PET_TRACKER_LOW_BATTERY',
          imei: sessionImei,
          lowBattery: true,
          deviceTime: new Date().toISOString(),
          isHeartbeat: true,
          isLive: true,
          petTracker: { lowBattery: true },
        };
      }
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_CHARGE_COMPLETE',
        imei: sessionImei,
        battery: 100,
        charging: 'complete',
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
        petTracker: { charging: 'complete', battery: 100 },
      };

    case PROTO_CHARGE_CONNECTED:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_CHARGE_CONNECTED',
        imei: sessionImei,
        charging: true,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
        petTracker: { charging: true },
      };

    case PROTO_CHARGE_DISCONNECTED:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_CHARGE_DISCONNECTED',
        imei: sessionImei,
        charging: false,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
        petTracker: { charging: false },
      };

    case PROTO_OVERSPEED_ALARM: {
      const speedLimit = frame.length >= 7 ? frame[4] : null;
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_OVERSPEED_ALARM',
        imei: sessionImei,
        speedLimit,
        alertType: 'overspeed',
        alertText: speedLimit !== null ? `Overspeed Alarm (${speedLimit} km/h)` : 'Overspeed Alarm',
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };
    }

    case PROTO_VIBRATION_ALARM:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_VIBRATION_ALARM',
        imei: sessionImei,
        alertType: 'vibration',
        alertText: 'Pet Movement / Vibration Alarm',
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };

    case PROTO_INTERVAL_SYNC: {
      const rawInterval = frame.length >= 8 ? frame.slice(4, 6) : null;
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_INTERVAL_SYNC',
        imei: sessionImei,
        rawIntervalBytes: rawInterval ? Buffer.from(rawInterval) : null,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };
    }

    case PROTO_SOS_ALARM:
      return {
        ...base,
        proto,
        packetType: 'PET_TRACKER_SOS_ALARM',
        imei: sessionImei,
        alertType: 'sos',
        alertText: 'Pet Tracker SOS Alarm',
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };

    default:
      return {
        ...base,
        proto,
        packetType: `PET_TRACKER_0x${proto.toString(16).padStart(2, '0').toUpperCase()}`,
        imei: sessionImei,
        deviceTime: new Date().toISOString(),
        isHeartbeat: true,
        isLive: true,
      };
  }
}

// ------------------------------------------------------------
// Server Response / Downlink Packet Builders
// ------------------------------------------------------------

function buildSimpleAck(protoByte, lenByte = 0x01) {
  return Buffer.from([START_BYTE_1, START_BYTE_2, lenByte, protoByte, STOP_BYTE_1, STOP_BYTE_2]);
}

function buildLoginAck(accepted = true) {
  return buildSimpleAck(accepted ? PROTO_LOGIN : 0x44, 0x01);
}

function buildHeartbeatAck() {
  return buildSimpleAck(PROTO_HEARTBEAT, 0x01);
}

// Vendor protocol: reply to a status packet with the same content.
function buildStatusAck(frame) {
  if (Buffer.isBuffer(frame) && frame.length > 6) return Buffer.from(frame);
  return buildSimpleAck(PROTO_STATUS, 0x01);
}

/**
 * Echo protocol + 6-byte timestamp per spec for 0x10 GPS and 0x69/0x17 Wi-Fi/LBS.
 */
function buildTimeEchoAck(protoByte, rawTimeBytes) {
  const timeBuf = Buffer.isBuffer(rawTimeBytes) && rawTimeBytes.length === 6
    ? rawTimeBytes
    : Buffer.alloc(6, 0);
  const out = Buffer.alloc(12);
  out[0] = START_BYTE_1;
  out[1] = START_BYTE_2;
  out[2] = 0x00;
  out[3] = protoByte;
  timeBuf.copy(out, 4);
  out[10] = STOP_BYTE_1;
  out[11] = STOP_BYTE_2;
  return out;
}

/**
 * Build 0x30 GMT time synchronization response packet:
 * [78 78] [07] [30] [yearBE 2B] [month] [day] [hour] [minute] [second] [0D 0A]
 */
function buildTimeSyncAck(date = new Date()) {
  const out = Buffer.alloc(13);
  out[0] = START_BYTE_1;
  out[1] = START_BYTE_2;
  out[2] = 0x07;
  out[3] = PROTO_TIME_SYNC;
  out.writeUInt16BE(date.getUTCFullYear(), 4);
  out[6] = date.getUTCMonth() + 1;
  out[7] = date.getUTCDate();
  out[8] = date.getUTCHours();
  out[9] = date.getUTCMinutes();
  out[10] = date.getUTCSeconds();
  out[11] = STOP_BYTE_1;
  out[12] = STOP_BYTE_2;
  return out;
}

function buildIntervalSyncAck(rawIntervalBytes) {
  const intervalBuf = Buffer.isBuffer(rawIntervalBytes) && rawIntervalBytes.length === 2
    ? rawIntervalBytes
    : Buffer.from([0x00, 0x60]);
  return Buffer.from([
    START_BYTE_1, START_BYTE_2, 0x03, PROTO_INTERVAL_SYNC,
    intervalBuf[0], intervalBuf[1], STOP_BYTE_1, STOP_BYTE_2,
  ]);
}

function buildFindDeviceCommand(enabled = true) {
  return Buffer.from([
    START_BYTE_1, START_BYTE_2, 0x02, 0x49, enabled ? 0x01 : 0x00, STOP_BYTE_1, STOP_BYTE_2,
  ]);
}

module.exports = {
  PROTO_LOGIN,
  PROTO_HEARTBEAT,
  PROTO_GPS,
  PROTO_GPS_OFFLINE,
  PROTO_STATUS,
  PROTO_HIBERNATE,
  PROTO_OFFLINE_WIFI_LBS,
  PROTO_TIME_SYNC,
  PROTO_OFF_ALARM,
  PROTO_SETTINGS_SYNC,
  PROTO_WIFI_LBS,
  PROTO_CHARGE_COMPLETE,
  PROTO_CHARGE_CONNECTED,
  PROTO_CHARGE_DISCONNECTED,
  PROTO_OVERSPEED_ALARM,
  PROTO_VIBRATION_ALARM,
  PROTO_INTERVAL_SYNC,
  PROTO_SOS_ALARM,
  parseBcdImei,
  parseBinaryTimestamp,
  parseBcdTimestamp,
  extractPetTrackerFrames,
  parsePetTrackerFrame,
  buildLoginAck,
  buildHeartbeatAck,
  buildStatusAck,
  buildTimeEchoAck,
  buildTimeSyncAck,
  buildIntervalSyncAck,
  buildFindDeviceCommand,
};
