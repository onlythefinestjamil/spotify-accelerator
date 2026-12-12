const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const Database = require('better-sqlite3');
const { encryptWith, decryptWith, rotateTokens, main } = require('../scripts/rotate-token-key');

describe('token key rotation', () => {
  it('rewrites tokens to the new key and does not print them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-rotate-'));
    const dbPath = path.join(dir, 'accelerator.db');
    const oldKey = 'ab'.repeat(32);
    const nextKey = 'cd'.repeat(32);
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        refresh_token_enc TEXT
      );
    `);
    const secret = 'refresh-token-value-not-printed';
    db.prepare('INSERT INTO users (refresh_token_enc) VALUES (?)').run(encryptWith(oldKey, secret));
    db.prepare('INSERT INTO users (refresh_token_enc) VALUES (NULL)').run();
    db.close();

    const lines = [];
    const original = console.log;
    const originalError = console.error;
    console.log = (line) => lines.push(String(line));
    console.error = (line) => lines.push(String(line));
    let code;
    try {
      const opened = new Database(dbPath);
      const result = rotateTokens(opened, oldKey, nextKey);
      opened.close();
      assert.deepEqual(result, { rotated: 1, skipped: 1 });
      code = main({
        OLD_TOKEN_ENCRYPTION_KEY: '11'.repeat(32),
        TOKEN_ENCRYPTION_KEY: '11'.repeat(32),
        DB_PATH: dbPath,
      });
    } finally {
      console.log = original;
      console.error = originalError;
    }
    assert.equal(code, 1);
    const check = new Database(dbPath, { readonly: true });
    const row = check.prepare('SELECT refresh_token_enc FROM users WHERE refresh_token_enc IS NOT NULL').get();
    check.close();
    assert.equal(decryptWith(nextKey, row.refresh_token_enc), secret);
    assert.equal(decryptWith(oldKey, row.refresh_token_enc), null);
    assert.equal(lines.join('\n').includes(secret), false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
