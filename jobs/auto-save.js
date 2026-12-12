/**
 * jobs/auto-save.js
 *
 * Finds tracks that are not yet in the catalogue and saves them to every
 * fan who has not deleted their connection. Fans stop receiving saves when
 * their row and refresh token are deleted.
 */
const spotify = require('../spotify');
const db = require('../db');
const logger = require('../logger');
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
      logger.error('auto-save refresh failed', {
        spotifyId: user.spotify_id,
        ...logger.errorFields(err),
      });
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
  logger.info('auto-save starting');

  const accessToken = await getAccessToken(api, store);
  const knownTrackIds = store.getKnownTrackIds();
  const allTracks = spotify.dedupeTracks(await api.getArtistTracks(accessToken, api.ARTIST_ID));
  const newTracks = allTracks.filter((track) => !knownTrackIds.has(track.id));

  if (newTracks.length === 0) {
    logger.info('auto-save found no new tracks');
    return { newTracks: 0, saved: 0, failed: 0 };
  }

  logger.info('auto-save found new tracks', { count: newTracks.length });

  for (const track of newTracks) store.upsertTrack(track);

  const users = store.getAllUsers();
  let saved = 0;
  let failed = 0;

  for (const user of users) {
    try {
      const userAccessToken = await accessTokenForUser(user, api, store);
      if (!userAccessToken) {
        logger.warn('auto-save skipped a fan with no refresh token', { spotifyId: user.spotify_id });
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
      logger.info('auto-save finished a fan', {
        spotifyId: user.spotify_id,
        saved: outcome.savedIds.length,
        failed: outcome.failedIds.length,
      });
    } catch (err) {
      logger.error('auto-save failed for a fan', {
        spotifyId: user.spotify_id,
        ...logger.errorFields(err),
      });
      for (const track of newTracks) {
        recordOutcome(store, user.id, track.id, 'failed', 'save_failed');
        failed += 1;
      }
    }
  }

  logger.info('auto-save complete', { newTracks: newTracks.length, saved, failed });
  return { newTracks: newTracks.length, saved, failed };
}

module.exports = { runAutoSave };
