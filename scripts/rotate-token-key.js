#!/usr/bin/env node
/**
 * Re-encrypt stored refresh tokens from OLD_TOKEN_ENCRYPTION_KEY to
 * TOKEN_ENCRYPTION_KEY. Not scheduled and not part of CI.
 * Does not print token values.
 *
 *   OLD_TOKEN_ENCRYPTION_KEY=... TOKEN_ENCRYPTION_KEY=... node scripts/rotate-token-key.js
 *   node scripts/rotate-token-key.js --allow-skips
 *   node scripts/rotate-token-key.js --force
 *
 * Stop the server first. The script copies the database and checks that copy
 * before rewriting. A skipped row rolls the rewrite back and exits non-zero
 * unless --allow-skips is set. See docs/ops.md.
 */
const crypto = require('crypto');
const { openAfterBackup } = require('./legacy-schema');
const { parseFlags } = require('./db-lock');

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

function rotateTokens(db, oldKey, newKey, options = {}) {
  const allowSkips = options.allowSkips === true;
  const rows = db.prepare('SELECT id, refresh_token_enc FROM users').all();
  const update = db.prepare('UPDATE users SET refresh_token_enc = ? WHERE id = ?');
  let rotated = 0;
  let empty = 0;
  let unreadable = 0;
  let applied;
  const run = db.transaction(() => {
    rotated = 0;
    empty = 0;
    unreadable = 0;
    for (const row of rows) {
      if (row.refresh_token_enc == null || row.refresh_token_enc === '') {
        empty += 1;
        continue;
      }
      const plain = decryptWith(oldKey, row.refresh_token_enc);
      if (!plain) {
        unreadable += 1;
        continue;
      }
      update.run(encryptWith(newKey, plain), row.id);
      rotated += 1;
    }
    if (empty + unreadable > 0 && !allowSkips) {
      const skippedRows = new Error('skipped');
      skippedRows.code = 'ROTATE_SKIPPED';
      throw skippedRows;
    }
  });
  try {
    run();
    applied = true;
  } catch (err) {
    if (err.code !== 'ROTATE_SKIPPED') throw err;
    applied = false;
  }
  return {
    rotated,
    skipped: empty + unreadable,
    empty,
    unreadable,
    applied,
  };
}

async function main(env = process.env, argv = []) {
  let oldKey;
  let newKey;
  let flags;
  try {
    oldKey = String(env.OLD_TOKEN_ENCRYPTION_KEY || '').trim();
    newKey = String(env.TOKEN_ENCRYPTION_KEY || '').trim();
    assertKey('OLD_TOKEN_ENCRYPTION_KEY', oldKey);
    assertKey('TOKEN_ENCRYPTION_KEY', newKey);
    flags = parseFlags(argv);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  if (oldKey.toLowerCase() === newKey.toLowerCase()) {
    console.error('The new key matches the old key. Nothing was changed.');
    return 1;
  }
  let opened;
  try {
    opened = await openAfterBackup(env, argv);
  } catch (err) {
    console.error(err.message);
    console.error('Nothing was rotated.');
    return 1;
  }
  try {
    const result = rotateTokens(opened.database, oldKey, newKey, flags);
    console.log(`Backup written to ${opened.backupPath}`);
    if (!result.applied) {
      console.error(`No tokens were rewritten. Skipped ${result.skipped} (${result.unreadable} unreadable, ${result.empty} empty). The rewrite was rolled back. Pass --allow-skips to rewrite the rows that can be read and leave the rest.`);
      return 1;
    }
    console.log(`Rotated ${result.rotated} refresh token(s). Skipped ${result.skipped} (${result.unreadable} unreadable, ${result.empty} empty). Token values were not printed.`);
    if (result.skipped > 0) {
      console.log('Skipped rows were left unchanged because --allow-skips was set.');
    }
    return 0;
  } catch (err) {
    console.error(err.message);
    console.error('Nothing further was rotated.');
    return 1;
  } finally {
    opened.database.close();
  }
}

if (require.main === module) {
  main(process.env, process.argv).then((code) => process.exit(code));
}

module.exports = { encryptWith, decryptWith, rotateTokens, main };
