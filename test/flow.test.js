const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, before, after } = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-flow-'));
process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.DB_PATH = path.join(dataDir, 'test.db');
process.env.NODE_ENV = 'test';
process.env.DASHBOARD_TOKEN = 'test-dashboard-token';
process.env.REDIRECT_URI_DEV = 'http://127.0.0.1:3000/callback';
process.env.SPOTIFY_CLIENT_ID = 'test-client';
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
process.env.SPOTIFY_ARTIST_ID = 'artist123';
delete process.env.CORS_ORIGINS;
delete process.env.POPULARITY_MONITOR;
delete process.env.CONTACT_EMAIL;
delete process.env.OAUTH_RATE_LIMIT_MAX;
delete process.env.DELETE_RATE_LIMIT_MAX;
delete process.env.PUBLIC_API_RATE_LIMIT_MAX;

const db = require('../db');
const spotify = require('../spotify');
const { app, resetRateLimits } = require('../server');
const { runAutoSave } = require('../jobs/auto-save');

function cookieHeader(setCookie) {
  const list = !setCookie ? [] : (Array.isArray(setCookie) ? setCookie : [setCookie]);
  return list.map((cookie) => cookie.split(';')[0]).join('; ');
}

function cookieValue(setCookie, name) {
  const list = !setCookie ? [] : (Array.isArray(setCookie) ? setCookie : [setCookie]);
  const row = list.find((cookie) => cookie.startsWith(`${name}=`));
  if (!row) return '';
  return decodeURIComponent(row.split(';')[0].slice(name.length + 1));
}

function allowlistError() {
  const err = new Error('forbidden');
  err.response = {
    status: 403,
    data: {
      error: {
        message: 'Check settings on https://developer.spotify.com/dashboard, the user may not be registered.',
      },
    },
  };
  return err;
}

function catalogueTrack(id) {
  return {
    id,
    name: id,
    uri: `spotify:track:${id}`,
    album_id: 'album',
    release_date: '2026-03-01',
    duration_ms: 1000,
  };
}

describe('pre-save flow', { concurrency: false }, () => {
  let server;
  let port;

  before(async () => {
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    port = server.address().port;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  function request(method, urlPath, { headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers,
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  async function postDelete(extraCookie = '') {
    const page = await request('GET', '/account');
    const csrf = cookieValue(page.headers['set-cookie'], 'csrf_token');
    const body = `csrf=${encodeURIComponent(csrf)}`;
    return request('POST', '/account/delete', {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        cookie: [`csrf_token=${csrf}`, extraCookie].filter(Boolean).join('; '),
      },
      body,
    });
  }

  async function authorize(path = '/auth/spotify') {
    const start = await request('GET', path);
    assert.equal(start.status, 302);
    const state = new URL(start.headers.location).searchParams.get('state');
    return request('GET', `/callback?code=abc&state=${state}`, {
      headers: { cookie: cookieHeader(start.headers['set-cookie']) },
    });
  }

  it('sends a strict content security policy and the favicon', async () => {
    const home = await request('GET', '/');
    assert.equal(home.status, 200);
    const csp = home.headers['content-security-policy'];
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.equal(csp.includes('unsafe-inline'), false);
    assert.equal(home.headers['x-content-type-options'], 'nosniff');
    assert.equal(home.headers['x-frame-options'], 'DENY');
    assert.equal(home.headers['referrer-policy'], 'no-referrer');
    assert.equal(home.headers['strict-transport-security'], undefined);
    assert.equal(home.body.includes('__AUTH_ERROR_TEXT__'), false);
    assert.match(home.body, /Skip to content/);

    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const secured = await request('GET', '/health');
      assert.match(secured.headers['strict-transport-security'], /max-age=/);
      assert.match(secured.headers['content-security-policy'], /upgrade-insecure-requests/);
    } finally {
      process.env.NODE_ENV = previous;
    }

    const icon = await request('GET', '/favicon.svg');
    assert.equal(icon.status, 200);
    assert.match(icon.headers['content-type'], /image\/svg\+xml/);
    const card = await request('GET', '/og.png');
    assert.equal(card.status, 200);
    assert.match(card.headers['content-type'], /image\/png/);
  });

  it('follows, saves, auto-saves the next release, then deletes the account', async () => {
    resetRateLimits();
    const originals = {
      exchangeCodeForToken: spotify.exchangeCodeForToken,
      getMe: spotify.getMe,
      followArtist: spotify.followArtist,
      getArtistTracks: spotify.getArtistTracks,
      saveTracks: spotify.saveTracks,
    };
    spotify.exchangeCodeForToken = async () => ({ access_token: 'access', refresh_token: 'refresh-live' });
    spotify.getMe = async () => ({
      id: 'fan-1',
      display_name: 'Fan One',
      email: 'nope@example.com',
    });
    spotify.followArtist = async () => {};
    spotify.getArtistTracks = async () => [catalogueTrack('song-a'), catalogueTrack('song-b')];
    spotify.saveTracks = async () => ({ savedIds: ['song-a', 'song-b'], failedIds: [] });
    try {
      const callback = await authorize();
      assert.equal(callback.status, 302);
      assert.match(callback.headers.location, /follow=ok/);
      assert.match(callback.headers.location, /saved=2/);
      const page = await request('GET', callback.headers.location);
      assert.match(page.body, /Pre-save complete/);
      assert.match(page.body, /Join Membership/);

      const row = db.db.prepare('SELECT id, email FROM users WHERE spotify_id = ?').get('fan-1');
      assert.equal(row.email, null);
      assert.equal(db.getRefreshToken(row.id), 'refresh-live');
      const events = db.db.prepare('SELECT status FROM save_events WHERE user_id = ?').all(row.id);
      assert.equal(events.length, 2);
      assert.equal(events.every((event) => event.status === 'success'), true);

      const api = {
        ARTIST_ID: 'artist123',
        async refreshAccessToken() {
          return { access_token: 'access-2' };
        },
        async getArtistTracks() {
          return [catalogueTrack('song-a'), catalogueTrack('song-b'), catalogueTrack('song-c')];
        },
        async saveTracks(_token, ids) {
          assert.deepEqual(ids, ['song-c']);
          return { savedIds: ['song-c'], failedIds: [] };
        },
      };
      const saved = await runAutoSave({ spotify: api, db });
      assert.deepEqual(saved, { newTracks: 1, saved: 1, failed: 0 });

      const session = cookieValue(callback.headers['set-cookie'], 'juke_user');
      const deleted = await postDelete(`juke_user=${session}`);
      assert.equal(deleted.status, 302);
      assert.match(deleted.headers.location, /deleted=1/);
      assert.equal(db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('fan-1'), undefined);
      await assert.rejects(() => runAutoSave({ spotify: api, db }), /No authorized users/);
    } finally {
      Object.assign(spotify, originals);
    }
  });

  it('explains the development-mode allowlist instead of a generic failure', async () => {
    resetRateLimits();
    const originals = {
      exchangeCodeForToken: spotify.exchangeCodeForToken,
      getMe: spotify.getMe,
      followArtist: spotify.followArtist,
      getArtistTracks: spotify.getArtistTracks,
    };
    spotify.exchangeCodeForToken = async () => ({ access_token: 'access', refresh_token: 'refresh-blocked' });
    spotify.getMe = async () => {
      throw allowlistError();
    };
    spotify.followArtist = async () => {
      throw new Error('follow should not run');
    };
    spotify.getArtistTracks = async () => {
      throw new Error('catalogue should not run');
    };
    try {
      const callback = await authorize();
      assert.equal(callback.status, 302);
      assert.match(callback.headers.location, /auth_error=dev_mode_cap/);
      const page = await request('GET', callback.headers.location);
      assert.match(page.body, /development mode/);
      assert.match(page.body, /5 people on the allowlist/);
      assert.equal(page.body.includes('__AUTH_ERROR_TEXT__'), false);
      assert.equal(db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('blocked'), undefined);

      spotify.getMe = async () => ({ id: 'blocked-follow', display_name: 'Blocked' });
      spotify.followArtist = async () => {
        throw allowlistError();
      };
      const followed = await authorize();
      assert.match(followed.headers.location, /auth_error=dev_mode_cap/);
      assert.equal(db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('blocked-follow'), undefined);
    } finally {
      Object.assign(spotify, originals);
    }
  });

  it('limits oauth, deletion, and the public API', async () => {
    const previous = {
      oauth: process.env.OAUTH_RATE_LIMIT_MAX,
      deletion: process.env.DELETE_RATE_LIMIT_MAX,
      api: process.env.PUBLIC_API_RATE_LIMIT_MAX,
    };
    process.env.OAUTH_RATE_LIMIT_MAX = '2';
    process.env.DELETE_RATE_LIMIT_MAX = '1';
    process.env.PUBLIC_API_RATE_LIMIT_MAX = '2';
    resetRateLimits();
    try {
      assert.equal((await request('GET', '/auth/spotify')).status, 302);
      assert.equal((await request('GET', '/auth/spotify')).status, 302);
      const limited = await request('GET', '/auth/spotify');
      assert.equal(limited.status, 429);
      assert.match(limited.body, /Too many authorization attempts/);
      assert.match(limited.headers['retry-after'], /^\d+$/);

      resetRateLimits();
      const firstDelete = await postDelete();
      assert.equal(firstDelete.status, 302);
      const secondDelete = await postDelete();
      assert.equal(secondDelete.status, 429);
      assert.match(secondDelete.body, /Too many deletion attempts/);

      resetRateLimits();
      assert.equal((await request('GET', '/api/site')).status, 200);
      assert.equal((await request('GET', '/api/tracks')).status, 200);
      const apiLimited = await request('GET', '/health');
      assert.equal(apiLimited.status, 429);
      assert.match(apiLimited.body, /rate_limited/);
    } finally {
      for (const [name, value] of Object.entries({
        OAUTH_RATE_LIMIT_MAX: previous.oauth,
        DELETE_RATE_LIMIT_MAX: previous.deletion,
        PUBLIC_API_RATE_LIMIT_MAX: previous.api,
      })) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      resetRateLimits();
    }
  });
});