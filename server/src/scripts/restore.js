const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { getConfig } = require('../config');
const { decryptFile, findMongoTool, dbNameFromUri, redactSecrets } = require('../backupUtils');

function parseArgs(argv) {
  const args = { drop: false };
  for (const raw of argv) {
    if (raw.startsWith('--file=')) args.file = raw.slice('--file='.length).trim();
    else if (raw.startsWith('--uri=')) args.uri = raw.slice('--uri='.length).trim();
    else if (raw.startsWith('--confirm=')) args.confirm = raw.slice('--confirm='.length).trim();
    else if (raw.startsWith('--nsFrom=')) args.nsFrom = raw.slice('--nsFrom='.length).trim();
    else if (raw.startsWith('--nsTo=')) args.nsTo = raw.slice('--nsTo='.length).trim();
    else if (raw === '--drop') args.drop = true;
  }
  return args;
}

async function main() {
  const cfg = getConfig();
  const args = parseArgs(process.argv.slice(2));
  const password = cfg.backup.password;

  if (!args.file || !args.uri) {
    console.error('Usage: node server/src/scripts/restore.js --file=<archive.enc> --uri=<target-mongodb-uri> --confirm=RESTORE [--drop] [--nsFrom=db.* --nsTo=target.*]');
    process.exit(1);
  }
  const filePath = path.resolve(args.file);
  if (!fs.existsSync(filePath)) {
    console.error(`Backup file not found: ${filePath}`);
    process.exit(1);
  }
  if (!password || password.length < 8) {
    console.error('BACKUP_PASSWORD must be set in .env (at least 8 characters) to decrypt this archive.');
    process.exit(1);
  }

  const targetDb = dbNameFromUri(args.uri);
  if (args.confirm !== 'RESTORE') {
    console.error(`REFUSED: Manual confirmation required. Verify target DB "${targetDb || '(unspecified)'}" and re-run with --confirm=RESTORE`);
    process.exit(1);
  }

  const bin = findMongoTool('mongorestore');
  if (!bin) {
    console.error('mongorestore was not found. Install MongoDB Database Tools and add it to PATH.');
    process.exit(1);
  }

  const tempPlain = path.join(os.tmpdir(), `pharmacy-restore-${process.pid}-${Date.now()}.archive.gz`);
  try {
    console.log(`Decrypting archive ${path.basename(filePath)}...`);
    await decryptFile(filePath, tempPlain, password);

    let mongorestoreUri = args.uri;
    if (args.nsFrom && args.nsTo) {
      // MongoDB mongorestore filters by the DB path inside --uri; strip it when remapping namespaces.
      try {
        const parsed = new URL(args.uri);
        parsed.pathname = '/';
        mongorestoreUri = parsed.toString();
      } catch {}
    }

    const restoreArgs = [`--uri=${mongorestoreUri}`, '--gzip', `--archive=${tempPlain}`];
    if (args.drop) restoreArgs.push('--drop');
    if (args.nsFrom && args.nsTo) {
      restoreArgs.push(`--nsInclude=${args.nsFrom}`, `--nsFrom=${args.nsFrom}`, `--nsTo=${args.nsTo}`);
    }

    console.log(`Restoring into database "${targetDb || '(from URI)'}"...`);
    const result = spawnSync(bin, restoreArgs, { encoding: 'utf8' });
    const summaryText = redactSecrets(`${result.stdout || ''}\n${result.stderr || ''}`.trim(), [password, args.uri]);
    if (result.status !== 0) {
      throw new Error(`mongorestore failed: ${summaryText || `exit code ${result.status}`}`);
    }
    if (summaryText) console.log(summaryText);
    console.log(`Restore succeeded into database "${targetDb || '(from URI)'}".`);
  } catch (err) {
    console.error(`Restore failed: ${redactSecrets(err?.message || String(err), [password, args.uri])}`);
    process.exitCode = 1;
  } finally {
    if (fs.existsSync(tempPlain)) {
      try { fs.unlinkSync(tempPlain); } catch {}
    }
  }
}

main();
