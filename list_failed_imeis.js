const { redis } = require('./backend/config/redis');

async function run() {
  const keys = await redis.keys('api_push_status:*');
  for (const k of keys) {
    const val = await redis.get(k);
    if (!val) continue;
    try {
      const data = JSON.parse(val);
      if (data.code === 403 || data.code === 500) {
        console.log('IMEI:', k.replace('api_push_status:', ''), 'Code:', data.code, 'Msg:', data.message);
      }
    } catch (_) {}
  }
  process.exit(0);
}
run();
