// ============================================================
// UNIT TESTS FOR ZX303 PET TRACKER PROTOCOL PARSER
// Verified against sample hex & annex logs in pet_tracker_protocol_zx303.md
// ============================================================

'use strict';

const assert = require('assert');
const {
  extractPetTrackerFrames,
  parsePetTrackerFrame,
  buildLoginAck,
  buildHeartbeatAck,
  buildStatusAck,
  buildTimeEchoAck,
  buildTimeSyncAck,
  buildIntervalSyncAck,
} = require('../parser/petTrackerParser');

console.log('Starting ZX303 Pet Tracker Parser Unit Tests...\n');

// ── Test 1: Login Packet (0x01) — Spec Example & Annex Variant ───────
{
  const loginSpecBuf = Buffer.from('78780A010123456789012345010D0A', 'hex');
  const parsed = parsePetTrackerFrame(loginSpecBuf);
  assert(parsed !== null, 'Spec login packet must parse');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_LOGIN');
  assert.strictEqual(parsed.imei, '123456789012345');
  assert.strictEqual(parsed.softwareVersion, 1);

  const loginAnnexBuf = Buffer.from('78780D010356314041319174280D0A', 'hex');
  const extracted = extractPetTrackerFrames(loginAnnexBuf);
  assert.strictEqual(extracted.frames.length, 1, 'Annex login length quirk must extract cleanly');
  const parsedAnnex = parsePetTrackerFrame(extracted.frames[0]);
  assert.strictEqual(parsedAnnex.imei, '356314041319174');
  assert.strictEqual(parsedAnnex.softwareVersion, 0x28);

  assert.strictEqual(buildLoginAck(true).toString('hex').toUpperCase(), '787801010D0A');
  assert.strictEqual(buildLoginAck(false).toString('hex').toUpperCase(), '787801440D0A');
  console.log('PASS Test 1: Login (0x01) & ACK builders');
}

// ── Test 2: Heartbeat Packet (0x08) ──────────────────────────────────
{
  const hbBuf = Buffer.from('787801080D0A', 'hex');
  const parsed = parsePetTrackerFrame(hbBuf, '356314041319174');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_HEARTBEAT');
  assert.strictEqual(parsed.imei, '356314041319174');
  assert.strictEqual(parsed.isHeartbeat, true);
  assert.strictEqual(buildHeartbeatAck().toString('hex').toUpperCase(), '787801080D0A');
  console.log('PASS Test 2: Heartbeat (0x08)');
}

// ── Test 3: GPS Positioning Packet (0x10) — Exact Spec Coordinates ───
{
  const gpsHex = '787812100A03170F32179C026B3F3E0C22AD651F34600D0A';
  const gpsBuf = Buffer.from(gpsHex, 'hex');
  const extracted = extractPetTrackerFrames(gpsBuf);
  assert.strictEqual(extracted.frames.length, 1);
  assert.strictEqual(extracted.remainder.length, 0);

  const parsed = parsePetTrackerFrame(extracted.frames[0], '356314041319174');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_GPS');
  assert.strictEqual(parsed.deviceTime, '2010-03-23T15:50:23.000Z');
  assert.strictEqual(parsed.gpsDataLen, 9);
  assert.strictEqual(parsed.satellites, 12);
  assert.strictEqual(parsed.speed, 31);
  assert.strictEqual(parsed.direction, 96);
  assert.strictEqual(parsed.gpsPositioned, true);
  assert.strictEqual(parsed.gpsValid, 'A');
  assert(Math.abs(parsed.lat - 22.546097) < 0.00001, `Expected lat ~22.546097, got ${parsed.lat}`);
  assert(Math.abs(parsed.lng - 113.110669) < 0.00001, `Expected lng ~113.110669, got ${parsed.lng}`);

  const ack = buildTimeEchoAck(0x10, parsed.rawTimeBytes);
  assert.strictEqual(ack.toString('hex').toUpperCase(), '787800100A03170F32170D0A');
  console.log('PASS Test 3: GPS Positioning (0x10) & time-echo ACK');
}

// ── Test 4: Status Packet (0x13) — 4B Spec & 7B Annex Formats ────────
{
  const statusSpec = parsePetTrackerFrame(Buffer.from('78780613552308030D0A', 'hex'), '356314041319174');
  assert.strictEqual(statusSpec.packetType, 'PET_TRACKER_STATUS');
  assert.strictEqual(statusSpec.battery, 85);
  assert.strictEqual(statusSpec.softwareVersion, 35);
  assert.strictEqual(statusSpec.timezone, 8);
  assert.strictEqual(statusSpec.uploadIntervalMin, 3);

  const statusAnnex = parsePetTrackerFrame(Buffer.from('7878081300425228087F010D0A', 'hex'), '356314041319174');
  assert.strictEqual(statusAnnex.battery, 66);
  assert.strictEqual(buildStatusAck().toString('hex').toUpperCase(), '787801130D0A');
  console.log('PASS Test 4: Status Package (0x13) both 4B & 7B formats');
}

// ── Test 5: Wi-Fi + LBS (0x69) & Offline LBS (0x17) ──────────────────
{
  const wifiLbsHex =
    '78780369160413031849' +
    '1475905BD30E25' +
    '001E10BBF7635D' +
    '14759006E62656' +
    '0501CC00' +
    '28660F2132' +
    '28660F1F28' +
    '28660EA81E' +
    '2866107314' +
    '28660F2014' +
    '0D0A';

  const parsed = parsePetTrackerFrame(Buffer.from(wifiLbsHex, 'hex'), '356314041319174');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_WIFI_LBS');
  assert.strictEqual(parsed.wifiCount, 3);
  assert.strictEqual(parsed.wifiAccessPoints.length, 3);
  assert.strictEqual(parsed.wifiAccessPoints[0].macAddress, '14:75:90:5B:D3:0E');
  assert.strictEqual(parsed.wifiAccessPoints[0].rawRssi, 0x25);
  assert.strictEqual(parsed.lbsCount, 5);
  assert.strictEqual(parsed.mcc, 460);
  assert.strictEqual(parsed.mnc, 0);
  assert.strictEqual(parsed.cellTowers.length, 5);
  assert.strictEqual(parsed.cellTowers[0].lac, 10342);
  assert.strictEqual(parsed.cellTowers[0].cellId, 3873);
  assert.strictEqual(parsed.cellTowers[0].signalStrength, 50);
  assert.strictEqual(buildTimeEchoAck(0x69, parsed.rawTimeBytes).toString('hex').toUpperCase(), '787800691604130318490D0A');

  const offlineHex = '787800171706221230310701CC0011AEAAD43211AEAAD43211AEAAD43211AEAAD43211AEAAD43211AEAAD43211AEAAD4320D0A';
  const parsedOff = parsePetTrackerFrame(Buffer.from(offlineHex, 'hex'), '356314041319174');
  assert.strictEqual(parsedOff.packetType, 'PET_TRACKER_OFFLINE_WIFI_LBS');
  assert.strictEqual(parsedOff.isOffline, true);
  assert.strictEqual(parsedOff.wifiCount, 0);
  assert.strictEqual(parsedOff.lbsCount, 7);
  console.log('PASS Test 5: Wi-Fi+LBS (0x69) & Offline Wi-Fi+LBS (0x17)');
}

// ── Test 6: Alarms, Charging, Time Sync, Hibernate & Stream Fragmentation
{
  const timeReply = buildTimeSyncAck(new Date('2016-07-05T05:55:24.000Z'));
  assert.strictEqual(timeReply.toString('hex').toUpperCase(), '7878073007E007050537180D0A');

  const sos = parsePetTrackerFrame(Buffer.from('787801990D0A', 'hex'), '356314041319174');
  assert.strictEqual(sos.alertType, 'sos');

  const vib = parsePetTrackerFrame(Buffer.from('787801940D0A', 'hex'), '356314041319174');
  assert.strictEqual(vib.alertType, 'vibration');

  const offAlarm = parsePetTrackerFrame(Buffer.from('78780256000D0A', 'hex'), '356314041319174');
  assert.strictEqual(offAlarm.alertType, 'pet_collar_off');

  const chgDone = parsePetTrackerFrame(Buffer.from('787801810D0A', 'hex'), '356314041319174');
  assert.strictEqual(chgDone.battery, 100);

  const intSync = parsePetTrackerFrame(Buffer.from('7878039800500D0A', 'hex'), '356314041319174');
  assert.strictEqual(buildIntervalSyncAck(intSync.rawIntervalBytes).toString('hex').toUpperCase(), '7878039800500D0A');

  // Fragmented & concatenated TCP stream test
  const stream = Buffer.concat([
    Buffer.from('78780A010123456789012345010D0A', 'hex'),
    Buffer.from('787800691611301615390701CC00607827FA50607827FC506078C0D550607889EF5A607827FB64607889F16460789CE3640D0A', 'hex'),
    Buffer.from('787801990D0A', 'hex'),
  ]);
  const splitPoint = 29;
  const part1 = extractPetTrackerFrames(stream.slice(0, splitPoint));
  assert.strictEqual(part1.frames.length, 1);
  assert(part1.remainder.length > 0);
  const part2 = extractPetTrackerFrames(Buffer.concat([part1.remainder, stream.slice(splitPoint)]));
  assert.strictEqual(part2.frames.length, 2);
  assert.strictEqual(part2.remainder.length, 0);
  console.log('PASS Test 6: Alarms, Time Sync ACK, & TCP Stream Fragmentation');
}

console.log('\nALL ZX303 PET TRACKER PARSER TESTS PASSED!');
