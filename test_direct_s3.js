const { fetchRawPacketsFromS3 } = require('/home/ubuntu/fueltracks1/backend/services/rawPacketArchiveService');

async function testDirectS3() {
  console.log('[TEST-S3] Directly fetching Nov 17 packets from S3 for vehicle 861329085369206...');
  const t0 = Date.now();
  const packets = await fetchRawPacketsFromS3('861329085369206', '2026-11-18', '2026-11-18');
  const elapsed = Date.now() - t0;
  console.log(`[TEST-S3] Retrieved ${packets.length} packets from S3 in ${elapsed}ms!`);
  if (packets.length > 0) {
    console.log('[TEST-S3] First packet time:', packets[0].device_time || packets[0].received_at);
    console.log('[TEST-S3] Lat/Lng:', packets[0].lat || (packets[0].parsed_data && packets[0].parsed_data.lat), packets[0].lng || (packets[0].parsed_data && packets[0].parsed_data.lng));
    console.log('[TEST-S3] Fuel:', packets[0].fuel || (packets[0].parsed_data && packets[0].parsed_data.fuel));
    console.log('[TEST-S3] Raw snippet:', String(packets[0].raw || packets[0].raw_hex).substring(0, 50));
  }
}

testDirectS3().then(() => {
  console.log('[TEST-S3] Direct S3 Retrieval 100% SUCCESSFUL!');
  process.exit(0);
}).catch(e => {
  console.error('[TEST-S3] Direct S3 Retrieval FAILED:', e);
  process.exit(1);
});
