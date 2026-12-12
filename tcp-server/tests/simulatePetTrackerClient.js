// ============================================================
// SIMULATION CLIENT: ZX303 PET TRACKER (Real-Pet Behavior)
//
// Usage:
//   1. Self-contained isolated test (default):
//        node tests/simulatePetTrackerClient.js
//   2. Stream realistic packets to local tcp-server on port 5014:
//        node tests/simulatePetTrackerClient.js --live --imei 356314041319174
// ============================================================

'use strict';

const net = require('net');
const assert = require('assert');
const { initPetTrackerServer } = require('../petTrackerServerHandler');
const { parsePetTrackerFrame } = require('../parser/petTrackerParser');

const args = process.argv.slice(2);
const isLive = args.includes('--live');
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const HOST = getArg('--host', '127.0.0.1');
const PORT = parseInt(getArg('--port', isLive ? '5014' : '5024'), 10);
const IMEI = getArg('--imei', '356314041319174').padStart(16, '0').slice(-16);

function toBcdByte(n) {
  return ((Math.floor(n / 10) % 10) << 4) | (n % 10);
}

function encodeLogin(imei16, swVer = 0x23) {
  const buf = Buffer.alloc(15);
  buf[0] = 0x78; buf[1] = 0x78; buf[2] = 0x0A; buf[3] = 0x01;
  Buffer.from(imei16, 'hex').copy(buf, 4);
  buf[12] = swVer;
  buf[13] = 0x0D; buf[14] = 0x0A;
  return buf;
}

function encodeGps(lat, lng, speedKmh, courseDeg, sats = 10, date = new Date()) {
  const buf = Buffer.alloc(24);
  buf[0] = 0x78; buf[1] = 0x78; buf[2] = 0x12; buf[3] = 0x10;
  buf[4] = date.getUTCFullYear() - 2000;
  buf[5] = date.getUTCMonth() + 1;
  buf[6] = date.getUTCDate();
  buf[7] = date.getUTCHours();
  buf[8] = date.getUTCMinutes();
  buf[9] = date.getUTCSeconds();
  buf[10] = (0x09 << 4) | (sats & 0x0F);

  const rawLat = Math.round(Math.abs(lat) * 1800000);
  const rawLng = Math.round(Math.abs(lng) * 1800000);
  buf.writeUInt32BE(rawLat, 11);
  buf.writeUInt32BE(rawLng, 15);
  buf[19] = Math.min(255, Math.max(0, Math.round(speedKmh)));

  const isNorth = lat >= 0 ? 1 : 0;
  const isWest = lng < 0 ? 1 : 0;
  const courseInt = Math.round(courseDeg) % 360;
  const byte0 = (0x01 << 4) | (isWest << 3) | (isNorth << 2) | ((courseInt >> 8) & 0x03);
  const byte1 = courseInt & 0xFF;
  buf[20] = byte0;
  buf[21] = byte1;
  buf[22] = 0x0D; buf[23] = 0x0A;
  return buf;
}

function encodeStatus(batteryPercent, swVer = 0x23, timezoneHr = 5, intervalMin = 1) {
  return Buffer.from([0x78, 0x78, 0x06, 0x13, batteryPercent, swVer, timezoneHr, intervalMin, 0x0D, 0x0A]);
}

function encodeWifiLbs(date = new Date()) {
  const out = [0x78, 0x78, 0x02, 0x69]; // 2 indoor Wi-Fi APs + 2 GSM towers
  out.push(
    toBcdByte(date.getUTCFullYear() - 2000),
    toBcdByte(date.getUTCMonth() + 1),
    toBcdByte(date.getUTCDate()),
    toBcdByte(date.getUTCHours()),
    toBcdByte(date.getUTCMinutes()),
    toBcdByte(date.getUTCSeconds())
  );
  // 2 Wi-Fi APs (home router & neighbor router)
  out.push(0x14, 0x75, 0x90, 0x5B, 0xD3, 0x0E, 0x25);
  out.push(0x00, 0x1E, 0x10, 0xBB, 0xF7, 0x63, 0x5D);
  // 2 LBS towers (MCC=404 -> 0x0194, MNC=45 -> 0x2D)
  out.push(0x02, 0x01, 0x94, 0x2D);
  out.push(0x28, 0x66, 0x0F, 0x21, 0x32);
  out.push(0x28, 0x66, 0x0F, 0x1F, 0x28);
  out.push(0x0D, 0x0A);
  return Buffer.from(out);
}

// Simulated Pet Journey (Collar Walk -> Run -> Indoor Wi-Fi/LBS -> Scratch/Vibration -> Charge)
const PET_STEPS = [
  { label: 'Login (0x01)', pkt: () => encodeLogin(IMEI), expectAckProto: 0x01 },
  { label: 'Time Sync (0x30)', pkt: () => Buffer.from('787801300D0A', 'hex'), expectAckProto: 0x30 },
  { label: 'Status Battery 92% (0x13)', pkt: () => encodeStatus(92), expectAckProto: 0x13 },
  { label: 'Pet sniffing yard 2 km/h (0x10)', pkt: () => encodeGps(17.4239, 78.4430, 2, 45, 11), expectAckProto: 0x10 },
  { label: 'Pet walking 5 km/h (0x10)', pkt: () => encodeGps(17.4244, 78.4436, 5, 52, 11), expectAckProto: 0x10 },
  { label: 'Pet chasing ball 14 km/h (0x10)', pkt: () => encodeGps(17.4254, 78.4448, 14, 60, 12), expectAckProto: 0x10 },
  { label: 'Pet resting/sitting 0 km/h (0x10)', pkt: () => encodeGps(17.4255, 78.4449, 0, 60, 10), expectAckProto: 0x10 },
  { label: 'Pet enters house — Indoor Wi-Fi+LBS (0x69)', pkt: () => encodeWifiLbs(), expectAckProto: 0x69 },
  { label: 'Vibration / scratching event (0x94)', pkt: () => Buffer.from('787801940D0A', 'hex'), expectAckProto: null },
  { label: 'Status Battery 78% + Heartbeat (0x13/0x08)', pkt: () => encodeStatus(78), expectAckProto: 0x13 },
  { label: 'Heartbeat Keepalive (0x08)', pkt: () => Buffer.from('787801080D0A', 'hex'), expectAckProto: 0x08 },
];

async function run() {
  let server = null;
  const captured = { locations: [], heartbeats: [], alerts: [], raw: [] };

  if (!isLive) {
    const mockPublisher = {
      publishLocation: async (loc) => captured.locations.push(loc),
      publishHeartbeat: async (imei, bat, gsm, ign, dt, hex, type) =>
        captured.heartbeats.push({ imei, bat, gsm, ign, dt, type }),
      publishAlert: async (al) => captured.alerts.push(al),
      publishRawMessage: async (raw) => captured.raw.push(raw),
    };
    server = initPetTrackerServer(PORT, {}, new Map(), mockPublisher);
    await new Promise((r) => server.once('listening', r));
  }

  const client = new net.Socket();
  let stepIdx = 0;

  const sendNext = () => {
    if (stepIdx >= PET_STEPS.length) {
      if (!isLive) {
        assert.strictEqual(captured.locations.length, 4, 'Expected 4 pet GPS packets');
        assert.strictEqual(captured.alerts.length, 1, 'Expected 1 vibration alert');
        assert.strictEqual(captured.alerts[0].alertType, 'vibration');
        assert(captured.heartbeats.length >= 3, 'Expected status + Wi-Fi/LBS + heartbeat events');
        console.log('\nPASS Simulation Summary:', {
          locations: captured.locations.length,
          speeds: captured.locations.map((l) => `${l.speed} km/h`),
          heartbeatsAndWifiLbs: captured.heartbeats.map((h) => `${h.type} (bat=${h.bat}%)`),
          alerts: captured.alerts.map((a) => a.alertType),
          rawLogged: captured.raw.length,
        });
      } else {
        console.log('\nCompleted live simulation sequence to port', PORT);
      }
      client.destroy();
      if (server) server.close();
      process.exit(0);
    }

    const step = PET_STEPS[stepIdx];
    const frame = step.pkt();
    console.log(`[SIM -> SERVER] ${step.label}: ${frame.toString('hex').toUpperCase()}`);
    client.write(frame);

    if (step.expectAckProto === null) {
      stepIdx++;
      setTimeout(sendNext, 120);
    }
  };

  client.on('data', (ackBuf) => {
    const step = PET_STEPS[stepIdx];
    const decoded = parsePetTrackerFrame(ackBuf, IMEI);
    console.log(`[SERVER -> SIM] ACK (${decoded?.packetType}): ${ackBuf.toString('hex').toUpperCase()}`);
    if (!isLive && step && step.expectAckProto !== null) {
      assert(decoded && decoded.proto === step.expectAckProto, `Expected ACK proto 0x${step.expectAckProto.toString(16)}`);
    }
    stepIdx++;
    setTimeout(sendNext, isLive ? 800 : 50);
  });

  client.on('error', (err) => {
    console.error('Simulation error:', err.message);
    if (server) server.close();
    process.exit(1);
  });

  client.connect(PORT, HOST, () => {
    console.log(`Connected ZX303 Pet Simulator (IMEI=${IMEI}) -> ${HOST}:${PORT}`);
    sendNext();
  });
}

run();
