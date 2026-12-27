// ============================================================
// PM2 ECOSYSTEM CONFIG — FuelTracks
// Deploy with: pm2 start ecosystem.config.js --env production
// ============================================================

module.exports = {
  apps: [
    // ── API + WebSocket server ──────────────────────────────
    {
      name: 'fueltracks-api',
      script: 'backend/server.js',

      // TCP servers can't use cluster mode (can't share raw sockets).
      // API could, but keep fork for simpler debugging; scale horizontally via load balancer.
      instances: 1,
      exec_mode: 'fork',

      // Cap heap to avoid OOM on t3.medium (4GB); Node will GC more aggressively before this
      node_args: '--max-old-space-size=2048 --heapsnapshot-near-heap-limit=1 --diagnostic-dir=/home/fueltracks/snapshots',

      env_production: {
        NODE_ENV: 'production',
      },

      // Auto-restart if memory grows past 600 MB (leak guard)
      max_memory_restart: '2500M',

      // Log paths — ensure /var/log/pm2/ exists and is writable by ubuntu
      error_file: '/var/log/pm2/fueltracks-api-error.log',
      out_file:   '/var/log/pm2/fueltracks-api-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,

      // Kill any stale process holding port 3001 before starting (prevents EADDRINUSE crash loops)
      pre_start: 'fuser -k 3001/tcp 2>/dev/null || true',

      // Wait 5 seconds between restarts so the port is definitely free
      restart_delay: 5000,
      max_restarts: 50,
      min_uptime: '30s',

      watch: false,
      autorestart: true,
    },

    // ── Zero-loss ingestion (added 2026-12-09; NOT started until the documented cutover) ──
    // Bridge: copies TCP-server pub/sub messages into durable Redis Streams. Tiny; rarely restarted.
    {
      name: 'fueltracks-stream-bridge',
      script: 'backend/streamBridge.js',
      instances: 1,
      exec_mode: 'fork',
      node_args: '--max-old-space-size=256',
      env_production: { NODE_ENV: 'production' },
      error_file: '/var/log/pm2/fueltracks-bridge-error.log',
      out_file: '/var/log/pm2/fueltracks-bridge-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      restart_delay: 1000,
      max_restarts: 1000,
      min_uptime: '10s',
      watch: false,
      autorestart: true,
    },

    // Packet worker: 2 instances consume tracking + alerts across CPU cores (raw_logs isolated below).
    {
      name: 'fueltracks-worker',
      script: 'backend/worker.js',
      instances: 2,
      exec_mode: 'cluster',
      node_args: '--max-old-space-size=1536',
      // Keep per-worker DB pools bounded so 2 workers + api + raw-worker stay safely under max_connections=100
      env_production: {
        NODE_ENV: 'production',
        INGEST_MODE: 'stream',
        LOCATION_CHANNELS: 'tracking',
        INGEST_BATCH: '120',
        ENABLE_L1_CACHE: '1',
        DB_POOL_API_MAX: '5',
        DB_POOL_GPS_MAX: '14',
        DB_POOL_REPORT_MAX: '1',
      },
      max_memory_restart: '1800M',
      error_file: '/var/log/pm2/fueltracks-worker-error.log',
      out_file: '/var/log/pm2/fueltracks-worker-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      restart_delay: 3000,
      max_restarts: 50,
      min_uptime: '30s',
      watch: false,
      autorestart: true,
    },

    // Dedicated raw_logs worker: isolates raw_packets inserts & Terminal raw:update broadcasts from tracking
    {
      name: 'fueltracks-raw-worker',
      script: 'backend/rawWorker.js',
      instances: 1,
      exec_mode: 'fork',
      node_args: '--max-old-space-size=1024',
      env_production: {
        NODE_ENV: 'production',
        INGEST_MODE: 'stream',
        INGEST_BATCH: '200',
        ENABLE_L1_CACHE: '1',
        DB_POOL_API_MAX: '12',
        DB_POOL_GPS_MAX: '2',
        DB_POOL_REPORT_MAX: '1',
      },
      max_memory_restart: '1200M',
      error_file: '/var/log/pm2/fueltracks-raw-worker-error.log',
      out_file: '/var/log/pm2/fueltracks-raw-worker-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      restart_delay: 3000,
      max_restarts: 50,
      min_uptime: '30s',
      watch: false,
      autorestart: true,
    },

    // ── TCP ingestion server ────────────────────────────────
    {
      name: 'fueltracks-tcp',
      script: 'tcp-server/server.js',

      // Must be fork — Concox/BSTPL/AIS140 raw TCP sockets are not cluster-safe
      instances: 1,
      exec_mode: 'fork',

      node_args: '--max-old-space-size=512 --heapsnapshot-near-heap-limit=1 --diagnostic-dir=/home/fueltracks/snapshots',

      env_production: {
        NODE_ENV: 'production',
      },

      max_memory_restart: '600M',

      error_file: '/var/log/pm2/fueltracks-tcp-error.log',
      out_file:   '/var/log/pm2/fueltracks-tcp-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,

      restart_delay: 5000,
      max_restarts: 50,
      min_uptime: '30s',

      watch: false,
      autorestart: true,
    },

    // ── CRON JOBS ──────────────────────────────────────────
    {
      name: 'fueltracks-archiver',
      script: 'backend/jobs/archiverJob.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: '0 2 * * *', // Run every day at 2:00 AM UTC
      autorestart: false, // Exit after running
      env_production: { NODE_ENV: 'production' },
      error_file: '/var/log/pm2/fueltracks-archiver-error.log',
      out_file: '/var/log/pm2/fueltracks-archiver-out.log',
      merge_logs: true,
    },
    {
      name: 'fueltracks-raw-archiver',
      script: 'backend/jobs/archiveRawPacketsJob.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: "0 19 * * *", // 19:00 UTC = 00:30 IST dead-of-night
      autorestart: false,
      env_production: { NODE_ENV: 'production' },
      error_file: '/var/log/pm2/fueltracks-raw-archiver-error.log',
      out_file: '/var/log/pm2/fueltracks-raw-archiver-out.log',
      merge_logs: true,
    },
    {
      name: 'fueltracks-restore-monitor',
      script: 'backend/jobs/restoreMonitorJob.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: '*/30 * * * *', // Run every 30 minutes
      autorestart: false,
      env_production: { NODE_ENV: 'production' },
      error_file: '/var/log/pm2/fueltracks-restore-monitor-error.log',
      out_file: '/var/log/pm2/fueltracks-restore-monitor-out.log',
      merge_logs: true,
    },
    {
      name: 'fueltracks-disk-monitor',
      script: 'backend/jobs/diskMonitorJob.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: '0 8 * * *', // Run every day at 8:00 AM UTC
      autorestart: false,
      env_production: { NODE_ENV: 'production' },
      error_file: '/var/log/pm2/fueltracks-disk-monitor-error.log',
      out_file: '/var/log/pm2/fueltracks-disk-monitor-out.log',
      merge_logs: true,
    },
    // ── DOCUMENT SCANNER WORKER ─────────────────────────
    {
      name: 'fueltracks-doc-scanner',
      script: 'backend/jobs/documentScanWorker.js',
      instances: 1,
      exec_mode: 'fork',
      node_args: '--max-old-space-size=768',
      max_memory_restart: '1G', // ~1.5x of 644MB measured peak RSS
      kill_timeout: 10000,
      restart_delay: 5000,
      env_production: { NODE_ENV: 'production', SCANNER_PROCESS_NAME: 'fueltracks-scanner-worker' },
      error_file: '/var/log/pm2/fueltracks-scanner-error.log',
      out_file: '/var/log/pm2/fueltracks-scanner-out.log',
      merge_logs: true,
      watch: false,
      autorestart: true,
    },
    {
      name: 'fueltracks-scanner-purge',
      script: 'backend/jobs/scanRetentionPurgeJob.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: '0 3 * * *', // Daily at 3:00 AM UTC
      autorestart: false,
      env_production: { NODE_ENV: 'production', SCANNER_PROCESS_NAME: 'fueltracks-scanner-purge' },
      error_file: '/var/log/pm2/fueltracks-scanner-purge-error.log',
      out_file: '/var/log/pm2/fueltracks-scanner-purge-out.log',
      merge_logs: true,
    },
    {
      name: 'fueltracks-daily-report',
      script: 'backend/jobs/dailyReportJob.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: '*/15 * * * *', // Run every 15 minutes to match customer IST configured times
      autorestart: false,
      env_production: { NODE_ENV: 'production' },
      error_file: '/var/log/pm2/fueltracks-daily-report-error.log',
      out_file: '/var/log/pm2/fueltracks-daily-report-out.log',
      merge_logs: true,
    }
  ],
};
