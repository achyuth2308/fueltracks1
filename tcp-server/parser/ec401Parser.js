// Atlanta EC401 / L400 (VTS_BLE_L400 v1.4) text protocol, plus the BLE fuel level
// sensor advertisement formats (Italon and Escort) from "FID description".
'use strict';

const MAX_BUFFER = 8192;
const START = /[LH]ATL\d{15},/;
const FOOTER = /ATL[LH]/;

// Split a latin1 buffer into packets. The checksum bytes after the footer are
// left in the stream and skipped when the next signature is searched for.
function extractEc401Frames(buffer) {
  let text = buffer.toString('latin1');
  const frames = [];
  for (;;) {
    const start = text.search(START);
    if (start < 0) break;
    text = text.slice(start);
    const end = text.slice(20).search(FOOTER);
    if (end < 0) break;
    const length = 20 + end + 4;
    const frame = text.slice(0, length);
    // A second signature inside means the first packet was cut off: drop it.
    const inner = frame.slice(1).search(START);
    if (inner >= 0) { text = text.slice(inner + 1); continue; }
    frames.push(frame);
    text = text.slice(length);
  }
  if (text.length > MAX_BUFFER) text = text.slice(-64);
  return { frames, remainder: Buffer.from(text, 'latin1') };
}

// Returns null for an empty or unrecognised slot, never a made-up zero level.
function decodeFuelAdvert(hex) {
  if (!/^(?:[0-9A-Fa-f]{2})+$/.test(hex) || /^0+$/.test(hex)) return null;
  const b = Buffer.from(hex, 'hex');
  let i = 0;
  while (i + 1 < b.length && b[i] > 0) {
    const len = b[i];
    const type = b[i + 1];
    // Italon: 77, version, time(4), level(2), millivolts(2), FC 02 3F, temperature
    if (type === 0x77 && len >= 14 && i + 1 + len <= b.length) {
      return {
        format: 'ITALON',
        level: b.readUInt16LE(i + 7),
        voltage: b.readUInt16LE(i + 9) / 1000,
        temperature: b.readInt8(i + 14),
      };
    }
    // Escort: FF 16 0F 01, level(2), volts x10, temperature, version
    if (type === 0xff && len >= 8 && i + 1 + len <= b.length
        && b.subarray(i + 2, i + 5).equals(Buffer.from([0x16, 0x0f, 0x01]))) {
      return {
        format: 'ESCORT',
        level: b.readUInt16LE(i + 5),
        voltage: b[i + 7] / 10,
        temperature: b.readInt8(i + 8),
      };
    }
    i += len + 1;
  }
  return null;
}

function parseBle(section) {
  if (!section) return [];
  return section.replace(/\s/g, '').split('@').slice(1, 6).map((part, index) => {
    const [mac, data] = part.split('::');
    if (!mac || !data) return null;
    return { slot: index + 1, mac: mac.toUpperCase(), raw: data.toUpperCase(), fuel: decodeFuelAdvert(data) };
  }).filter(Boolean);
}

function toDegrees(value, hemisphere) {
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return null;
  const deg = Math.floor(n / 100);
  const result = deg + (n - deg * 100) / 60;
  return /[SW]/.test(hemisphere) ? -result : result;
}

function num(value) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function parseEc401Frame(frame) {
  const head = /^([LH])ATL(\d{15}),/.exec(frame);
  const footer = /ATL([LH])$/.exec(frame);
  if (!head || !footer) return null;

  const body = frame.slice(head[0].length, -4);
  const bleAt = body.indexOf('ATLTPMS');
  const main = (bleAt >= 0 ? body.slice(0, bleAt) : body).replace(/,\s*$/, '');
  const fields = main.split(',');
  const ioAt = fields.findIndex((f) => f.startsWith('#'));
  if (fields[0] !== '$GPRMC' || ioAt < 0) return null;

  const gps = fields.slice(0, ioAt);
  const io = fields[ioAt].slice(1).replace(/\s/g, '');
  if (!/^[01]{14}$/.test(io)) return null;
  const input = (n) => io[n - 1] === '1';
  const rest = fields.slice(ioAt + 1);

  const valid = gps[2] === 'A';
  const time = gps[1] || '';
  // For an invalid fix the date is the last non-empty GPS field.
  const date = gps.slice(3).find((f) => /^\d{6}$/.test(f)) || '';
  let deviceTime = null;
  if (/^\d{6}/.test(time) && date) {
    const iso = `20${date.slice(4, 6)}-${date.slice(2, 4)}-${date.slice(0, 2)}T`
      + `${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}Z`;
    if (!Number.isNaN(Date.parse(iso))) deviceTime = new Date(iso).toISOString();
  }

  const ble = parseBle(bleAt >= 0 ? body.slice(bleAt) : '');
  const level = (slot) => {
    const sensor = ble.find((s) => s.slot === slot);
    return sensor && sensor.fuel ? sensor.fuel.level : null;
  };
  const knots = valid ? num(gps[7]) : null;

  return {
    packetType: head[1] === 'H' ? 'EC401_HISTORY' : 'EC401_LOCATION',
    isLive: head[1] === 'L',
    imei: head[2],
    deviceTime,
    gpsValid: valid,
    lat: valid ? toDegrees(gps[3], gps[4]) : null,
    lng: valid ? toDegrees(gps[5], gps[6]) : null,
    speed: knots === null ? 0 : Math.round(knots * 1.852 * 10) / 10,
    direction: valid ? num(gps[8]) : null,
    ignition: input(1),
    sos: input(3),
    mainPower: input(8),
    harshAcceleration: input(9),
    harshBraking: input(10),
    armed: input(11),
    overspeed: input(12),
    relay: input(13),
    motion: input(14),
    ain: num(rest[0]),
    temperature: num(rest[1]),
    odometer: num(rest[3]),        // unit to be confirmed on a real device
    rfid: rest[4] || null,
    battery: num(rest[5]),
    gsmSignal: num(rest[7]),
    frameNumber: num(rest[12]),
    fuel: level(1),                // raw sensor units; the vehicle calibration gives litres
    fuel2: level(2),
    fuel3: level(3),
    fuel4: level(4),
    ble,
    rawString: frame,
  };
}

module.exports = { extractEc401Frames, parseEc401Frame, decodeFuelAdvert };
