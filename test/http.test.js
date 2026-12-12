const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it, before, after } = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-http-'));
process.env.TOKEN_ENCRYPTION_KEY = 'cd'.repeat(32);
process.env.DB_PATH = path.join(dataDir, 'test.db');
process.env.NODE_ENV = 'test';
process.env.DASHBOARD_TOKEN = 'test-dashboard-token';
process.env.REDIRECT_URI_DEV = 'http://127.0.0.1:3000/callback';
process.env.SPOTIFY_CLIENT_ID = 'test-client';
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
process.env.SPOTIFY_ARTIST_ID = 'artist123';
process.env.PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.jukethemovement';
delete process.env.CORS_ORIGINS;
delete process.env.REDIRECT_URI_PROD;

const db = require('../db');
const spotify = require('../spotify');
const { app, getRedirectUri, resetDashboardLoginLimits } = require('../server');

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

describe('http', { concurrency: false }, () => {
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

  it('does not trust the Host header for redirect_uri', async () => {
    const res = await request('GET', '/auth/spotify', { headers: { Host: 'evil.example' } });
    assert.equal(res.status, 302);
    const location = new URL(res.headers.location);
    assert.equal(location.searchParams.get('redirect_uri'), 'http://127.0.0.1:3000/callback');
    assert.equal(location.hostname, 'accounts.spotify.com');
  });

  it('requires a configured production redirect URI', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    delete process.env.REDIRECT_URI_PROD;
    assert.throws(() => getRedirectUri(), /REDIRECT_URI_PROD/);
    process.env.NODE_ENV = previous;
  });

  it('keeps save counts from hiding the success flag and hides fans when signed out', async () => {
    const userId = db.upsertUser('fan-secret', {
      displayName: 'SECRET_FAN_NAME',
      refreshToken: 'refresh',
    });
    db.upsertTrack({
      id: 'public-track',
      name: 'Public Song',
      uri: 'spotify:track:public-track',
      album_id: 'album',
      release_date: '2026-01-01',
      popularity: 3,
      duration_ms: 1000,
    });
    db.recordSaveEvent(userId, 'public-track', 'failed', 'spotify_rejected');

    const denied = await request('GET', '/api/stats');
    assert.equal(denied.status, 401);
    assert.equal(denied.body.includes('SECRET_FAN_NAME'), false);
    assert.equal(denied.body.includes('secret@example.com'), false);

    const allowed = await request('GET', '/api/stats', {
      headers: { Authorization: 'Bearer test-dashboard-token' },
    });
    assert.equal(allowed.status, 200);
    const body = JSON.parse(allowed.body);
    assert.equal(body.success, true);
    assert.equal(body.saves.succeeded, 0);
    assert.equal(body.saves.failed, 1);
    assert.equal(body.recentUsers[0].display_name, 'SECRET_FAN_NAME');
    assert.equal(body.recentUsers[0].country, undefined);
    assert.equal(body.recentUsers[0].product, undefined);
    assert.equal(body.recentUsers[0].email, undefined);
    assert.equal(JSON.stringify(body).includes('secret@example.com'), false);

    const tracks = await request('GET', '/api/tracks');
    assert.equal(tracks.status, 200);
    assert.equal(tracks.body.includes('SECRET_FAN_NAME'), false);
    assert.equal(JSON.parse(tracks.body).tracks[0].popularity, undefined);

    const alerts = await request('GET', '/api/alerts');
    assert.equal(alerts.status, 401);
  });

  it('reports a database health failure without the cause', async () => {
    const original = db.db.prepare;
    db.db.prepare = () => {
      throw new Error('secret database path /tmp/health-leak');
    };
    try {
      const res = await request('GET', '/health');
      assert.equal(res.status, 503);
      assert.equal(JSON.parse(res.body).status, 'error');
      assert.equal(res.body.includes('/tmp/health-leak'), false);
      assert.equal(res.body.includes('secret database path'), false);
    } finally {
      db.db.prepare = original;
    }
  });

  it('does not leak internal error text', async () => {
    const original = db.getDashboardStats;
    db.getDashboardStats = () => {
      throw new Error('secret database path /tmp/leak');
    };
    try {
      const res = await request('GET', '/api/stats', {
        headers: { Authorization: 'Bearer test-dashboard-token' },
      });
      assert.equal(res.status, 500);
      assert.equal(res.body.includes('/tmp/leak'), false);
      assert.match(res.body, /internal_error/);
    } finally {
      db.getDashboardStats = original;
    }
  });

  it('reports a failed follow and save instead of a success page', async () => {
    const originals = {
      exchangeCodeForToken: spotify.exchangeCodeForToken,
      getMe: spotify.getMe,
      followArtist: spotify.followArtist,
      getArtistTracks: spotify.getArtistTracks,
      saveTracks: spotify.saveTracks,
    };
    spotify.exchangeCodeForToken = async () => ({ access_token: 'access', refresh_token: 'refresh-1' });
    spotify.getMe = async () => ({
      id: 'sp-user',
      display_name: 'Callback Fan',
      email: 'fan@example.com',
      country: 'US',
      product: 'premium',
    });
    spotify.followArtist = async () => {
      throw new Error('follow down');
    };
    spotify.getArtistTracks = async () => ([{
      id: 'tr1',
      name: 'Song',
      uri: 'spotify:track:tr1',
      album_id: 'al',
      release_date: '2026-01-01',
      duration_ms: 1000,
    }]);
    spotify.saveTracks = async () => ({ savedIds: [], failedIds: ['tr1'] });

    try {
      const start = await request('GET', '/auth/spotify');
      const cookies = cookieHeader(start.headers['set-cookie']);
      const state = new URL(start.headers.location).searchParams.get('state');
      const callback = await request('GET', `/callback?code=abc&state=${state}`, {
        headers: { cookie: cookies },
      });
      assert.equal(callback.status, 302);
      assert.match(callback.headers.location, /follow=failed/);
      assert.match(callback.headers.location, /saved=0/);
      assert.match(callback.headers.location, /failed=1/);

      const page = await request('GET', callback.headers.location);
      assert.equal(page.status, 200);
      assert.equal(page.body.includes('Every current track has been saved'), false);
      assert.match(page.body, /did not confirm the follow/);
      assert.match(page.body, /rejected 1 track save/);
      assert.match(page.body, /Join Membership/);
      const stored = db.db.prepare('SELECT email, country, product FROM users WHERE spotify_id = ?').get('sp-user');
      assert.equal(stored.email, null);
      assert.equal(stored.country, null);
      assert.equal(stored.product, null);

      const user = db.db.prepare('SELECT id FROM users WHERE spotify_id = ?').get('sp-user');
      const event = db.db.prepare('SELECT status FROM save_events WHERE user_id = ? AND track_id = ?').get(user.id, 'tr1');
      assert.equal(event.status, 'failed');
    } finally {
      Object.assign(spotify, originals);
    }
  });

  it('finishes OAuth when Spotify omits the refresh token and does not store email', async () => {
    const originals = {
      exchangeCodeForToken: spotify.exchangeCodeForToken,
      getMe: spotify.getMe,
      followArtist: spotify.followArtist,
      getArtistTracks: spotify.getArtistTracks,
      saveTracks: spotify.saveTracks,
    };
    spotify.exchangeCodeForToken = async () => ({ access_token: 'access' });
    spotify.getMe = async () => ({
      id: 'no-refresh-user',
      display_name: 'No Refresh',
      email: 'should-not-store@example.com',
      country: 'US',
      product: 'premium',
    });
    spotify.followArtist = async () => {};
    spotify.getArtistTracks = async () => ([{
      id: 'tr-nr',
      name: 'Song',
      uri: 'spotify:track:tr-nr',
      album_id: 'al',
      release_date: '2026-01-01',
      duration_ms: 1000,
    }]);
    spotify.saveTracks = async () => ({ savedIds: ['tr-nr'], failedIds: [] });
    try {
      const start = await request('GET', '/auth/spotify');
      const state = new URL(start.headers.location).searchParams.get('state');
      const callback = await request('GET', `/callback?code=abc&state=${state}`, {
        headers: { cookie: cookieHeader(start.headers['set-cookie']) },
      });
      assert.equal(callback.status, 302);
      assert.match(callback.headers.location, /follow=ok/);
      assert.match(callback.headers.location, /saved=1/);
      assert.equal(callback.headers.location.includes('auth_error'), false);
      const row = db.db.prepare(
        'SELECT email, country, product, refresh_token_enc FROM users WHERE spotify_id = ?',
      ).get('no-refresh-user');
      assert.equal(row.email, null);
      assert.equal(row.country, null);
      assert.equal(row.product, null);
      assert.equal(row.refresh_token_enc, null);
    } finally {
      Object.assign(spotify, originals);
    }
  });

  it('deletes on a Spotify re-auth and does not follow or save', async () => {
    const userId = db.upsertUser('reauth-user', {
      displayName: 'Reauth',
      refreshToken: 'still-there',
    });
    const originals = {
      exchangeCodeForToken: spotify.exchangeCodeForToken,
      getMe: spotify.getMe,
      followArtist: spotify.followArtist,
      getArtistTracks: spotify.getArtistTracks,
    };
    let followed = false;
    spotify.exchangeCodeForToken = async () => ({ access_token: 'access', refresh_token: 'unused' });
    spotify.getMe = async () => ({ id: 'reauth-user', display_name: 'Reauth' });
    spotify.followArtist = async () => {
      followed = true;
    };
    spotify.getArtistTracks = async () => {
      throw new Error('should not list tracks');
    };
    try {
      const start = await request('GET', '/auth/spotify?intent=delete');
      const state = new URL(start.headers.location).searchParams.get('state');
      const callback = await request('GET', `/callback?code=abc&state=${state}`, {
        headers: { cookie: cookieHeader(start.headers['set-cookie']) },
      });
      assert.equal(callback.status, 302);
      assert.match(callback.headers.location, /deleted=1/);
      assert.equal(followed, false);
      assert.equal(db.getRefreshToken(userId), null);
    } finally {
      Object.assign(spotify, originals);
    }
  });

  it('does not claim success when the success page is opened directly', async () => {
    const page = await request('GET', '/success');
    assert.equal(page.body.includes('Every current track has been saved'), false);
    assert.match(page.body, /does not mean your library was updated/);

    const failedSave = await request('GET', '/success?follow=ok&save=error&saved=0&failed=0');
    assert.match(failedSave.body, /Do not assume your library was updated/);
    assert.equal(failedSave.body.includes('Pre-save complete'), false);
    assert.match(page.body, /Join Membership/);
    assert.match(page.body, /Locked In \$14\.99/);
  });

  it('rejects a callback whose state does not match', async () => {
    const res = await request('GET', '/callback?code=abc&state=nope');
    assert.equal(res.status, 403);
  });

  async function issuedCsrf() {
    const page = await request('GET', '/account');
    const csrf = cookieValue(page.headers['set-cookie'], 'csrf_token');
    assert.equal(csrf.length, 64);
    assert.match(page.body, new RegExp(`name="csrf" value="${csrf}"`));
    return csrf;
  }

  function postForm(urlPath, fields, cookie) {
    const body = new URLSearchParams(fields).toString();
    return request('POST', urlPath, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        cookie,
      },
      body,
    });
  }

  it('deletes only the session holder, not someone who knows a Spotify id', async () => {
    const userId = db.upsertUser('victim', {
      displayName: 'Victim',
      refreshToken: 'victim-refresh',
    });
    const session = db.createSession(userId);
    const csrf = await issuedCsrf();

    const missing = await request('POST', '/account/delete', {
      headers: { cookie: `juke_user=${session}` },
    });
    assert.equal(missing.status, 403);
    assert.match(missing.body, /security token/);
    assert.equal(db.getRefreshToken(userId), 'victim-refresh');

    const mismatched = await postForm('/account/delete', { csrf: 'a'.repeat(64) }, `csrf_token=${csrf}; juke_user=${session}`);
    assert.equal(mismatched.status, 403);
    assert.equal(db.getRefreshToken(userId), 'victim-refresh');

    const forged = await postForm('/account/delete', { csrf }, `csrf_token=${csrf}; juke_user=victim`);
    assert.match(forged.headers.location, /sign_in_required/);
    assert.equal(db.getRefreshToken(userId), 'victim-refresh');

    const real = await postForm('/account/delete', { csrf }, `csrf_token=${csrf}; juke_user=${session}`);
    assert.equal(real.status, 302);
    assert.match(real.headers.location, /deleted=1/);
    assert.equal(db.getRefreshToken(userId), null);

    const page = await request('GET', real.headers.location);
    assert.match(page.body, /were deleted/);
    assert.match(page.body, /Future auto-saves have stopped/);
  });

  it('serves a privacy page and does not open cross-origin API reads', async () => {
    const privacy = await request('GET', '/privacy');
    assert.equal(privacy.status, 200);
    assert.match(privacy.body, /Delete your stored Spotify connection/);

    const account = await request('GET', '/account');
    assert.match(account.body, /sign in with Spotify to delete/i);

    const site = await request('GET', '/api/site');
    assert.match(site.body, /play\.google\.com/);

    const cors = await request('GET', '/api/site', {
      headers: { Origin: 'https://evil.example' },
    });
    assert.notEqual(cors.headers['access-control-allow-origin'], 'https://evil.example');
  });

  it('landing and dashboard markup match the launch fixes', () => {
    const landing = fs.readFileSync(path.join(__dirname, '../public/landing.html'), 'utf8');
    const dashboard = fs.readFileSync(path.join(__dirname, '../views/dashboard.html'), 'utf8');
    const dashboardJs = fs.readFileSync(path.join(__dirname, '../public/js/dashboard.js'), 'utf8');
    assert.match(landing, /play\.google\.com/);
    assert.match(landing, /src="\/js\/landing.js"/);
    assert.doesNotMatch(landing, /<script>\s/);
    assert.doesNotMatch(landing, /fonts\.googleapis\.com/);
    assert.doesNotMatch(landing, /iOS \+ Android/);
    assert.match(dashboardJs, /escapeHtml\(alert\.alert_type\)/);
    assert.match(dashboardJs, /escapeHtml\(alert\.triggered_at\)/);
    assert.match(dashboardJs, /escapeHtml\(user\.display_name/);
    assert.match(dashboardJs, /saves\.succeeded/);
    assert.match(dashboard, /src="\/js\/dashboard.js"/);
    assert.match(dashboard, /Popularity is not collected/);
    assert.doesNotMatch(dashboard, /<th>Country<\/th>/);
    assert.doesNotMatch(dashboard, /<th>Plan<\/th>/);
    assert.doesNotMatch(dashboard, /fonts\.googleapis\.com/);
    assert.doesNotMatch(landing, /Popularity:/);
    assert.equal(fs.existsSync(path.join(__dirname, '../public/success.html')), false);
    assert.equal(fs.existsSync(path.join(__dirname, '../public/dashboard.html')), false);
  });

  it('stores a random dashboard session and rate-limits login attempts', async () => {
    resetDashboardLoginLimits();
    const previousMax = process.env.DASHBOARD_LOGIN_MAX;
    delete process.env.DASHBOARD_LOGIN_MAX;

    let csrf = '';
    const form = async (token) => {
      if (!csrf) {
        const page = await request('GET', '/dashboard');
        csrf = cookieValue(page.headers['set-cookie'], 'csrf_token');
        assert.equal(csrf.length, 64);
        assert.match(page.body, new RegExp(`name="csrf" value="${csrf}"`));
      }
      return postForm('/dashboard/login', { token, csrf }, `csrf_token=${csrf}`);
    };

    try {
      const unsigned = await postForm('/dashboard/login', { token: 'test-dashboard-token' }, '');
      assert.equal(unsigned.status, 403);
      assert.match(unsigned.body, /security token/);
      assert.equal(cookieValue(unsigned.headers['set-cookie'], 'dashboard_auth'), '');

      const rejected = await form('nope');
      assert.equal(rejected.status, 401);
      assert.match(rejected.body, /That token was rejected/);
      assert.equal(cookieValue(rejected.headers['set-cookie'], 'dashboard_auth'), '');

      const accepted = await form('test-dashboard-token');
      assert.equal(accepted.status, 302);
      const sessionId = cookieValue(accepted.headers['set-cookie'], 'dashboard_auth');
      assert.notEqual(sessionId, '');
      assert.notEqual(sessionId, 'test-dashboard-token');
      assert.equal(sessionId.length, 64);

      const rawCookie = await request('GET', '/api/stats', {
        headers: { cookie: 'dashboard_auth=test-dashboard-token' },
      });
      assert.equal(rawCookie.status, 401);

      const withSession = await request('GET', '/dashboard', {
        headers: { cookie: `dashboard_auth=${sessionId}` },
      });
      assert.equal(withSession.status, 200);
      assert.match(withSession.body, /Catalogue/);
      assert.doesNotMatch(withSession.body, /Top Tracks by Popularity/);

      const stats = await request('GET', '/api/stats', {
        headers: { cookie: `dashboard_auth=${sessionId}` },
      });
      assert.equal(stats.status, 200);

      const again = await form('test-dashboard-token');
      const nextSession = cookieValue(again.headers['set-cookie'], 'dashboard_auth');
      assert.notEqual(nextSession, sessionId);
      const stale = await request('GET', '/api/stats', {
        headers: { cookie: `dashboard_auth=${sessionId}` },
      });
      assert.equal(stale.status, 401);

      process.env.DASHBOARD_LOGIN_MAX = '2';
      resetDashboardLoginLimits();
      assert.equal((await form('nope')).status, 401);
      assert.equal((await form('nope')).status, 401);
      const limited = await form('test-dashboard-token');
      assert.equal(limited.status, 429);
      assert.match(limited.body, /Too many sign-in attempts/);
      assert.equal(cookieValue(limited.headers['set-cookie'], 'dashboard_auth'), '');
    } finally {
      if (previousMax === undefined) delete process.env.DASHBOARD_LOGIN_MAX;
      else process.env.DASHBOARD_LOGIN_MAX = previousMax;
      resetDashboardLoginLimits();
    }
  });
});
