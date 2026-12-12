#!/usr/bin/env node
/**
 * Online backup of the SQLite database.
 * Not scheduled and not run by CI. Run it by hand.
 *
 *   DB_PATH=./data/accelerator.db node scripts/backup-sqlite.js
 *   node scripts/backup-sqlite.js /secure/backups/accelerator.db
 *
 * The copy still holds encrypted refresh tokens. Store it like the live
 * database. This script does not decrypt anything and does not print rows.
 */
const fs = require('fs');
const path = require('path');

function defaultDest(sourcePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.basename(sourcePath, path.extname(sourcePath));
  return path.join(path.dirname(sourcePath), 'backups', `${base}-${stamp}.db`);
}

async function backupDatabase(sourcePath, destPath) {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    throw new Error('Database file was not found. Set DB_PATH to the live database.');
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const Database = require('better-sqlite3');
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    await source.backup(destPath);
  } finally {
    source.close();
  }
  return destPath;
}

async function main(argv = process.argv, env = process.env) {
  const sourcePath = path.resolve(env.DB_PATH || './data/accelerator.db');
  const destPath = path.resolve(argv[2] || defaultDest(sourcePath));
  if (destPath === sourcePath) {
    console.error('Refusing to write the backup on top of the live database.');
    return 1;
  }
  try {
    await backupDatabase(sourcePath, destPath);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  console.log(`Backup written to ${destPath}`);
  console.log('The copy still contains encrypted refresh tokens. Store it with the same care as the live database. This script is not scheduled.');
  return 0;
}

if (require.main === module) {
  require('dotenv').config();
  main().then((code) => process.exit(code));
}

module.exports = { backupDatabase, main, defaultDest };
