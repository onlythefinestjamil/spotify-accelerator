/**
 * server.js — Spotify Accelerator Platform for Juke The Movement
 *
 * Pre-save web app that:
 *  1. Fans authorize Spotify (follow + save tracks)
 *  2. Refresh tokens stored encrypted in SQLite
 *  3. Daily cron auto-saves new releases until the fan deletes their connection
 *  4. Popularity alerts stay off (Spotify removed the popularity field)
 *  5. Private dashboard shows save stats. The login cookie is a random session id
 *  6. Funnels to artist app, website, shop, memberships
 */
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
require('dotenv').config();

const db = require('./db');
const spotify = require('./spotify');
const pages = require('./pages');

const app = express();
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const ARTIST_NAME = process.env.ARTIST_NAME || 'Juke The Movement';
const DASHBOARD_SESSION_MS = 12 * 60 * 60 * 1000;

// Nginx on the droplet proxies from loopback and sets X-Real-IP.
app.set('trust proxy', 'loopback');

const loginAttempts = new Map();

function loginLimit() {
  const n = Number(process.env.DASHBOARD_LOGIN_MAX || 8);
  if (!Number.isFinite(n) || n < 1) return 8;
  return Math.floor(n);
}

function loginWindowMs() {
  const n = Number(process.env.DASHBOARD_LOGIN_WINDOW_MS || 15 * 60 * 1000);
  if (!Number.isFinite(n) || n < 1000) return 15 * 60 * 1000;
  return Math.floor(n);
}

function loginKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function loginBlocked(key) {
  const now = Date.now();
  for (const [ip, entry] of loginAttempts) {
    if (entry.resetAt <= now) loginAttempts.delete(ip);
  }
  const entry = loginAttempts.get(key);
  return Boolean(entry && entry.count >= loginLimit() && entry.resetAt > now);
}

function recordLoginFailure(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + loginWindowMs() });
    return;
  }
  entry.count += 1;
}

function resetDashboardLoginLimits() {
  loginAttempts.clear();
}

function getRedirectUri() {
  if (process.env.NODE_ENV === 'production') {
    const uri = process.env.REDIRECT_URI_PROD;
    if (!uri) {
      const err = new Error('REDIRECT_URI_PROD is not set');
      err.code = 'CONFIG';
      throw err;
    }
    return uri;
  }
  return process.env.REDIRECT_URI_DEV || 'http://127.0.0.1:3000/callback';
}

function allowedOrigins() {
  return (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge,
    path: '/',
  };
}

function safeEqual(leftValue, rightValue) {
  const left = Buffer.from(String(leftValue));
  const right = Buffer.from(String(rightValue));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function dashboardAuthorized(req) {
  const expected = process.env.DASHBOARD_TOKEN;
  if (!expected) return false;
  const header = req.get('authorization') || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (bearer && safeEqual(bearer, expected)) return true;
  const cookie = req.cookies.dashboard_auth || '';
  if (!cookie) return false;
  return db.dashboardSessionValid(cookie);
}

function internalError(res, label, err) {
  console.error(`[${label}]`, err && err.message ? err.message : err);
  res.status(500).json({ success: false, error: 'internal_error' });
}

function countParam(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), 100000);
}

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, false);
    if (allowedOrigins().includes(origin)) return callback(null, true);
    return callback(null, false);
  },
}));
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'landing.html'));
});

app.get('/api/site', (req, res) => {
  res.json(pages.publicSite());
});

app.get('/privacy', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'privacy.html'));
});

app.get('/account', (req, res) => {
  const state = req.query.deleted === '1'
    ? 'deleted'
    : req.query.deleted === '0'
      ? 'missing'
      : req.query.error === 'sign_in_required'
        ? 'sign_in_required'
        : req.query.error === 'delete_failed'
          ? 'delete_failed'
          : '';
  res.type('html').send(pages.renderAccount({ state }));
});

app.post('/account/delete', (req, res) => {
  const session = db.userForSession(req.cookies.juke_user);
  if (!session) {
    return res.redirect('/account?error=sign_in_required');
  }
  try {
    db.deleteUserBySpotifyId(session.spotify_id);
    res.clearCookie('juke_user', cookieOptions(0));
    return res.redirect('/account?deleted=1');
  } catch (err) {
    console.error('[account] delete failed:', err.message);
    return res.redirect('/account?error=delete_failed');
  }
});

app.get('/auth/spotify', (req, res) => {
  try {
    const state = crypto.randomBytes(16).toString('hex');
    const intent = req.query.intent === 'delete' ? 'delete' : 'presave';
    const redirectUri = getRedirectUri();
    res.cookie('oauth_state', state, cookieOptions(600000));
    res.cookie('oauth_intent', intent, cookieOptions(600000));
    res.redirect(spotify.getAuthorizationUrl(state, redirectUri));
  } catch (err) {
    console.error('[oauth] start failed:', err.message);
    res.status(500).type('html').send('Authorization is not configured. Nothing was saved.');
  }
});

app.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;

  if (error) {
    return res.redirect(`/?auth_error=${encodeURIComponent(String(error))}`);
  }

  const savedState = req.cookies.oauth_state;
  if (!state || state !== savedState) {
    return res.status(403).send('State mismatch — possible CSRF attack. Please try again.');
  }

  res.clearCookie('oauth_state', cookieOptions(0));
  const intent = req.cookies.oauth_intent === 'delete' ? 'delete' : 'presave';
  res.clearCookie('oauth_intent', cookieOptions(0));

  try {
    const redirectUri = getRedirectUri();
    const tokenData = await spotify.exchangeCodeForToken(code, redirectUri);
    const { access_token, refresh_token } = tokenData;
    const me = await spotify.getMe(access_token);

    if (intent === 'delete') {
      const removed = db.deleteUserBySpotifyId(me.id);
      res.clearCookie('juke_user', cookieOptions(0));
      return res.redirect(`/account?deleted=${removed ? '1' : '0'}`);
    }

    if (!refresh_token) {
      console.warn('[oauth] Spotify did not return a refresh token. This save can still finish. Later auto-save is skipped unless a token is already stored.');
    }
    const userId = db.upsertUser(me.id, {
      displayName: me.display_name || me.id,
      refreshToken: refresh_token,
    });
    const sessionToken = db.createSession(userId);

    let follow = 'failed';
    try {
      await spotify.followArtist(access_token, spotify.ARTIST_ID);
      follow = 'ok';
    } catch (followErr) {
      console.error('[oauth] follow failed:', followErr.response?.data || followErr.message);
    }

    let saved = 0;
    let failed = 0;
    let save = 'ok';
    try {
      const tracks = spotify.dedupeTracks(
        await spotify.getArtistTracks(access_token, spotify.ARTIST_ID),
      );
      for (const track of tracks) db.upsertTrack(track);
      if (tracks.length > 0) {
        const result = await spotify.saveTracks(access_token, tracks.map((track) => track.id));
        const outcome = spotify.partitionSaveIds(tracks.map((track) => track.id), result);
        const savedSet = new Set(outcome.savedIds);
        for (const track of tracks) {
          if (savedSet.has(track.id)) {
            db.recordSaveEvent(userId, track.id, 'success', null);
            saved += 1;
          } else {
            db.recordSaveEvent(userId, track.id, 'failed', 'spotify_rejected');
            failed += 1;
          }
        }
      }
    } catch (saveErr) {
      console.error('[oauth] saveTracks failed:', saveErr.response?.data || saveErr.message);
      save = 'error';
    }

    res.cookie('juke_user', sessionToken, cookieOptions(86400000));
    const params = new URLSearchParams({
      follow,
      saved: String(saved),
      failed: String(failed),
      save,
    });
    return res.redirect(`/success?${params.toString()}`);
  } catch (err) {
    console.error('[oauth] callback error:', err.response?.data || err.message);
    return res.redirect(`/?auth_error=${encodeURIComponent('oauth_failed')}`);
  }
});

app.get('/success', (req, res) => {
  const follow = req.query.follow === 'ok' || req.query.follow === 'failed' ? req.query.follow : '';
  const save = req.query.save === 'ok' || req.query.save === 'error' ? req.query.save : '';
  res.type('html').send(pages.renderSuccess({
    follow,
    save,
    saved: countParam(req.query.saved),
    failed: countParam(req.query.failed),
  }));
});

function requireDashboard(req, res, next) {
  if (!process.env.DASHBOARD_TOKEN) {
    return res.status(503).json({ success: false, error: 'dashboard_unavailable' });
  }
  if (!dashboardAuthorized(req)) {
    return res.status(401).json({ success: false, error: 'unauthorized' });
  }
  return next();
}

app.get('/dashboard', (req, res) => {
  if (!process.env.DASHBOARD_TOKEN) {
    return res.status(503).type('html').send(pages.renderDashboardDisabled());
  }
  if (!dashboardAuthorized(req)) {
    return res.status(401).type('html').send(pages.renderDashboardLogin());
  }
  return res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});

app.post('/dashboard/login', (req, res) => {
  if (!process.env.DASHBOARD_TOKEN) {
    return res.status(503).type('html').send(pages.renderDashboardDisabled());
  }
  const key = loginKey(req);
  if (loginBlocked(key)) {
    return res.status(429).type('html').send(pages.renderDashboardLogin({ limited: true }));
  }
  const presented = req.body && req.body.token ? String(req.body.token) : '';
  if (!safeEqual(presented, process.env.DASHBOARD_TOKEN)) {
    recordLoginFailure(key);
    return res.status(401).type('html').send(pages.renderDashboardLogin({ rejected: true }));
  }
  loginAttempts.delete(key);
  const sessionId = db.createDashboardSession(DASHBOARD_SESSION_MS);
  res.cookie('dashboard_auth', sessionId, cookieOptions(DASHBOARD_SESSION_MS));
  return res.redirect('/dashboard');
});

app.get('/api/stats', requireDashboard, (req, res) => {
  try {
    const stats = db.getDashboardStats();
    res.json({ ...stats, success: true });
  } catch (err) {
    internalError(res, 'api/stats', err);
  }
});

app.get('/api/tracks', (req, res) => {
  try {
    const tracks = db.getAllTracks().map((track) => ({
      track_id: track.track_id,
      track_name: track.track_name,
      track_uri: track.track_uri,
      album_id: track.album_id,
      release_date: track.release_date,
      duration_ms: track.duration_ms,
      first_seen_at: track.first_seen_at,
    }));
    res.json({ success: true, tracks });
  } catch (err) {
    internalError(res, 'api/tracks', err);
  }
});

app.get('/api/alerts', requireDashboard, (req, res) => {
  try {
    res.json({ success: true, alerts: db.getRecentAlerts(20) });
  } catch (err) {
    internalError(res, 'api/alerts', err);
  }
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', artist: ARTIST_NAME, env: NODE_ENV });
});

function start() {
  if (process.env.NODE_ENV !== 'test') {
    const { startCronJobs } = require('./jobs/cron');
    startCronJobs();
  }
  return app.listen(PORT, () => {
    console.log(`\n  ╔══════════════════════════════════════════════╗`);
    console.log(`  ║  ${ARTIST_NAME} — Spotify Accelerator      ║`);
    console.log(`  ║  http://127.0.0.1:${PORT}${' '.repeat(Math.max(0, 24 - String(PORT).length))}│`);
    console.log(`  ║  Environment: ${NODE_ENV}${' '.repeat(Math.max(0, 25 - NODE_ENV.length))}│`);
    console.log(`  ╚══════════════════════════════════════════════╝\n`);
  });
}

if (require.main === module) {
  start();
}

module.exports = { app, getRedirectUri, start, resetDashboardLoginLimits };
