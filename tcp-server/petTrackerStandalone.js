// Runs only the ZX303 pet tracker port (5014) as its own process, so it can be
// started or stopped without restarting the main TCP server.
'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const Redis = require('ioredis');
const publisher = require('./publisher');
const { initPetTrackerServer } = require('./petTrackerServerHandler');

const connectedDevices = new Map();
publisher.init(connectedDevices);
const server = initPetTrackerServer(process.env.PET_TRACKER_TCP_PORT || 5014, {}, connectedDevices, publisher);

// Subscribe to Redis downlink commands only for devices actively connected on port 5014
const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = process.env.REDIS_PORT || 6379;
const commandSubscriber = new Redis({
  host: REDIS_HOST,
  port: REDIS_PORT,
  retryStrategy: (times) => Math.min(times * 100, 3000),
  maxRetriesPerRequest: null,
});

commandSubscriber.on('error', (err) => {
  console.error('[PET_TRACKER - REDIS] Command subscriber error:', err.message);
});

commandSubscriber.subscribe('device_commands', (err) => {
  if (err) {
    console.error('[PET_TRACKER - REDIS] Failed to subscribe to device_commands:', err.message);
  }
});

commandSubscriber.on('message', async (channel, message) => {
  if (channel !== 'device_commands') return;
  try {
    const data = JSON.parse(message);
    const { imei, action, command } = data;
    if (!imei || !action) return;

    // Only handle IMEIs connected to this isolated port-5014 process
    if (!connectedDevices.has(imei)) return;

    const cmdText = command || (action === 'IMMOBILIZE' ? 'RELAY,1#' : action === 'MOBILIZE' ? 'RELAY,0#' : null);
    if (!cmdText) {
      console.warn(`[TCP - PET_TRACKER] Unsupported downlink action '${action}' for IMEI ${imei}`);
      return;
    }

    const ack = await server.sendCommand(imei, cmdText);
    console.log(`[TCP - PET_TRACKER] Command '${cmdText}' confirmed by IMEI ${imei}: ${ack.responseText}`);
  } catch (err) {
    console.error('[TCP - PET_TRACKER] Downlink command error:', err.message);
  }
});

const shutdown = () => {
  commandSubscriber.disconnect();
  server.close();
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
