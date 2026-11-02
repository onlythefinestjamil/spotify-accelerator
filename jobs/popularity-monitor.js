/**
 * jobs/popularity-monitor.js — Popularity Score Monitor
 *
 * Pulls current popularity for all Juke tracks and alerts when any track hits 20+.
 * Popularity 20+ = signals it's time to scale Meta ads to push into
 * Discover Weekly + Spotify Radio algorithmic playlists.
 *
 * Alerts are stored in DB and optionally pushed via webhook.
 */
const axios = require('axios');
const spotify = require('../spotify');
const db = require('../db');

const POPULARITY_THRESHOLD = 20;
const WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL;

async function runPopularityMonitor() {
  console.log('[popularity] starting monitor...');

  // Get an access token
  const users = db.getAllUsers();
  if (users.length === 0) {
    console.log('[popularity] no users, skipping');
    return;
  }

  let accessToken = null;
  for (const user of users) {
    const refreshToken = db.getRefreshToken(user.id);
    if (!refreshToken) continue;
    try {
      const tokenData = await spotify.refreshAccessToken(refreshToken);
      accessToken = tokenData.access_token;
      break;
    } catch (e) {
      // try next user
    }
  }

  if (!accessToken) {
    console.error('[popularity] could not obtain access token');
    return;
  }

  // Get all track IDs from DB
  const tracks = db.getAllTracks();
  if (tracks.length === 0) {
    console.log('[popularity] no tracks in DB, fetching from Spotify...');
    const artistTracks = await spotify.getArtistTracks(accessToken, spotify.ARTIST_ID);
    for (const t of artistTracks) {
      db.upsertTrack(t);
    }
    return runPopularityMonitor();
  }

  const trackIds = tracks.map((t) => t.track_id);
  const popularityData = await spotify.getTracksPopularity(accessToken, trackIds);

  const alerts = [];

  for (const p of popularityData) {
    db.recordPopularity(p.id, p.popularity);

    if (p.popularity >= POPULARITY_THRESHOLD) {
      const existingAlert = db.db.prepare(
        "SELECT id FROM alerts WHERE track_id = ? AND alert_type = 'popularity_20' AND notified = 0"
      ).get(p.id);

      if (!existingAlert) {
        const trackRow = db.getTrack(p.id);
        const message = `TRACK HIT ${p.popularity}: "${p.name}" reached popularity ${p.popularity} (threshold ${POPULARITY_THRESHOLD}). Time to scale Meta ads — push into Discover Weekly + Spotify Radio.`;
        db.recordAlert('popularity_20', p.id, p.name, message);
        alerts.push({ ...p, message });
        console.log(`[popularity] ALERT: "${p.name}" hit ${p.popularity}`);
      }
    }
  }

  // Send alerts via webhook if configured
  if (alerts.length > 0 && WEBHOOK_URL) {
    try {
      await sendWebhook(alerts);
      db.markAlertsNotified();
    } catch (e) {
      console.error('[popularity] webhook send failed:', e.message);
    }
  }

  console.log(`[popularity] complete: ${popularityData.length} tracks checked, ${alerts.length} alerts`);
  return { checked: popularityData.length, alerts: alerts.length };
}

async function sendWebhook(alerts) {
  const payload = {
    text: `🎯 Juke The Movement — Popularity Alert`,
    alerts: alerts.map((a) => ({
      track: a.name,
      popularity: a.popularity,
      message: a.message,
    })),
  };

  if (WEBHOOK_URL.includes('discord.com')) {
    await axios.post(WEBHOOK_URL, {
      content: `🎯 **Juke The Movement — Popularity Alert**\n\n${alerts.map((a) => `• **${a.name}** hit popularity **${a.popularity}** — time to scale Meta ads!`).join('\n')}`,
    });
  } else {
    await axios.post(WEBHOOK_URL, payload);
  }
}

module.exports = { runPopularityMonitor };
