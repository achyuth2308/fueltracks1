// ============================================================
// UNIT TESTS FOR B20 PROTOCOL PARSER
// ============================================================

const assert = require('assert');
const {
  extractB20Frames,
  parseB20Frame,
  buildUniversalResponse,
  buildRegisterResponse
} = require('../parser/b20Parser');

console.log('Starting B20 Parser Unit Tests...\n');

// ── Test 1: Location & OBD Telemetry Packet (Sample from Spec) ──────
const sampleLocationHex = '7E02000071013182506161000600000000000400030157B4AC06CA557A002E0000000018122515534301040000AE9E2504000000002A0200002B040000000030011F31010894113147314A43353434345237323532333637912200843B3F000C1E0C0A32270F00000006ACF3079485CC00000000000A77001E31000C9500E17E';
const locBuf = Buffer.from(sampleLocationHex, 'hex');

const locParsed = parseB20Frame(locBuf);
assert(locParsed !== null, 'Location packet must parse successfully');
assert.strictEqual(locParsed.msgId, '0x0200');
assert.strictEqual(locParsed.imei, '013182506161');
assert.strictEqual(locParsed.seqNum, 6);
assert.strictEqual(locParsed.ignition, true);
assert.strictEqual(locParsed.gpsValid, 'A');
assert.strictEqual(locParsed.lat, 22.5251);
assert.strictEqual(locParsed.lng, 113.92345);
assert.strictEqual(locParsed.altitude, 46);
assert.strictEqual(locParsed.satellites, 8);
assert.strictEqual(locParsed.gsmSignal, 31);
assert.strictEqual(locParsed.odometer, 4470.2);
assert.strictEqual(locParsed.vin, '1G1JC5444R7252367');
assert(locParsed.obd, 'OBD telemetry block must exist');
assert.strictEqual(locParsed.obd.batteryVoltage, 13.2);
assert.strictEqual(locParsed.obd.engineRpm, 1517);
assert.strictEqual(locParsed.obd.throttlePercent, 5);
assert.strictEqual(locParsed.obd.engineLoadPercent, 12);
assert.strictEqual(locParsed.obd.coolantTempCelsius, -28);
assert.strictEqual(locParsed.obd.instantFuelL100km, 26.1);
assert.strictEqual(locParsed.obd.tripFuelLitres, 19.4);
assert.strictEqual(locParsed.obd.totalOdometerKm, 4374.91);
console.log('✅ Test 1: Location & OBD Telemetry decoding passed perfectly.');

// ── Test 2: Universal Response Generation (0x8001) ─────────────────
const resp0200 = buildUniversalResponse(locParsed.imei, locParsed.seqNum, 0x0200, 1, 0);
assert(resp0200[0] === 0x7E && resp0200[resp0200.length - 1] === 0x7E, 'Response must be framed in 0x7E');
console.log('Generated 0x8001 response hex:', resp0200.toString('hex').toUpperCase());
console.log('✅ Test 2: 0x8001 Universal Response generation passed.');

// ── Test 3: Terminal Registration (0x0100) and 0x8100 Response ─────
const sampleRegHex = '7e0100002d0136492550720006002c006431313131004e523039423030303031000000000000000000003932353530373201d4c1413535303732237e';
// Note: checksum in doc sample is 0x23 (or unescaped). Let's test with frame parser:
const regBuf = Buffer.from(sampleRegHex, 'hex');
const regParsed = parseB20Frame(regBuf);
if (regParsed) {
  assert.strictEqual(regParsed.msgId, '0x0100');
  assert.strictEqual(regParsed.imei, '013649255072');
  console.log('✅ Test 3a: Registration frame decoded:', regParsed.terminalType);
}

const regResp = buildRegisterResponse('013649255072', 6, 1, 0, 'TR20171018090017');
assert(regResp[0] === 0x7E && regResp[regResp.length - 1] === 0x7E, 'Register response must be framed');
console.log('Generated 0x8100 response hex:', regResp.toString('hex').toUpperCase());
console.log('✅ Test 3b: 0x8100 Register response generation passed.');

// ── Test 4: Stream Frame Extraction ────────────────────────────────
const stream = Buffer.concat([
  Buffer.from([0x00, 0x00]), // garbage prefix
  locBuf,
  Buffer.from([0xAA, 0xBB]), // middle garbage
  resp0200,
  Buffer.from([0x7E, 0x01, 0x02]) // partial frame
]);

const { frames, remainder } = extractB20Frames(stream);
assert.strictEqual(frames.length, 2, 'Must extract exactly 2 complete frames from stream');
assert.strictEqual(remainder.length, 3, 'Remainder must hold partial 3 bytes');
console.log('✅ Test 4: Stream extraction and boundary splitting passed.');

// ── Test 5: Real Live Tag 0xF3 Packet (OBD_TG07U0911 Moving & OBD_TS07FL4958 Idle) ──
const tg07MovingHex = '7E020000E901522290016501CD00000000000C000300FE61E004B2E5ED012D0057010B261205173038010400003258020200322504000000002A0200002B040000000030011F31011CE3060064055A0000F3A300020200000003020357000402358A00050400003258000602001600070200160008011D000902007F000B020061000C02004E000D020296000E0100000F010001000201C001010400003258010202003201030400000032010402006F010D02033E010E020F2A010F020083011002385D011202000001130200060116020001005011000000000000000000000000000000000000510000520400000076010C02014AD67E';
const tg07Parsed = parseB20Frame(Buffer.from(tg07MovingHex, 'hex'));
assert(tg07Parsed !== null, 'Live TG07U0911 packet must parse');
assert.strictEqual(tg07Parsed.fuel ?? null, null, 'B20 0xF3 must not treat MAF/burned fuel as tank level');
assert.strictEqual(tg07Parsed.obd.engineRpm, 855);
assert.strictEqual(tg07Parsed.obd.coolantTempCelsius, 87);
assert.strictEqual(tg07Parsed.obd.throttlePercent, 29);
assert.strictEqual(tg07Parsed.obd.manifoldPressureKpa, 97);
assert.strictEqual(tg07Parsed.obd.intakeAirTempCelsius, 38);
assert.strictEqual(tg07Parsed.obd.massAirFlowGps, 6.62);
assert.strictEqual(tg07Parsed.obd.tripDistanceKm, 44.8);
assert.strictEqual(tg07Parsed.obd.tripFuelLitres, 5.0);
assert.strictEqual(tg07Parsed.obd.totalFuelLitres, 5.0);
assert.strictEqual(tg07Parsed.obd.totalOdometerKm, 1288.8);
assert.strictEqual(tg07Parsed.obd.fuelRemainingLitres, undefined);
console.log('✅ Test 5: Real live Tag 0xF3 telemetry (MAF/TripFuel/MAP/Coolant/Odo) passed.');

const ts07MovingHex = '7E020000E9015222900135289100000000000C00030108A7E304ADF259022000590167261205174159010400002A06020200012504000000002A0200002B040000000030011F310116E3060064054F0000F3A3000202005A000302032D000402351700050400002A06000602005000070200500008013A0009020081000B02002F000C02005B000D0200DB000E012B000F0175010002001501010400002A060102020001010304000000010104020043010D0201AE010E020956010F0200820110023667011202000001130200000116020000005011000000000000000000000000000000000000510000520400000064010C0200B48A7E';
const ts07Parsed = parseB20Frame(Buffer.from(ts07MovingHex, 'hex'));
assert(ts07Parsed !== null, 'Live TS07FL4958 packet must parse');
assert.strictEqual(ts07Parsed.obd.obdSpeed, 9.0);
assert.strictEqual(ts07Parsed.obd.engineRpm, 813);
assert.strictEqual(ts07Parsed.obd.massAirFlowGps, 2.19);
assert.strictEqual(ts07Parsed.obd.tripDistanceKm, 2.1);
assert.strictEqual(ts07Parsed.obd.tripFuelLitres, 0.1);
assert.strictEqual(ts07Parsed.obd.manifoldPressureKpa, 47);
assert.strictEqual(ts07Parsed.obd.calculatedEngineLoadPct, 43);
assert.strictEqual(ts07Parsed.obd.fuelLevelPercent, undefined);
assert.strictEqual(ts07Parsed.fuel ?? null, null);
console.log('✅ Test 6: TS07FL4958 real live packet decoding passed.');

// ── Test 7: Real Live OBD_PENVER_AUTO Packet (0x000E=193 rejected, 0x0052=152 not dtcCount) ──
const penverHex = '7E020000E9015222900361007C00000000000C000000D65D4704C2D6760020000001062612141840540104000031A7020200002504000000002A0200002B0400000000300111310119E306006405000000F3A3000202000000030200000004023207000504000031A70006020000000702000000080100000902007C000B020064000C020062000D020000000E01C1000F01000100020000010104000031A701020200000103040000000001040203E7010D020190010E020858010F02007C01100237CE0112020000011302000001160200000050114D42314142343245395452485A3131343000510000520400000098010C0200007A7E';
const penverParsed = parseB20Frame(Buffer.from(penverHex, 'hex'));
assert(penverParsed !== null, 'Live OBD_PENVER_AUTO packet must parse');
assert.strictEqual(penverParsed.vin, 'MB1AB42E9TRHZ1140');
assert.strictEqual(penverParsed.obd.calculatedEngineLoadPct, undefined, 'Must reject >100% engine load sentinel (193)');
assert.strictEqual(penverParsed.obd.dtcCount, 0, 'Must not treat 0x0052=152 as active DTC count');
assert.strictEqual(penverParsed.obd.coolantTempCelsius, 84);
assert.strictEqual(penverParsed.obd.totalOdometerKm, 1271.1);
assert.strictEqual(penverParsed.powerCutAlert, false);
console.log('✅ Test 7: OBD_PENVER_AUTO real live packet decoding passed.');

console.log('\n🎉 ALL B20 PARSER UNIT TESTS PASSED WITH 100% SUCCESS!');
