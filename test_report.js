const reportService = require('./backend/modules/reports/services/reportService');
(async () => {
  try {
    const s = new Date('2026-11-16T18:30:00.000Z');
    const e = new Date('2026-11-17T11:30:00.000Z');
    const res = await reportService.getConsolidatedReport('cc7b7721-f88a-4f6e-abe4-26afb5c1684d', 'customer', '177577b6-2202-41c4-b11b-73b24c500d10', s, e, null);
    console.log('SUCCESS for FUELTESTING! Rows:', res.length);
  } catch(err) {
    console.error('ERROR in getConsolidatedReport for FUELTESTING:', err);
  }
  process.exit(0);
})();
