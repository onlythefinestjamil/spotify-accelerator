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
delete process.env.ALERT_WEBHOOK_URL;

const db = require('../db');
const { runAutoSave } = require('../jobs/auto-save');
const { runPopularityMonitor } = require('../jobs/popularity-monitor');

function resetTables() {
  db.db.exec('DELETE FROM save_events');
  db.db.exec('DELETE FROM popularity_snapshots');
  db.db.exec('DELETE FROM alerts');
  db.db.exec('DELETE FROM saved_tracks');
  db.db.exec('DELETE FROM users');
}

function user(spotifyId) {
  return db.upsertUser(spotifyId, {
    displayName: spotifyId,
    email: null,
    refreshToken: 'original-refresh',
    country: 'US',
    product: 'free',
  });
}

describe('background jobs', { concurrency: false }, () => {
  it('stores a rotated refresh token', async () => {
    resetTables();
    user('saver');
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken() {
        return { access_token: 'access', refresh_token: 'rotated-token' };
      },
      async getArtistTracks() {
        return [{
          id: 't1',
          name: 'Song',
          uri: 'spotify:track:t1',
          album_id: 'a1',
          release_date: '2026-02-01',
          popularity: 4,
          duration_ms: 180000,
        }];
      },
      async saveTracks() {
        return { savedIds: ['t1'], failedIds: [] };
      },
      async getTracksPopularity() {
        return [{ id: 't1', popularity: 4, name: 'Song' }];
      },
    };

    const result = await runAutoSave({ spotify: api, db });
    assert.equal(result.newTracks, 1);
    const row = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('saver');
    assert.equal(db.getRefreshToken(row.id), 'rotated-token');
  });

  it('does not recurse when the artist catalogue is empty', { timeout: 3000 }, async () => {
    resetTables();
    user('watcher');
    let calls = 0;
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken() {
        return { access_token: 'access', refresh_token: 'rotated-pop' };
      },
      async getArtistTracks() {
        calls += 1;
        return [];
      },
      async getTracksPopularity() {
        throw new Error('should not check popularity');
      },
    };
    const result = await runPopularityMonitor({ spotify: api, db });
    assert.equal(calls, 1);
    assert.deepEqual(result, { checked: 0, alerts: 0 });
    const row = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('watcher');
    assert.equal(db.getRefreshToken(row.id), 'rotated-pop');
  });

  it('alerts once when a track stays above the threshold', async () => {
    resetTables();
    user('alerter');
    db.upsertTrack({
      id: 'hot',
      name: 'Hot',
      uri: 'spotify:track:hot',
      album_id: 'a',
      release_date: '2026-03-01',
      popularity: 1,
      duration_ms: 1000,
    });
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken() {
        return { access_token: 'access' };
      },
      async getArtistTracks() {
        throw new Error('catalogue should already be loaded');
      },
      async getTracksPopularity() {
        return [{ id: 'hot', name: 'Hot', popularity: 25 }];
      },
    };
    await runPopularityMonitor({ spotify: api, db });
    await runPopularityMonitor({ spotify: api, db });
    const count = db.db.prepare(
      "SELECT COUNT(*) AS count FROM alerts WHERE track_id = 'hot' AND alert_type = 'popularity_20'",
    ).get().count;
    assert.equal(count, 1);
  });

  after(() => {
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});
