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

function recordOutcome(store, userId, trackId, status, error) {
  store.recordSaveEvent(userId, trackId, status, error);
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
    return { newTracks: 0, saved: 0, failed: 0 };
  }

  console.log(`[auto-save] found ${newTracks.length} new track(s)`);

  for (const track of newTracks) store.upsertTrack(track);

  const users = store.getAllUsers();
  let saved = 0;
  let failed = 0;

  for (const user of users) {
    try {
      const userAccessToken = await accessTokenForUser(user, api, store);
      if (!userAccessToken) {
        console.warn(`[auto-save] no refresh token for user ${user.spotify_id}; recording failed saves`);
        for (const track of newTracks) {
          recordOutcome(store, user.id, track.id, 'failed', 'no_refresh_token');
          failed += 1;
        }
        continue;
      }

      const result = await api.saveTracks(userAccessToken, newTracks.map((track) => track.id));
      const outcome = spotify.partitionSaveIds(newTracks.map((track) => track.id), result);
      const failedSet = new Set(outcome.failedIds);
      for (const track of newTracks) {
        if (failedSet.has(track.id)) {
          recordOutcome(store, user.id, track.id, 'failed', 'spotify_rejected');
          failed += 1;
        } else {
          recordOutcome(store, user.id, track.id, 'success', null);
          saved += 1;
        }
      }

      if (outcome.savedIds.length > 0) store.updateUserLastAutoSave(user.id);
      console.log(`[auto-save] user ${user.spotify_id}: ${outcome.savedIds.length} saved, ${outcome.failedIds.length} failed`);
    } catch (err) {
      console.error(`[auto-save] failed for user ${user.spotify_id}:`, err.response?.data?.error || err.message);
      for (const track of newTracks) {
        recordOutcome(store, user.id, track.id, 'failed', 'save_failed');
        failed += 1;
      }
    }
  }

  console.log(`[auto-save] complete: ${newTracks.length} new track(s), ${saved} saved, ${failed} failed`);
  return { newTracks: newTracks.length, saved, failed };
}

module.exports = { runAutoSave };
