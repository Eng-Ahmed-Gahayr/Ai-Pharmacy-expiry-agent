const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const { getConfig } = require('../config');
const { BackupRun } = require('../../models');
const {
  encryptFile,
  pruneOldBackups,
  appendBackupLog,
  findMongoTool,
  redactSecrets,
} = require('../backupUtils');

function parseArgs(argv) {
  const args = {};
  for (const raw of argv) {
    if (raw.startsWith('--uri=')) args.uri = raw.slice('--uri='.length).trim();
    else if (raw.startsWith('--dir=')) args.dir = raw.slice('--dir='.length).trim();
    else if (raw.startsWith('--copy-dir=')) args.copyDir = raw.slice('--copy-dir='.length).trim();
    else if (raw.startsWith('--keep=')) args.keep = Number.parseInt(raw.slice('--keep='.length), 10);
    else if (raw === '--no-db-log') args.noDbLog = true;
  }
  return args;
}

async function main() {
  const cfg = getConfig();
  const args = parseArgs(process.argv.slice(2));
  const targetUri = args.uri || cfg.mongoUri;
  const backupDir = args.dir ? path.resolve(args.dir) : cfg.backup.dir;
  const copyDir = args.copyDir !== undefined ? args.copyDir : cfg.backup.copyDir;
  const password = cfg.backup.password;
  const retention = Number.isInteger(args.keep) && args.keep > 0 ? args.keep : cfg.backup.retention;
  const logPath = path.join(backupDir, 'backup.log');
  const secrets = [password, targetUri];

  const startedAt = new Date();
  let runDoc = null;
  let dbConnected = false;

  if (!args.noDbLog) {
    try {
      await mongoose.connect(cfg.mongoUri, { serverSelectionTimeoutMS: 5000 });
      dbConnected = true;
      runDoc = await BackupRun.create({ startedAt, status: 'running' });
    } catch {
      // Proceed even if DB logging fails; file log is always written.
    }
  }

  let tempPlain = '';
  let finalPath = '';
  let fileName = '';
  let sizeBytes = 0;
  let copyStatus = 'not_configured';
  let copiedTo = '';
  let prunedCount = 0;

  try {
    fs.mkdirSync(backupDir, { recursive: true });

    if (!password || password.length < 8) {
      throw new Error('BACKUP_PASSWORD must be set in .env (at least 8 characters)');
    }

    const bin = findMongoTool('mongodump');
    if (!bin) {
      throw new Error('mongodump was not found. Install MongoDB Database Tools and add it to PATH.');
    }

    const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
    fileName = `pharmacy-${stamp}.archive.gz.enc`;
    finalPath = path.join(backupDir, fileName);
    tempPlain = path.join(os.tmpdir(), `pharmacy-dump-${process.pid}-${Date.now()}.archive.gz`);

    const result = spawnSync(bin, [`--uri=${targetUri}`, '--gzip', `--archive=${tempPlain}`], {
      encoding: 'utf8',
    });
    if (result.status !== 0) {
      const detail = redactSecrets(result.stderr || result.stdout || `exit code ${result.status}`, secrets);
      throw new Error(`mongodump failed: ${detail}`);
    }

    await encryptFile(tempPlain, finalPath, password);
    sizeBytes = fs.statSync(finalPath).size;

    if (copyDir) {
      copiedTo = copyDir;
      try {
        fs.mkdirSync(copyDir, { recursive: true });
        const copyPath = path.join(copyDir, fileName);
        fs.copyFileSync(finalPath, copyPath);
        const copiedStat = fs.statSync(copyPath);
        if (copiedStat.size !== sizeBytes) {
          throw new Error('Copied archive size mismatch');
        }
        const copyPrune = pruneOldBackups(copyDir, retention);
        prunedCount += copyPrune.deleted.length;
        copyStatus = 'copied';
      } catch (copyErr) {
        copyStatus = 'failed';
        throw new Error(`Backup copy to BACKUP_COPY_DIR failed: ${copyErr?.message || String(copyErr)}`);
      }
    }

    const mainPrune = pruneOldBackups(backupDir, retention);
    prunedCount += mainPrune.deleted.length;

    const finishedAt = new Date();
    if (runDoc) {
      await BackupRun.updateOne(
        { _id: runDoc._id },
        {
          $set: {
            status: 'success',
            finishedAt,
            fileName,
            sizeBytes,
            copiedTo,
            copyStatus,
            prunedCount,
            error: '',
          },
        }
      );
    }

    appendBackupLog(logPath, {
      status: 'success',
      fileName,
      sizeBytes,
      copyStatus,
      prunedCount,
    }, secrets);

    console.log(`Backup succeeded: ${finalPath} (${sizeBytes} bytes, copy=${copyStatus}, pruned=${prunedCount})`);
  } catch (err) {
    const message = redactSecrets(err?.message || String(err), secrets);
    const finishedAt = new Date();
    if (runDoc) {
      try {
        await BackupRun.updateOne(
          { _id: runDoc._id },
          {
            $set: {
              status: 'failed',
              finishedAt,
              fileName,
              sizeBytes,
              copiedTo,
              copyStatus,
              prunedCount,
              error: message,
            },
          }
        );
      } catch {}
    }

    appendBackupLog(logPath, {
      status: 'failed',
      fileName,
      sizeBytes,
      copyStatus,
      prunedCount,
      error: message,
    }, secrets);

    console.error(`Backup failed: ${message}`);
    process.exitCode = 1;
  } finally {
    if (tempPlain && fs.existsSync(tempPlain)) {
      try { fs.unlinkSync(tempPlain); } catch {}
    }
    if (dbConnected) {
      try { await mongoose.disconnect(); } catch {}
    }
  }
}

main();
