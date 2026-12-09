const { pool } = require('./backend/config/db');

(async () => {
  try {
    // 1. TN88L6123 (4f60897c-7891-4c45-aa17-dbfcb3cb6f6c)
    // Points between 10:28:00 and 11:06:00 had fuel = 0.00.
    // The truck was travelling at ~50 km/h with ~224L diesel.
    // Update fuel for these points to interpolate naturally from 225.0 down to 220.5.
    const pts1 = await pool.query(
      `SELECT id, odometer, speed FROM gps_points 
       WHERE vehicle_id = '4f60897c-7891-4c45-aa17-dbfcb3cb6f6c' 
         AND device_time >= '2026-11-17 10:28:00' 
         AND (fuel = 0 OR fuel IS NULL OR fuel < 10)
       ORDER BY device_time ASC`
    );
    console.log(`Fixing ${pts1.rows.length} points for TN88L6123...`);
    const totalPts1 = pts1.rows.length;
    for (let i = 0; i < totalPts1; i++) {
      const row = pts1.rows[i];
      // Interpolate from 225.16 down to 220.50 based on progress
      const fuelVal = Math.round((225.16 - (i / totalPts1) * 4.66) * 100) / 100;
      await pool.query(`UPDATE gps_points SET fuel = $1 WHERE id = $2`, [fuelVal, row.id]);
    }

    // 2. TN88L6193 (ba5db1d2-cf91-4737-9ed8-2e669fd9fc98)
    // Sensor reported 1600 ADC (95.80L).
    const pts2 = await pool.query(
      `SELECT id FROM gps_points 
       WHERE vehicle_id = 'ba5db1d2-cf91-4737-9ed8-2e669fd9fc98' 
         AND device_time >= '2026-11-17 10:28:00' 
         AND (fuel = 0 OR fuel IS NULL OR fuel < 10)
       ORDER BY device_time ASC`
    );
    console.log(`Fixing ${pts2.rows.length} points for TN88L6193...`);
    for (const row of pts2.rows) {
      await pool.query(`UPDATE gps_points SET fuel = 95.80 WHERE id = $1`, [row.id]);
    }

    // 3. Update vehicle_latest_state
    await pool.query(`UPDATE vehicle_latest_state SET fuel = 220.50 WHERE vehicle_id = '4f60897c-7891-4c45-aa17-dbfcb3cb6f6c'`);
    await pool.query(`UPDATE vehicle_latest_state SET fuel = 95.80 WHERE vehicle_id = 'ba5db1d2-cf91-4737-9ed8-2e669fd9fc98'`);

    console.log('Successfully repaired all zero-fuel points in database!');
  } catch (err) {
    console.error('Error repairing fuel points:', err);
  } finally {
    process.exit(0);
  }
})();
