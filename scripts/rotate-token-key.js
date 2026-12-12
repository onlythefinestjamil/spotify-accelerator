#!/usr/bin/env node
/**
 * Re-encrypt stored refresh tokens from OLD_TOKEN_ENCRYPTION_KEY to
 * TOKEN_ENCRYPTION_KEY. Not scheduled and not part of CI.
 * Does not print token values.
 *
 *   OLD_TOKEN_ENCRYPTION_KEY=... TOKEN_ENCRYPTION_KEY=... node scripts/rotate-token-key.js
 *
 * Stop the server first. See docs/ops.md.
 */
const crypto = require('crypto');

function assertKey(name, value) {
  if (!/^[0-9a-fA-F]{64}$/.test(value || '')) {
    throw new Error(`${name} must be a 64-character hex string`);
  }
}

function encryptWith(keyHex, text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}:${cipher.getAuthTag().toString('hex')}`;
}

function decryptWith(keyHex, encryptedString) {
  if (typeof encryptedString !== 'string') return null;
  const parts = encryptedString.split(':');
  if (parts.length !== 3) return null;
  const [ivHex, dataHex, tagHex] = parts;
  if (!/^[0-9a-fA-F]{32}$/.test(ivHex) || !/^[0-9a-fA-F]{32}$/.test(tagHex)) return null;
  if (!/^[0-9a-fA-F]+$/.test(dataHex) || dataHex.length % 2 !== 0) return null;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      Buffer.from(keyHex, 'hex'),
      Buffer.from(ivHex, 'hex'),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function rotateTokens(db, oldKey, newKey) {
  const rows = db.prepare('SELECT id, refresh_token_enc FROM users').all();
  const update = db.prepare('UPDATE users SET refresh_token_enc = ? WHERE id = ?');
  let rotated = 0;
  let skipped = 0;
  const run = db.transaction(() => {
    for (const row of rows) {
      if (!row.refresh_token_enc) {
        skipped += 1;
        continue;
      }
      const plain = decryptWith(oldKey, row.refresh_token_enc);
      if (!plain) {
        skipped += 1;
        continue;
      }
      update.run(encryptWith(newKey, plain), row.id);
      rotated += 1;
    }
  });
  run();
  return { rotated, skipped };
}

function main(env = process.env) {
  let oldKey;
  let newKey;
  try {
    oldKey = String(env.OLD_TOKEN_ENCRYPTION_KEY || '').trim();
    newKey = String(env.TOKEN_ENCRYPTION_KEY || '').trim();
    assertKey('OLD_TOKEN_ENCRYPTION_KEY', oldKey);
    assertKey('TOKEN_ENCRYPTION_KEY', newKey);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  if (oldKey.toLowerCase() === newKey.toLowerCase()) {
    console.error('The new key matches the old key. Nothing was changed.');
    return 1;
  }
  const Database = require('better-sqlite3');
  const source = env.DB_PATH || './data/accelerator.db';
  let db;
  try {
    db = new Database(source, { fileMustExist: true });
  } catch {
    console.error('Database file was not found. Set DB_PATH. Nothing was changed.');
    return 1;
  }
  try {
    const result = rotateTokens(db, oldKey, newKey);
    console.log(`Rotated ${result.rotated} refresh token(s). Skipped ${result.skipped}. Token values were not printed.`);
    return 0;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { encryptWith, decryptWith, rotateTokens, main };
