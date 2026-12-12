const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, after } = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-cron-'));
process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.DB_PATH = path.join(dataDir, 'cron.db');
process.env.NODE_ENV = 'test';
process.env.SPOTIFY_CLIENT_ID = 'test-client';
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
process.env.CRON_TIMEZONE = 'UTC';
process.env.CRON_STARTUP_DELAY_MS = '600000';
delete process.env.POPULARITY_MONITOR;

const cron = require('node-cron');
const db = require('../db');
const { startCronJobs } = require('../jobs/cron');

describe('node-cron', () => {
  it('accepts a 5-field schedule and an IANA timezone', () => {
    const task = cron.schedule('0 0 1 1 *', () => {}, {
      timezone: 'America/New_York',
      noOverlap: true,
    });
    assert.equal(typeof task.stop, 'function');
    task.stop();
    if (typeof task.destroy === 'function') task.destroy();
  });

  it('starts the daily auto-save job and stops it before the startup run', () => {
    const handle = startCronJobs();
    assert.equal(typeof handle.stop, 'function');
    handle.stop();
  });

  after(() => {
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
});