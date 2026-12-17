// Runs only the EC401 port (5015) as its own process, so it can be started or
// stopped without restarting the main TCP server.
'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const publisher = require('./publisher');
const { initEc401Server } = require('./ec401ServerHandler');

const connectedDevices = new Map();
publisher.init(connectedDevices);
const server = initEc401Server(Number(process.env.EC401_TCP_PORT) || 5015, publisher, { connectedDevices });

const shutdown = () => {
  server.close();
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
