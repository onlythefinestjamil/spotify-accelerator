/**
 * spotify.js — Spotify Web API client wrapper.
 * Handles OAuth token exchange, refresh, and all API calls.
 */
const axios = require('axios');
require('dotenv').config();

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const ARTIST_ID = process.env.SPOTIFY_ARTIST_ID || '1dQXIw1Lu5KKCulsfnj0pn';

const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_BASE = 'https://api.spotify.com/v1';

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------
async function exchangeCodeForToken(code, redirectUri) {
  const params = new URLSearchParams();
  params.append('grant_type', 'authorization_code');
  params.append('code', code);
  params.append('redirect_uri', redirectUri);

  const resp = await axios.post(TOKEN_URL, params, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
    },
  });
  return resp.data; // { access_token, token_type, expires_in, refresh_token, scope }
}

async function refreshAccessToken(refreshToken) {
  const params = new URLSearchParams();
  params.append('grant_type', 'refresh_token');
  params.append('refresh_token', refreshToken);

  const resp = await axios.post(TOKEN_URL, params, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
    },
  });
  return resp.data; // { access_token, expires_in, refresh_token?, scope, token_type }
}

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------
const OAUTH_SCOPES = [
  'user-library-modify',
  'user-follow-modify',
  'user-read-private',
];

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
async function getMe(accessToken) {
  const resp = await axios.get(`${API_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return resp.data;
}

async function followArtist(accessToken, artistId) {
  await axios.put(
    `${API_BASE}/me/following`,
    { ids: [artistId] },
    {
      params: { type: 'artist' },
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    },
  );
}

async function saveTracks(accessToken, trackIds) {
  // Spotify accepts up to 50 track IDs per request
  const batches = [];
  for (let i = 0; i < trackIds.length; i += 50) {
    batches.push(trackIds.slice(i, i + 50));
  }
  for (const batch of batches) {
    await axios.put(
      `${API_BASE}/me/tracks`,
      { ids: batch },
      { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } },
    );
  }
}

async function getArtistTopTracks(accessToken, artistId) {
  const resp = await axios.get(`${API_BASE}/artists/${artistId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return resp.data;
}

/**
 * Get ALL albums/singles for the artist, then fetch all tracks from each.
 * Returns array of track objects: { id, name, uri, album_id, release_date, popularity, duration_ms }
 */
async function getArtistTracks(accessToken, artistId) {
  // Get all albums (includes singles)
  const albums = [];
  let url = `${API_BASE}/artists/${artistId}/albums?include_groups=album,single&limit=50`;
  while (url) {
    const resp = await axios.get(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    albums.push(...resp.data.items);
    url = resp.data.next ? `${API_BASE}${new URL(resp.data.next).pathname}${new URL(resp.data.next).search}` : null;
  }

  // Get tracks from each album
  const allTracks = [];
  for (const album of albums) {
    let tUrl = `${API_BASE}/albums/${album.id}/tracks?limit=50&market=US`;
    while (tUrl) {
      const tResp = await axios.get(tUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
      for (const t of tResp.data.items) {
        allTracks.push({
          id: t.id,
          name: t.name,
          uri: t.uri,
          album_id: album.id,
          release_date: album.release_date,
          popularity: t.popularity || 0,
          duration_ms: t.duration_ms,
        });
      }
      tUrl = tResp.data.next ? `${API_BASE}${new URL(tResp.data.next).pathname}${new URL(tResp.data.next).search}` : null;
    }
  }

  return allTracks;
}

/**
 * Fetch current popularity for all artist tracks via the tracks endpoint.
 */
async function getTracksPopularity(accessToken, trackIds) {
  const results = [];
  for (let i = 0; i < trackIds.length; i += 50) {
    const batch = trackIds.slice(i, i + 50);
    const resp = await axios.get(`${API_BASE}/tracks`, {
      params: { ids: batch.join(','), market: 'US' },
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    for (const t of resp.data.tracks) {
      if (t) results.push({ id: t.id, name: t.name, popularity: t.popularity || 0 });
    }
  }
  return results;
}

/**
 * Get artist statistics: monthly listeners, followers, top cities, etc.
 * Uses the artist endpoint + web scrape fallback for monthly listeners.
 */
async function getArtistStats(accessToken, artistId) {
  const resp = await axios.get(`${API_BASE}/artists/${artistId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const artist = resp.data;

  // Top tracks for additional context
  const topResp = await axios.get(`${API_BASE}/artists/${artistId}/top-tracks`, {
    params: { market: 'US' },
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  return {
    name: artist.name,
    followers: artist.followers?.total || 0,
    genres: artist.genres || [],
    images: artist.images || [],
    topTracks: topResp.data.tracks?.map((t) => ({
      id: t.id,
      name: t.name,
      popularity: t.popularity,
      duration_ms: t.duration_ms,
      album: t.album?.name,
      image: t.album?.images?.[0]?.url,
    })) || [],
  };
}

module.exports = {
  exchangeCodeForToken,
  refreshAccessToken,
  getAuthorizationUrl,
  getMe,
  followArtist,
  saveTracks,
  getArtistTracks,
  getTracksPopularity,
  getArtistStats,
  OAUTH_SCOPES,
  ARTIST_ID,
};
