// Runs only the ZX303 pet tracker port (5014) as its own process, so it can be
// started or stopped without restarting the main TCP server.
'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const publisher = require('./publisher');
const { initPetTrackerServer } = require('./petTrackerServerHandler');

const connectedDevices = new Map();
publisher.init(connectedDevices);
const server = initPetTrackerServer(process.env.PET_TRACKER_TCP_PORT || 5014, {}, connectedDevices, publisher);

const shutdown = () => {
  server.close();
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
