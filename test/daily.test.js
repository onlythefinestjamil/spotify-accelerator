const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const ROOT = path.join(__dirname, '..');

function runDaily(env) {
  return spawnSync(process.execPath, ['jobs/daily.js'], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DOTENV_CONFIG_PATH: path.join(os.tmpdir(), 'accel-missing-dotenv'),
      ...env,
    },
    encoding: 'utf8',
    timeout: 15000,
  });
}

describe('daily job', () => {
  it('reports missing configuration before opening the database', () => {
    const result = runDaily({ NODE_ENV: 'test', TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32) });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /SPOTIFY_CLIENT_ID/);
    assert.match(result.stderr, /SPOTIFY_CLIENT_SECRET/);
  });

  it('finishes when nobody has authorized', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-daily-'));
    const result = runDaily({
      NODE_ENV: 'test',
      TOKEN_ENCRYPTION_KEY: 'ef'.repeat(32),
      DB_PATH: path.join(dir, 'daily.db'),
      SPOTIFY_CLIENT_ID: 'client',
      SPOTIFY_CLIENT_SECRET: 'secret',
      POPULARITY_MONITOR: '',
    });
    assert.equal(result.status, 0, result.stderr);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(output, /daily job complete/);
    assert.match(output, /No authorized users/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});