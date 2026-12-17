// ============================================================
// PET TRACKER SERVER HANDLER (ZhongXun Topin ZX303)
// Isolated TCP server for ZX303 Pet Tracker devices.
// Port: PET_TRACKER_TCP_PORT (default 5014)
// ============================================================

'use strict';

const net = require('net');
const {
  PROTO_LOGIN,
  PROTO_HEARTBEAT,
  PROTO_GPS,
  PROTO_GPS_OFFLINE,
  PROTO_STATUS,
  PROTO_HIBERNATE,
  PROTO_OFFLINE_WIFI_LBS,
  PROTO_TIME_SYNC,
  PROTO_WIFI_LBS,
  PROTO_CHARGE_COMPLETE,
  PROTO_CHARGE_CONNECTED,
  PROTO_CHARGE_DISCONNECTED,
  PROTO_INTERVAL_SYNC,
  extractPetTrackerFrames,
  parsePetTrackerFrame,
  buildLoginAck,
  buildHeartbeatAck,
  buildStatusAck,
  buildTimeEchoAck,
  buildTimeSyncAck,
  buildIntervalSyncAck,
} = require('./parser/petTrackerParser');

/**
 * Initialize the isolated ZX303 Pet Tracker TCP Server.
 *
 * @param {number|string} port
 * @param {object} protocolStats
 * @param {Map} connectedDevices
 * @param {object} publisher
 * @returns {net.Server}
 */
function initPetTrackerServer(port, protocolStats, connectedDevices, publisher) {
  const PROTO = 'PET_TRACKER';
  const numericPort = Number(port) || 5014;

  if (!protocolStats[PROTO]) {
    protocolStats[PROTO] = { totalConnectionAttempts: 0, lastSuccessfulPacketAt: null, connections: 0 };
  }

  const server = net.createServer((socket) => {
    protocolStats[PROTO].totalConnectionAttempts++;
    protocolStats[PROTO].connections++;

    const clientId = `${socket.remoteAddress}:${socket.remotePort}`;
    console.log(`[TCP - ${PROTO}] Device connected: ${clientId}`);

    let rxBuffer = Buffer.alloc(0);
    let sessionImei = null;
    let lastValidCoords = { lat: null, lng: null };
    let lastBattery = null;

    socket.on('data', async (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);

      if (rxBuffer.length > 65536) {
        console.warn(`[TCP - ${PROTO}] Buffer overflow from ${clientId}, clearing`);
        rxBuffer = Buffer.alloc(0);
        return;
      }

      let extracted;
      try {
        extracted = extractPetTrackerFrames(rxBuffer);
      } catch (err) {
        console.error(`[TCP - ${PROTO}] Frame extraction error from ${clientId}:`, err.message);
        rxBuffer = Buffer.alloc(0);
        return;
      }

      rxBuffer = extracted.remainder;

      for (const frame of extracted.frames) {
        await processFrame(frame, socket, clientId);
      }
    });

    socket.on('close', () => {
      if (protocolStats[PROTO]) {
        protocolStats[PROTO].connections = Math.max(0, protocolStats[PROTO].connections - 1);
      }
      console.log(`[TCP - ${PROTO}] Device disconnected: ${clientId} (IMEI: ${sessionImei || 'unknown'})`);
      if (sessionImei) {
        const existing = connectedDevices.get(sessionImei);
        if (existing && existing.socket === socket) {
          connectedDevices.delete(sessionImei);
        }
      }
    });

    socket.on('error', (err) => {
      console.warn(`[TCP - ${PROTO}] Socket error from ${clientId}:`, err.message);
    });

    socket.setKeepAlive(true, 60000);
    socket.setTimeout(300000);
    socket.on('timeout', () => {
      console.log(`[TCP - ${PROTO}] Idle timeout for ${clientId}, closing socket`);
      socket.destroy();
    });

    async function processFrame(frame, sock, cId) {
      try {
        const parsed = parsePetTrackerFrame(frame, sessionImei);
        if (!parsed) {
          console.warn(`[TCP - ${PROTO}] Unparseable frame from ${cId}: ${frame.toString('hex').toUpperCase()}`);
          return;
        }
        if (parsed.isAck) {
          return;
        }

        if (parsed.imei && parsed.imei !== sessionImei) {
          sessionImei = parsed.imei;
          const existing = connectedDevices.get(sessionImei);
          if (existing && existing.socket && existing.socket !== sock) {
            try { existing.socket.destroy(); } catch (_) {}
          }
          connectedDevices.set(sessionImei, {
            socket: sock,
            clientId: cId,
            protocolName: PROTO,
            imei: sessionImei,
            lastPacket: new Date(),
          });
        }

        const imei = parsed.imei || sessionImei;
        if (parsed.battery !== undefined && parsed.battery !== null) {
          lastBattery = parsed.battery;
        }

        if (imei && publisher && typeof publisher.publishRawMessage === 'function') {
          publisher.publishRawMessage({
            ...parsed,
            imei,
            protocolName: PROTO,
            tcpPort: numericPort,
            detectedDeviceModel: PROTO,
            battery: parsed.battery !== undefined && parsed.battery !== null ? parsed.battery : lastBattery,
          }).catch((err) => console.error(`[TCP - ${PROTO}] Raw publish error:`, err.message));
        }

        switch (parsed.proto) {
          case PROTO_LOGIN: {
            console.log(`[TCP - ${PROTO}] Login from IMEI=${imei}, swVer=${parsed.softwareVersion}`);
            sock.write(buildLoginAck(Boolean(imei)));
            break;
          }

          case PROTO_HEARTBEAT: {
            sock.write(buildHeartbeatAck());
            if (imei && publisher && typeof publisher.publishHeartbeat === 'function') {
              await publisher.publishHeartbeat(
                imei,
                lastBattery !== null ? lastBattery : undefined,
                undefined,
                undefined,
                parsed.deviceTime,
                parsed.rawHex,
                parsed.packetType
              );
            }
            break;
          }

          case PROTO_TIME_SYNC: {
            sock.write(buildTimeSyncAck(new Date()));
            break;
          }

          case PROTO_GPS:
          case PROTO_GPS_OFFLINE: {
            sock.write(buildTimeEchoAck(parsed.proto, parsed.rawTimeBytes));

            const hasValidGps = parsed.gpsPositioned &&
              parsed.lat !== null && parsed.lng !== null &&
              Math.abs(parsed.lat) <= 90 && Math.abs(parsed.lng) <= 180;

            // A stored (0x11) position is old: keep it in history, never as the current position.
            if (hasValidGps && parsed.isLive) {
              lastValidCoords = { lat: parsed.lat, lng: parsed.lng };
            }

            if (imei) {
              connectedDevices.set(imei, {
                socket: sock,
                clientId: cId,
                protocolName: PROTO,
                imei,
                lastPacket: new Date(),
                ...(lastValidCoords.lat !== null ? lastValidCoords : {}),
              });

              await publisher.publishLocation({
                ...parsed,
                imei,
                battery: lastBattery !== null ? lastBattery : undefined,
                protocolName: PROTO,
                tcpPort: numericPort,
                detectedDeviceModel: PROTO,
                obd: {
                  gpsPositioned: parsed.gpsPositioned,
                  satellites: parsed.satellites,
                  batteryPercent: lastBattery,
                },
              });
            }
            break;
          }

          case PROTO_STATUS: {
            sock.write(buildStatusAck(Buffer.from(parsed.rawHex, 'hex')));
            if (imei && publisher && typeof publisher.publishHeartbeat === 'function') {
              await publisher.publishHeartbeat(
                imei,
                parsed.battery !== null ? parsed.battery : lastBattery,
                parsed.gsmSignal,
                undefined,
                parsed.deviceTime,
                parsed.rawHex,
                parsed.packetType
              );
            }
            break;
          }

          case PROTO_WIFI_LBS:
          case PROTO_OFFLINE_WIFI_LBS: {
            sock.write(buildTimeEchoAck(parsed.proto, parsed.rawTimeBytes));
            if (imei && publisher && typeof publisher.publishHeartbeat === 'function') {
              await publisher.publishHeartbeat(
                imei,
                lastBattery !== null ? lastBattery : undefined,
                undefined,
                undefined,
                parsed.deviceTime,
                parsed.rawHex,
                parsed.packetType
              );
            }
            break;
          }

          case PROTO_INTERVAL_SYNC: {
            sock.write(buildIntervalSyncAck(parsed.rawIntervalBytes));
            break;
          }

          case PROTO_HIBERNATE:
          case PROTO_CHARGE_COMPLETE:
          case PROTO_CHARGE_CONNECTED:
          case PROTO_CHARGE_DISCONNECTED: {
            if (imei && publisher && typeof publisher.publishHeartbeat === 'function') {
              await publisher.publishHeartbeat(
                imei,
                parsed.battery !== undefined && parsed.battery !== null ? parsed.battery : lastBattery,
                undefined,
                undefined,
                parsed.deviceTime,
                parsed.rawHex,
                parsed.packetType
              );
            }
            break;
          }

          default: {
            if (parsed.alertType && imei && publisher && typeof publisher.publishAlert === 'function') {
              await publisher.publishAlert({
                ...parsed,
                imei,
                lat: parsed.lat !== undefined ? parsed.lat : lastValidCoords.lat,
                lng: parsed.lng !== undefined ? parsed.lng : lastValidCoords.lng,
              });
            } else if (imei && publisher && typeof publisher.publishHeartbeat === 'function') {
              await publisher.publishHeartbeat(
                imei,
                lastBattery !== null ? lastBattery : undefined,
                undefined,
                undefined,
                parsed.deviceTime,
                parsed.rawHex,
                parsed.packetType
              );
            }
            break;
          }
        }

        if (protocolStats[PROTO]) {
          protocolStats[PROTO].lastSuccessfulPacketAt = new Date().toISOString();
        }
      } catch (err) {
        console.error(`[TCP - ${PROTO}] Error processing frame:`, err.message);
      }
    }
  });

  // A busy port must never crash the process hosting this handler
  server.on('error', (err) => console.error(`[TCP - ${PROTO}] Server error on port ${numericPort}:`, err.message));

  server.listen(numericPort, '0.0.0.0', () => {
    console.log(`============================================================`);
    console.log(`  [TCP - ${PROTO}] Server started successfully`);
    console.log(`  Listening on port: ${numericPort}`);
    console.log(`  Protocol: ZhongXun Topin ZX303 Pet Tracker`);
    console.log(`============================================================`);
  });

  return server;
}

module.exports = { initPetTrackerServer };
