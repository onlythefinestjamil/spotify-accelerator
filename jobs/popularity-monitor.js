/**
 * jobs/popularity-monitor.js — Popularity Score Monitor
 *
 * Pulls current popularity for known tracks and alerts once when a track
 * reaches 20. It does not call itself again when the catalogue is empty.
 */
const axios = require('axios');
const spotify = require('../spotify');
const db = require('../db');
const { accessTokenForUser } = require('./refresh-user');

const POPULARITY_THRESHOLD = 20;
const WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL;

async function runPopularityMonitor(overrides = {}) {
  const api = overrides.spotify || spotify;
  const store = overrides.db || db;
  console.log('[popularity] starting monitor...');

  const users = store.getAllUsers();
  if (users.length === 0) {
    console.log('[popularity] no users, skipping');
    return { checked: 0, alerts: 0 };
  }

  let accessToken = null;
  for (const user of users) {
    try {
      accessToken = await accessTokenForUser(user, api, store);
      if (accessToken) break;
    } catch (err) {
      console.error('[popularity] refresh failed:', err.response?.data?.error || err.message);
    }
  }

  if (!accessToken) {
    console.error('[popularity] could not obtain access token');
    return { checked: 0, alerts: 0 };
  }

  let tracks = store.getAllTracks();
  if (tracks.length === 0) {
    console.log('[popularity] no tracks in DB, fetching from Spotify...');
    const artistTracks = await api.getArtistTracks(accessToken, api.ARTIST_ID);
    if (!artistTracks.length) {
      console.log('[popularity] artist catalog is empty');
      return { checked: 0, alerts: 0 };
    }
    for (const track of artistTracks) store.upsertTrack(track);
    tracks = store.getAllTracks();
  }

  const trackIds = tracks.map((track) => track.track_id);
  const popularityData = await api.getTracksPopularity(accessToken, trackIds);
  const alerts = [];

  for (const row of popularityData) {
    store.recordPopularity(row.id, row.popularity);

    if (row.popularity >= POPULARITY_THRESHOLD && !store.hasAlert(row.id, 'popularity_20')) {
      const message = `TRACK HIT ${row.popularity}: "${row.name}" reached popularity ${row.popularity} (threshold ${POPULARITY_THRESHOLD}). Time to scale Meta ads — push into Discover Weekly + Spotify Radio.`;
      store.recordAlert('popularity_20', row.id, row.name, message);
      alerts.push({ ...row, message });
      console.log(`[popularity] ALERT: "${row.name}" hit ${row.popularity}`);
    }
  }

  if (alerts.length > 0 && WEBHOOK_URL) {
    try {
      await sendWebhook(alerts);
      store.markAlertsNotified();
    } catch (err) {
      console.error('[popularity] webhook send failed:', err.message);
    }
  }

  console.log(`[popularity] complete: ${popularityData.length} tracks checked, ${alerts.length} alerts`);
  return { checked: popularityData.length, alerts: alerts.length };
}

async function sendWebhook(alerts) {
  const payload = {
    text: 'Juke The Movement — Popularity Alert',
    alerts: alerts.map((alert) => ({
      track: alert.name,
      popularity: alert.popularity,
      message: alert.message,
    })),
  };

  if (WEBHOOK_URL.includes('discord.com')) {
    await axios.post(WEBHOOK_URL, {
      content: alerts.map((alert) => `${alert.name} hit popularity ${alert.popularity}`).join('\n'),
    });
  } else {
    await axios.post(WEBHOOK_URL, payload);
  }
}

module.exports = { runPopularityMonitor };
