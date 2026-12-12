const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { validateConfig } = require('../config');

const ROOT = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-config-'));

function baseEnv(extra = {}) {
  return {
    NODE_ENV: 'test',
    TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32),
    SPOTIFY_CLIENT_ID: 'client',
    SPOTIFY_CLIENT_SECRET: 'secret',
    ...extra,
  };
}

describe('config', () => {
  it('accepts a minimal test environment', () => {
    const config = validateConfig(baseEnv());
    assert.equal(config.nodeEnv, 'test');
    assert.equal(config.port, 3000);
    assert.equal(config.redirectUriDev, 'http://127.0.0.1:3000/callback');
    assert.equal(config.artistName, 'Juke The Movement');
  });

  it('lists every malformed value and does not repeat secrets', () => {
    const secret = 'secret-value-should-not-appear';
    assert.throws(() => validateConfig(baseEnv({
      NODE_ENV: 'production',
      SPOTIFY_CLIENT_SECRET: secret,
      REDIRECT_URI_PROD: 'not a url',
      REDIRECT_URI_DEV: 'ftp://files.example/callback',
      PORT: 'nope',
      SPOTIFY_MARKET: 'USA',
      CRON_TIMEZONE: 'Not/AZone',
      POPULARITY_MONITOR: 'maybe',
      LOG_LEVEL: 'loud',
      ALERT_WEBHOOK_URL: `http://hooks.example/${secret}`,
      CONTACT_EMAIL: 'not-an-email',
      CORS_ORIGINS: 'https://ok.example, javascript:alert(1)',
      PUBLIC_BASE_URL: 'not-a-url',
      DASHBOARD_LOGIN_MAX: '0',
      CRON_STARTUP_DELAY_MS: '-1',
    })), (err) => {
      assert.equal(err.code, 'CONFIG');
      assert.match(err.message, /Invalid configuration/);
      assert.match(err.message, /REDIRECT_URI_PROD/);
      assert.match(err.message, /REDIRECT_URI_DEV/);
      assert.match(err.message, /PORT/);
      assert.match(err.message, /SPOTIFY_MARKET/);
      assert.match(err.message, /CRON_TIMEZONE/);
      assert.match(err.message, /POPULARITY_MONITOR/);
      assert.match(err.message, /LOG_LEVEL/);
      assert.match(err.message, /ALERT_WEBHOOK_URL/);
      assert.match(err.message, /CONTACT_EMAIL/);
      assert.match(err.message, /CORS_ORIGINS/);
      assert.match(err.message, /PUBLIC_BASE_URL/);
      assert.match(err.message, /DASHBOARD_LOGIN_MAX/);
      assert.match(err.message, /CRON_STARTUP_DELAY_MS/);
      assert.equal(err.message.includes(secret), false);
      return true;
    });
  });

  it('requires a production redirect URI', () => {
    assert.throws(
      () => validateConfig(baseEnv({ NODE_ENV: 'production' })),
      /REDIRECT_URI_PROD is required/,
    );
  });

  it('refuses to boot the server when required values are missing', () => {
    const result = spawnSync(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'development',
        DB_PATH: path.join(dataDir, 'nope.db'),
        PORT: 'nope',
      },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /TOKEN_ENCRYPTION_KEY/);
    assert.match(result.stderr, /SPOTIFY_CLIENT_ID/);
    assert.match(result.stderr, /SPOTIFY_CLIENT_SECRET/);
    assert.match(result.stderr, /PORT/);
    assert.equal(result.stderr.includes('nope.db'), false);
  });
});