const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const Database = require('better-sqlite3');
const { encryptWith, decryptWith, rotateTokens, main } = require('../scripts/rotate-token-key');

const OLD_KEY = 'ab'.repeat(32);
const NEXT_KEY = 'cd'.repeat(32);
const WRONG_KEY = 'ef'.repeat(32);

function quiet(fn) {
  const lines = [];
  const original = console.log;
  const originalError = console.error;
  console.log = (line) => lines.push(String(line));
  console.error = (line) => lines.push(String(line));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.log = original;
      console.error = originalError;
    })
    .then((result) => ({ result, lines }));
}

function makeDb(rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-rotate-'));
  const dbPath = path.join(dir, 'accelerator.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      refresh_token_enc TEXT
    );
  `);
  const insert = db.prepare('INSERT INTO users (refresh_token_enc) VALUES (?)');
  for (const value of rows) insert.run(value);
  db.close();
  return { dir, dbPath, backupPath: path.join(dir, 'backup.db'), home: path.join(dir, 'pm2') };
}

function envFor(made, oldKey, newKey) {
  return {
    OLD_TOKEN_ENCRYPTION_KEY: oldKey,
    TOKEN_ENCRYPTION_KEY: newKey,
    DB_PATH: made.dbPath,
    MIGRATE_BACKUP_PATH: made.backupPath,
    PM2_HOME: made.home,
  };
}

describe('token key rotation', () => {
  it('rewrites tokens when every row can be read', async () => {
    const secret = 'refresh-token-value-not-printed';
    const made = makeDb([encryptWith(OLD_KEY, secret)]);
    const { result: code, lines } = await quiet(() => main(envFor(made, OLD_KEY, NEXT_KEY), ['node', 'rotate']));
    assert.equal(code, 0);
    const check = new Database(made.dbPath, { readonly: true });
    const row = check.prepare('SELECT refresh_token_enc FROM users').get();
    check.close();
    assert.equal(decryptWith(NEXT_KEY, row.refresh_token_enc), secret);
    assert.equal(decryptWith(OLD_KEY, row.refresh_token_enc), null);
    const backup = new Database(made.backupPath, { readonly: true });
    const preserved = backup.prepare('SELECT refresh_token_enc FROM users').get();
    assert.equal(backup.prepare('PRAGMA integrity_check').pluck().get(), 'ok');
    backup.close();
    assert.equal(decryptWith(OLD_KEY, preserved.refresh_token_enc), secret);
    assert.equal(lines.join('\n').includes(secret), false);
    fs.rmSync(made.dir, { recursive: true, force: true });
  });

  it('exits non-zero and rolls back when a non-empty token cannot be read', async () => {
    const secret = 'still-on-the-old-key';
    const original = encryptWith(OLD_KEY, secret);
    const made = makeDb([original, null]);
    const opened = new Database(made.dbPath);
    const preview = rotateTokens(opened, WRONG_KEY, NEXT_KEY);
    opened.close();
    assert.equal(preview.applied, false);
    assert.equal(preview.unreadable, 1);
    assert.equal(preview.empty, 1);

    const { result: code, lines } = await quiet(() => main(envFor(made, WRONG_KEY, NEXT_KEY), ['node', 'rotate']));
    assert.equal(code, 1);
    const check = new Database(made.dbPath, { readonly: true });
    const row = check.prepare('SELECT refresh_token_enc FROM users WHERE refresh_token_enc IS NOT NULL').get();
    check.close();
    assert.equal(row.refresh_token_enc, original);
    assert.equal(fs.existsSync(made.backupPath), true);
    assert.equal(lines.join('\n').includes(secret), false);
    assert.match(lines.join('\n'), /rolled back/);
    fs.rmSync(made.dir, { recursive: true, force: true });
  });

  it('keeps a partial rewrite only when --allow-skips is set', async () => {
    const secret = 'readable-token';
    const made = makeDb([encryptWith(OLD_KEY, secret), null]);
    const blocked = await quiet(() => main(envFor(made, OLD_KEY, NEXT_KEY), ['node', 'rotate']));
    assert.equal(blocked.result, 1);
    const before = new Database(made.dbPath, { readonly: true });
    const unchanged = before.prepare('SELECT refresh_token_enc FROM users WHERE refresh_token_enc IS NOT NULL').get();
    before.close();
    assert.equal(decryptWith(OLD_KEY, unchanged.refresh_token_enc), secret);

    const allowed = await quiet(() => main(envFor(made, OLD_KEY, NEXT_KEY), ['node', 'rotate', '--allow-skips']));
    assert.equal(allowed.result, 0);
    const after = new Database(made.dbPath, { readonly: true });
    const row = after.prepare('SELECT refresh_token_enc FROM users WHERE refresh_token_enc IS NOT NULL').get();
    after.close();
    assert.equal(decryptWith(NEXT_KEY, row.refresh_token_enc), secret);
    assert.match(allowed.lines.join('\n'), /--allow-skips/);
    fs.rmSync(made.dir, { recursive: true, force: true });
  });

  it('refuses the same key, a missing database, and an unknown option', async () => {
    const made = makeDb([encryptWith(OLD_KEY, 'x')]);
    const same = await quiet(() => main(envFor(made, OLD_KEY, OLD_KEY.toUpperCase()), ['node', 'rotate']));
    assert.equal(same.result, 1);
    assert.equal(fs.existsSync(made.backupPath), false);
    const missing = await quiet(() => main({
      ...envFor(made, OLD_KEY, NEXT_KEY),
      DB_PATH: path.join(made.dir, 'missing.db'),
    }, ['node', 'rotate']));
    assert.equal(missing.result, 1);
    const unknown = await quiet(() => main(envFor(made, OLD_KEY, NEXT_KEY), ['node', 'rotate', '--nope']));
    assert.equal(unknown.result, 1);
    fs.rmSync(made.dir, { recursive: true, force: true });
  });

  it('refuses an open database unless --force is passed', async () => {
    const secret = 'force-me';
    const made = makeDb([encryptWith(OLD_KEY, secret)]);
    const holder = new Database(made.dbPath);
    holder.pragma('busy_timeout = 0');
    holder.exec('BEGIN EXCLUSIVE');
    const locked = await quiet(() => main(envFor(made, OLD_KEY, NEXT_KEY), ['node', 'rotate']));
    assert.equal(locked.result, 1);
    assert.match(locked.lines.join('\n'), /in use/);
    holder.exec('ROLLBACK');
    holder.close();

    const pidfile = path.join(made.dir, 'app.pid');
    const sleeper = spawn('sleep', ['30']);
    fs.writeFileSync(pidfile, String(sleeper.pid));
    try {
      const blocked = await quiet(() => main({
        ...envFor(made, OLD_KEY, NEXT_KEY),
        PIDFILE: pidfile,
      }, ['node', 'rotate']));
      assert.equal(blocked.result, 1);
      const forced = await quiet(() => main({
        ...envFor(made, OLD_KEY, NEXT_KEY),
        PIDFILE: pidfile,
      }, ['node', 'rotate', '--force']));
      assert.equal(forced.result, 0);
    } finally {
      sleeper.kill();
    }
    const check = new Database(made.dbPath, { readonly: true });
    const row = check.prepare('SELECT refresh_token_enc FROM users').get();
    check.close();
    assert.equal(decryptWith(NEXT_KEY, row.refresh_token_enc), secret);
    fs.rmSync(made.dir, { recursive: true, force: true });
  });
});
