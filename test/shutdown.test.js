const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const ROOT = path.join(__dirname, '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

describe('shutdown', () => {
  it('closes the HTTP server, stops cron, and exits on SIGTERM', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-shutdown-'));
    const port = await freePort();
    const secret = 'shutdown-client-secret-value';
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'development',
        PORT: String(port),
        TOKEN_ENCRYPTION_KEY: 'cd'.repeat(32),
        DB_PATH: path.join(dir, 'live.db'),
        SPOTIFY_CLIENT_ID: 'shutdown-client',
        SPOTIFY_CLIENT_SECRET: secret,
        CRON_TIMEZONE: 'UTC',
        CRON_STARTUP_DELAY_MS: '600000',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });

    const exitCode = await new Promise((resolve, reject) => {
      const killTimer = setTimeout(() => child.kill('SIGTERM'), 1000);
      const failTimer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`server did not exit\n${output}`));
      }, 8000);
      child.on('exit', (code) => {
        clearTimeout(killTimer);
        clearTimeout(failTimer);
        resolve(code);
      });
    });

    assert.equal(exitCode, 0);
    assert.match(output, /"msg":"cron scheduled"/);
    assert.match(output, /"msg":"listening"/);
    assert.match(output, /"msg":"shutting down"/);
    assert.match(output, /"signal":"SIGTERM"/);
    assert.equal(output.includes(secret), false);
    assert.equal(output.includes('database close failed'), false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});