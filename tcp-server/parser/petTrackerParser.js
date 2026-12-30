// ============================================================
// GT06 V3.0.17 BINARY PROTOCOL PARSER (Hosted on Pet Tracker Port 5014)
// Protocol Spec: GT06 Vehicle Terminal Communication Protocol (V3.0.17)
// Dedicated Port: PET_TRACKER_TCP_PORT (default 5014)
//
// Framing (0x78 0x78):
//   [0x78 0x78] [Length: 1B] [Proto: 1B] [InfoContent: N bytes]
//   [SerialNumber: 2B] [CRC-ITU: 2B] [0x0D 0x0A]
//   where Length = 5 + N (Proto + InfoContent + SerialNumber + CRC)
//
// Supported Protocol Numbers:
//   0x01 - Login Information (Terminal -> Server, ACK required)
//   0x22 - Location Data: GPS + LBS + ACC + Mode (Terminal -> Server)
//   0x26 - Alarm Data: GPS + LBS + Status + Alarm (Terminal -> Server, ACK required)
//   0x13 - Heartbeat / Status Information (Terminal -> Server, ACK required)
//   0x15 - String Information / Command Response (Terminal -> Server)
//   0x80 - Command Information (Server -> Terminal)
// ============================================================

'use strict';

const START_BYTE_1 = 0x78;
const START_BYTE_2 = 0x78;
const STOP_BYTE_1 = 0x0D;
const STOP_BYTE_2 = 0x0A;

const PROTO_LOGIN = 0x01;
const PROTO_HEARTBEAT = 0x13;
const PROTO_STRING_INFO = 0x15;
const PROTO_LOCATION = 0x22;
const PROTO_ALARM = 0x26;
const PROTO_SERVER_CMD = 0x80;

// CRC-ITU lookup table from GT06 V3.0.17 Appendix A
const CRC_TAB_16 = [
  0x0000, 0x1189, 0x2312, 0x329B, 0x4624, 0x57AD, 0x6536, 0x74BF,
  0x8C48, 0x9DC1, 0xAF5A, 0xBED3, 0xCA6C, 0xDBE5, 0xE97E, 0xF8F7,
  0x1081, 0x0108, 0x3393, 0x221A, 0x56A5, 0x472C, 0x75B7, 0x643E,
  0x9CC9, 0x8D40, 0xBFDB, 0xAE52, 0xDAED, 0xCB64, 0xF9FF, 0xE876,
  0x2102, 0x308B, 0x0210, 0x1399, 0x6726, 0x76AF, 0x4434, 0x55BD,
  0xAD4A, 0xBCC3, 0x8E58, 0x9FD1, 0xEB6E, 0xFAE7, 0xC87C, 0xD9F5,
  0x3183, 0x200A, 0x1291, 0x0318, 0x77A7, 0x662E, 0x54B5, 0x453C,
  0xBDCB, 0xAC42, 0x9ED9, 0x8F50, 0xFBEF, 0xEA66, 0xD8FD, 0xC974,
  0x4204, 0x538D, 0x6116, 0x709F, 0x0420, 0x15A9, 0x2732, 0x36BB,
  0xCE4C, 0xDFC5, 0xED5E, 0xFCD7, 0x8868, 0x99E1, 0xAB7A, 0xBAF3,
  0x5285, 0x430C, 0x7197, 0x601E, 0x14A1, 0x0528, 0x37B3, 0x263A,
  0xDECD, 0xCF44, 0xFDDF, 0xEC56, 0x98E9, 0x8960, 0xBBFB, 0xAA72,
  0x6306, 0x728F, 0x4014, 0x519D, 0x2522, 0x34AB, 0x0630, 0x17B9,
  0xEF4E, 0xFEC7, 0xCC5C, 0xDDD5, 0xA96A, 0xB8E3, 0x8A78, 0x9BF1,
  0x7387, 0x620E, 0x5095, 0x411C, 0x35A3, 0x242A, 0x16B1, 0x0738,
  0xFFCF, 0xEE46, 0xDCDD, 0xCD54, 0xB9EB, 0xA862, 0x9AF9, 0x8B70,
  0x8408, 0x9581, 0xA71A, 0xB693, 0xC22C, 0xD3A5, 0xE13E, 0xF0B7,
  0x0840, 0x19C9, 0x2B52, 0x3ADB, 0x4E64, 0x5FED, 0x6D76, 0x7CFF,
  0x9489, 0x8500, 0xB79B, 0xA612, 0xD2AD, 0xC324, 0xF1BF, 0xE036,
  0x18C1, 0x0948, 0x3BD3, 0x2A5A, 0x5EE5, 0x4F6C, 0x7DF7, 0x6C7E,
  0xA50A, 0xB483, 0x8618, 0x9791, 0xE32E, 0xF2A7, 0xC03C, 0xD1B5,
  0x2942, 0x38CB, 0x0A50, 0x1BD9, 0x6F66, 0x7EEF, 0x4C74, 0x5DFD,
  0xB58B, 0xA402, 0x9699, 0x8710, 0xF3AF, 0xE226, 0xD0BD, 0xC134,
  0x39C3, 0x284A, 0x1AD1, 0x0B58, 0x7FE7, 0x6E6E, 0x5CF5, 0x4D7C,
  0xC60C, 0xD785, 0xE51E, 0xF497, 0x8028, 0x91A1, 0xA33A, 0xB2B3,
  0x4A44, 0x5BCD, 0x6956, 0x78DF, 0x0C60, 0x1DE9, 0x2F72, 0x3EFB,
  0xD68D, 0xC704, 0xF59F, 0xE416, 0x90A9, 0x8120, 0xB3BB, 0xA232,
  0x5AC5, 0x4B4C, 0x79D7, 0x685E, 0x1CE1, 0x0D68, 0x3FF3, 0x2E7A,
  0xE70E, 0xF687, 0xC41C, 0xD595, 0xA12A, 0xB0A3, 0x8238, 0x93B1,
  0x6B46, 0x7ACF, 0x4854, 0x59DD, 0x2D62, 0x3CEB, 0x0E70, 0x1FF9,
  0xF78F, 0xE606, 0xD49D, 0xC514, 0xB1AB, 0xA022, 0x92B9, 0x8330,
  0x7BC7, 0x6A4E, 0x58D5, 0x495C, 0x3DE3, 0x2C6A, 0x1EF1, 0x0F78,
];

/**
 * Compute 16-bit CRC-ITU over a buffer slice (GT06 V3.0.17 Appendix A).
 * @param {Buffer} buf
 * @returns {number} 16-bit unsigned CRC
 */
function crcItu(buf) {
  let fcs = 0xFFFF;
  for (let i = 0; i < buf.length; i++) {
    fcs = ((fcs >> 8) ^ CRC_TAB_16[(fcs ^ buf[i]) & 0xFF]) & 0xFFFF;
  }
  return (~fcs) & 0xFFFF;
}

// Alarm code map from GT06 V3.0.17 §5.3.1.16 & §5.4.1.8
const GT06_ALARM_MAP = {
  0x00: { type: 'normal',       text: 'Normal' },
  0x01: { type: 'sos',          text: 'SOS Alarm' },
  0x02: { type: 'power_cut',    text: 'Power Off Alarm' },
  0x03: { type: 'shock',        text: 'Vibration Alarm' },
  0x04: { type: 'geofence',     text: 'Enter Geo-fence Alarm' },
  0x05: { type: 'geofence',     text: 'Exit Geo-fence Alarm' },
  0x06: { type: 'overspeed',    text: 'Over Speed Alarm' },
  0x09: { type: 'tow',          text: 'Displacement Alarm' },
  0x0A: { type: 'general',      text: 'Pseudo Base Station / LBS Alarm' },
  0x0C: { type: 'tamper',       text: 'Illegal Removal Alarm' },
  0x0D: { type: 'accident',     text: 'Collision Alarm' },
  0x0E: { type: 'ignition_on',  text: 'Illegal Starting Alarm' },
  0x0F: { type: 'general',      text: 'Car Searching Alarm' },
};

// Terminal Info Bits 3..5 fallback alarm codes (§5.3.1.14 / §5.4.1.5)
const TERMINAL_INFO_ALARM_MAP = {
  0b001: { type: 'shock',     text: 'Vibration Alarm' },
  0b010: { type: 'power_cut', text: 'Power Off Alarm' },
  0b011: { type: 'battery',   text: 'Low Power Alarm' },
  0b100: { type: 'sos',       text: 'SOS Alarm' },
  0b101: { type: 'general',   text: 'Timeout / Fatigue Driving Alarm' },
  0b110: { type: 'overspeed', text: 'Over Speed Alarm' },
};

/**
 * Decode 8-byte packed BCD buffer into a 15-digit IMEI string.
 * Spec example: 0x01 0x23 0x45 0x67 0x89 0x01 0x23 0x45 -> "123456789012345".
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
 * Parse 6-byte binary timestamp (YY MM DD hh mm ss as hex byte values, UTC).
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
 * Decode 2-byte GT06 coordinate status & course (§5.2.1.9).
 */
function parseCourseStatus(byte0, byte1) {
  const isBlindData = (byte0 & 0x20) !== 0;     // Bit5: 0 = real-time GPS, 1 = differential/stored
  const gpsPositioned = (byte0 & 0x10) !== 0;   // Bit4: 1 = GPS positioned
  const isWest = (byte0 & 0x08) !== 0;          // Bit3: 0 = East, 1 = West
  const isNorth = (byte0 & 0x04) !== 0;         // Bit2: 1 = North, 0 = South
  const course = ((byte0 & 0x03) << 8) | byte1;
  return { isBlindData, gpsPositioned, isWest, isNorth, course };
}

/**
 * Decode 1-byte Terminal Information (§5.3.1.14 / §5.4.1.5).
 */
function parseTerminalInfo(byteVal) {
  const relayCut = (byteVal & 0x80) !== 0;       // Bit7: 1 = Cut off fuel
  const gpsPositioned = (byteVal & 0x40) !== 0;  // Bit6: 1 = GPS positioned
  const alarmBits = (byteVal >> 3) & 0x07;       // Bit5..3
  const charging = (byteVal & 0x04) !== 0;       // Bit2: 1 = Charging
  const accHigh = (byteVal & 0x02) !== 0;        // Bit1: 1 = ACC high
  const armed = (byteVal & 0x01) !== 0;          // Bit0: 1 = Defense set
  return { relayCut, gpsPositioned, alarmBits, charging, accHigh, armed };
}

/**
 * Decode 2-byte Alarm / Language / Light sensor field (§5.3.1.16 / §5.4.1.8).
 */
function parseAlarmLanguage(alarmByte, langByte) {
  const alarmInfo = GT06_ALARM_MAP[alarmByte] || { type: 'general', text: `Alarm (0x${alarmByte.toString(16).padStart(2, '0')})` };
  const languageCode = langByte & 0x0F; // 1 = Chinese, 2 = English
  const lightDetected = (langByte & 0x10) !== 0; // Bit4: 1 = Light detected
  return {
    alarmCode: alarmByte,
    alertType: alarmByte !== 0x00 ? alarmInfo.type : null,
    alertText: alarmByte !== 0x00 ? alarmInfo.text : null,
    languageCode,
    lightDetected,
  };
}

/**
 * Extract complete GT06 0x78 0x78 ... 0x0D 0x0A frames from a TCP rxBuffer.
 * Validates packet length, end bytes (0x0D 0x0A), and CRC-ITU.
 *
 * @param {Buffer} buffer
 * @returns {{ frames: Buffer[], remainder: Buffer }}
 */
function extractPetTrackerFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 5 <= buffer.length) {
    if (buffer[offset] !== START_BYTE_1 || buffer[offset + 1] !== START_BYTE_2) {
      offset++;
      continue;
    }

    const packetLen = buffer[offset + 2];
    if (packetLen < 5) {
      offset += 2;
      continue;
    }

    // Total length = 2 (start) + 1 (length byte) + packetLen + 2 (0x0D 0x0A)
    const totalLen = packetLen + 5;
    if (offset + totalLen > buffer.length) {
      break; // Wait for remaining TCP bytes
    }

    const end1 = buffer[offset + totalLen - 2];
    const end2 = buffer[offset + totalLen - 1];
    if (end1 !== STOP_BYTE_1 || end2 !== STOP_BYTE_2) {
      // Invalid framing; advance past 0x78 0x78 and resync
      offset += 2;
      continue;
    }

    const frame = buffer.subarray(offset, offset + totalLen);
    // CRC-ITU covers [Length .. SerialNumber] = bytes [2 .. totalLen - 4)
    const crcPayload = frame.subarray(2, totalLen - 4);
    const expectedCrc = frame.readUInt16BE(totalLen - 4);
    const actualCrc = crcItu(crcPayload);

    if (actualCrc !== expectedCrc) {
      console.warn(
        `[GT06-5014] CRC mismatch (got 0x${actualCrc.toString(16).padStart(4, '0')}, expected 0x${expectedCrc.toString(16).padStart(4, '0')}), discarding frame`
      );
      offset += totalLen;
      continue;
    }

    frames.push(Buffer.from(frame));
    offset += totalLen;
  }

  return {
    frames,
    remainder: offset < buffer.length ? Buffer.from(buffer.subarray(offset)) : Buffer.alloc(0),
  };
}

/**
 * Parse a single validated GT06 V3.0.17 frame.
 *
 * @param {Buffer} frame
 * @param {string|null} sessionImei
 * @returns {object|null}
 */
function parsePetTrackerFrame(frame, sessionImei = null) {
  if (!frame || frame.length < 10) return null;
  if (frame[0] !== START_BYTE_1 || frame[1] !== START_BYTE_2) return null;

  const packetLen = frame[2];
  if (frame.length !== packetLen + 5) return null;

  const proto = frame[3];
  const info = frame.subarray(4, frame.length - 6);
  const serialNumber = frame.readUInt16BE(frame.length - 6);
  const rawHex = frame.toString('hex').toUpperCase();

  const base = {
    protocolName: 'PET_TRACKER',
    proto,
    serialNumber,
    rawHex,
    imei: sessionImei || null,
  };

  // ── 0x01: Login Information Packet ──────────────────────────────────
  if (proto === PROTO_LOGIN) {
    if (info.length < 8) return null;
    const imei = parseBcdImei(info.subarray(0, 8));
    if (!imei) return null;
    const typeCode = info.length >= 10 ? info.readUInt16BE(8) : null;
    const tzLangRaw = info.length >= 12 ? info.readUInt16BE(10) : null;

    let timezoneHours = null;
    let language = null;
    if (tzLangRaw !== null) {
      const tzVal = ((tzLangRaw >> 4) & 0x0FFF) / 100;
      const isWest = (tzLangRaw & 0x0008) !== 0;
      timezoneHours = isWest ? -tzVal : tzVal;
      language = tzLangRaw & 0x0003;
    }

    return {
      ...base,
      imei,
      packetType: 'PET_TRACKER_LOGIN',
      typeCode,
      timezoneHours,
      language,
      deviceTime: new Date().toISOString(),
    };
  }

  // ── 0x22: Location Data Packet (GPS + LBS + ACC + Mode) ────────────
  if (proto === PROTO_LOCATION) {
    if (info.length < 26) return null;
    const deviceTime = parseBinaryTimestamp(info.subarray(0, 6)) || new Date().toISOString();
    const gpsInfoByte = info[6];
    const gpsDataLen = (gpsInfoByte >> 4) & 0x0F;
    const satellites = gpsInfoByte & 0x0F;

    const latRaw = info.readUInt32BE(7);
    const lngRaw = info.readUInt32BE(11);
    const speed = info[15];
    const cs = parseCourseStatus(info[16], info[17]);

    let lat = latRaw / (30000 * 60);
    let lng = lngRaw / (30000 * 60);
    if (!cs.isNorth) lat = -lat;
    if (cs.isWest) lng = -lng;

    const mcc = info.readUInt16BE(18);
    const mnc = info[20];
    const lac = info.readUInt16BE(21);
    const cellId = (info[23] << 16) | (info[24] << 8) | info[25];

    const acc = info.length >= 27 ? info[26] === 0x01 : null;
    const uploadMode = info.length >= 28 ? info[27] : null;
    const blindFlag = info.length >= 29 ? info[28] : 0x00;
    const isLive = blindFlag === 0x00;

    return {
      ...base,
      packetType: isLive ? 'PET_TRACKER_GPS' : 'PET_TRACKER_GPS_BLIND',
      deviceTime,
      gpsDataLen,
      satellites,
      lat: cs.gpsPositioned ? Number(lat.toFixed(6)) : null,
      lng: cs.gpsPositioned ? Number(lng.toFixed(6)) : null,
      speed,
      direction: cs.course,
      gpsPositioned: cs.gpsPositioned,
      gpsValid: cs.gpsPositioned ? 'A' : 'V',
      ignition: acc,
      isLive,
      isBlindData: !isLive || cs.isBlindData,
      uploadMode,
      lbs: { mcc, mnc, lac, cellId },
      petTracker: {
        satellites,
        uploadMode,
        isBlindArea: !isLive,
        lbs: { mcc, mnc, lac, cellId },
      },
    };
  }

  // ── 0x26: Alarm Packet (GPS + LBS + Status + Alarm) ─────────────────
  if (proto === PROTO_ALARM) {
    if (info.length < 32) return null;
    const deviceTime = parseBinaryTimestamp(info.subarray(0, 6)) || new Date().toISOString();
    const gpsInfoByte = info[6];
    const gpsDataLen = (gpsInfoByte >> 4) & 0x0F;
    const satellites = gpsInfoByte & 0x0F;

    const latRaw = info.readUInt32BE(7);
    const lngRaw = info.readUInt32BE(11);
    const speed = info[15];
    const cs = parseCourseStatus(info[16], info[17]);

    let lat = latRaw / (30000 * 60);
    let lng = lngRaw / (30000 * 60);
    if (!cs.isNorth) lat = -lat;
    if (cs.isWest) lng = -lng;

    // info[18] = Length of LBS (typically 0x08)
    const lbsLen = info[18];
    const mcc = info.readUInt16BE(19);
    const mnc = info[21];
    const lac = info.readUInt16BE(22);
    const cellId = (info[24] << 16) | (info[25] << 8) | info[26];

    const termInfo = parseTerminalInfo(info[27]);
    const battery = Math.min(100, info[28]);
    const gsmSignal = info[29];
    const alarmLang = parseAlarmLanguage(info[30], info[31]);

    // Fallback to Terminal Info bits 3..5 if alarm byte was 0x00
    let alertType = alarmLang.alertType;
    let alertText = alarmLang.alertText;
    if (!alertType && termInfo.alarmBits !== 0) {
      const fb = TERMINAL_INFO_ALARM_MAP[termInfo.alarmBits];
      if (fb) {
        alertType = fb.type;
        alertText = fb.text;
      }
    }

    return {
      ...base,
      packetType: 'PET_TRACKER_ALARM',
      deviceTime,
      gpsDataLen,
      satellites,
      lat: cs.gpsPositioned ? Number(lat.toFixed(6)) : null,
      lng: cs.gpsPositioned ? Number(lng.toFixed(6)) : null,
      speed,
      direction: cs.course,
      gpsPositioned: cs.gpsPositioned,
      gpsValid: cs.gpsPositioned ? 'A' : 'V',
      ignition: termInfo.accHigh,
      battery,
      gsmSignal,
      relayCut: termInfo.relayCut,
      charging: termInfo.charging,
      armed: termInfo.armed,
      alertType,
      alertText,
      alarmCode: alarmLang.alarmCode,
      lightDetected: alarmLang.lightDetected,
      lbs: { lbsLen, mcc, mnc, lac, cellId },
      petTracker: {
        satellites,
        battery,
        gsmSignal,
        charging: termInfo.charging,
        armed: termInfo.armed,
        relayCut: termInfo.relayCut,
        lightDetected: alarmLang.lightDetected,
        alarmCode: alarmLang.alarmCode,
        lbs: { mcc, mnc, lac, cellId },
      },
    };
  }

  // ── 0x13: Heartbeat / Status Packet ─────────────────────────────────
  if (proto === PROTO_HEARTBEAT) {
    if (info.length < 3) return null;
    const termInfo = parseTerminalInfo(info[0]);
    const battery = Math.min(100, info[1]);
    const gsmSignal = info[2];
    const alarmLang = info.length >= 5
      ? parseAlarmLanguage(info[3], info[4])
      : { alarmCode: 0, alertType: null, alertText: null, languageCode: null, lightDetected: false };

    let alertType = alarmLang.alertType;
    let alertText = alarmLang.alertText;
    if (!alertType && termInfo.alarmBits !== 0) {
      const fb = TERMINAL_INFO_ALARM_MAP[termInfo.alarmBits];
      if (fb) {
        alertType = fb.type;
        alertText = fb.text;
      }
    }

    return {
      ...base,
      packetType: 'PET_TRACKER_HEARTBEAT',
      isHeartbeat: true,
      deviceTime: new Date().toISOString(),
      gpsPositioned: termInfo.gpsPositioned,
      ignition: termInfo.accHigh,
      battery,
      gsmSignal,
      relayCut: termInfo.relayCut,
      charging: termInfo.charging,
      armed: termInfo.armed,
      alertType,
      alertText,
      alarmCode: alarmLang.alarmCode,
      lightDetected: alarmLang.lightDetected,
    };
  }

  // ── 0x15: Terminal Command Response (String Information) ────────────
  if (proto === PROTO_STRING_INFO) {
    if (info.length < 5) return null;
    const cmdLen = info[0]; // 4 (server flag) + M (content)
    const serverFlag = info.readUInt32BE(1);
    const contentLen = Math.max(0, Math.min(cmdLen - 4, info.length - 5));
    const responseText = info.subarray(5, 5 + contentLen).toString('utf8').replace(/\0/g, '').trim();

    return {
      ...base,
      packetType: 'PET_TRACKER_CMD_RESPONSE',
      deviceTime: new Date().toISOString(),
      serverFlag,
      responseText,
    };
  }

  return null;
}

/**
 * Build standard 10-byte GT06 server ACK packet for 0x01, 0x13, or 0x26.
 * Format: [0x78 0x78] [0x05] [proto] [serial:2B] [crc:2B] [0x0D 0x0A]
 *
 * @param {number} proto
 * @param {number} serialNumber
 * @returns {Buffer}
 */
function buildAck(proto, serialNumber = 1) {
  const body = Buffer.alloc(4);
  body[0] = 0x05;
  body[1] = proto & 0xFF;
  body.writeUInt16BE(serialNumber & 0xFFFF, 2);

  const crc = crcItu(body);
  const frame = Buffer.alloc(10);
  frame[0] = START_BYTE_1;
  frame[1] = START_BYTE_2;
  body.copy(frame, 2);
  frame.writeUInt16BE(crc, 6);
  frame[8] = STOP_BYTE_1;
  frame[9] = STOP_BYTE_2;
  return frame;
}

function buildLoginAck(serialNumber = 1) {
  return buildAck(PROTO_LOGIN, serialNumber);
}

function buildHeartbeatAck(serialNumber = 1) {
  return buildAck(PROTO_HEARTBEAT, serialNumber);
}

function buildAlarmAck(serialNumber = 1) {
  return buildAck(PROTO_ALARM, serialNumber);
}

/**
 * Build a GT06 0x80 Server Command packet (e.g. "RELAY,1#", "RELAY,0#", "RESET#").
 *
 * @param {string} commandText
 * @param {number} serialNumber
 * @param {number} serverFlag
 * @param {number} language - 0x0002 English (default), 0x0001 Chinese
 * @returns {Buffer}
 */
function buildCommand(commandText, serialNumber = 1, serverFlag = 1, language = 0x0002) {
  const cmdBuf = Buffer.from(String(commandText), 'ascii');
  const cmdLen = 4 + cmdBuf.length;
  // Length = proto(1) + cmdLenField(1) + serverFlag(4) + cmd(M) + lang(2) + serial(2) + crc(2)
  const packetLen = 1 + 1 + 4 + cmdBuf.length + 2 + 2 + 2;
  const body = Buffer.alloc(1 + packetLen - 2); // Length byte through SerialNumber

  let pos = 0;
  body[pos++] = packetLen;
  body[pos++] = PROTO_SERVER_CMD;
  body[pos++] = cmdLen;
  body.writeUInt32BE(serverFlag >>> 0, pos);
  pos += 4;
  cmdBuf.copy(body, pos);
  pos += cmdBuf.length;
  body.writeUInt16BE(language & 0xFFFF, pos);
  pos += 2;
  body.writeUInt16BE(serialNumber & 0xFFFF, pos);

  const crc = crcItu(body);
  const frame = Buffer.alloc(2 + body.length + 2 + 2);
  frame[0] = START_BYTE_1;
  frame[1] = START_BYTE_2;
  body.copy(frame, 2);
  frame.writeUInt16BE(crc, 2 + body.length);
  frame[frame.length - 2] = STOP_BYTE_1;
  frame[frame.length - 1] = STOP_BYTE_2;
  return frame;
}

/**
 * Build an ASCII voice-monitoring command string for GT06 Protocol 0x80.
 * GT06 V3.0.17 triggers silent GSM voice calls via ASCII commands over 0x80:
 *   - SOS_AUTH : "SOS,A,<phone>#"   (authorize admin phone number)
 *   - MONITOR  : "MONITOR#"         (enable silent auto-answer voice monitor)
 *   - CALLBACK : "CALLBACK,<phone>#"(make tracker call the admin phone)
 *
 * @param {'SOS_AUTH'|'MONITOR'|'CALLBACK'} mode
 * @param {string} [phone]
 * @returns {string}
 */
function buildVoiceCommand(mode, phone = '') {
  const normalizedMode = String(mode || '').trim().toUpperCase();
  const cleanPhone = String(phone || '').trim();

  if (normalizedMode === 'MONITOR') {
    return 'MONITOR#';
  }
  if (normalizedMode === 'SOS_AUTH' || normalizedMode === 'SOS') {
    if (!cleanPhone) throw new Error('Phone number is required for SOS_AUTH command');
    return `SOS,A,${cleanPhone}#`;
  }
  if (normalizedMode === 'CALLBACK') {
    if (!cleanPhone) throw new Error('Phone number is required for CALLBACK command');
    return `CALLBACK,${cleanPhone}#`;
  }
  throw new Error(`Unsupported GT06 voice command mode: ${mode}`);
}

module.exports = {
  PROTO_LOGIN,
  PROTO_HEARTBEAT,
  PROTO_STRING_INFO,
  PROTO_LOCATION,
  PROTO_ALARM,
  PROTO_SERVER_CMD,
  GT06_ALARM_MAP,
  crcItu,
  parseBcdImei,
  parseBinaryTimestamp,
  extractPetTrackerFrames,
  parsePetTrackerFrame,
  buildAck,
  buildLoginAck,
  buildHeartbeatAck,
  buildAlarmAck,
  buildCommand,
  buildVoiceCommand,
};
