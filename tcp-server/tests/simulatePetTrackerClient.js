// ============================================================
// SIMULATION CLIENT: GT06 V3.0.17 (Hosted as PET_TRACKER on Port 5014)
//
// Usage:
//   1. Self-contained isolated TCP simulation (default):
//        node tests/simulatePetTrackerClient.js
//   2. Stream realistic packets to local tcp-server on port 5014:
//        node tests/simulatePetTrackerClient.js --live --imei 861234567890123
// ============================================================

'use strict';

const net = require('net');
const assert = require('assert');
const { initPetTrackerServer } = require('../petTrackerServerHandler');
const { crcItu, extractPetTrackerFrames, parsePetTrackerFrame } = require('../parser/petTrackerParser');

const args = process.argv.slice(2);
const isLive = args.includes('--live');
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const HOST = getArg('--host', '127.0.0.1');
const PORT = parseInt(getArg('--port', isLive ? '5014' : '5024'), 10);
const IMEI = getArg('--imei', '861234567890123').padStart(16, '0').slice(-16);

function wrapGt06(proto, infoBuf, serial) {
  const packetLen = 1 + infoBuf.length + 2 + 2; // proto + info + serial + crc
  const body = Buffer.alloc(1 + packetLen - 2);
  body[0] = packetLen;
  body[1] = proto;
  infoBuf.copy(body, 2);
  body.writeUInt16BE(serial & 0xFFFF, 2 + infoBuf.length);

  const crc = crcItu(body);
  const frame = Buffer.alloc(2 + body.length + 2 + 2);
  frame[0] = 0x78;
  frame[1] = 0x78;
  body.copy(frame, 2);
  frame.writeUInt16BE(crc, 2 + body.length);
  frame[frame.length - 2] = 0x0D;
  frame[frame.length - 1] = 0x0A;
  return frame;
}

function encodeLogin(imei16, serial) {
  const info = Buffer.alloc(12);
  Buffer.from(imei16, 'hex').copy(info, 0);
  info.writeUInt16BE(0x0100, 8);  // Type ID
  info.writeUInt16BE(0x3200, 10); // GMT+8 / language
  return wrapGt06(0x01, info, serial);
}

function encodeLocation(lat, lng, speedKmh, courseDeg, accHigh, blindArea, sats = 10, serial = 2) {
  const d = new Date();
  const info = Buffer.alloc(29);
  info[0] = d.getUTCFullYear() - 2000;
  info[1] = d.getUTCMonth() + 1;
  info[2] = d.getUTCDate();
  info[3] = d.getUTCHours();
  info[4] = d.getUTCMinutes();
  info[5] = d.getUTCSeconds();
  info[6] = (0x0C << 4) | (sats & 0x0F);

  info.writeUInt32BE(Math.round(Math.abs(lat) * 1800000), 7);
  info.writeUInt32BE(Math.round(Math.abs(lng) * 1800000), 11);
  info[15] = Math.min(255, Math.max(0, Math.round(speedKmh)));

  const isNorth = lat >= 0 ? 1 : 0;
  const isWest = lng < 0 ? 1 : 0;
  const courseInt = Math.round(courseDeg) % 360;
  info[16] = (0x01 << 4) | (isWest << 3) | (isNorth << 2) | ((courseInt >> 8) & 0x03);
  info[17] = courseInt & 0xFF;

  // LBS: MCC=404 (India), MNC=45, LAC=0x2866, CellID=0x0F2132
  info.writeUInt16BE(404, 18);
  info[20] = 45;
  info.writeUInt16BE(0x2866, 21);
  info[23] = 0x0F; info[24] = 0x21; info[25] = 0x32;
  info[26] = accHigh ? 0x01 : 0x00;
  info[27] = 0x00; // Timing upload
  info[28] = blindArea ? 0x01 : 0x00;
  return wrapGt06(0x22, info, serial);
}

function encodeHeartbeat(batteryPct, gsmSignal, accHigh, alarmCode = 0x00, serial = 3) {
  const info = Buffer.alloc(5);
  info[0] = 0x44 | (accHigh ? 0x02 : 0x00); // GPS positioned + charging + ACC
  info[1] = batteryPct;
  info[2] = gsmSignal;
  info[3] = alarmCode;
  info[4] = 0x02; // English
  return wrapGt06(0x13, info, serial);
}

function encodeAlarm(lat, lng, speedKmh, alarmCode, batteryPct = 95, serial = 6) {
  const d = new Date();
  const info = Buffer.alloc(32);
  info[0] = d.getUTCFullYear() - 2000;
  info[1] = d.getUTCMonth() + 1;
  info[2] = d.getUTCDate();
  info[3] = d.getUTCHours();
  info[4] = d.getUTCMinutes();
  info[5] = d.getUTCSeconds();
  info[6] = 0xCA;
  info.writeUInt32BE(Math.round(Math.abs(lat) * 1800000), 7);
  info.writeUInt32BE(Math.round(Math.abs(lng) * 1800000), 11);
  info[15] = Math.min(255, Math.max(0, Math.round(speedKmh)));
  info[16] = 0x14; // GPS positioned, North, East
  info[17] = 0x5A; // Course 90 deg

  info[18] = 0x08; // LBS len
  info.writeUInt16BE(404, 19);
  info[21] = 45;
  info.writeUInt16BE(0x2866, 22);
  info[24] = 0x0F; info[25] = 0x21; info[26] = 0x32;

  info[27] = 0x46; // GPS positioned + charging + ACC high
  info[28] = batteryPct;
  info[29] = 0x04; // Strong GSM
  info[30] = alarmCode;
  info[31] = 0x12; // English + Light sensor detected (Bit4)
  return wrapGt06(0x26, info, serial);
}

function encodeCmdResponse(text, serial = 9, serverFlag = 1) {
  const txtBuf = Buffer.from(text, 'ascii');
  const info = Buffer.alloc(7 + txtBuf.length);
  info[0] = 4 + txtBuf.length;
  info.writeUInt32BE(serverFlag >>> 0, 1); // Server mark bit
  txtBuf.copy(info, 5);
  info.writeUInt16BE(0x0002, 5 + txtBuf.length);
  return wrapGt06(0x15, info, serial);
}

const SIM_STEPS = [
  { label: 'Login (0x01)', pkt: () => encodeLogin(IMEI, 1), expectAckProto: 0x01, expectSerial: 1 },
  { label: 'Heartbeat 95% (0x13)', pkt: () => encodeHeartbeat(95, 4, true, 0x00, 2), expectAckProto: 0x13, expectSerial: 2 },
  { label: 'Location Live 38 km/h (0x22)', pkt: () => encodeLocation(17.4239, 78.4430, 38, 90, true, false, 11, 3), expectAckProto: null },
  { label: 'Location Live 54 km/h (0x22)', pkt: () => encodeLocation(17.4285, 78.4492, 54, 95, true, false, 12, 4), expectAckProto: null },
  { label: 'Location Blind-Area Stored (0x22)', pkt: () => encodeLocation(17.4210, 78.4400, 22, 80, true, true, 9, 5), expectAckProto: null },
  { label: 'Alarm: Power Off 0x02 (0x26)', pkt: () => encodeAlarm(17.4285, 78.4492, 0, 0x02, 90, 6), expectAckProto: 0x26, expectSerial: 6 },
  { label: 'Alarm: Illegal Removal 0x0C (0x26)', pkt: () => encodeAlarm(17.4285, 78.4492, 0, 0x0C, 89, 7), expectAckProto: 0x26, expectSerial: 7 },
  { label: 'Alarm: Collision 0x0D (0x26)', pkt: () => encodeAlarm(17.4285, 78.4492, 12, 0x0D, 88, 8), expectAckProto: 0x26, expectSerial: 8 },
  { label: 'Command Response (0x15)', pkt: () => encodeCmdResponse('RELAY,1 OK', 9), expectAckProto: null },
  { label: 'Heartbeat 88% (0x13)', pkt: () => encodeHeartbeat(88, 3, false, 0x00, 10), expectAckProto: 0x13, expectSerial: 10 },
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
    if (stepIdx >= SIM_STEPS.length) {
      if (!isLive) {
        assert.strictEqual(captured.locations.length, 6, 'Expected 3x 0x22 + 3x GPS-positioned 0x26');
        assert.strictEqual(captured.heartbeats.length, 2, 'Expected 2 heartbeats');
        assert.strictEqual(captured.alerts.length, 3, 'Expected 3 alerts (power_cut, tamper, accident)');
        assert.deepStrictEqual(
          captured.alerts.map((a) => a.alertType),
          ['power_cut', 'tamper', 'accident']
        );
        assert.strictEqual(captured.raw.length, SIM_STEPS.length, 'All 10 packets must be logged to raw');
        console.log('\nPASS GT06 V3.0.17 Simulation Summary:', {
          locations: captured.locations.map((l) => `${l.packetType}:${l.speed}km/h(live=${l.isLive ?? true})`),
          heartbeats: captured.heartbeats.map((h) => `${h.type}(bat=${h.bat}%,gsm=${h.gsm})`),
          alerts: captured.alerts.map((a) => `${a.alertType}:${a.alertText}`),
          rawLogged: captured.raw.length,
        });

        // Verify downlink 0x80 voice command + 0x15 ServerMark correlation
        const formattedImei = IMEI.startsWith('0') ? IMEI.slice(1) : IMEI;
        const voiceAckPromise = server.triggerVoiceTransmission(formattedImei, 'MONITOR', '', { timeoutMs: 3000 });
        client.once('data', (cmdBuf) => {
          const ext = extractPetTrackerFrames(cmdBuf);
          assert.strictEqual(ext.frames.length, 1, 'Server 0x80 command must be valid GT06 frame');
          assert.strictEqual(ext.frames[0][3], 0x80, 'Expected protocol 0x80');
          const serverFlag = ext.frames[0].readUInt32BE(5);
          const cmdAscii = ext.frames[0].subarray(9, ext.frames[0].length - 8).toString('ascii');
          assert.strictEqual(cmdAscii, 'MONITOR#');
          client.write(encodeCmdResponse('MONITOR OK', 11, serverFlag));
        });
        voiceAckPromise.then((res) => {
          assert.strictEqual(res.responseText, 'MONITOR OK');
          console.log('PASS Voice 0x80 MONITOR# -> 0x15 ServerMark correlation:', res);
          client.destroy();
          if (server) server.close();
          process.exit(0);
        }).catch((err) => {
          console.error('Voice command test failed:', err.message);
          client.destroy();
          if (server) server.close();
          process.exit(1);
        });
        return;
      } else {
        console.log('\nCompleted live simulation sequence to port', PORT);
      }
      client.destroy();
      if (server) server.close();
      process.exit(0);
    }

    const step = SIM_STEPS[stepIdx];
    const frame = step.pkt();
    console.log(`[SIM -> SERVER] ${step.label}: ${frame.toString('hex').toUpperCase()}`);
    client.write(frame);

    if (step.expectAckProto === null) {
      stepIdx++;
      setTimeout(sendNext, 80);
    }
  };

  client.on('data', (ackBuf) => {
    const step = SIM_STEPS[stepIdx];
    console.log(`[SERVER -> SIM] ACK: ${ackBuf.toString('hex').toUpperCase()}`);
    if (!isLive && step && step.expectAckProto !== null) {
      assert.strictEqual(ackBuf.length, 10, 'GT06 ACK must be 10 bytes');
      assert.strictEqual(ackBuf[0], 0x78);
      assert.strictEqual(ackBuf[1], 0x78);
      assert.strictEqual(ackBuf[2], 0x05);
      assert.strictEqual(ackBuf[3], step.expectAckProto);
      assert.strictEqual(ackBuf.readUInt16BE(4), step.expectSerial);
      assert.strictEqual(ackBuf.readUInt16BE(6), crcItu(ackBuf.subarray(2, 6)));
      assert.strictEqual(ackBuf[8], 0x0D);
      assert.strictEqual(ackBuf[9], 0x0A);
    }
    stepIdx++;
    setTimeout(sendNext, isLive ? 500 : 40);
  });

  client.on('error', (err) => {
    console.error('Simulation error:', err.message);
    if (server) server.close();
    process.exit(1);
  });

  client.connect(PORT, HOST, () => {
    console.log(`Connected GT06 V3.0.17 Simulator (IMEI=${IMEI}) -> ${HOST}:${PORT}`);
    sendNext();
  });
}

run();
