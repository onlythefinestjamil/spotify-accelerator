/**
 * db.js — SQLite database for the Spotify Accelerator Platform.
 * Stores authorized users' refresh tokens (encrypted) and tracks release history.
 */
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const logger = require('./logger');
require('dotenv').config();

const DB_PATH = process.env.DB_PATH || './data/accelerator.db';

// Fail closed. A missing key used to fall back to a new random key on every
// boot, which made stored refresh tokens unreadable. A short key throws inside
// AES-GCM. Refuse to start in either case.
function assertEncryptionKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error(
      'TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes). The server will not start with a missing, short, or randomly generated key. Generate one with: openssl rand -hex 32',
    );
  }
  return key;
}

const ENCRYPTION_KEY = assertEncryptionKey(process.env.TOKEN_ENCRYPTION_KEY);

// Ensure data directory exists
const dbDir = path.dirname(DB_PATH);
if (dbDir && !fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ---------------------------------------------------------------------------
// Encryption helpers — AES-256-GCM for refresh tokens at rest
// ---------------------------------------------------------------------------
function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(
    'aes-256-gcm',
    Buffer.from(ENCRYPTION_KEY, 'hex'),
    iv,
    { authTagLength: 16 },
  );
  let encrypted = cipher.update(text, 'utf8');
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${encrypted.toString('hex')}:${authTag.toString('hex')}`;
}

function decrypt(encryptedString) {
  try {
    if (typeof encryptedString !== 'string' || !encryptedString) return null;
    const parts = encryptedString.split(':');
    if (parts.length !== 3) return null;
    const [ivHex, dataHex, tagHex] = parts;
    // A short GCM tag is not authenticated. Require the 16-byte tag this app writes.
    if (!/^[0-9a-fA-F]{32}$/.test(ivHex)) return null;
    if (!/^[0-9a-fA-F]+$/.test(dataHex) || dataHex.length % 2 !== 0) return null;
    if (!/^[0-9a-fA-F]{32}$/.test(tagHex)) return null;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      Buffer.from(ENCRYPTION_KEY, 'hex'),
      Buffer.from(ivHex, 'hex'),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    let decrypted = decipher.update(Buffer.from(dataHex, 'hex'));
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    logger.error('refresh token could not be decrypted');
    return null;
  }
}

// ---------------------------------------------------------------------------
// Schema migration
// ---------------------------------------------------------------------------
function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      spotify_id TEXT UNIQUE NOT NULL,
      display_name TEXT,
      email TEXT,
      refresh_token_enc TEXT,
      country TEXT,
      product TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_auto_save DATETIME,
      follower_count INTEGER DEFAULT 0,
      session_token_hash TEXT
    );

    CREATE TABLE IF NOT EXISTS saved_tracks (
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

    CREATE TABLE IF NOT EXISTS save_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      track_id TEXT NOT NULL,
      saved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'pending',
      error TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (track_id) REFERENCES saved_tracks(track_id)
    );

    CREATE TABLE IF NOT EXISTS popularity_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL,
      popularity INTEGER NOT NULL,
      snapshot_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (track_id) REFERENCES saved_tracks(track_id)
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT,
      track_name TEXT,
      alert_type TEXT NOT NULL,
      message TEXT NOT NULL,
      triggered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      notified INTEGER DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_saved_tracks_release ON saved_tracks(release_date);
    CREATE INDEX IF NOT EXISTS idx_save_events_user ON save_events(user_id);
    CREATE INDEX IF NOT EXISTS idx_popularity_track ON popularity_snapshots(track_id);

    CREATE TABLE IF NOT EXISTS dashboard_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some((column) => column.name === 'session_token_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN session_token_hash TEXT');
  }
  relaxUserColumns();
  logger.info('database migration complete');
}

// Older databases required a refresh token and stored email, country, and
// product. Those profile fields are no longer returned by Spotify, and a
// missing refresh token must not abort OAuth. Rebuild once so the token
// column can be null, and clear the removed profile fields.
function relaxUserColumns() {
  const columns = db.prepare('PRAGMA table_info(users)').all();
  const token = columns.find((column) => column.name === 'refresh_token_enc');
  if (!token || token.notnull === 0) {
    db.exec('UPDATE users SET email = NULL, country = NULL, product = NULL');
    return;
  }

  const rebuild = db.transaction(() => {
    db.exec(`
      CREATE TABLE users_relaxed (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        spotify_id TEXT UNIQUE NOT NULL,
        display_name TEXT,
        email TEXT,
        refresh_token_enc TEXT,
        country TEXT,
        product TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_auto_save DATETIME,
        follower_count INTEGER DEFAULT 0,
        session_token_hash TEXT
      );
      INSERT INTO users_relaxed (
        id, spotify_id, display_name, email, refresh_token_enc, country, product,
        created_at, last_seen, last_auto_save, follower_count, session_token_hash
      )
      SELECT
        id, spotify_id, display_name, NULL, refresh_token_enc, NULL, NULL,
        created_at, last_seen, last_auto_save, follower_count, session_token_hash
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_relaxed RENAME TO users;
    `);
  });

  db.pragma('foreign_keys = OFF');
  try {
    rebuild();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

migrate();

// ---------------------------------------------------------------------------
// Data access functions
// ---------------------------------------------------------------------------
module.exports = {
  db,
  encrypt,
  decrypt,

  // ---- Users ----
  upsertUser(spotifyId, { displayName, refreshToken } = {}) {
    const enc = typeof refreshToken === 'string' && refreshToken.length > 0
      ? encrypt(refreshToken)
      : null;
    const existing = db.prepare('SELECT id FROM users WHERE spotify_id = ?').get(spotifyId);
    if (existing) {
      if (enc) {
        db.prepare(`
          UPDATE users SET
            display_name = COALESCE(?, display_name),
            email = NULL,
            refresh_token_enc = ?,
            country = NULL,
            product = NULL,
            last_seen = CURRENT_TIMESTAMP
          WHERE spotify_id = ?
        `).run(displayName || null, enc, spotifyId);
      } else {
        db.prepare(`
          UPDATE users SET
            display_name = COALESCE(?, display_name),
            email = NULL,
            country = NULL,
            product = NULL,
            last_seen = CURRENT_TIMESTAMP
          WHERE spotify_id = ?
        `).run(displayName || null, spotifyId);
      }
      return existing.id;
    }
    const result = db.prepare(`
      INSERT INTO users (spotify_id, display_name, email, refresh_token_enc, country, product)
      VALUES (?, ?, NULL, ?, NULL, NULL)
    `).run(spotifyId, displayName || null, enc);
    return result.lastInsertRowid;
  },

  getRefreshToken(userId) {
    const row = db.prepare('SELECT refresh_token_enc FROM users WHERE id = ?').get(userId);
    if (!row) return null;
    return decrypt(row.refresh_token_enc);
  },

  getRefreshTokenBySpotifyId(spotifyId) {
    const row = db.prepare('SELECT refresh_token_enc FROM users WHERE spotify_id = ?').get(spotifyId);
    if (!row) return null;
    return decrypt(row.refresh_token_enc);
  },

  getAllUsers() {
    return db.prepare('SELECT id, spotify_id, display_name, created_at, last_seen, last_auto_save FROM users').all();
  },

  getUserIdCount() {
    return db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  },

  updateUserLastAutoSave(userId) {
    db.prepare('UPDATE users SET last_auto_save = CURRENT_TIMESTAMP WHERE id = ?').run(userId);
  },

  updateRefreshToken(userId, refreshToken) {
    if (!refreshToken) return false;
    const enc = encrypt(refreshToken);
    const result = db.prepare('UPDATE users SET refresh_token_enc = ? WHERE id = ?').run(enc, userId);
    return result.changes > 0;
  },

  deleteUserBySpotifyId(spotifyId) {
    const user = db.prepare('SELECT id FROM users WHERE spotify_id = ?').get(spotifyId);
    if (!user) return false;
    const remove = db.transaction((id) => {
      db.prepare('DELETE FROM save_events WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });
    remove(user.id);
    return true;
  },

  createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    db.prepare('UPDATE users SET session_token_hash = ? WHERE id = ?').run(hash, userId);
    return token;
  },

  userForSession(token) {
    if (!token || typeof token !== 'string') return null;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    return db.prepare(
      'SELECT id, spotify_id FROM users WHERE session_token_hash = ?',
    ).get(hash) || null;
  },

  // One dashboard session. A new login replaces the previous cookie.
  // The cookie value is random. The raw DASHBOARD_TOKEN is not stored.
  createDashboardSession(ttlMs = 12 * 60 * 60 * 1000) {
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = Date.now() + ttlMs;
    const replace = db.transaction(() => {
      db.prepare('DELETE FROM dashboard_sessions').run();
      db.prepare('INSERT INTO dashboard_sessions (token_hash, expires_at) VALUES (?, ?)').run(hash, expiresAt);
    });
    replace();
    return token;
  },

  dashboardSessionValid(token) {
    if (!token || typeof token !== 'string') return false;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const row = db.prepare('SELECT expires_at FROM dashboard_sessions WHERE token_hash = ?').get(hash);
    return Boolean(row && Number(row.expires_at) > Date.now());
  },

  // ---- Tracks ----
  upsertTrack(track) {
    db.prepare(`
      INSERT INTO saved_tracks (track_id, track_name, track_uri, album_id, release_date, popularity, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(track_id) DO UPDATE SET
        track_name = COALESCE(excluded.track_name, saved_tracks.track_name),
        track_uri = COALESCE(excluded.track_uri, saved_tracks.track_uri),
        album_id = COALESCE(excluded.album_id, saved_tracks.album_id),
        release_date = COALESCE(excluded.release_date, saved_tracks.release_date),
        popularity = excluded.popularity,
        duration_ms = COALESCE(excluded.duration_ms, saved_tracks.duration_ms),
        last_checked = CURRENT_TIMESTAMP
    `).run(
      track.id, track.name, track.uri,
      track.album_id, track.release_date, track.popularity || 0,
      track.duration_ms,
    );
  },

  getTrack(trackId) {
    return db.prepare('SELECT * FROM saved_tracks WHERE track_id = ?').get(trackId);
  },

  getAllTracks() {
    return db.prepare('SELECT * FROM saved_tracks ORDER BY release_date DESC').all();
  },

  getKnownTrackIds() {
    const rows = db.prepare('SELECT track_id FROM saved_tracks').all();
    return new Set(rows.map((r) => r.track_id));
  },

  getTracksAfterDate(dateStr) {
    return db.prepare('SELECT * FROM saved_tracks WHERE release_date >= ? ORDER BY release_date DESC').all(dateStr);
  },

  // ---- Save events ----
  recordSaveEvent(userId, trackId, status, error) {
    db.prepare(`
      INSERT INTO save_events (user_id, track_id, status, error)
      VALUES (?, ?, ?, ?)
    `).run(userId, trackId, status, error || null);
  },

  getSaveEventStats() {
    const total = db.prepare('SELECT COUNT(*) as count FROM save_events').get().count;
    const succeeded = db.prepare("SELECT COUNT(*) as count FROM save_events WHERE status = 'success'").get().count;
    const pending = db.prepare("SELECT COUNT(*) as count FROM save_events WHERE status = 'pending'").get().count;
    const failed = db.prepare("SELECT COUNT(*) as count FROM save_events WHERE status = 'failed'").get().count;
    return { total, succeeded, pending, failed };
  },

  // ---- Popularity snapshots ----
  recordPopularity(trackId, popularity) {
    db.prepare(`
      INSERT INTO popularity_snapshots (track_id, popularity)
      VALUES (?, ?)
    `).run(trackId, popularity);
    db.prepare('UPDATE saved_tracks SET popularity = ? WHERE track_id = ?').run(popularity, trackId);
  },

  getPopularityHistory(trackId) {
    return db.prepare(`
      SELECT popularity, snapshot_at FROM popularity_snapshots
      WHERE track_id = ? ORDER BY snapshot_at ASC
    `).all(trackId);
  },

  // ---- Alerts ----
  recordAlert(alertType, trackId, trackName, message) {
    db.prepare(`
      INSERT INTO alerts (alert_type, track_id, track_name, message)
      VALUES (?, ?, ?, ?)
    `).run(alertType, trackId, trackName, message);
  },

  getUnnotifiedAlerts() {
    return db.prepare('SELECT * FROM alerts WHERE notified = 0 ORDER BY triggered_at DESC').all();
  },

  markAlertsNotified() {
    db.prepare('UPDATE alerts SET notified = 1 WHERE notified = 0').run();
  },

  getRecentAlerts(limit = 20) {
    return db.prepare('SELECT * FROM alerts ORDER BY triggered_at DESC LIMIT ?').all(limit);
  },

  hasAlert(trackId, alertType) {
    const row = db.prepare(
      'SELECT id FROM alerts WHERE track_id = ? AND alert_type = ? LIMIT 1',
    ).get(trackId, alertType);
    return Boolean(row);
  },

  // ---- Dashboard stats ----
  getDashboardStats() {
    const userCount = this.getUserIdCount();
    const trackCount = db.prepare('SELECT COUNT(*) as count FROM saved_tracks').get().count;
    const saves = this.getSaveEventStats();
    const topTracks = db.prepare(`
      SELECT track_id, track_name, release_date, duration_ms
      FROM saved_tracks ORDER BY release_date DESC LIMIT 10
    `).all();
    const recentUsers = db.prepare(`
      SELECT display_name, created_at
      FROM users ORDER BY created_at DESC LIMIT 10
    `).all();
    const alertCount = db.prepare('SELECT COUNT(*) as count FROM alerts WHERE notified = 0').get().count;
    return { userCount, trackCount, saves, topTracks, recentUsers, alertCount };
  },
};
