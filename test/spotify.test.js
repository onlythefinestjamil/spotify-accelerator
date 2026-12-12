process.env.SPOTIFY_CLIENT_ID = 'test-client';
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
process.env.SPOTIFY_MARKET = 'US';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const spotify = require('../spotify');

describe('spotify request shapes', () => {
  it('sends follow ids in the query string', () => {
    const req = spotify.buildFollowRequest('artist123');
    assert.equal(req.params.type, 'artist');
    assert.equal(req.params.ids, 'artist123');
    assert.equal(req.data, null);
    assert.equal(req.url, 'https://api.spotify.com/v1/me/following');
  });

  it('uses Spotify next URLs without prefixing /v1 again', () => {
    const next = 'https://api.spotify.com/v1/artists/abc/albums?offset=50&limit=50&market=US';
    const doubled = `https://api.spotify.com/v1${new URL(next).pathname}${new URL(next).search}`;
    assert.match(doubled, /\/v1\/v1\//);
    assert.equal(spotify.resolveNextUrl(next), next);
    assert.equal(spotify.resolveNextUrl('https://evil.example/v1/artists'), null);
    assert.equal(spotify.resolveNextUrl(null), null);
  });

  it('asks for a market when listing albums', () => {
    const url = spotify.buildArtistAlbumsUrl('abc', 'US');
    assert.match(url, /\/v1\/artists\/abc\/albums/);
    assert.match(url, /market=US/);
    assert.doesNotMatch(url, /\/v1\/v1\//);
  });

  it('requests email along with the library scopes', () => {
    assert.ok(spotify.OAUTH_SCOPES.includes('user-read-email'));
    const url = new URL(spotify.getAuthorizationUrl('state', 'http://127.0.0.1:3000/callback'));
    assert.match(url.searchParams.get('scope'), /user-read-email/);
  });

  it('dedupes track ids and fills popularity from the tracks endpoint', () => {
    const tracks = spotify.dedupeTracks([
      { id: 't1', name: 'A', popularity: 0 },
      { id: 't1', name: 'A again', popularity: 0 },
      { id: 't2', name: 'B', popularity: 0 },
    ]);
    assert.equal(tracks.length, 2);
    const withPop = spotify.withPopularity(tracks, [{ id: 't1', popularity: 42 }]);
    assert.equal(withPop[0].popularity, 42);
    assert.equal(withPop[1].popularity, 0);
  });

  it('does not export the unused top-tracks helper', () => {
    assert.equal(spotify.getArtistTopTracks, undefined);
  });
});
