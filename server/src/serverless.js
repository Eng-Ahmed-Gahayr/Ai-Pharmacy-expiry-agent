const express = require('express');
const { createApp } = require('./app');
const { connectDb } = require('./db');

// Wraps the existing Express app with cached MongoDB connection reuse for Vercel Functions.
function createServerlessApp() {
  const apiApp = express();
  const coreApp = createApp();

  apiApp.disable('x-powered-by');
  if (process.env.VERCEL) {
    apiApp.set('trust proxy', 1);
  }

  apiApp.use(async (req, res, next) => {
    try {
      await connectDb();
      return next();
    } catch (err) {
      console.error('[DB CONNECT ERROR]', err?.message || 'Unknown database error');
      // Let /api/health report disconnected status cleanly instead of returning a hard 503.
      if (req.path === '/api/health') {
        return next();
      }
      return res.status(503).json({
        error: 'DB_UNAVAILABLE',
        message: 'Database connection unavailable',
      });
    }
  });

  apiApp.use(coreApp);
  return apiApp;
}

module.exports = { createServerlessApp };
