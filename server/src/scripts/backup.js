const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { getConfig } = require('../config');

function findMongodump() {
  const pathCheck = spawnSync('mongodump', ['--version'], { shell: true, encoding: 'utf8' });
  if (pathCheck.status === 0) return 'mongodump';

  // Common Windows MongoDB Database Tools locations.
  const candidates = [
    'C:\\Program Files\\MongoDB\\Tools\\100\\bin\\mongodump.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongodump.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongodump.exe',
  ];
  return candidates.find(c => fs.existsSync(c)) || null;
}

function main() {
  const cfg = getConfig();
  const bin = findMongodump();
  if (!bin) {
    console.error('mongodump was not found. Install MongoDB Database Tools and add it to PATH.');
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.resolve(__dirname, '../../../backups', `pharmacy-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });

  const result = spawnSync(bin, [`--uri=${cfg.mongoUri}`, `--out=${outDir}`], {
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    console.error('Backup failed.');
    process.exit(result.status || 1);
  }
  console.log(`Backup written to ${outDir}`);
}

main();
