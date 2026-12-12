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
 * A fifo, device, or /proc path is refused so the copy cannot block.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_TIMEOUT_MS = 120000;

function defaultDest(sourcePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.basename(sourcePath, path.extname(sourcePath));
  return path.join(path.dirname(sourcePath), 'backups', `${base}-${stamp}.db`);
}

function backupTimeoutMs(value) {
  if (value == null || value === '') return DEFAULT_TIMEOUT_MS;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error('BACKUP_TIMEOUT_MS must be a non-negative number of milliseconds.');
  }
  return parsed;
}

function isVirtualPath(filePath) {
  const normalized = path.resolve(filePath);
  return ['/proc', '/dev', '/sys'].some((root) => normalized === root || normalized.startsWith(`${root}/`));
}

function existingAncestor(dir) {
  let current = path.resolve(dir);
  const root = path.parse(current).root;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return root;
    current = parent;
  }
  return current;
}

function assertBackupDestination(destPath) {
  const resolved = path.resolve(String(destPath || ''));
  if (!path.parse(resolved).base || isVirtualPath(resolved)) {
    throw new Error('Backup destination must be a regular file.');
  }
  const parent = path.dirname(resolved);
  if (isVirtualPath(parent)) {
    throw new Error('Backup destination must be a regular file.');
  }
  const ancestor = existingAncestor(parent);
  let ancestorReal;
  try {
    ancestorReal = fs.realpathSync(ancestor);
  } catch {
    throw new Error('Backup directory was not found.');
  }
  if (isVirtualPath(ancestorReal) || !fs.statSync(ancestorReal).isDirectory()) {
    throw new Error('Backup destination must be a regular file.');
  }
  if (fs.existsSync(parent)) {
    const realParent = fs.realpathSync(parent);
    if (isVirtualPath(realParent) || !fs.statSync(realParent).isDirectory()) {
      throw new Error('Backup destination must be a regular file.');
    }
  }
  let listed;
  try {
    listed = fs.lstatSync(resolved);
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  let target = resolved;
  if (listed.isSymbolicLink()) {
    try {
      target = fs.realpathSync(resolved);
    } catch {
      throw new Error('Backup destination must be a regular file.');
    }
  }
  if (isVirtualPath(target) || !fs.statSync(target).isFile()) {
    throw new Error('Backup destination must be a regular file.');
  }
}

function quoteTable(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error('Backup has an unexpected table name. Nothing was changed.');
  }
  return `"${name}"`;
}

function tableCounts(database) {
  const names = database.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).pluck().all();
  const counts = {};
  for (const name of names) {
    counts[name] = database.prepare(`SELECT COUNT(*) AS count FROM ${quoteTable(name)}`).get().count;
  }
  return counts;
}

function verifyBackup(sourcePath, destPath) {
  const Database = require('better-sqlite3');
  const backup = new Database(destPath, { readonly: true, fileMustExist: true });
  const live = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    const integrity = backup.prepare('PRAGMA integrity_check').pluck().all();
    if (integrity.length !== 1 || integrity[0] !== 'ok') {
      throw new Error('Backup failed PRAGMA integrity_check. Nothing was changed.');
    }
    const liveCounts = tableCounts(live);
    const backupCounts = tableCounts(backup);
    const names = [...new Set([...Object.keys(liveCounts), ...Object.keys(backupCounts)])].sort();
    for (const name of names) {
      if (liveCounts[name] !== backupCounts[name]) {
        throw new Error(`Backup row count for ${name} does not match the live database. Nothing was changed.`);
      }
    }
  } finally {
    backup.close();
    live.close();
  }
}

async function backupDatabase(sourcePath, destPath, options = {}) {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    throw new Error('Database file was not found. Set DB_PATH to the live database.');
  }
  const resolvedDest = path.resolve(destPath);
  assertBackupDestination(resolvedDest);
  fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
  const existed = fs.existsSync(resolvedDest);
  const timeoutMs = backupTimeoutMs(options.timeoutMs);
  const Database = require('better-sqlite3');
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
  const started = Date.now();
  try {
    await source.backup(resolvedDest, {
      progress() {
        if (Date.now() - started >= timeoutMs) {
          throw new Error(`Backup timed out after ${timeoutMs}ms.`);
        }
      },
    });
  } catch (err) {
    if (!existed) fs.rmSync(resolvedDest, { force: true });
    throw err;
  } finally {
    source.close();
  }
  return resolvedDest;
}

async function verifiedBackup(sourcePath, destPath, options = {}) {
  const resolvedDest = path.resolve(destPath);
  assertBackupDestination(resolvedDest);
  const partial = `${resolvedDest}.${process.pid}.partial`;
  assertBackupDestination(partial);
  try {
    await backupDatabase(sourcePath, partial, options);
    verifyBackup(sourcePath, partial);
    fs.renameSync(partial, resolvedDest);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  }
  return resolvedDest;
}

async function main(argv = process.argv, env = process.env) {
  const sourcePath = path.resolve(env.DB_PATH || './data/accelerator.db');
  const destPath = path.resolve(argv[2] || defaultDest(sourcePath));
  if (destPath === sourcePath) {
    console.error('Refusing to write the backup on top of the live database.');
    return 1;
  }
  try {
    await backupDatabase(sourcePath, destPath, { timeoutMs: env.BACKUP_TIMEOUT_MS });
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

module.exports = {
  backupDatabase,
  verifiedBackup,
  verifyBackup,
  assertBackupDestination,
  main,
  defaultDest,
  backupTimeoutMs,
};
