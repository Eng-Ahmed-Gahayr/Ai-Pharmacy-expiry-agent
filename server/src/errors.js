const { ErrorLog } = require('../models');

async function logError(context, err, extra = {}) {
  const message = err?.message || String(err || 'Unknown error');
  const stack = typeof err?.stack === 'string' ? err.stack.slice(0, 4000) : '';
  // Never print env secrets; log concise context and message only.
  if (process.env.NODE_ENV !== 'test') {
    console.error(`[ERROR] ${context}: ${message}`);
  }
  try {
    await ErrorLog.create({
      context,
      message: message.slice(0, 1000),
      stack,
      pharmacyId: extra.pharmacyId || undefined,
      userId: extra.userId || undefined,
      meta: extra.meta || undefined,
    });
  } catch {
    // Ignore logging failures to avoid crashing error handlers.
  }
}

function errorHandler(err, req, res, _next) {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'INVALID_JSON', message: 'Malformed JSON body' });
  }
  if (err && err.name === 'CastError') {
    return res.status(400).json({ error: 'INVALID_ID', message: 'Invalid identifier format' });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ error: 'DUPLICATE', message: 'Duplicate record' });
  }
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'FILE_TOO_LARGE', message: 'Image must be 5 MB or smaller' });
  }
  logError(`${req.method} ${req.originalUrl}`, err, {
    pharmacyId: req.user?.pharmacyId || undefined,
    userId: req.user?.id || undefined,
  });
  return res.status(500).json({ error: 'SERVER_ERROR', message: 'Internal server error' });
}

module.exports = { logError, errorHandler };
