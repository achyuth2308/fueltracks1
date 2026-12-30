// ============================================================
// PET TRACKER SERVER HANDLER (GT06 V3.0.17 on Port 5014)
// Isolated TCP server for GT06 V3.0.17 devices under PET_TRACKER.
// Port: PET_TRACKER_TCP_PORT (default 5014)
// ============================================================

'use strict';

const net = require('net');
const {
  PROTO_LOGIN,
  PROTO_HEARTBEAT,
  PROTO_STRING_INFO,
  PROTO_LOCATION,
  PROTO_ALARM,
  extractPetTrackerFrames,
  parsePetTrackerFrame,
  buildLoginAck,
  buildHeartbeatAck,
  buildAlarmAck,
  buildCommand,
  buildVoiceCommand,
} = require('./parser/petTrackerParser');

/**
 * Initialize the isolated GT06 V3.0.17 TCP Server on Port 5014 (PET_TRACKER).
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

  let cmdSerialCounter = 0;
  let cmdServerFlagCounter = 0;
  const pendingCommands = new Map(); // `${imei}:${serverFlag}` -> { imei, commandText, serverFlag, serialNumber, resolve, reject, timer }

  const nextCmdSerial = () => {
    cmdSerialCounter = (cmdSerialCounter % 0xFFFF) + 1;
    return cmdSerialCounter;
  };

  const nextServerFlag = () => {
    cmdServerFlagCounter = (cmdServerFlagCounter % 0xFFFFFFFF) + 1;
    return cmdServerFlagCounter;
  };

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
        for (const [key, entry] of pendingCommands.entries()) {
          if (entry.imei === sessionImei) {
            clearTimeout(entry.timer);
            pendingCommands.delete(key);
            entry.reject(new Error(`Socket closed before 0x15 response for IMEI ${sessionImei}`));
          }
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
            console.log(`[TCP - ${PROTO}] Login from IMEI=${imei}, typeCode=0x${(parsed.typeCode || 0).toString(16).padStart(4, '0')}`);
            sock.write(buildLoginAck(parsed.serialNumber));
            break;
          }

          case PROTO_HEARTBEAT: {
            sock.write(buildHeartbeatAck(parsed.serialNumber));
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
            if (parsed.alertType && imei && publisher && typeof publisher.publishAlert === 'function') {
              await publisher.publishAlert({
                ...parsed,
                imei,
                lat: lastValidCoords.lat,
                lng: lastValidCoords.lng,
              });
            }
            break;
          }

          case PROTO_LOCATION: {
            const hasValidGps = parsed.gpsPositioned &&
              parsed.lat !== null && parsed.lng !== null &&
              Math.abs(parsed.lat) <= 90 && Math.abs(parsed.lng) <= 180;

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

          case PROTO_ALARM: {
            sock.write(buildAlarmAck(parsed.serialNumber));

            const hasValidGps = parsed.gpsPositioned &&
              parsed.lat !== null && parsed.lng !== null &&
              Math.abs(parsed.lat) <= 90 && Math.abs(parsed.lng) <= 180;

            if (hasValidGps) {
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

              if (hasValidGps) {
                await publisher.publishLocation({
                  ...parsed,
                  imei,
                  protocolName: PROTO,
                  tcpPort: numericPort,
                  detectedDeviceModel: PROTO,
                  obd: {
                    gpsPositioned: parsed.gpsPositioned,
                    satellites: parsed.satellites,
                    batteryPercent: parsed.battery,
                  },
                });
              }

              if (parsed.alertType && publisher && typeof publisher.publishAlert === 'function') {
                await publisher.publishAlert({
                  ...parsed,
                  imei,
                  lat: hasValidGps ? parsed.lat : lastValidCoords.lat,
                  lng: hasValidGps ? parsed.lng : lastValidCoords.lng,
                });
              }
            }
            break;
          }

          case PROTO_STRING_INFO: {
            console.log(
              `[TCP - ${PROTO}] Command response (0x15) from IMEI=${imei || 'unknown'} ` +
              `[serverFlag=0x${(parsed.serverFlag >>> 0).toString(16).padStart(8, '0')}]: ${parsed.responseText}`
            );

            let pendingKey = imei ? `${imei}:${parsed.serverFlag}` : null;
            let pending = pendingKey ? pendingCommands.get(pendingKey) : null;

            if (!pending) {
              for (const [key, entry] of pendingCommands.entries()) {
                if (entry.serverFlag === parsed.serverFlag && (!imei || entry.imei === imei)) {
                  pendingKey = key;
                  pending = entry;
                  break;
                }
              }
            }

            if (pending) {
              clearTimeout(pending.timer);
              pendingCommands.delete(pendingKey);
              pending.resolve({
                imei: imei || pending.imei,
                serverFlag: parsed.serverFlag,
                serialNumber: parsed.serialNumber,
                responseText: parsed.responseText,
                commandText: pending.commandText,
              });
            }
            break;
          }

          default:
            break;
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
    console.log(`  Protocol: GT06 V3.0.17 (hosted as PET_TRACKER)`);
    console.log(`============================================================`);
  });

  /**
   * Send a GT06 Protocol 0x80 ASCII command to a connected tracker and wait
   * for the matching Protocol 0x15 response (correlated by 4-byte ServerMark).
   *
   * @param {string} imei
   * @param {string} commandText
   * @param {object} [options]
   * @param {number} [options.serialNumber]
   * @param {number} [options.serverFlag]
   * @param {number} [options.language=0x0002]
   * @param {number} [options.timeoutMs=15000]
   * @param {boolean} [options.waitForAck=true]
   * @returns {Promise<object>}
   */
  server.sendCommand = (imei, commandText, options = {}) => {
    const devInfo = connectedDevices.get(imei);
    if (!devInfo || !devInfo.socket || devInfo.socket.destroyed) {
      return Promise.reject(new Error(`PET_TRACKER device ${imei} is offline`));
    }

    const serialNumber = options.serialNumber !== undefined ? (options.serialNumber & 0xFFFF) : nextCmdSerial();
    const serverFlag = options.serverFlag !== undefined ? (options.serverFlag >>> 0) : nextServerFlag();
    const language = options.language !== undefined ? (options.language & 0xFFFF) : 0x0002;
    const timeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : 15000;
    const waitForAck = options.waitForAck !== false;

    const frame = buildCommand(commandText, serialNumber, serverFlag, language);
    const key = `${imei}:${serverFlag}`;

    return new Promise((resolve, reject) => {
      let timer = null;
      if (waitForAck) {
        timer = setTimeout(() => {
          pendingCommands.delete(key);
          reject(new Error(`Timeout waiting for 0x15 response from IMEI ${imei} (serverFlag=0x${serverFlag.toString(16).padStart(8, '0')}, cmd=${commandText})`));
        }, timeoutMs);

        pendingCommands.set(key, {
          imei,
          commandText,
          serverFlag,
          serialNumber,
          resolve,
          reject,
          timer,
        });
      }

      devInfo.socket.write(frame, (writeErr) => {
        if (writeErr) {
          if (waitForAck) {
            clearTimeout(timer);
            pendingCommands.delete(key);
          }
          return reject(writeErr);
        }
        console.log(
          `[TCP - ${PROTO}] Sent 0x80 command to IMEI=${imei} ` +
          `[serial=0x${serialNumber.toString(16).padStart(4, '0')}, serverFlag=0x${serverFlag.toString(16).padStart(8, '0')}]: ` +
          `${commandText} (${frame.toString('hex').toUpperCase()})`
        );
        if (!waitForAck) {
          resolve({ imei, serverFlag, serialNumber, commandText, sent: true });
        }
      });
    });
  };

  /**
   * Trigger GT06 voice transmission over Protocol 0x80:
   *   - mode='SOS_AUTH' -> SOS,A,<phone>#
   *   - mode='MONITOR'  -> MONITOR#
   *   - mode='CALLBACK' -> CALLBACK,<phone>#
   */
  server.triggerVoiceTransmission = (imei, mode, phone = '', options = {}) => {
    const cmdText = buildVoiceCommand(mode, phone);
    return server.sendCommand(imei, cmdText, options);
  };

  return server;
}

module.exports = { initPetTrackerServer };
