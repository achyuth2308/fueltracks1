const { Client } = require('pg');

async function run() {
  const client = new Client({
    host: '127.0.0.1',
    port: 5432,
    database: 'fueltracks_restore_test',
    user: 'fuel',
    password: 'S7z97+Ua9V7EF64xVh6LfQfNIBKD1QyW'
  });

  await client.connect();
  await client.query('SET statement_timeout = 0;');
  console.log('Connected to PostgreSQL as fuel with statement_timeout = 0.');

  const batchSize = 100000; // 100k IDs per batch
  const startId = 593668908; // Resumed from current max
  const maxId = 718532424;

  let currId = startId;
  let totalRows = 6750000;
  const startTime = Date.now();

  console.log(`Resuming migration from ID ${startId} to ${maxId}...`);

  while (currId <= maxId) {
    const nextId = currId + batchSize;
    const t0 = Date.now();

    const query = `
      INSERT INTO raw_packets (id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data)
      SELECT id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data
      FROM raw_packets_old
      WHERE id >= $1 AND id < $2
      ON CONFLICT (id, received_at) DO NOTHING;
    `;

    const res = await client.query(query, [currId, nextId]);
    const duration = ((Date.now() - t0) / 1000).toFixed(2);
    totalRows += res.rowCount;

    const progressPct = (((currId - 586918908) / (maxId - 586918908)) * 100).toFixed(1);
    console.log(`[${new Date().toISOString()}] Batch ${currId} - ${nextId}: inserted ${res.rowCount} rows (${duration}s) | Progress: ${progressPct}% | Total: ${totalRows}`);

    currId = nextId;

    // 100ms pause to ensure API connection pool and live TCP ingestion have 100% priority
    await new Promise(r => setTimeout(r, 100));
  }

  const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`COMPLETED! Migrated ${totalRows} rows in ${totalTime}s.`);
  await client.end();
}

run().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
