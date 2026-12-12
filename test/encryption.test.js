const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, after } = require('node:test');

const ROOT = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-enc-'));
const dbPath = path.join(dataDir, 'test.db');

process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.DB_PATH = dbPath;
process.env.NODE_ENV = 'test';

const db = require('../db');

function runDbWithKey(key) {
  const env = { ...process.env, TOKEN_ENCRYPTION_KEY: key, DB_PATH: path.join(dataDir, 'rejected.db') };
  return spawnSync(process.execPath, ['-e', "require('./db.js')"], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
}

describe('encryption key fails closed', () => {
  it('refuses to start when TOKEN_ENCRYPTION_KEY is missing', () => {
    const result = runDbWithKey('');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /TOKEN_ENCRYPTION_KEY/);
  });

  it('refuses to start when TOKEN_ENCRYPTION_KEY is too short', () => {
    const result = runDbWithKey('abcd');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /TOKEN_ENCRYPTION_KEY/);
  });

  it('round-trips a refresh token and ignores bad ciphertext', () => {
    const userId = db.upsertUser('fan-1', {
      displayName: 'Fan',
      email: 'fan@example.com',
      refreshToken: 'refresh-original',
      country: 'US',
      product: 'premium',
    });
    assert.equal(db.getRefreshToken(userId), 'refresh-original');

    assert.equal(db.decrypt('not-a-token'), null);
    assert.equal(db.decrypt(null), null);
    const stored = db.db.prepare('SELECT refresh_token_enc FROM users WHERE id = ?').get(userId);
    const parts = stored.refresh_token_enc.split(':');
    parts[2] = parts[2].endsWith('aa') ? `${parts[2].slice(0, -2)}bb` : `${parts[2].slice(0, -2)}aa`;
    assert.equal(db.decrypt(parts.join(':')), null);
    assert.doesNotThrow(() => db.getRefreshToken(userId));
  });

  it('replaces a stored refresh token and deletes the user with their saves', () => {
    const userId = db.upsertUser('fan-2', {
      displayName: 'Other',
      email: null,
      refreshToken: 'refresh-old',
      country: 'US',
      product: 'free',
    });
    db.upsertTrack({
      id: 'track-1',
      name: 'Song',
      uri: 'spotify:track:track-1',
      album_id: 'album-1',
      release_date: '2026-01-01',
      popularity: 1,
      duration_ms: 1000,
    });
    db.recordSaveEvent(userId, 'track-1', 'success', null);
    assert.equal(db.updateRefreshToken(userId, 'refresh-new'), true);
    assert.equal(db.getRefreshToken(userId), 'refresh-new');

    assert.equal(db.deleteUserBySpotifyId('fan-2'), true);
    assert.equal(db.getRefreshToken(userId), null);
    assert.equal(db.deleteUserBySpotifyId('fan-2'), false);
    const events = db.db.prepare('SELECT COUNT(*) AS count FROM save_events WHERE user_id = ?').get(userId);
    assert.equal(events.count, 0);
  });

  it('rejects a save event whose user does not exist', () => {
    db.upsertTrack({
      id: 'track-fk',
      name: 'FK',
      uri: 'spotify:track:track-fk',
      album_id: 'album-fk',
      release_date: '2026-01-01',
      popularity: 1,
      duration_ms: 1000,
    });
    assert.throws(() => db.recordSaveEvent(999999, 'track-fk', 'failed', 'nope'));
  });

  after(() => {
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});
