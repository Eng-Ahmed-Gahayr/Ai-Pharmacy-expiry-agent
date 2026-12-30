const path = require('path');
const dotenv = require('dotenv');

// Load root .env first, then allow process.env to override.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function getConfig() {
  const port = Number(process.env.PORT || 4000);
  const nodeEnv = process.env.NODE_ENV || 'development';
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/pharmacy';
  const mongoTestUri = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017/pharmacy_test';
  const jwtSecret = process.env.JWT_SECRET || '';
  const jwtExpiresIn = process.env.JWT_EXPIRES_IN || '12h';
  const configuredOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map(s => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const vercelOrigins = [
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.trim().replace(/\/+$/, '')}` : '',
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim().replace(/\/+$/, '')}`
      : '',
  ].filter(Boolean);
  const clientOrigins = [...new Set([...configuredOrigins, ...vercelOrigins])];

  const smtp = {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || process.env.SMTP_USER || '',
  };

  const llmProvider = String(process.env.LLM_PROVIDER || 'gemini').trim().toLowerCase() === 'claude'
    ? 'claude'
    : 'gemini';

  const gemini = {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  };

  const anthropic = {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5',
  };

  const dailyJobHour = Number.isInteger(Number(process.env.DAILY_JOB_HOUR))
    ? Number(process.env.DAILY_JOB_HOUR)
    : 7;

  const loginRateLimitMax = Number(process.env.LOGIN_RATE_LIMIT_MAX || 10);
  const loginRateLimitWindowMs = Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000);

  const backup = {
    dir: process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.resolve(__dirname, '../../backups'),
    copyDir: String(process.env.BACKUP_COPY_DIR || '').trim(),
    password: String(process.env.BACKUP_PASSWORD || ''),
    retention: Math.max(1, Number.parseInt(process.env.BACKUP_RETENTION || '14', 10) || 14),
    warnDays: Math.max(1, Number.parseInt(process.env.BACKUP_WARN_DAYS || '2', 10) || 2),
  };

  return {
    port,
    nodeEnv,
    mongoUri,
    mongoTestUri,
    jwtSecret,
    jwtExpiresIn,
    clientOrigins,
    smtp,
    llmProvider,
    gemini,
    anthropic,
    dailyJobHour,
    loginRateLimitMax,
    loginRateLimitWindowMs,
    backup,
  };
}

function isEmailConfigured(cfg = getConfig()) {
  return Boolean(cfg.smtp.host && cfg.smtp.from);
}

function isGeminiConfigured(cfg = getConfig()) {
  return Boolean(cfg.gemini.apiKey && cfg.gemini.model);
}

function isAnthropicConfigured(cfg = getConfig()) {
  return Boolean(cfg.anthropic.apiKey && cfg.anthropic.model);
}

function isLlmConfigured(cfg = getConfig()) {
  return cfg.llmProvider === 'claude' ? isAnthropicConfigured(cfg) : isGeminiConfigured(cfg);
}

module.exports = {
  getConfig,
  isEmailConfigured,
  isGeminiConfigured,
  isAnthropicConfigured,
  isLlmConfigured,
};
