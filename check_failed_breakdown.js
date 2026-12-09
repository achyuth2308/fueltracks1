const { redis } = require('./backend/config/redis');

async function run() {
  const keys = await redis.keys('api_push_status:*');
  const errorMap = {};

  for (const k of keys) {
    const val = await redis.get(k);
    if (!val) continue;
    try {
      const data = JSON.parse(val);
      if (data.status !== 'SUCCESS' && data.code !== 200) {
        const msg = data.message || 'unknown';
        errorMap[msg] = (errorMap[msg] || 0) + 1;
      }
    } catch (_) {}
  }

  console.log('=== FAILED BREAKDOWN ===');
  console.log(JSON.stringify(errorMap, null, 2));
  process.exit(0);
}
run();
