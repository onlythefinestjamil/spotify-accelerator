const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const Database = require('better-sqlite3');
const { assertDatabaseIdle, holderNotes } = require('../scripts/db-lock');
const { runDropPopularity } = require('../scripts/legacy-schema');

function makeDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-lock-'));
  const dbPath = path.join(dir, 'accelerator.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, spotify_id TEXT, refresh_token_enc TEXT);
    CREATE TABLE save_events (id INTEGER PRIMARY KEY, user_id INTEGER, track_id TEXT);
    CREATE TABLE saved_tracks (id INTEGER PRIMARY KEY, track_id TEXT, popularity INTEGER);
    INSERT INTO users (spotify_id, refresh_token_enc) VALUES ('fan', 'tok');
    INSERT INTO save_events (user_id, track_id) VALUES (1, 't');
    INSERT INTO saved_tracks (track_id, popularity) VALUES ('t', 3);
  `);
  db.close();
  return { dir, dbPath };
}

describe('database in use', () => {
  it('stops a migration while SQLite is locked and continues after --force', async () => {
    const made = makeDb();
    const home = path.join(made.dir, 'pm2');
    const backup = path.join(made.dir, 'backup.db');
    const holder = new Database(made.dbPath);
    holder.pragma('busy_timeout = 0');
    holder.exec('BEGIN EXCLUSIVE');
    const lines = [];
    const original = console.error;
    console.error = (line) => lines.push(String(line));
    let locked;
    try {
      locked = await runDropPopularity({
        DB_PATH: made.dbPath,
        MIGRATE_BACKUP_PATH: backup,
        PM2_HOME: home,
      });
    } finally {
      console.error = original;
    }
    assert.equal(locked, 1);
    assert.match(lines.join('\n'), /in use/);
    assert.equal(fs.existsSync(backup), false);
    holder.close();
    const still = new Database(made.dbPath, { readonly: true });
    const names = still.prepare('PRAGMA table_info(saved_tracks)').all().map((column) => column.name);
    still.close();
    assert.equal(names.includes('popularity'), true);

    const fifo = path.join(made.dir, 'blocked.db');
    const madeFifo = spawnSync('mkfifo', [fifo]);
    assert.equal(madeFifo.status, 0);
    const started = Date.now();
    const refused = await runDropPopularity({
      DB_PATH: made.dbPath,
      MIGRATE_BACKUP_PATH: fifo,
      PM2_HOME: home,
    });
    assert.equal(refused, 1);
    assert.ok(Date.now() - started < 2000);
    const afterFifo = new Database(made.dbPath, { readonly: true });
    const fifoColumns = afterFifo.prepare('PRAGMA table_info(saved_tracks)').all().map((column) => column.name);
    afterFifo.close();
    assert.equal(fifoColumns.includes('popularity'), true);

    const code = await runDropPopularity({
      DB_PATH: made.dbPath,
      MIGRATE_BACKUP_PATH: backup,
      PM2_HOME: home,
    }, ['node', 'migrate', '--force']);
    assert.equal(code, 0);
    const live = new Database(made.dbPath, { readonly: true });
    const after = live.prepare('PRAGMA table_info(saved_tracks)').all().map((column) => column.name);
    const fan = live.prepare('SELECT refresh_token_enc FROM users').get();
    live.close();
    assert.equal(after.includes('popularity'), false);
    assert.equal(fan.refresh_token_enc, 'tok');
    fs.rmSync(made.dir, { recursive: true, force: true });
  });

  it('notices a PM2 pid, a pidfile, and an open file descriptor', async () => {
    const made = makeDb();
    const home = path.join(made.dir, 'empty-pm2');
    assert.doesNotThrow(() => assertDatabaseIdle(made.dbPath, { PM2_HOME: home }));

    const procRoot = path.join(made.dir, 'proc');
    fs.mkdirSync(path.join(procRoot, 'self', 'fd'), { recursive: true });
    assert.deepEqual(holderNotes(made.dbPath, procRoot), []);
    const fdDir = path.join(procRoot, '424242', 'fd');
    fs.mkdirSync(fdDir, { recursive: true });
    fs.symlinkSync(path.join(made.dir, 'other.txt'), path.join(fdDir, '1'));
    fs.writeFileSync(path.join(made.dir, 'other.txt'), 'x');
    assert.deepEqual(holderNotes(made.dbPath, procRoot), []);
    fs.symlinkSync(fs.realpathSync(made.dbPath), path.join(fdDir, '2'));
    assert.deepEqual(holderNotes(made.dbPath, procRoot), ['pid 424242']);
    assert.throws(() => assertDatabaseIdle(made.dbPath, { PM2_HOME: home }, { procRoot }), /pid 424242/);
    assert.doesNotThrow(() => assertDatabaseIdle(made.dbPath, { PM2_HOME: home }, { procRoot, force: true }));

    const sleeper = spawn('sleep', ['30']);
    const pidDir = path.join(made.dir, 'pm2', 'pids');
    fs.mkdirSync(pidDir, { recursive: true });
    fs.writeFileSync(path.join(pidDir, 'spotify-accelerator-0.pid'), String(sleeper.pid));
    fs.writeFileSync(path.join(pidDir, 'other.pid'), String(sleeper.pid));
    const pidfile = path.join(made.dir, 'spotify-accelerator.pid');
    try {
      assert.throws(
        () => assertDatabaseIdle(made.dbPath, { PM2_HOME: path.join(made.dir, 'pm2') }, { procRoot: path.join(made.dir, 'no-proc') }),
        /PM2/,
      );
      const exited = new Promise((resolve) => sleeper.once('exit', resolve));
      sleeper.kill();
      await exited;
      fs.writeFileSync(pidfile, String(sleeper.pid));
      assert.doesNotThrow(() => assertDatabaseIdle(made.dbPath, {
        PM2_HOME: path.join(made.dir, 'pm2'),
        PIDFILE: pidfile,
      }, { procRoot: path.join(made.dir, 'no-proc') }));
    } finally {
      sleeper.kill();
    }
    fs.rmSync(made.dir, { recursive: true, force: true });
  });
});
