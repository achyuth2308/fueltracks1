'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { extractEc401Frames, parseEc401Frame, decodeFuelAdvert } = require('../parser/ec401Parser');

// Examples rebuilt from the vendor documents (not yet captured from a device).
const ITALON = '0201060E770001E405615703100EFC023F1C0A09613231303830303031' + '0000';
const ESCORT = '02010609FF160F015703241C000A0961323130383030303106' + '7701E4056100';
const BASE = 'LATL356895037533745,$GPRMC,111719,A,2838.0045,N,07713.3707,E,10.0,90,101226,,,*26,'
  + '#100 00101001001,12.45,24.5,0,12345.67,,4.2,,21,404,10,1a2b,3c4d,1245';

test('Italon fuel advertisement', () => {
  assert.deepStrictEqual(decodeFuelAdvert(ITALON),
    { format: 'ITALON', level: 855, voltage: 3.6, temperature: 28 });
});

test('Escort fuel advertisement', () => {
  assert.deepStrictEqual(decodeFuelAdvert(ESCORT),
    { format: 'ESCORT', level: 855, voltage: 3.6, temperature: 28 });
});

test('empty and foreign sensors give no level', () => {
  assert.strictEqual(decodeFuelAdvert('0'.repeat(62)), null);
  assert.strictEqual(decodeFuelAdvert('0201040302E0FF17FFCD2120891EC4EA6DE6771C12EA50F399A405045D58F2'), null);
});

test('location without BLE', () => {
  const p = parseEc401Frame(`${BASE}ATLL`);
  assert.strictEqual(p.imei, '356895037533745');
  assert.strictEqual(p.deviceTime, '2026-12-10T11:17:19.000Z');
  assert.ok(Math.abs(p.lat - 28.633408) < 1e-5);
  assert.ok(Math.abs(p.lng - 77.222845) < 1e-5);
  assert.strictEqual(p.speed, 18.5);
  assert.strictEqual(p.ignition, true);
  assert.strictEqual(p.mainPower, true);
  assert.strictEqual(p.odometer, 12345.67);
  assert.strictEqual(p.fuel, null);
});

test('two fuel sensors map to tank 1 and tank 2', () => {
  const p = parseEc401Frame(`${BASE},ATLTPMS,@CD2120891EC4::${ITALON}@F5A0EBB0F3D1::${ESCORT}@@@ATLL`);
  assert.strictEqual(p.fuel, 855);
  assert.strictEqual(p.fuel2, 855);
  assert.strictEqual(p.fuel3, null);
});

test('history packet and invalid GPS fix', () => {
  const p = parseEc401Frame('HATL356895037533745,$GPRMC,111719,V,,,,,,,101226,,,*26,'
    + '#00000001000000,0,0,0,0,,4.2,,21,404,10,1a2b,3c4d,7ATLH');
  assert.strictEqual(p.isLive, false);
  assert.strictEqual(p.lat, null);
});

test('split, joined and cut-off packets', () => {
  const stream = ` ${BASE}ATLL\x02 ${BASE}ATLL\x36 LATL356895037533745,$GPRMC,11 ${BASE}ATLL\x02`;
  let rest = Buffer.alloc(0);
  const frames = [];
  for (let i = 0; i < stream.length; i += 7) {
    const out = extractEc401Frames(Buffer.concat([rest, Buffer.from(stream.slice(i, i + 7), 'latin1')]));
    rest = out.remainder;
    frames.push(...out.frames);
  }
  assert.strictEqual(frames.length, 3);
  frames.forEach((f) => assert.ok(parseEc401Frame(f)));
});
