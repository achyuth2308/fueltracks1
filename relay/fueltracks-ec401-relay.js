// Forwards Atlanta EC401 devices (port 5015) to the AWS server, both directions.
// Separate from fueltracks-relay.js so it can be started or stopped on its own.
'use strict';
const net = require('net');
const PORT = 5015;
const AWS_HOST = '13.207.21.63';

const server = net.createServer((device) => {
  const aws = net.createConnection({ port: PORT, host: AWS_HOST, keepAlive: true });
  const close = () => { device.destroy(); aws.destroy(); };
  // pipe handles early data and back-pressure; errors or closes on either side end both
  device.pipe(aws);
  aws.pipe(device);
  device.on('error', close);
  aws.on('error', (e) => { console.warn('[EC401 RELAY] AWS error:', e.message); close(); });
  device.on('close', close);
  aws.on('close', close);
  device.setTimeout(600000, close);
  console.log(`[EC401 RELAY] Device connected: ${device.remoteAddress}:${device.remotePort}`);
});
server.on('error', (e) => { console.error('[EC401 RELAY] Server error:', e.message); process.exit(1); });
server.listen(PORT, '0.0.0.0', () => console.log(`[EC401 RELAY] ${PORT} -> ${AWS_HOST}:${PORT}`));
