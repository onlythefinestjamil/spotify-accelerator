/**
 * Production-CSP server for the browser suite.
 * The app listens on HTTP. A local TLS proxy in front of it lets Chrome
 * apply upgrade-insecure-requests without leaving this machine.
 * Spotify is not called. The suite blocks those hosts.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-e2e-'));
const keyPath = path.join(dir, 'key.pem');
const certPath = path.join(dir, 'cert.pem');
execFileSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048',
  '-keyout', keyPath, '-out', certPath,
  '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1',
], { stdio: 'ignore' });

process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.DB_PATH = path.join(dir, 'e2e.db');
process.env.NODE_ENV = 'production';
process.env.PORT = '4174';
process.env.SPOTIFY_CLIENT_ID = 'e2e-client';
process.env.SPOTIFY_CLIENT_SECRET = 'e2e-secret';
process.env.REDIRECT_URI_PROD = 'https://127.0.0.1:4173/callback';
process.env.DASHBOARD_TOKEN = 'e2e-dashboard-token';
process.env.CRON_TIMEZONE = 'UTC';
process.env.CRON_STARTUP_DELAY_MS = '600000';
delete process.env.SAVE_EVENT_RETENTION_DAYS;
delete process.env.CORS_ORIGINS;

const { start } = require('../server');
start();

https.createServer({
  key: fs.readFileSync(keyPath),
  cert: fs.readFileSync(certPath),
}, (req, res) => {
  const headers = { ...req.headers, host: '127.0.0.1:4174' };
  const proxy = http.request({
    hostname: '127.0.0.1',
    port: 4174,
    path: req.url,
    method: req.method,
    headers,
  }, (upstream) => {
    res.writeHead(upstream.statusCode, upstream.headers);
    upstream.pipe(res);
  });
  proxy.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(proxy);
}).listen(4173, '127.0.0.1');
