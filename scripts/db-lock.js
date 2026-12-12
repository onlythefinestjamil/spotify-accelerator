/**
 * Refuse a one-off database rewrite while another process has the file open.
 * --force skips the check. The running server does not use this module.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function parseFlags(argv = []) {
  const flags = { force: false, allowSkips: false };
  for (const arg of argv) {
    if (arg === '--force') flags.force = true;
    else if (arg === '--allow-skips') flags.allowSkips = true;
    else if (typeof arg === 'string' && arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}.`);
    }
  }
  return flags;
}

function readPid(file) {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8').trim());
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return pid;
  } catch {
    return null;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function pm2Notes(env) {
  const root = env.PM2_HOME || path.join(os.homedir(), '.pm2');
  const dir = path.join(root, 'pids');
  if (!fs.existsSync(dir)) return [];
  const notes = [];
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  for (const name of names) {
    if (!/^spotify-accelerator.*\.pid$/.test(name)) continue;
    const pid = readPid(path.join(dir, name));
    if (pid && isAlive(pid)) notes.push(`PM2 ${name} (${pid})`);
  }
  return notes;
}

function pidfileNotes(sourcePath, env) {
  const candidates = [];
  if (env.PIDFILE) candidates.push(env.PIDFILE);
  candidates.push(path.join(path.dirname(path.resolve(sourcePath)), 'spotify-accelerator.pid'));
  const notes = [];
  const seen = new Set();
  for (const file of candidates) {
    const resolved = path.resolve(file);
    if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
    seen.add(resolved);
    const pid = readPid(resolved);
    if (pid && isAlive(pid)) notes.push(`pidfile ${resolved} (${pid})`);
  }
  return notes;
}

function holderNotes(sourcePath, procRoot = '/proc') {
  if (!fs.existsSync(procRoot)) return [];
  let opened = path.resolve(sourcePath);
  try {
    opened = fs.realpathSync(sourcePath);
  } catch {
    // The path may not exist yet. The caller checks that separately.
  }
  const watched = new Set([opened, `${opened}-wal`, `${opened}-shm`]);
  let entries;
  try {
    entries = fs.readdirSync(procRoot);
  } catch {
    return [];
  }
  const notes = [];
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    if (pid === process.pid) continue;
    const fdDir = path.join(procRoot, name, 'fd');
    let fds;
    try {
      fds = fs.readdirSync(fdDir);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let target;
      try {
        target = fs.readlinkSync(path.join(fdDir, fd));
      } catch {
        continue;
      }
      if (target.endsWith(' (deleted)')) target = target.slice(0, -' (deleted)'.length);
      if (watched.has(target)) {
        notes.push(`pid ${pid}`);
        break;
      }
    }
  }
  return notes;
}

function probeExclusive(sourcePath) {
  const Database = require('better-sqlite3');
  const probe = new Database(sourcePath, { fileMustExist: true });
  try {
    probe.pragma('busy_timeout = 0');
    probe.exec('BEGIN EXCLUSIVE');
    probe.exec('ROLLBACK');
  } finally {
    probe.close();
  }
}

function assertDatabaseIdle(sourcePath, env = {}, options = {}) {
  if (options.force) return;
  const reasons = [
    ...pm2Notes(env),
    ...pidfileNotes(sourcePath, env),
    ...holderNotes(sourcePath, options.procRoot),
  ];
  if (reasons.length) {
    throw new Error(`Database is in use (${reasons.join('; ')}). Stop the server, or pass --force.`);
  }
  try {
    probeExclusive(sourcePath);
  } catch (err) {
    if (err.code === 'SQLITE_BUSY' || /locked|busy/i.test(err.message || '')) {
      throw new Error('Database is in use (SQLite lock). Stop the server, or pass --force.', { cause: err });
    }
    throw err;
  }
}

module.exports = {
  parseFlags,
  assertDatabaseIdle,
  holderNotes,
};
