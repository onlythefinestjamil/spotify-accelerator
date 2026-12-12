/**
 * server.js — Spotify Accelerator Platform for Juke The Movement
 *
 * Pre-save web app that:
 *  1. Fans authorize Spotify (follow + save tracks)
 *  2. Refresh tokens stored encrypted in SQLite
 *  3. Daily cron auto-saves new releases until the fan deletes their connection
 *  4. Track popularity is not collected (Spotify removed the field)
 *  5. Private dashboard shows save stats. The login cookie is a random session id
 *  6. Funnels to artist app, website, shop, memberships
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const { validateConfig } = require('./config');
const logger = require('./logger');

let boot;
try {
  boot = validateConfig();
} catch (err) {
  console.error(err.message);
  if (require.main === module) process.exit(1);
  throw err;
}

const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const crypto = require('crypto');

const db = require('./db');
const spotify = require('./spotify');
const pages = require('./pages');
const { securityHeaders } = require('./security-headers');
const { oauthLimiter, deleteLimiter, publicApiLimiter, resetRateLimits } = require('./rate-limit');
const { startCronJobs } = require('./jobs/cron');
const { closeHttpServer } = require('./http-close');

const app = express();
const PORT = boot.port;
const NODE_ENV = boot.nodeEnv;
const ARTIST_NAME = boot.artistName;
const DASHBOARD_SESSION_MS = 12 * 60 * 60 * 1000;
const landingTemplate = fs.readFileSync(path.join(__dirname, 'public', 'landing.html'), 'utf8');

// Nginx on the droplet proxies from loopback and sets X-Real-IP.
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

const loginAttempts = new Map();
let httpServer = null;
let cronHandle = null;
let shuttingDown = false;
let hooksInstalled = false;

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

function clientKey(req) {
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

function retryAfter(res, result) {
  res.set('Retry-After', String(result.retryAfter));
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

function validCsrf(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

// SameSite=Lax does not cover every form post. The cookie and the hidden field
// must match. A different site cannot read the cookie, so it cannot copy it.
function ensureCsrf(req, res) {
  if (validCsrf(req.cookies.csrf_token)) return req.cookies.csrf_token;
  const token = crypto.randomBytes(32).toString('hex');
  res.cookie('csrf_token', token, cookieOptions(12 * 60 * 60 * 1000));
  return token;
}

function csrfOk(req) {
  const cookie = req.cookies.csrf_token || '';
  const field = req.body && req.body.csrf ? String(req.body.csrf) : '';
  if (!validCsrf(cookie) || !validCsrf(field)) return false;
  return crypto.timingSafeEqual(Buffer.from(cookie), Buffer.from(field));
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
  logger.error(label, logger.errorFields(err));
  res.status(500).json({ success: false, error: 'internal_error' });
}

function countParam(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), 100000);
}

function devModeRedirect(res, err, spotifyId) {
  if (!spotify.devModeAllowlistRejection(err)) return false;
  if (spotifyId) db.deleteUserBySpotifyId(spotifyId);
  logger.warn('development mode allowlist rejected the Spotify user');
  res.redirect('/?auth_error=dev_mode_cap');
  return true;
}

app.use(securityHeaders);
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

function limitPublicApi(req, res, next) {
  const result = publicApiLimiter.take(clientKey(req));
  if (!result.allowed) {
    retryAfter(res, result);
    return res.status(429).json({ success: false, error: 'rate_limited' });
  }
  return next();
}

app.get('/', (req, res) => {
  const code = Array.isArray(req.query.auth_error) ? '' : req.query.auth_error;
  res.type('html').send(pages.renderLanding(landingTemplate, code));
});

app.get('/api/site', limitPublicApi, (req, res) => {
  res.json(pages.publicSite());
});

app.get('/privacy', (req, res) => {
  res.type('html').send(pages.renderPrivacy());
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
          : req.query.error === 'rate_limited'
            ? 'rate_limited'
            : '';
  res.type('html').send(pages.renderAccount({ state, csrf: ensureCsrf(req, res) }));
});

app.post('/account/delete', (req, res) => {
  if (!csrfOk(req)) {
    return res.status(403).type('html').send(pages.renderAccount({
      state: 'csrf',
      csrf: ensureCsrf(req, res),
    }));
  }
  const limit = deleteLimiter.take(clientKey(req));
  if (!limit.allowed) {
    retryAfter(res, limit);
    return res.status(429).type('html').send(pages.renderAccount({
      state: 'rate_limited',
      csrf: ensureCsrf(req, res),
    }));
  }
  const session = db.userForSession(req.cookies.juke_user);
  if (!session) {
    return res.redirect('/account?error=sign_in_required');
  }
  try {
    db.deleteUserBySpotifyId(session.spotify_id);
    res.clearCookie('juke_user', cookieOptions(0));
    return res.redirect('/account?deleted=1');
  } catch (err) {
    logger.error('account delete failed', logger.errorFields(err));
    return res.redirect('/account?error=delete_failed');
  }
});

app.get('/auth/spotify', (req, res) => {
  const limit = oauthLimiter.take(clientKey(req));
  if (!limit.allowed) {
    retryAfter(res, limit);
    return res.status(429).type('html').send(pages.renderNotice({
      title: 'Too many authorization attempts',
      message: 'Wait a few minutes and try again. Nothing was saved.',
    }));
  }
  try {
    const state = crypto.randomBytes(16).toString('hex');
    const intent = req.query.intent === 'delete' ? 'delete' : 'presave';
    const redirectUri = getRedirectUri();
    res.cookie('oauth_state', state, cookieOptions(600000));
    res.cookie('oauth_intent', intent, cookieOptions(600000));
    res.redirect(spotify.getAuthorizationUrl(state, redirectUri));
  } catch (err) {
    logger.error('oauth start failed', logger.errorFields(err));
    res.status(500).type('html').send(pages.renderNotice({
      title: 'Authorization is not configured',
      message: 'Nothing was saved.',
    }));
  }
});

app.get('/callback', async (req, res) => {
  const limit = oauthLimiter.take(clientKey(req));
  if (!limit.allowed) {
    retryAfter(res, limit);
    return res.status(429).type('html').send(pages.renderNotice({
      title: 'Too many authorization attempts',
      message: 'Wait a few minutes and try again. Nothing was saved.',
    }));
  }

  const { code, state, error } = req.query;

  if (error) {
    const known = error === 'access_denied' ? 'access_denied' : 'oauth_failed';
    return res.redirect(`/?auth_error=${known}`);
  }

  const savedState = req.cookies.oauth_state;
  if (!state || state !== savedState) {
    return res.status(403).type('html').send(pages.renderNotice({
      title: 'Sign-in could not be confirmed',
      message: 'The Spotify sign-in state did not match. Nothing was saved. Start again from the pre-save page.',
    }));
  }

  res.clearCookie('oauth_state', cookieOptions(0));
  const intent = req.cookies.oauth_intent === 'delete' ? 'delete' : 'presave';
  res.clearCookie('oauth_intent', cookieOptions(0));

  try {
    const redirectUri = getRedirectUri();
    const tokenData = await spotify.exchangeCodeForToken(code, redirectUri);
    const { access_token: accessToken, refresh_token: refreshToken } = tokenData;
    let me;
    try {
      me = await spotify.getMe(accessToken);
    } catch (profileErr) {
      if (devModeRedirect(res, profileErr)) return undefined;
      logger.error('oauth profile read failed', logger.errorFields(profileErr));
      return res.redirect('/?auth_error=oauth_failed');
    }

    if (intent === 'delete') {
      const removed = db.deleteUserBySpotifyId(me.id);
      res.clearCookie('juke_user', cookieOptions(0));
      return res.redirect(`/account?deleted=${removed ? '1' : '0'}`);
    }

    if (!refreshToken) {
      logger.warn('spotify did not return a refresh token');
    }
    const userId = db.upsertUser(me.id, {
      displayName: me.display_name || me.id,
      refreshToken,
    });
    const sessionToken = db.createSession(userId);

    let follow = 'failed';
    try {
      await spotify.followArtist(accessToken, spotify.ARTIST_ID);
      follow = 'ok';
    } catch (followErr) {
      if (devModeRedirect(res, followErr, me.id)) return undefined;
      logger.error('oauth follow failed', logger.errorFields(followErr));
    }

    let saved = 0;
    let failed = 0;
    let save = 'ok';
    try {
      const tracks = spotify.dedupeTracks(
        await spotify.getArtistTracks(accessToken, spotify.ARTIST_ID),
      );
      for (const track of tracks) db.upsertTrack(track);
      if (tracks.length > 0) {
        const result = await spotify.saveTracks(accessToken, tracks.map((track) => track.id));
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
      if (devModeRedirect(res, saveErr, me.id)) return undefined;
      logger.error('oauth save failed', logger.errorFields(saveErr));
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
    if (devModeRedirect(res, err)) return undefined;
    logger.error('oauth callback failed', logger.errorFields(err));
    return res.redirect('/?auth_error=oauth_failed');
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
    return res.status(401).type('html').send(pages.renderDashboardLogin({ csrf: ensureCsrf(req, res) }));
  }
  return res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});

app.post('/dashboard/login', (req, res) => {
  if (!process.env.DASHBOARD_TOKEN) {
    return res.status(503).type('html').send(pages.renderDashboardDisabled());
  }
  if (!csrfOk(req)) {
    return res.status(403).type('html').send(pages.renderDashboardLogin({
      csrf: ensureCsrf(req, res),
      csrfRejected: true,
    }));
  }
  const key = clientKey(req);
  if (loginBlocked(key)) {
    return res.status(429).type('html').send(pages.renderDashboardLogin({
      limited: true,
      csrf: ensureCsrf(req, res),
    }));
  }
  const presented = req.body && req.body.token ? String(req.body.token) : '';
  if (!safeEqual(presented, process.env.DASHBOARD_TOKEN)) {
    recordLoginFailure(key);
    return res.status(401).type('html').send(pages.renderDashboardLogin({
      rejected: true,
      csrf: ensureCsrf(req, res),
    }));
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

app.get('/api/tracks', limitPublicApi, (req, res) => {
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

app.get('/health', limitPublicApi, (req, res) => {
  try {
    db.db.prepare('SELECT 1 AS ok').get();
  } catch (err) {
    logger.error('health check failed', logger.errorFields(err));
    return res.status(503).json({ status: 'error' });
  }
  return res.json({ status: 'ok', artist: ARTIST_NAME, env: NODE_ENV });
});

function installShutdownHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const onSignal = (signal) => {
    shutdown(signal).then(() => process.exit(0), () => process.exit(1));
  };
  process.once('SIGTERM', () => onSignal('SIGTERM'));
  process.once('SIGINT', () => onSignal('SIGINT'));
}

async function shutdown(signal = 'shutdown') {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutting down', { signal });
  if (cronHandle) {
    cronHandle.stop();
    cronHandle = null;
  }
  if (httpServer) {
    const server = httpServer;
    httpServer = null;
    const drainMs = Number(process.env.SHUTDOWN_DRAIN_MS ?? 10000);
    await closeHttpServer(server, Number.isFinite(drainMs) && drainMs >= 0 ? drainMs : 10000);
  }
  try {
    db.db.close();
  } catch (err) {
    logger.error('database close failed', logger.errorFields(err));
  }
}

function start() {
  validateConfig();
  if (process.env.NODE_ENV !== 'test') {
    cronHandle = startCronJobs();
  }
  httpServer = app.listen(PORT, () => {
    const address = httpServer.address();
    logger.info('listening', {
      port: address && address.port ? address.port : PORT,
      artist: ARTIST_NAME,
      env: NODE_ENV,
    });
  });
  httpServer.on('error', (err) => {
    logger.error('http server failed', logger.errorFields(err));
    process.exit(1);
  });
  installShutdownHooks();
  return httpServer;
}

if (require.main === module) {
  start();
}

module.exports = {
  app,
  getRedirectUri,
  start,
  shutdown,
  resetDashboardLoginLimits,
  resetRateLimits,
};
