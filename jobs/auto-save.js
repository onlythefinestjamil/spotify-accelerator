/**
 * jobs/auto-save.js
 *
 * Finds tracks that are not yet in the catalogue and saves them to every
 * fan who has not deleted their connection. Fans stop receiving saves when
 * their row and refresh token are deleted.
 */
const spotify = require('../spotify');
const db = require('../db');
const { accessTokenForUser } = require('./refresh-user');

async function getAccessToken(api, store) {
  const users = store.getAllUsers();
  if (users.length === 0) {
    throw new Error('No authorized users — cannot obtain access token');
  }

  for (const user of users) {
    try {
      const accessToken = await accessTokenForUser(user, api, store);
      if (accessToken) return accessToken;
    } catch (err) {
      console.error(`[auto-save] refresh failed for user ${user.spotify_id}:`, err.response?.data?.error || err.message);
    }
  }
  throw new Error('All refresh tokens failed');
}

async function runAutoSave(overrides = {}) {
  const api = overrides.spotify || spotify;
  const store = overrides.db || db;
  console.log('[auto-save] starting...');

  const accessToken = await getAccessToken(api, store);
  const knownTrackIds = store.getKnownTrackIds();
  const allTracks = spotify.dedupeTracks(await api.getArtistTracks(accessToken, api.ARTIST_ID));
  const newTracks = allTracks.filter((track) => !knownTrackIds.has(track.id));

  if (newTracks.length === 0) {
    console.log('[auto-save] no new tracks found');
    const trackIds = allTracks.map((track) => track.id);
    if (trackIds.length > 0) {
      const popularityData = await api.getTracksPopularity(accessToken, trackIds);
      for (const row of popularityData) store.recordPopularity(row.id, row.popularity);
    }
    return { newTracks: 0, saved: 0 };
  }

  console.log(`[auto-save] found ${newTracks.length} new track(s)`);

  for (const track of newTracks) store.upsertTrack(track);

  const users = store.getAllUsers();
  let savedCount = 0;

  for (const user of users) {
    try {
      const userAccessToken = await accessTokenForUser(user, api, store);
      if (!userAccessToken) {
        console.warn(`[auto-save] no refresh token for user ${user.spotify_id}, skipping`);
        continue;
      }

      const result = await api.saveTracks(userAccessToken, newTracks.map((track) => track.id));
      const failedSet = new Set(result.failedIds || []);
      for (const track of newTracks) {
        if (failedSet.has(track.id)) {
          store.recordSaveEvent(user.id, track.id, 'failed', 'spotify_rejected');
        } else {
          store.recordSaveEvent(user.id, track.id, 'success', null);
        }
      }

      store.updateUserLastAutoSave(user.id);
      savedCount += 1;
      console.log(`[auto-save] saved ${result.savedIds.length} track(s) for user ${user.spotify_id}`);
    } catch (err) {
      console.error(`[auto-save] failed for user ${user.spotify_id}:`, err.response?.data?.error || err.message);
      for (const track of newTracks) {
        store.recordSaveEvent(user.id, track.id, 'failed', 'save_failed');
      }
    }
  }

  const trackIds = allTracks.map((track) => track.id);
  if (trackIds.length > 0) {
    const popularityData = await api.getTracksPopularity(accessToken, trackIds);
    for (const row of popularityData) store.recordPopularity(row.id, row.popularity);
  }

  console.log(`[auto-save] complete: ${newTracks.length} new track(s), saved to ${savedCount} user(s)`);
  return { newTracks: newTracks.length, saved: savedCount };
}

module.exports = { runAutoSave };
