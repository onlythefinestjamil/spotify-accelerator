const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, after } = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-jobs-'));
process.env.TOKEN_ENCRYPTION_KEY = 'ef'.repeat(32);
process.env.DB_PATH = path.join(dataDir, 'test.db');
process.env.NODE_ENV = 'test';
process.env.SPOTIFY_ARTIST_ID = 'artist123';
const db = require('../db');
const { runAutoSave } = require('../jobs/auto-save');

function resetTables() {
  db.db.exec('DELETE FROM save_events');
  db.db.exec('DELETE FROM alerts');
  db.db.exec('DELETE FROM saved_tracks');
  db.db.exec('DELETE FROM users');
}

function user(spotifyId, refreshToken = 'original-refresh') {
  return db.upsertUser(spotifyId, {
    displayName: spotifyId,
    refreshToken,
  });
}

function track(id, name) {
  return {
    id,
    name,
    uri: `spotify:track:${id}`,
    album_id: 'a1',
    release_date: '2026-02-01',
    duration_ms: 180000,
  };
}

describe('background jobs', { concurrency: false }, () => {
  it('stores a rotated refresh token and counts a successful save', async () => {
    resetTables();
    user('saver');
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken() {
        return { access_token: 'access', refresh_token: 'rotated-token' };
      },
      async getArtistTracks() {
        return [track('t1', 'Song')];
      },
      async saveTracks() {
        return { savedIds: ['t1'], failedIds: [] };
      },
    };

    const result = await runAutoSave({ spotify: api, db });
    assert.deepEqual(result, { newTracks: 1, saved: 1, failed: 0 });
    const row = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('saver');
    assert.equal(db.getRefreshToken(row.id), 'rotated-token');
    const event = db.db.prepare('SELECT status FROM save_events WHERE user_id = ?').get(row.id);
    assert.equal(event.status, 'success');
  });

  it('counts saved and failed tracks and records a failed save event', async () => {
    resetTables();
    user('saver');
    user('no-token', null);
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken() {
        return { access_token: 'access' };
      },
      async getArtistTracks() {
        return [track('t1', 'Song'), track('t2', 'Other')];
      },
      async saveTracks() {
        return { savedIds: ['t1'], failedIds: ['t2'] };
      },
    };

    const result = await runAutoSave({ spotify: api, db });
    assert.equal(result.newTracks, 2);
    assert.equal(result.saved, 1);
    assert.equal(result.failed, 3);

    const saver = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('saver');
    const quiet = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('no-token');
    const saverRows = db.db.prepare(
      'SELECT track_id, status, error FROM save_events WHERE user_id = ? ORDER BY track_id',
    ).all(saver.id);
    assert.deepEqual(saverRows, [
      { track_id: 't1', status: 'success', error: null },
      { track_id: 't2', status: 'failed', error: 'spotify_rejected' },
    ]);
    const quietRows = db.db.prepare(
      'SELECT status, error FROM save_events WHERE user_id = ?',
    ).all(quiet.id);
    assert.equal(quietRows.length, 2);
    assert.equal(quietRows.every((row) => row.status === 'failed' && row.error === 'no_refresh_token'), true);
  });

  it('records a failed save event when the library call throws', async () => {
    resetTables();
    user('saver');
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken() {
        return { access_token: 'access' };
      },
      async getArtistTracks() {
        return [track('t1', 'Song')];
      },
      async saveTracks() {
        throw new Error('spotify down');
      },
    };
    const result = await runAutoSave({ spotify: api, db });
    assert.deepEqual(result, { newTracks: 1, saved: 0, failed: 1 });
    const event = db.db.prepare('SELECT status, error FROM save_events').get();
    assert.equal(event.status, 'failed');
    assert.equal(event.error, 'save_failed');
  });

  after(() => {
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});
