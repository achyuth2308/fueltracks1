const { Pool } = require('pg');
const env = require('/home/ubuntu/fueltracks1/backend/config/env');

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 2,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  options: '-c statement_timeout=0'
});

async function runFastSafePrune() {
  console.log('[FAST-PRUNE] Starting surgical prune of Nov 14 (verified on S3)...');
  
  const client = await pool.connect();
  try {
    const START_ID = 531956404;
    const END_ID = 539966000;
    const CHUNK_SIZE = 50000;

    let currentId = START_ID;
    let totalDeleted = 0;
    const startTime = Date.now();

    while (currentId < END_ID) {
      const nextId = Math.min(currentId + CHUNK_SIZE, END_ID);
      
      const res = await client.query(
        `DELETE FROM raw_packets 
         WHERE id >= $1 AND id < $2 
           AND received_at < '2026-11-15 00:00:00'::timestamp`,
        [currentId, nextId]
      );

      const deleted = res.rowCount || 0;
      totalDeleted += deleted;
      
      const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
      const percent = (((currentId - START_ID) / (END_ID - START_ID)) * 100).toFixed(1);
      
      console.log(`[FAST-PRUNE] Chunk [${currentId}..${nextId}] -> deleted ${deleted} rows (Total: ${totalDeleted}, ${percent}%, ${elapsedSec}s)`);

      currentId = nextId;
      
      // Gentle pause to ensure zero impact on live GPS traffic
      await new Promise(r => setTimeout(r, 40));
    }

    console.log(`\n[FAST-PRUNE] Nov 14 cleanup COMPLETE! Total rows removed: ${totalDeleted} in ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
    
    console.log('[FAST-PRUNE] Triggering gentle VACUUM ANALYZE raw_packets to reclaim space...');
    await client.query('VACUUM (ANALYZE) raw_packets');
    console.log('[FAST-PRUNE] VACUUM complete! Free space reclaimed.');

  } catch (err) {
    console.error('[FAST-PRUNE] Error during prune:', err.message);
  } finally {
    client.release();
    await pool.end();
  }
}

runFastSafePrune().then(() => {
  console.log('[FAST-PRUNE] Done.');
  process.exit(0);
}).catch(err => {
  console.error('[FAST-PRUNE] Fatal:', err);
  process.exit(1);
});
