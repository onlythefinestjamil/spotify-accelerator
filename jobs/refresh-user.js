/**
 * Refresh one user's access token and keep a rotated refresh token.
 * Spotify sometimes returns a new refresh_token and invalidates the old one.
 */
const spotify = require('../spotify');
const db = require('../db');

async function accessTokenForUser(user, api = spotify, store = db) {
  const refreshToken = store.getRefreshToken(user.id);
  if (!refreshToken) return null;
  const tokenData = await api.refreshAccessToken(refreshToken);
  if (tokenData && tokenData.refresh_token) {
    store.updateRefreshToken(user.id, tokenData.refresh_token);
  }
  return tokenData.access_token;
}

module.exports = { accessTokenForUser };
