// ============================================================
// UNIT TESTS FOR GT06 V3.0.17 PARSER (Hosted as PET_TRACKER on Port 5014)
// Verified against hex examples in GT06 V3.0.17 Specification
// ============================================================

'use strict';

const assert = require('assert');
const {
  extractPetTrackerFrames,
  parsePetTrackerFrame,
  buildLoginAck,
  buildHeartbeatAck,
  buildAlarmAck,
  buildCommand,
  buildVoiceCommand,
  crcItu,
} = require('../parser/petTrackerParser');

console.log('Starting GT06 V3.0.17 (PET_TRACKER) Parser Unit Tests...\n');

// ── Test 1: Login Packet (0x01) — Appendix B Example ─────────────────
{
  const loginBuf = Buffer.from('78781101000001312233445501003200000021AD0D0A', 'hex');
  const extracted = extractPetTrackerFrames(loginBuf);
  assert.strictEqual(extracted.frames.length, 1, 'Login packet must extract cleanly');
  assert.strictEqual(extracted.remainder.length, 0);

  const parsed = parsePetTrackerFrame(extracted.frames[0]);
  assert(parsed !== null, 'Login packet must parse');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_LOGIN');
  assert.strictEqual(parsed.imei, '000013122334455');
  assert.strictEqual(parsed.typeCode, 0x0100);
  assert.strictEqual(parsed.timezoneHours, 8);
  assert.strictEqual(parsed.serialNumber, 0x0000);

  // Spec §5.1.2 / Appendix B ACK: 78 78 05 01 00 01 D9 DC 0D 0A
  assert.strictEqual(buildLoginAck(1).toString('hex').toUpperCase(), '787805010001D9DC0D0A');
  console.log('PASS Test 1: Login (0x01) & ACK builder');
}

// ── Test 2: Location Packet (0x22) — Appendix B Example ──────────────
{
  const locHex = '7878222211021B06010DC5026DDEC00C3BFEE625140001CC00262C000EBA00000000062B7D0D0A';
  const locBuf = Buffer.from(locHex, 'hex');
  const extracted = extractPetTrackerFrames(locBuf);
  assert.strictEqual(extracted.frames.length, 1, 'Location packet must extract cleanly');

  const parsed = parsePetTrackerFrame(extracted.frames[0], '123456789012345');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_GPS');
  assert.strictEqual(parsed.imei, '123456789012345');
  assert.strictEqual(parsed.deviceTime, '2017-02-27T06:01:13.000Z');
  assert.strictEqual(parsed.gpsDataLen, 12);
  assert.strictEqual(parsed.satellites, 5);
  assert.strictEqual(parsed.speed, 0x25);
  assert.strictEqual(parsed.gpsPositioned, true);
  assert.strictEqual(parsed.gpsValid, 'A');
  assert.strictEqual(parsed.ignition, false);
  assert.strictEqual(parsed.isLive, true);
  assert.strictEqual(parsed.lbs.mcc, 460);
  assert.strictEqual(parsed.lbs.mnc, 0);
  assert(Math.abs(parsed.lat - 22.6416) < 0.0001, `Expected lat ~22.6416, got ${parsed.lat}`);
  assert(Math.abs(parsed.lng - 114.032483) < 0.0001, `Expected lng ~114.032483, got ${parsed.lng}`);
  console.log('PASS Test 2: Location (0x22) GPS + LBS + ACC');
}

// ── Test 3: Heartbeat Packet (0x13) — §5.4.3 Example ─────────────────
{
  const hbBuf = Buffer.from('78780A13040603000200041DA30D0A', 'hex');
  const extracted = extractPetTrackerFrames(hbBuf);
  assert.strictEqual(extracted.frames.length, 1, 'Heartbeat packet must extract cleanly');

  const parsed = parsePetTrackerFrame(extracted.frames[0], '123456789012345');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_HEARTBEAT');
  assert.strictEqual(parsed.isHeartbeat, true);
  assert.strictEqual(parsed.battery, 6);
  assert.strictEqual(parsed.gsmSignal, 3);
  assert.strictEqual(parsed.charging, true);
  assert.strictEqual(parsed.serialNumber, 4);

  // Spec §5.4.3 ACK: 78 78 05 13 00 11 F9 70 0D 0A
  assert.strictEqual(buildHeartbeatAck(0x0011).toString('hex').toUpperCase(), '787805130011F9700D0A');
  console.log('PASS Test 3: Heartbeat (0x13) & ACK builder');
}

// ── Test 4: Alarm Packet (0x26) — Appendix B Power Off & Overspeed ───
{
  const powerOffHex = '78782526110204061139C5026DDEC00C3BFEE62314490801CC00262C000EBA5400030202006BFBEE0D0A';
  const ext1 = extractPetTrackerFrames(Buffer.from(powerOffHex, 'hex'));
  assert.strictEqual(ext1.frames.length, 1);
  const p1 = parsePetTrackerFrame(ext1.frames[0], '123456789012345');
  assert.strictEqual(p1.packetType, 'PET_TRACKER_ALARM');
  assert.strictEqual(p1.alertType, 'power_cut');
  assert.strictEqual(p1.alarmCode, 0x02);
  assert.strictEqual(p1.gpsPositioned, true);
  assert.strictEqual(p1.charging, true);

  const overspeedHex = '78782526110204061101C5026DDEC00C3BFEE65B14490801CC00262C000EBA740604060200670B360D0A';
  const ext2 = extractPetTrackerFrames(Buffer.from(overspeedHex, 'hex'));
  assert.strictEqual(ext2.frames.length, 1);
  const p2 = parsePetTrackerFrame(ext2.frames[0], '123456789012345');
  assert.strictEqual(p2.alertType, 'overspeed');
  assert.strictEqual(p2.alarmCode, 0x06);

  assert.strictEqual(buildAlarmAck(1).toString('hex').toUpperCase(), '78780526000156E20D0A');
  console.log('PASS Test 4: Alarm (0x26) Power Off & Overspeed + ACK builder');
}

// ── Test 5: Server Command (0x80) & Terminal Response (0x15) ─────────
{
  // Spec §6.2.10: RESET# with serverFlag=1, lang=0x0002, serial=0x0034 -> 78 78 12 80 0A 00 00 00 01 52 45 53 45 54 23 00 02 00 34 73 2E 0D 0A
  const cmdBuf = buildCommand('RESET#', 0x0034, 1, 0x0002);
  assert.strictEqual(cmdBuf.toString('hex').toUpperCase(), '787812800A0000000152455345542300020034732E0D0A');

  const respHex = '787832152A00000001546865207465726D696E616C2077696C6C2072657374617274206166746572203230736563210002000A1BF00D0A';
  const ext = extractPetTrackerFrames(Buffer.from(respHex, 'hex'));
  assert.strictEqual(ext.frames.length, 1);
  const parsed = parsePetTrackerFrame(ext.frames[0], '123456789012345');
  assert.strictEqual(parsed.packetType, 'PET_TRACKER_CMD_RESPONSE');
  assert.strictEqual(parsed.serverFlag, 1);
  assert.strictEqual(parsed.responseText, 'The terminal will restart after 20sec!');
  console.log('PASS Test 5: Server Command (0x80) & Response (0x15)');
}

// ── Test 6: Partial TCP Stream + Bad CRC Rejection ───────────────────
{
  const validHex = '78780A13040603000200041DA30D0A';
  const badCrcHex = '78780A1304060300020004FFFF0D0A';
  const combined = Buffer.from(badCrcHex + validHex.slice(0, 10), 'hex');

  const ext1 = extractPetTrackerFrames(combined);
  assert.strictEqual(ext1.frames.length, 0, 'Bad CRC frame must be discarded');
  assert.strictEqual(ext1.remainder.length, 5, 'Partial trailing frame must be kept');

  const ext2 = extractPetTrackerFrames(Buffer.concat([ext1.remainder, Buffer.from(validHex.slice(10), 'hex')]));
  assert.strictEqual(ext2.frames.length, 1, 'Reassembled valid frame must parse');
  assert.strictEqual(crcItu(Buffer.from('05010001', 'hex')), 0xD9DC);
  console.log('PASS Test 6: Partial TCP reassembly & CRC rejection');
}

// ── Test 7: Voice Transmission Commands (0x80) ───────────────────────
{
  const sosCmd = buildVoiceCommand('SOS_AUTH', '+919876543210');
  const monCmd = buildVoiceCommand('MONITOR');
  const cbCmd = buildVoiceCommand('CALLBACK', '+919876543210');

  assert.strictEqual(sosCmd, 'SOS,A,+919876543210#');
  assert.strictEqual(monCmd, 'MONITOR#');
  assert.strictEqual(cbCmd, 'CALLBACK,+919876543210#');

  const monFrame = buildCommand(monCmd, 0x0005, 1, 0x0002);
  assert.strictEqual(monFrame.toString('hex').toUpperCase(), '787814800C000000014D4F4E49544F52230002000538330D0A');
  assert.strictEqual(extractPetTrackerFrames(monFrame).frames.length, 1, 'MONITOR# 0x80 frame must pass CRC-ITU');

  const sosFrame = buildCommand(sosCmd, 0x0006, 0x12345678, 0x0002);
  assert.strictEqual(extractPetTrackerFrames(sosFrame).frames.length, 1, 'SOS,A frame must pass CRC-ITU');
  assert.strictEqual(sosFrame.readUInt32BE(5), 0x12345678);

  const cbFrame = buildCommand(cbCmd, 0x0007, 0x00000002, 0x0002);
  assert.strictEqual(extractPetTrackerFrames(cbFrame).frames.length, 1, 'CALLBACK frame must pass CRC-ITU');
  console.log('PASS Test 7: Voice Transmission Commands (0x80)');
}

console.log('\nALL GT06 V3.0.17 (PET_TRACKER) TESTS PASSED!');
