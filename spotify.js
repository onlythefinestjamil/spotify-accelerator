/**
 * spotify.js — Spotify Web API client wrapper.
 * Handles OAuth token exchange, refresh, and library saves.
 *
 * February 2026: PUT /me/tracks and PUT /me/following were replaced by
 * PUT /me/library (Spotify URIs, 40 per request). GET /tracks was removed.
 * Track popularity and the user fields country, product, and email were removed.
 */
const axios = require('axios');
const logger = require('./logger');
require('dotenv').config();

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const ARTIST_ID = process.env.SPOTIFY_ARTIST_ID || '1dQXIw1Lu5KKCulsfnj0pn';

const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_BASE = 'https://api.spotify.com/v1';
const LIBRARY_BATCH_LIMIT = 40;

// Tracks need user-library-modify. Artist URIs need user-follow-modify.
// user-read-email and user-read-private only unlocked fields Spotify removed.
const OAUTH_SCOPES = [
  'user-library-modify',
  'user-follow-modify',
];

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------
function basicAuthHeader() {
  return `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
}

async function exchangeCodeForToken(code, redirectUri, http = axios) {
  const params = new URLSearchParams();
  params.append('grant_type', 'authorization_code');
  params.append('code', code);
  params.append('redirect_uri', redirectUri);

  const resp = await http.post(TOKEN_URL, params, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: basicAuthHeader(),
    },
  });
  return resp.data; // { access_token, token_type, expires_in, refresh_token, scope }
}

async function refreshAccessToken(refreshToken, http = axios) {
  const params = new URLSearchParams();
  params.append('grant_type', 'refresh_token');
  params.append('refresh_token', refreshToken);

  const resp = await http.post(TOKEN_URL, params, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: basicAuthHeader(),
    },
  });
  return resp.data; // { access_token, expires_in, refresh_token?, scope, token_type }
}

/**
 * Development-mode apps reject Web API calls for anyone who is not the owner
 * or one of the 5 allowlisted users. Spotify's body says the user may not be
 * registered. Authorization itself can still succeed before this 403.
 */
function devModeAllowlistRejection(err) {
  const status = err && err.response && err.response.status;
  if (status !== 403) return false;
  const data = err.response.data;
  let text = '';
  if (typeof data === 'string') text = data;
  else if (data && data.error && typeof data.error.message === 'string') text = data.error.message;
  else if (data) text = JSON.stringify(data);
  if (err.message) text = `${text}\n${err.message}`;
  // Spotify's sentence is "the user may not be registered", which is not the
  // substring "not registered".
  return /not(?:\s+be)?\s+registered/.test(text.toLowerCase());
}

function spotifyMarket() {
  return process.env.SPOTIFY_MARKET || 'US';
}

function resolveNextUrl(next) {
  if (!next) return null;
  let parsed;
  try {
    parsed = new URL(next);
  } catch {
    return null;
  }
  if (parsed.origin !== 'https://api.spotify.com') return null;
  return parsed.toString();
}

function buildArtistAlbumsUrl(artistId, market = spotifyMarket()) {
  const params = new URLSearchParams({
    include_groups: 'album,single',
    limit: '50',
    market,
  });
  return `${API_BASE}/artists/${encodeURIComponent(artistId)}/albums?${params.toString()}`;
}

function dedupeTracks(tracks) {
  const seen = new Set();
  const unique = [];
  for (const track of tracks || []) {
    if (!track || !track.id || seen.has(track.id)) continue;
    seen.add(track.id);
    unique.push(track);
  }
  return unique;
}

function spotifyUri(value, type) {
  const text = String(value || '').trim();
  if (!text) return null;
  if (text.startsWith('spotify:')) return text;
  return `spotify:${type}:${text}`;
}

function spotifyId(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  if (text.startsWith('spotify:')) {
    const parts = text.split(':');
    return parts[parts.length - 1] || null;
  }
  return text;
}

function getAuthorizationUrl(state, redirectUri) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: OAUTH_SCOPES.join(' '),
    state,
    show_dialog: true,
  });
  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Authenticated API calls — pass a fresh access token
// ---------------------------------------------------------------------------
async function getMe(accessToken, http = axios) {
  const resp = await http.get(`${API_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return resp.data;
}

async function putLibrary(accessToken, uris, http = axios) {
  await http.put(`${API_BASE}/me/library`, undefined, {
    params: { uris: uris.join(',') },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

async function followArtist(accessToken, artistId, http = axios) {
  const uri = spotifyUri(artistId, 'artist');
  if (!uri) throw new Error('artist id is required');
  await putLibrary(accessToken, [uri], http);
}

async function saveTracks(accessToken, trackIds, http = axios) {
  // One rejected URI fails the whole request. Do not retry each id: a dead
  // endpoint would turn one batch into dozens of failing calls.
  const ids = [...new Set((trackIds || []).map(spotifyId).filter(Boolean))];
  const savedIds = [];
  const failedIds = [];
  for (let i = 0; i < ids.length; i += LIBRARY_BATCH_LIMIT) {
    const batch = ids.slice(i, i + LIBRARY_BATCH_LIMIT);
    try {
      await putLibrary(accessToken, batch.map((id) => `spotify:track:${id}`), http);
      savedIds.push(...batch);
    } catch (err) {
      if (devModeAllowlistRejection(err)) throw err;
      logger.error('spotify library save failed', logger.errorFields(err));
      failedIds.push(...batch);
    }
  }
  return { savedIds, failedIds };
}

/**
 * Confirmed saves are only ids Spotify accepted. Anything else is a failure,
 * including a result that names neither list.
 */
function partitionSaveIds(trackIds, result) {
  const savedSet = new Set((result && result.savedIds) || []);
  const failedSet = new Set((result && result.failedIds) || []);
  const savedIds = [];
  const failedIds = [];
  for (const id of trackIds || []) {
    if (savedSet.has(id) && !failedSet.has(id)) savedIds.push(id);
    else failedIds.push(id);
  }
  return { savedIds, failedIds };
}

/**
 * Get ALL albums/singles for the artist, then fetch all tracks from each.
 * Returns { id, name, uri, album_id, release_date, duration_ms }.
 * Album paging still uses GET /artists/{id}/albums and GET /albums/{id}/tracks.
 */
async function pageArtistTracks(accessToken, artistId, http = axios) {
  const market = spotifyMarket();
  const albums = [];
  let albumPages = 0;
  let url = buildArtistAlbumsUrl(artistId, market);
  const headers = { Authorization: `Bearer ${accessToken}` };
  while (url) {
    albumPages += 1;
    const resp = await http.get(url, { headers });
    albums.push(...(resp.data.items || []));
    url = resolveNextUrl(resp.data.next);
  }

  const allTracks = [];
  let trackPages = 0;
  for (const album of albums) {
    let tUrl = `${API_BASE}/albums/${encodeURIComponent(album.id)}/tracks?limit=50&market=${encodeURIComponent(market)}`;
    while (tUrl) {
      trackPages += 1;
      const tResp = await http.get(tUrl, { headers });
      for (const t of tResp.data.items || []) {
        allTracks.push({
          id: t.id,
          name: t.name,
          uri: t.uri,
          album_id: album.id,
          release_date: album.release_date,
          duration_ms: t.duration_ms,
        });
      }
      tUrl = resolveNextUrl(tResp.data.next);
    }
  }

  return { tracks: dedupeTracks(allTracks), albumPages, trackPages };
}

async function getArtistTracks(accessToken, artistId, http = axios) {
  const page = await pageArtistTracks(accessToken, artistId, http);
  return page.tracks;
}

module.exports = {
  exchangeCodeForToken,
  refreshAccessToken,
  getAuthorizationUrl,
  getMe,
  followArtist,
  saveTracks,
  partitionSaveIds,
  getArtistTracks,
  pageArtistTracks,
  devModeAllowlistRejection,
  resolveNextUrl,
  buildArtistAlbumsUrl,
  dedupeTracks,
  spotifyUri,
  OAUTH_SCOPES,
  ARTIST_ID,
  LIBRARY_BATCH_LIMIT,
};
