// Atlanta EC401 / L400 TCP server (text protocol, port 5015). Isolated from the
// main TCP server: it has its own process, port and connection table.
'use strict';

const net = require('net');
const { extractEc401Frames, parseEc401Frame } = require('./parser/ec401Parser');

const PROTO = 'EC401';

// Device flags that raise an alert when they switch from off to on.
const ALERTS = [
  { flag: 'sos', alertType: 'sos', alertText: 'SOS button pressed', onFirst: true },
  { flag: 'powerCut', alertType: 'power_cut', alertText: 'Main power disconnected' },
  { flag: 'harshBraking', alertType: 'harsh_driving', alertText: 'Harsh Braking Alert' },
  { flag: 'harshAcceleration', alertType: 'harsh_driving', alertText: 'Harsh Acceleration Alert' },
  { flag: 'overspeed', alertType: 'overspeed', alertText: 'Overspeed Alert' },
];

// The document does not give the odometer unit. Forwarding a wrong unit would
// corrupt distances, so it is sent only once EC401_ODOMETER_UNIT is set.
function odometerKm(value, unit) {
  if (value === null || value === undefined) return null;
  if (unit === 'km') return value;
  if (unit === 'm') return value / 1000;
  return null;
}

function initEc401Server(port, publisher, options = {}) {
  const odometerUnit = options.odometerUnit || process.env.EC401_ODOMETER_UNIT || '';
  const connectedDevices = options.connectedDevices || new Map();
  const lastFlags = new Map(); // imei -> flags of the last live packet

  async function handleFrame(frame, socket, clientId, session) {
    const p = parseEc401Frame(frame);
    if (!p) {
      console.warn(`[TCP - ${PROTO}] Unparseable packet from ${clientId}: ${frame.slice(0, 200)}`);
      return;
    }
    session.imei = p.imei;
    connectedDevices.set(p.imei, {
      socket, clientId, protocolName: PROTO, imei: p.imei, lastPacket: new Date(),
    });

    const packet = {
      ...p,
      odometer: odometerKm(p.odometer, odometerUnit),
      protocolName: PROTO,
      tcpPort: port || 5015,
      rawPacket: frame,
      rawHex: frame,
    };

    await publisher.publishRawMessage(packet);

    // A stored packet with no fix must not borrow today's cached position.
    if (p.isLive || (p.lat !== null && p.lng !== null)) {
      await publisher.publishLocation(packet);
    }

    if (!p.isLive) return;
    const flags = {
      sos: p.sos,
      powerCut: !p.mainPower,
      harshBraking: p.harshBraking,
      harshAcceleration: p.harshAcceleration,
      overspeed: p.overspeed,
    };
    const previous = lastFlags.get(p.imei);
    lastFlags.set(p.imei, flags);
    for (const a of ALERTS) {
      const raised = flags[a.flag] && (previous ? !previous[a.flag] : a.onFirst === true);
      if (raised) {
        await publisher.publishAlert({
          imei: p.imei, alertType: a.alertType, alertText: a.alertText,
          lat: p.lat, lng: p.lng, deviceTime: p.deviceTime,
          rawPacket: frame, packetType: p.packetType,
        });
      }
    }
  }

  const server = net.createServer((socket) => {
    const clientId = `${socket.remoteAddress}:${socket.remotePort}`;
    const session = { imei: null };
    let rest = Buffer.alloc(0);
    let queue = Promise.resolve(); // keeps packets in arrival order

    console.log(`[TCP - ${PROTO}] Device connected: ${clientId}`);
    socket.setKeepAlive(true, 60000);
    socket.setTimeout(600000, () => socket.destroy());

    socket.on('data', (chunk) => {
      const out = extractEc401Frames(Buffer.concat([rest, chunk]));
      rest = out.remainder;
      for (const frame of out.frames) {
        queue = queue
          .then(() => handleFrame(frame, socket, clientId, session))
          .catch((err) => console.error(`[TCP - ${PROTO}] Packet error from ${clientId}:`, err.message));
      }
    });
    socket.on('error', (err) => console.warn(`[TCP - ${PROTO}] Socket error ${clientId}:`, err.message));
    socket.on('close', () => {
      const current = session.imei && connectedDevices.get(session.imei);
      if (current && current.socket === socket) connectedDevices.delete(session.imei);
      console.log(`[TCP - ${PROTO}] Disconnected: ${clientId} (IMEI: ${session.imei || 'unknown'})`);
    });
  });

  server.on('error', (err) => console.error(`[TCP - ${PROTO}] Server error on port ${port}:`, err.message));
  server.listen(port, '0.0.0.0', () => console.log(`[TCP - ${PROTO}] Listening on port ${server.address().port}`));
  return server;
}

module.exports = { initEc401Server };
