const { redis } = require('./backend/config/redis');

async function run() {
  const keys = await redis.keys('api_push_status:*');
  const now = Date.now();
  let recentSuccess = 0;
  let recentFailed = 0;
  let oldKeys = 0;

  for (const k of keys) {
    const val = await redis.get(k);
    if (!val) continue;
    try {
      const data = JSON.parse(val);
      const ageSec = (now - data.timestamp) / 1000;
      if (ageSec < 300) { // last 5 minutes
        if (data.status === 'SUCCESS' || data.code === 200) {
          recentSuccess++;
        } else {
          recentFailed++;
        }
      } else {
        oldKeys++;
      }
    } catch (_) {}
  }

  console.log('=== REAL-TIME ACTIVITY (LAST 5 MINUTES) ===');
  console.log('Actively Pushed & SUCCESS (200 OK):', recentSuccess);
  console.log('Actively Pushed & FAILED:', recentFailed);
  console.log('Old un-updated status (>5 mins old):', oldKeys);
  process.exit(0);
}
run();
