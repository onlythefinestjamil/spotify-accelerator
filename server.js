/**
 * server.js — Spotify Accelerator Platform for Juke The Movement
 *
 * Pre-save + auto-save web app that:
 *  1. Fans authorize Spotify (follow + save tracks)
 *  2. Refresh tokens stored encrypted in SQLite
 *  3. Daily cron auto-saves new releases to all authorized users
 *  4. Monitors popularity scores for algorithmic trigger alerts
 *  5. Dashboard shows stream growth + stats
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

const app = express();
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const ARTIST_NAME = process.env.ARTIST_NAME || 'Juke The Movement';

// Pick redirect URI based on environment
function getRedirectUri(req) {
  if (NODE_ENV === 'production') {
    return process.env.REDIRECT_URI_PROD || 'https://jukethemovement.com/callback';
  }
  // Dev: derive from request host if running on a tunnel
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host || '127.0.0.1:3000';
  return `${proto}://${host}/callback`;
}

app.use(cors());
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// Landing page
// ---------------------------------------------------------------------------
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'landing.html'));
});

// ---------------------------------------------------------------------------
// OAuth: initiate
// ---------------------------------------------------------------------------
app.get('/auth/spotify', (req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = getRedirectUri(req);
  res.cookie('oauth_state', state, {
    httpOnly: true,
    secure: NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600000, // 10 min
  });
  const authUrl = spotify.getAuthorizationUrl(state, redirectUri);
  res.redirect(authUrl);
});

// ---------------------------------------------------------------------------
// OAuth: callback
// ---------------------------------------------------------------------------
app.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;

  if (error) {
    return res.redirect('/?auth_error=' + encodeURIComponent(error));
  }

  const savedState = req.cookies.oauth_state;
  if (!state || state !== savedState) {
    return res.status(403).send('State mismatch — possible CSRF attack. Please try again.');
  }

  res.clearCookie('oauth_state');

  try {
    const redirectUri = getRedirectUri(req);
    const tokenData = await spotify.exchangeCodeForToken(code, redirectUri);
    const { access_token, refresh_token } = tokenData;

    // Get user profile
    const me = await spotify.getMe(access_token);

    // Store user + encrypted refresh token
    const userId = db.upsertUser(me.id, {
      displayName: me.display_name || me.id,
      email: me.email || null,
      refreshToken: refresh_token,
      country: me.country || 'US',
      product: me.product || 'free',
    });

    // 1. Follow Juke The Movement
    try {
      await spotify.followArtist(access_token, spotify.ARTIST_ID);
    } catch (e) {
      console.error('[oauth] follow failed:', e.response?.data || e.message);
    }

    // 2. Save ALL current tracks to library
    const tracks = await spotify.getArtistTracks(access_token, spotify.ARTIST_ID);
    const trackIds = tracks.map((t) => t.id);

    if (trackIds.length > 0) {
      try {
        await spotify.saveTracks(access_token, trackIds);
        // Store tracks + record save events
        for (const t of tracks) {
          db.upsertTrack(t);
          db.recordSaveEvent(userId, t.id, 'success', null);
        }
        console.log(`[oauth] saved ${trackIds.length} tracks for user ${me.id}`);
      } catch (e) {
        console.error('[oauth] saveTracks failed:', e.response?.data || e.message);
        for (const t of tracks) {
          db.upsertTrack(t);
          db.recordSaveEvent(userId, t.id, 'failed', e.message);
        }
      }
    }

    // Set a session cookie (simple, non-sensitive) and redirect to success
    res.cookie('juke_user', me.id, {
      httpOnly: true,
      secure: NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 86400000, // 24h
    });

    res.redirect('/success');
  } catch (err) {
    console.error('[oauth] callback error:', err.response?.data || err.message);
    res.redirect('/?auth_error=' + encodeURIComponent('oauth_failed'));
  }
});

// ---------------------------------------------------------------------------
// Success page
// ---------------------------------------------------------------------------
app.get('/success', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'success.html'));
});

// ---------------------------------------------------------------------------
// Dashboard (public read-only stats)
// ---------------------------------------------------------------------------
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/api/stats', (req, res) => {
  try {
    const stats = db.getDashboardStats();
    res.json({ success: true, ...stats });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get('/api/tracks', (req, res) => {
  try {
    res.json({ success: true, tracks: db.getAllTracks() });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get('/api/alerts', (req, res) => {
  try {
    res.json({ success: true, alerts: db.getRecentAlerts(20) });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------
app.get('/health', (req, res) => {
  res.json({ status: 'ok', artist: ARTIST_NAME, env: NODE_ENV });
});

// ---------------------------------------------------------------------------
// Start server + start cron jobs
// ---------------------------------------------------------------------------
const { startCronJobs } = require('./jobs/cron');
startCronJobs();

app.listen(PORT, () => {
  console.log(`\n  ╔══════════════════════════════════════════════╗`);
  console.log(`  ║  ${ARTIST_NAME} — Spotify Accelerator      ║`);
  console.log(`  ║  http://127.0.0.1:${PORT}${' '.repeat(24 - String(PORT).length)}│`);
  console.log(`  ║  Environment: ${NODE_ENV}${' '.repeat(25 - NODE_ENV.length)}│`);
  console.log(`  ╚══════════════════════════════════════════════╝\n`);
});

module.exports = app;
