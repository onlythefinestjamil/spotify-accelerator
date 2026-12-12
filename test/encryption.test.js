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
      refreshToken: 'refresh-original',
    });
    assert.equal(db.getRefreshToken(userId), 'refresh-original');
    const fresh = db.db.prepare('SELECT email, country, product FROM users WHERE id = ?').get(userId);
    assert.equal(fresh.email, null);
    assert.equal(fresh.country, null);
    assert.equal(fresh.product, null);
    db.db.prepare('UPDATE users SET email = ?, country = ?, product = ? WHERE id = ?')
      .run('fan@example.com', 'US', 'premium', userId);
    db.upsertUser('fan-1', { displayName: 'Fan Again', refreshToken: 'refresh-original' });
    const profile = db.db.prepare('SELECT display_name, email, country, product FROM users WHERE id = ?').get(userId);
    assert.equal(profile.display_name, 'Fan Again');
    assert.equal(profile.email, 'fan@example.com');
    assert.equal(profile.country, 'US');
    assert.equal(profile.product, 'premium');

    assert.equal(db.decrypt('not-a-token'), null);
    assert.equal(db.decrypt(null), null);
    const stored = db.db.prepare('SELECT refresh_token_enc FROM users WHERE id = ?').get(userId);
    const parts = stored.refresh_token_enc.split(':');
    parts[2] = parts[2].endsWith('aa') ? `${parts[2].slice(0, -2)}bb` : `${parts[2].slice(0, -2)}aa`;
    assert.equal(db.decrypt(parts.join(':')), null);
    assert.equal(db.decrypt(`${parts[0]}:${parts[1]}:${parts[2].slice(0, 16)}`), null);
    assert.equal(db.decrypt(`${parts[0]}:${parts[1]}:${parts[2]}aa`), null);
    assert.equal(db.decrypt(stored.refresh_token_enc), 'refresh-original');
    assert.doesNotThrow(() => db.getRefreshToken(userId));
  });

  it('replaces a stored refresh token and deletes the user with their saves', () => {
    const userId = db.upsertUser('fan-2', {
      displayName: 'Other',
      refreshToken: 'refresh-old',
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

  it('keeps OAuth from crashing when the refresh token is missing', () => {
    const userId = db.upsertUser('fan-no-refresh', {
      displayName: 'No Refresh',
      refreshToken: undefined,
    });
    assert.equal(db.getRefreshToken(userId), null);
    assert.doesNotThrow(() => db.upsertUser('fan-no-refresh', {
      displayName: 'Still Here',
      refreshToken: null,
    }));
    assert.equal(db.getRefreshToken(userId), null);

    const kept = db.upsertUser('fan-1', { displayName: 'Fan', refreshToken: '' });
    assert.equal(db.getRefreshToken(kept), 'refresh-original');
    const profile = db.db.prepare('SELECT email, country, product FROM users WHERE id = ?').get(kept);
    assert.equal(profile.email, 'fan@example.com');
    assert.equal(profile.country, 'US');
    assert.equal(profile.product, 'premium');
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

  it('leaves legacy columns in place until an explicit migration', async () => {
    const oldPath = path.join(dataDir, 'old.db');
    const script = `
      const Database = require('better-sqlite3');
      const db = new Database(process.env.OLD_DB);
      db.exec(\`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          spotify_id TEXT UNIQUE NOT NULL,
          display_name TEXT,
          email TEXT,
          refresh_token_enc TEXT NOT NULL,
          country TEXT,
          product TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_auto_save DATETIME,
          follower_count INTEGER DEFAULT 0
        );
        INSERT INTO users (spotify_id, display_name, email, refresh_token_enc, country, product)
        VALUES ('old-fan', 'Old', 'old@example.com', 'iv:data:tag', 'US', 'premium');
        CREATE TABLE saved_tracks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          track_id TEXT NOT NULL,
          track_name TEXT,
          track_uri TEXT NOT NULL,
          album_id TEXT,
          release_date TEXT,
          popularity INTEGER DEFAULT 0,
          duration_ms INTEGER,
          first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_checked DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(track_id)
        );
        INSERT INTO saved_tracks (track_id, track_name, track_uri, release_date)
        VALUES ('t-old', 'Old Song', 'spotify:track:t-old', '2026-01-01');
        CREATE TABLE save_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          track_id TEXT NOT NULL,
          saved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          status TEXT DEFAULT 'pending',
          error TEXT,
          FOREIGN KEY (user_id) REFERENCES users(id),
          FOREIGN KEY (track_id) REFERENCES saved_tracks(track_id)
        );
        INSERT INTO save_events (user_id, track_id, status) VALUES (1, 't-old', 'success');
        CREATE TABLE popularity_snapshots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          track_id TEXT NOT NULL,
          popularity INTEGER NOT NULL
        );
        INSERT INTO popularity_snapshots (track_id, popularity) VALUES ('t-old', 40);
      \`);
      db.close();
    `;
    const created = spawnSync(process.execPath, ['-e', script], {
      cwd: ROOT,
      env: { ...process.env, OLD_DB: oldPath },
      encoding: 'utf8',
    });
    assert.equal(created.status, 0, created.stderr);

    const migrated = spawnSync(process.execPath, ['-e', `
      const db = require('./db');
      const token = db.db.prepare("PRAGMA table_info(users)").all().find((column) => column.name === 'refresh_token_enc');
      const row = db.db.prepare('SELECT email, country, product, refresh_token_enc FROM users WHERE spotify_id = ?').get('old-fan');
      const event = db.db.prepare('SELECT status FROM save_events WHERE track_id = ?').get('t-old');
      const track = db.db.prepare('SELECT track_name FROM saved_tracks WHERE track_id = ?').get('t-old');
      const columns = db.db.prepare('PRAGMA table_info(saved_tracks)').all().map((column) => column.name);
      const snapshots = db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'popularity_snapshots'").get();
      process.stdout.write('\\n__RESULT__' + JSON.stringify({ notnull: token.notnull, row, event, track, columns, snapshots: snapshots || null }));
      db.db.close();
    `], {
      cwd: ROOT,
      env: { ...process.env, DB_PATH: oldPath, TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32) },
      encoding: 'utf8',
    });
    assert.equal(migrated.status, 0, migrated.stderr);
    const marker = migrated.stdout.split('__RESULT__').pop();
    const payload = JSON.parse(marker);
    assert.equal(payload.notnull, 1);
    assert.equal(payload.row.email, 'old@example.com');
    assert.equal(payload.row.country, 'US');
    assert.equal(payload.row.product, 'premium');
    assert.equal(payload.row.refresh_token_enc, 'iv:data:tag');
    assert.equal(payload.event.status, 'success');
    assert.equal(payload.track.track_name, 'Old Song');
    assert.equal(payload.columns.includes('popularity'), true);
    assert.equal(payload.snapshots.name, 'popularity_snapshots');

    const { runDropPopularity, runClearProfile } = require('../scripts/legacy-schema');
    const dropBackup = path.join(dataDir, 'drop-backup.db');
    const clearBackup = path.join(dataDir, 'clear-backup.db');
    assert.equal(await runDropPopularity({ DB_PATH: oldPath, MIGRATE_BACKUP_PATH: dropBackup }), 0);
    assert.equal(await runClearProfile({ DB_PATH: oldPath, MIGRATE_BACKUP_PATH: clearBackup }), 0);

    const Database = require('better-sqlite3');
    const live = new Database(oldPath, { readonly: true });
    const token = live.prepare('PRAGMA table_info(users)').all().find((column) => column.name === 'refresh_token_enc');
    const row = live.prepare('SELECT email, country, product, refresh_token_enc FROM users WHERE spotify_id = ?').get('old-fan');
    const event = live.prepare('SELECT status FROM save_events WHERE track_id = ?').get('t-old');
    const track = live.prepare('SELECT track_name FROM saved_tracks WHERE track_id = ?').get('t-old');
    const columns = live.prepare('PRAGMA table_info(saved_tracks)').all().map((column) => column.name);
    const snapshots = live.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'popularity_snapshots'").get();
    live.close();
    assert.equal(token.notnull, 0);
    assert.equal(row.email, null);
    assert.equal(row.country, null);
    assert.equal(row.product, null);
    assert.equal(row.refresh_token_enc, 'iv:data:tag');
    assert.equal(event.status, 'success');
    assert.equal(track.track_name, 'Old Song');
    assert.equal(columns.includes('popularity'), false);
    assert.equal(snapshots, undefined);

    const backup = new Database(dropBackup, { readonly: true });
    const preserved = backup.prepare('SELECT email, refresh_token_enc FROM users WHERE spotify_id = ?').get('old-fan');
    const backupColumns = backup.prepare('PRAGMA table_info(saved_tracks)').all().map((column) => column.name);
    backup.close();
    assert.equal(preserved.email, 'old@example.com');
    assert.equal(preserved.refresh_token_enc, 'iv:data:tag');
    assert.equal(backupColumns.includes('popularity'), true);
  });

  after(() => {
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});
