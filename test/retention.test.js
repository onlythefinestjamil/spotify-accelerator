const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, after } = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-retain-'));
process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.DB_PATH = path.join(dataDir, 'test.db');
process.env.NODE_ENV = 'test';
delete process.env.SAVE_EVENT_RETENTION_DAYS;

const db = require('../db');
const { pruneSaveEvents, pruneSaveEventsIfConfigured, retentionDays } = require('../retention');

describe('save event retention', { concurrency: false }, () => {
  it('stays off unless a number of days is set', () => {
    assert.equal(retentionDays({}), 0);
    assert.equal(retentionDays({ SAVE_EVENT_RETENTION_DAYS: '0' }), 0);
    assert.equal(retentionDays({ SAVE_EVENT_RETENTION_DAYS: 'nope' }), null);
    const userId = db.upsertUser('fan', { displayName: 'Fan', refreshToken: 'refresh-token' });
    db.upsertTrack({
      id: 't1',
      name: 'Song',
      uri: 'spotify:track:t1',
      album_id: 'a',
      release_date: '2020-01-01',
      duration_ms: 1000,
    });
    db.recordSaveEvent(userId, 't1', 'success', null);
    db.db.prepare("UPDATE save_events SET saved_at = datetime('now', '-400 days')").run();
    assert.equal(pruneSaveEventsIfConfigured(db.db, {}), 0);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS count FROM save_events').get().count, 1);
    assert.equal(db.getRefreshToken(userId), 'refresh-token');
  });

  it('removes only save events older than the configured number of days', () => {
    const userId = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('fan').id;
    db.recordSaveEvent(userId, 't1', 'success', null);
    const removed = pruneSaveEvents(db.db, 30);
    assert.equal(removed, 1);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS count FROM save_events').get().count, 1);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
    assert.equal(db.getRefreshToken(userId), 'refresh-token');
  });

  after(() => {
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});