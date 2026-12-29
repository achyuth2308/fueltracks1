const { test, describe } = require('node:test');
const assert = require('node:assert');
const db = require('../config/db');
const reportRepository = require('../modules/reports/repositories/reportRepository');

describe('reportRepository getGpsPointsForVehicles graph-parity cap', () => {
  test('short-range query requests up to 5000 points matching Fuel Graph instead of 500', async () => {
    const origReportQuery = db.reportQuery;
    const calls = [];
    db.reportQuery = async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    };
    try {
      await reportRepository.getGpsPointsForVehicles(
        ['255e9301-a055-46d1-b3a7-4d2c86ab45f1'],
        '2026-12-28T18:30:00.000Z',
        '2026-12-29T18:29:59.999Z'
      );
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].params[3], 5000);
    } finally {
      db.reportQuery = origReportQuery;
    }
  });
});
