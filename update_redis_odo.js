const Redis = require('./node_modules/ioredis');
const redis = new Redis();

(async () => {
  try {
    const s1 = await redis.get('vehicle:state:354002394253148');
    if (s1) {
      const d1 = JSON.parse(s1);
      d1.odometer = 97353;
      d1.fuel = 220.50;
      d1.filteredFuel = 220.50;
      await redis.set('vehicle:state:354002394253148', JSON.stringify(d1), 'EX', 86400);
    }

    const s2 = await redis.get('vehicle:state:354002391904727');
    if (s2) {
      const d2 = JSON.parse(s2);
      d2.odometer = 81;
      d2.fuel = 95.80;
      d2.filteredFuel = 95.80;
      await redis.set('vehicle:state:354002391904727', JSON.stringify(d2), 'EX', 86400);
    }
    console.log('Redis vehicle states updated with zero-based odometers.');
  } catch (err) {
    console.error('Error:', err);
  } finally {
    await redis.quit();
    process.exit(0);
  }
})();
