/**
 * jobs/auto-save.js — THE FOREVER ENGINE
 *
 * 1. Refresh the "service" access token (using one of the stored refresh tokens, or
 *    Jamil's own if configured separately).
 * 2. Fetch all current Juke tracks from Spotify.
 * 3. Compare against DB — identify NEW tracks not yet in `saved_tracks`.
 * 4. For every NEW track: iterate ALL authorized users, refresh their token,
 *    and save the new track to their library.
 * 5. Update DB with the new track + record save events.
 *
 * This is the core value prop: every new release auto-saves to every fan's
 * library forever, without any action from the fan.
 */
const spotify = require('../spotify');
const db = require('../db');

async function getAccessToken() {
  // Use the first available refresh token in the DB as the service token.
  // In production, Jamil should also authorize so there's always at least one.
  const users = db.getAllUsers();
  if (users.length === 0) {
    throw new Error('No authorized users — cannot obtain access token');
  }

  // Try each user's refresh token until one works
  for (const user of users) {
    const refreshToken = db.getRefreshToken(user.id);
    if (!refreshToken) continue;
    try {
      const tokenData = await spotify.refreshAccessToken(refreshToken);
      return { accessToken: tokenData.access_token, refUser: user };
    } catch (e) {
      console.error(`[auto-save] refresh failed for user ${user.spotify_id}:`, e.response?.data?.error || e.message);
    }
  }
  throw new Error('All refresh tokens failed');
}

async function runAutoSave() {
  console.log('[auto-save] starting...');

  const { accessToken } = await getAccessToken();
  const knownTrackIds = db.getKnownTrackIds();

  // Fetch all current artist tracks from Spotify
  const allTracks = await spotify.getArtistTracks(accessToken, spotify.ARTIST_ID);

  // Identify new tracks
  const newTracks = allTracks.filter((t) => !knownTrackIds.has(t.id));

  if (newTracks.length === 0) {
    console.log('[auto-save] no new tracks found');
    // Still update popularity for existing tracks
    const trackIds = allTracks.map((t) => t.id);
    if (trackIds.length > 0) {
      const popularityData = await spotify.getTracksPopularity(accessToken, trackIds);
      for (const p of popularityData) {
        db.recordPopularity(p.id, p.popularity);
      }
    }
    return { newTracks: 0, saved: 0 };
  }

  console.log(`[auto-save] found ${newTracks.length} new track(s): ${newTracks.map((t) => t.name).join(', ')}`);

  // Store new tracks in DB
  for (const t of newTracks) {
    db.upsertTrack(t);
  }

  // Save new tracks to ALL authorized users' libraries
  const users = db.getAllUsers();
  let savedCount = 0;

  for (const user of users) {
    const refreshToken = db.getRefreshToken(user.id);
    if (!refreshToken) {
      console.warn(`[auto-save] no refresh token for user ${user.spotify_id}, skipping`);
      continue;
    }

    try {
      const userTokenData = await spotify.refreshAccessToken(refreshToken);
      const userAccessToken = userTokenData.access_token;

      const newTrackIds = newTracks.map((t) => t.id);
      await spotify.saveTracks(userAccessToken, newTrackIds);

      for (const t of newTracks) {
        db.recordSaveEvent(user.id, t.id, 'success', null);
      }

      db.updateUserLastAutoSave(user.id);
      savedCount++;
      console.log(`[auto-save] saved ${newTrackIds.length} track(s) for user ${user.spotify_id}`);
    } catch (e) {
      console.error(`[auto-save] failed for user ${user.spotify_id}:`, e.response?.data?.error || e.message);
      for (const t of newTracks) {
        db.recordSaveEvent(user.id, t.id, 'failed', e.message);
      }
    }
  }

  // Also update popularity for all tracks
  const trackIds = allTracks.map((t) => t.id);
  if (trackIds.length > 0) {
    const popularityData = await spotify.getTracksPopularity(accessToken, trackIds);
    for (const p of popularityData) {
      db.recordPopularity(p.id, p.popularity);
    }
  }

  console.log(`[auto-save] complete: ${newTracks.length} new track(s), saved to ${savedCount} user(s)`);
  return { newTracks: newTracks.length, saved: savedCount };
}

module.exports = { runAutoSave };
