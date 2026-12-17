'use strict';

const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const Module = require('module');

// Capture what the real publisher would send to Redis.
const sent = [];
class FakeRedis {
  on() {}
  async publish(channel, payload) { sent.push({ channel, data: JSON.parse(payload) }); }
  async set() {}
  async get() { return null; }
  async quit() {}
}
const load = Module._load;
Module._load = function (request, ...args) {
  return request === 'ioredis' ? FakeRedis : load.call(this, request, ...args);
};

const publisher = require('../publisher');
const { initEc401Server } = require('../ec401ServerHandler');

const ITALON = '0201060E770001E405615703100EFC023F1C0A096132313038303030310000';
const packet = (sig, io, validity = 'A') => `${sig}ATL356895037533745,$GPRMC,111719,${validity},`
  + `${validity === 'A' ? '2838.0045,N,07713.3707,E,10.0,90' : ',,,,,'},101226,,,*26,`
  + `#${io},12.45,24.5,0,12345.67,,4.2,,21,404,10,1a2b,3c4d,1,ATLTPMS,@CD2120891EC4::${ITALON}@@@@@`
  + `ATL${sig}\x02 `;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const of = (channel) => sent.filter((m) => m.channel === channel).map((m) => m.data);

test('packets reach the tracking, raw log and alert channels', async () => {
  publisher.init(new Map());
  const server = initEc401Server(0, publisher);
  await wait(100);
  const socket = net.connect(server.address().port, '127.0.0.1');
  await new Promise((r) => socket.on('connect', r));

  socket.write(packet('L', '10000001000000'));
  socket.write(packet('L', '10100000010000')); // SOS, power lost, harsh braking
  socket.write(packet('L', '10100000010000')); // still on: no repeat alerts
  socket.write(packet('H', '10100000010000', 'V')); // old packet without a fix
  await wait(300);

  const tracking = of('tracking');
  assert.strictEqual(tracking.length, 3);
  assert.strictEqual(of('raw_logs').length, 4);
  assert.strictEqual(tracking[0].fuel, 855);
  assert.strictEqual(tracking[0].fuel2, null);
  assert.strictEqual(tracking[0].ain, 12.45);
  assert.strictEqual(tracking[0].odometer, null);
  assert.strictEqual(tracking[0].tcpPort, 5015);
  assert.strictEqual(tracking[0].detectedDeviceModel, 'EC401');
  assert.deepStrictEqual(of('alerts').map((a) => a.alertType), ['sos', 'power_cut', 'harsh_driving']);

  socket.write('GET / HTTP/1.1\r\n\r\n'); // junk must not break the connection
  socket.write(packet('L', '10000001000000'));
  await wait(200);
  assert.strictEqual(of('tracking').length, 4);

  socket.destroy();
  server.close();
});
