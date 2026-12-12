const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const Database = require('better-sqlite3');
const { backupDatabase, main } = require('../scripts/backup-sqlite');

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

    const refused = await main(['node', 'backup', source], { DB_PATH: source });
    assert.equal(refused, 1);
    const missing = await main(['node', 'backup', dest], { DB_PATH: path.join(dir, 'missing.db') });
    assert.equal(missing, 1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});