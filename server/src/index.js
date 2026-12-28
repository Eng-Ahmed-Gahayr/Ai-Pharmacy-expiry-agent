const mongoose = require('mongoose');
const { getConfig } = require('./config');
const { createApp } = require('./app');
const { runExpiryJob, startScheduler } = require('./jobs');
const { logError } = require('./errors');

async function start() {
  const cfg = getConfig();
  if (!cfg.jwtSecret || cfg.jwtSecret.length < 16) {
    console.error('JWT_SECRET must be set in .env (at least 16 characters).');
    process.exit(1);
  }

  await mongoose.connect(cfg.mongoUri);
  console.log('Connected to local MongoDB.');

  const app = createApp();
  app.listen(cfg.port, () => {
    console.log(`API server listening on http://127.0.0.1:${cfg.port}`);
  });

  // Run daily expiry check on startup (idempotent) and schedule recurring 07:00 Africa/Mogadishu checks.
  runExpiryJob({ recordJobRun: true, sendEmails: true }).catch(err => logError('startup_job', err));
  startScheduler();
}

start().catch(err => {
  console.error('Server failed to start:', err.message);
  process.exit(1);
});
