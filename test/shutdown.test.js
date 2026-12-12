const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { closeHttpServer } = require('../http-close');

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

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

describe('shutdown', () => {
  it('lets an in-flight response finish before the drain timeout', async () => {
    let markOpen;
    const opened = new Promise((resolve) => {
      markOpen = resolve;
    });
    const server = http.createServer((_req, res) => {
      markOpen();
      setTimeout(() => res.end('finished'), 80);
    });
    const port = await listen(server);
    const body = new Promise((resolve, reject) => {
      http.get({ hostname: '127.0.0.1', port, path: '/', agent: false }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }).on('error', reject);
    });
    await opened;
    const started = Date.now();
    await closeHttpServer(server, 2000);
    assert.equal(await body, 'finished');
    assert.ok(Date.now() - started < 1000);
  });

  it('force-closes a request that is still open when the drain timeout ends', async () => {
    let markOpen;
    const opened = new Promise((resolve) => {
      markOpen = resolve;
    });
    const server = http.createServer(() => {
      markOpen();
    });
    const port = await listen(server);
    const outcome = new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/`);
      req.on('error', () => resolve('error'));
      req.on('close', () => resolve('close'));
    });
    await opened;
    const started = Date.now();
    await closeHttpServer(server, 200);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 150, `closed too early (${elapsed}ms)`);
    assert.ok(elapsed < 1000, `closed too late (${elapsed}ms)`);
    await outcome;
  });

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