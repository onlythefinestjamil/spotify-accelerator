const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const Database = require('better-sqlite3');
const { backupDatabase, main, verifyBackup, verifiedBackup } = require('../scripts/backup-sqlite');

describe('sqlite backup', () => {
  it('copies the database and refuses to overwrite the live file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-backup-'));
    const source = path.join(dir, 'accelerator.db');
    const dest = path.join(dir, 'backups', 'copy.db');
    const db = new Database(source);
    db.exec('CREATE TABLE fans (id INTEGER); INSERT INTO fans (id) VALUES (7);');
    db.close();

    await backupDatabase(source, dest);
    const copy = new Database(dest, { readonly: true });
    assert.equal(copy.prepare('SELECT id FROM fans').get().id, 7);
    copy.close();

    verifyBackup(source, dest);
    const refused = await main(['node', 'backup', source], { DB_PATH: source });
    assert.equal(refused, 1);
    const missing = await main(['node', 'backup', dest], { DB_PATH: path.join(dir, 'missing.db') });
    assert.equal(missing, 1);

    const live = new Database(source);
    live.prepare('INSERT INTO fans (id) VALUES (8)').run();
    live.close();
    assert.throws(() => verifyBackup(source, dest), /row count/);

    const verified = path.join(dir, 'verified.db');
    await verifiedBackup(source, verified);
    const checked = new Database(verified, { readonly: true });
    assert.equal(checked.prepare('SELECT COUNT(*) AS count FROM fans').get().count, 2);
    checked.close();
    assert.equal(fs.existsSync(`${verified}.${process.pid}.partial`), false);

    const corrupt = path.join(dir, 'corrupt.db');
    fs.copyFileSync(verified, corrupt);
    const bytes = fs.readFileSync(corrupt);
    bytes[100] ^= 0xff;
    fs.writeFileSync(corrupt, bytes);
    assert.throws(() => verifyBackup(source, corrupt));

    const fifo = path.join(dir, 'fifo.db');
    const made = spawnSync('mkfifo', [fifo]);
    assert.equal(made.status, 0);
    const started = Date.now();
    await assert.rejects(() => backupDatabase(source, fifo), /regular file/);
    await assert.rejects(() => backupDatabase(source, '/proc/self/status'), /regular file/);
    await assert.rejects(() => backupDatabase(source, path.join(dir, 'slow.db'), { timeoutMs: 0 }), /timed out/);
    await assert.rejects(() => backupDatabase(source, path.join(dir, 'bad.db'), { timeoutMs: -1 }), /BACKUP_TIMEOUT_MS/);
    assert.ok(Date.now() - started < 2000);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});