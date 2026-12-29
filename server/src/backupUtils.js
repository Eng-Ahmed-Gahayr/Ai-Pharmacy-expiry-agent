const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pipeline } = require('stream/promises');
const { BackupRun } = require('../models');
const { getConfig } = require('./config');

const MAGIC = Buffer.from('PHBK01', 'ascii'); // 6 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN;
const BACKUP_FILE_RE = /^pharmacy-.*\.archive\.gz\.enc$/i;

function redactSecrets(text, secrets = []) {
  let out = String(text || '');
  // Redact URI credentials like mongodb://user:pass@host
  out = out.replace(/(mongodb(?:\+srv)?:\/\/[^:/@\s]+:)([^@\s]+)(@)/gi, '$1[REDACTED]$3');
  for (const s of secrets) {
    if (s && String(s).length >= 3) {
      out = out.split(String(s)).join('[REDACTED]');
    }
  }
  return out.slice(0, 1000);
}

function dbNameFromUri(uri) {
  try {
    const parsed = new URL(uri);
    return parsed.pathname.replace(/^\//, '').split('?')[0] || '';
  } catch {
    return '';
  }
}

function deriveKey(password, salt) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('BACKUP_PASSWORD must be at least 8 characters');
  }
  return crypto.scryptSync(password, salt, 32);
}

// Stream-encrypt a file using AES-256-GCM:
// Format: [6B "PHBK01"][16B salt][12B iv][ciphertext...][16B gcm authTag]
async function encryptFile(inputPath, outputPath, password) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const output = fs.createWriteStream(outputPath);
  try {
    output.write(MAGIC);
    output.write(salt);
    output.write(iv);

    await pipeline(
      fs.createReadStream(inputPath),
      cipher,
      async function* (source) {
        for await (const chunk of source) yield chunk;
        yield cipher.getAuthTag();
      },
      output
    );
  } catch (err) {
    output.destroy();
    try { fs.unlinkSync(outputPath); } catch {}
    throw err;
  }
}

// Stream-decrypt an archive produced by encryptFile; verifies GCM auth tag strictly.
async function decryptFile(inputPath, outputPath, password) {
  const stat = fs.statSync(inputPath);
  if (stat.size < HEADER_LEN + TAG_LEN) {
    throw new Error('Backup archive is too small or corrupted');
  }

  const fd = fs.openSync(inputPath, 'r');
  let header;
  let tag;
  try {
    header = Buffer.alloc(HEADER_LEN);
    fs.readSync(fd, header, 0, HEADER_LEN, 0);
    tag = Buffer.alloc(TAG_LEN);
    fs.readSync(fd, tag, 0, TAG_LEN, stat.size - TAG_LEN);
  } finally {
    fs.closeSync(fd);
  }

  const magic = header.subarray(0, MAGIC.length);
  if (!magic.equals(MAGIC)) {
    throw new Error('Invalid backup archive header');
  }
  const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
  const iv = header.subarray(MAGIC.length + SALT_LEN, HEADER_LEN);
  const key = deriveKey(password, salt);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  const ciphertextStart = HEADER_LEN;
  const ciphertextEnd = stat.size - TAG_LEN - 1;

  try {
    if (ciphertextEnd < ciphertextStart) {
      // Empty payload edge case
      const finalChunk = decipher.final();
      fs.writeFileSync(outputPath, finalChunk);
    } else {
      await pipeline(
        fs.createReadStream(inputPath, { start: ciphertextStart, end: ciphertextEnd }),
        decipher,
        fs.createWriteStream(outputPath)
      );
    }
  } catch (err) {
    try { fs.unlinkSync(outputPath); } catch {}
    if (/unable to authenticate|unsupported state/i.test(err?.message || '')) {
      throw new Error('Wrong BACKUP_PASSWORD or corrupted backup archive');
    }
    throw err;
  }
}

// Keep only the newest `keepCount` encrypted archives matching pharmacy-*.archive.gz.enc.
function pruneOldBackups(dir, keepCount = 14) {
  if (!dir || !fs.existsSync(dir)) return { deleted: [], remaining: 0 };
  const limit = Math.max(1, Number(keepCount) || 14);
  const files = fs.readdirSync(dir)
    .filter(name => BACKUP_FILE_RE.test(name))
    .sort((a, b) => b.localeCompare(a)); // ISO timestamps sort newest first

  const toDelete = files.slice(limit);
  const deleted = [];
  for (const name of toDelete) {
    const full = path.join(dir, name);
    try {
      fs.unlinkSync(full);
      deleted.push(name);
    } catch {
      // Continue attempting remaining prunes.
    }
  }
  return { deleted, remaining: files.length - deleted.length };
}

function appendBackupLog(logPath, entry, secrets = []) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const safeEntry = {
      ts: new Date().toISOString(),
      status: entry.status,
      fileName: entry.fileName || '',
      sizeBytes: entry.sizeBytes || 0,
      copyStatus: entry.copyStatus || 'not_configured',
      prunedCount: entry.prunedCount || 0,
      error: entry.error ? redactSecrets(entry.error, secrets) : '',
    };
    fs.appendFileSync(logPath, `${JSON.stringify(safeEntry)}\n`, 'utf8');
  } catch {
    // Logging to disk should never throw an unhandled error.
  }
}

function findMongoTool(toolName) {
  const exe = process.platform === 'win32' ? `${toolName}.exe` : toolName;
  const check = spawnSync(toolName, ['--version'], {
    shell: false,
    encoding: 'utf8',
  });
  if (check.status === 0) return toolName;

  const baseDirs = [
    'C:\\Program Files\\MongoDB\\Tools',
    'C:\\Program Files\\MongoDB\\DatabaseTools',
    'C:\\Program Files\\MongoDB\\Server',
  ];
  for (const base of baseDirs) {
    if (!fs.existsSync(base)) continue;
    let versions = [];
    try {
      versions = fs.readdirSync(base).sort((a, b) => b.localeCompare(a));
    } catch {
      continue;
    }
    for (const v of versions) {
      const candidate = path.join(base, v, 'bin', exe);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// Admin warning: warn if there is no successful backup within `warnDays` (default 2 days).
async function checkBackupWarning(now = new Date(), { warnDays } = {}) {
  const cfg = getConfig();
  const limitDays = warnDays != null ? Number(warnDays) : cfg.backup.warnDays;
  const thresholdMs = limitDays * 24 * 60 * 60 * 1000;

  const lastSuccess = await BackupRun.findOne({ status: 'success' })
    .sort({ finishedAt: -1, createdAt: -1 })
    .lean();

  if (!lastSuccess) {
    return {
      warning: true,
      reason: 'never_ran',
      lastSuccessAt: null,
      warnDays: limitDays,
      daysSince: null,
    };
  }

  const ts = lastSuccess.finishedAt || lastSuccess.createdAt || lastSuccess.startedAt;
  const ageMs = now.getTime() - new Date(ts).getTime();
  const daysSince = Number((Math.max(0, ageMs) / (24 * 60 * 60 * 1000)).toFixed(1));

  if (ageMs >= thresholdMs) {
    return {
      warning: true,
      reason: 'stale',
      lastSuccessAt: new Date(ts).toISOString(),
      warnDays: limitDays,
      daysSince,
    };
  }

  return {
    warning: false,
    reason: null,
    lastSuccessAt: new Date(ts).toISOString(),
    warnDays: limitDays,
    daysSince,
  };
}

module.exports = {
  BACKUP_FILE_RE,
  redactSecrets,
  dbNameFromUri,
  encryptFile,
  decryptFile,
  pruneOldBackups,
  appendBackupLog,
  findMongoTool,
  checkBackupWarning,
};
