const nodemailer = require('nodemailer');
const { getConfig, isEmailConfigured } = require('./config');

let customTransport = null;

// Allows automated tests to inject a mock transport without touching real SMTP.
function setEmailTransport(transport) {
  customTransport = transport;
}

function getTransport(cfg) {
  if (customTransport) return customTransport;
  return nodemailer.createTransport({
    host: cfg.smtp.host,
    port: cfg.smtp.port,
    secure: cfg.smtp.secure,
    auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
}

async function sendAlertEmail({ to, subject, text }) {
  const cfg = getConfig();
  if (!to) {
    return { status: 'skipped', error: 'No recipient email configured for pharmacy' };
  }
  if (!customTransport && !isEmailConfigured(cfg)) {
    return { status: 'not_configured', error: 'SMTP is not configured' };
  }
  try {
    const transport = getTransport(cfg);
    await transport.sendMail({
      from: cfg.smtp.from || 'no-reply@example.com',
      to,
      subject,
      text,
    });
    return { status: 'sent', error: '' };
  } catch (err) {
    return { status: 'failed', error: err?.message || 'Email delivery failed' };
  }
}

module.exports = { sendAlertEmail, setEmailTransport, isEmailConfigured };
