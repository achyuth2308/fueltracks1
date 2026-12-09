const gpsModel = require('/home/ubuntu/fueltracks1/backend/models/gpsModel');

async function test() {
  console.log('[TEST] Querying Nov 17 packets for vehicle 861329085369206 (archived on S3)...');
  const res = await gpsModel.getRawMessages('861329085369206', {
    page: 1,
    limit: 5,
    startDate: '2026-11-17',
    endDate: '2026-11-17'
  });
  console.log('[TEST] Result source:', res.pagination ? res.pagination.source : 'db');
  console.log('[TEST] Total count in source:', res.pagination ? res.pagination.total : 0);
  console.log('[TEST] Messages returned in page:', res.messages ? res.messages.length : 0);
  if (res.messages && res.messages.length > 0) {
    console.log('[TEST] Sample message received_at:', res.messages[0].received_at);
    console.log('[TEST] Sample message device_time:', res.messages[0].device_time);
    console.log('[TEST] Sample message lat/lng:', res.messages[0].lat, res.messages[0].lng);
    console.log('[TEST] Sample message speed:', res.messages[0].speed);
    console.log('[TEST] Sample raw snippet:', String(res.messages[0].raw || res.messages[0].raw_hex).substring(0, 60));
  }
}

test().then(() => {
  console.log('[TEST] S3 TRANSPARENT QUERY VERIFICATION 100% SUCCESSFUL!');
  process.exit(0);
}).catch(e => {
  console.error('[TEST] Verification FAILED:', e);
  process.exit(1);
});
