process.env.SPOTIFY_CLIENT_ID = 'test-client';
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret';
process.env.SPOTIFY_MARKET = 'US';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const spotify = require('../spotify');

function mockHttp(calls, failUris = '') {
  return {
    async put(url, data, config) {
      calls.push({
        url,
        data,
        uris: config.params.uris,
        authorization: config.headers.Authorization,
      });
      if (failUris && config.params.uris.includes(failUris)) {
        const err = new Error('library rejected');
        err.response = { status: 400, data: { error: { message: 'invalid id' } } };
        throw err;
      }
    },
  };
}

describe('spotify request shapes', () => {
  it('follows an artist with PUT /me/library and does not use /me/following', async () => {
    const calls = [];
    await spotify.followArtist('access-token', 'artist123', mockHttp(calls));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.spotify.com/v1/me/library');
    assert.equal(calls[0].uris, 'spotify:artist:artist123');
    assert.equal(calls[0].data, undefined);
    assert.equal(calls[0].authorization, 'Bearer access-token');
    assert.equal(calls[0].url.includes('/me/following'), false);
  });

  it('saves tracks with PUT /me/library in batches of 40 and does not retry each id', async () => {
    const calls = [];
    const ids = Array.from({ length: spotify.LIBRARY_BATCH_LIMIT + 1 }, (_, i) => `t${i}`);
    const result = await spotify.saveTracks('access-token', ids, mockHttp(calls, 'spotify:track:t0'));
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.spotify.com/v1/me/library');
    assert.equal(calls[0].uris.split(',').length, spotify.LIBRARY_BATCH_LIMIT);
    assert.match(calls[0].uris, /^spotify:track:t0,/);
    assert.equal(calls[1].uris, `spotify:track:t${spotify.LIBRARY_BATCH_LIMIT}`);
    assert.equal(calls.every((call) => call.url === 'https://api.spotify.com/v1/me/library'), true);
    assert.equal(result.savedIds.length, 1);
    assert.equal(result.failedIds.length, spotify.LIBRARY_BATCH_LIMIT);
    assert.equal(result.failedIds[0], 't0');
    assert.equal(result.savedIds[0], `t${spotify.LIBRARY_BATCH_LIMIT}`);
  });

  it('dedupes track ids before a library save and skips an empty list', async () => {
    const calls = [];
    const http = mockHttp(calls);
    const empty = await spotify.saveTracks('access-token', [], http);
    assert.deepEqual(empty, { savedIds: [], failedIds: [] });
    assert.equal(calls.length, 0);

    const result = await spotify.saveTracks('access-token', ['a', 'a', '', null, 'spotify:track:b'], http);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].uris, 'spotify:track:a,spotify:track:b');
    assert.deepEqual(result.savedIds, ['a', 'b']);
    assert.deepEqual(result.failedIds, []);
  });

  it('counts only ids Spotify accepted as saved', () => {
    const outcome = spotify.partitionSaveIds(['a', 'b', 'c'], { savedIds: ['a'], failedIds: [] });
    assert.deepEqual(outcome.savedIds, ['a']);
    assert.deepEqual(outcome.failedIds, ['b', 'c']);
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

  it('requests only library and follow scopes', () => {
    assert.deepEqual(spotify.OAUTH_SCOPES, ['user-library-modify', 'user-follow-modify']);
    const url = new URL(spotify.getAuthorizationUrl('state', 'http://127.0.0.1:3000/callback'));
    const scope = url.searchParams.get('scope');
    assert.equal(scope, 'user-library-modify user-follow-modify');
    assert.doesNotMatch(scope, /user-read-email/);
    assert.doesNotMatch(scope, /user-read-private/);
  });

  it('dedupes catalogue tracks and does not read popularity', () => {
    const tracks = spotify.dedupeTracks([
      { id: 't1', name: 'A' },
      { id: 't1', name: 'A again' },
      { id: 't2', name: 'B' },
    ]);
    assert.equal(tracks.length, 2);
    assert.equal(tracks[0].name, 'A');
    assert.equal(spotify.getTracksPopularity, undefined);
    assert.equal(spotify.getArtistStats, undefined);
    assert.equal(spotify.withPopularity, undefined);
  });

  it('exchanges, refreshes, and reads a profile through the injected client', async () => {
    const http = {
      async post(url, body) {
        assert.equal(url, 'https://accounts.spotify.com/api/token');
        const text = String(body);
        if (text.includes('authorization_code')) {
          assert.match(text, /code=abc/);
          return { data: { access_token: 'access', refresh_token: 'refresh' } };
        }
        assert.match(text, /grant_type=refresh_token/);
        assert.match(text, /refresh_token=refresh/);
        return { data: { access_token: 'next' } };
      },
      async get(url, config) {
        assert.equal(url, 'https://api.spotify.com/v1/me');
        assert.equal(config.headers.Authorization, 'Bearer access');
        return { data: { id: 'user', display_name: 'Fan' } };
      },
    };
    const token = await spotify.exchangeCodeForToken('abc', 'http://127.0.0.1:3000/callback', http);
    assert.equal(token.access_token, 'access');
    const me = await spotify.getMe('access', http);
    assert.equal(me.display_name, 'Fan');
    const refreshed = await spotify.refreshAccessToken('refresh', http);
    assert.equal(refreshed.access_token, 'next');
  });

  it('pages albums and tracks through Spotify next URLs and dedupes', async () => {
    const calls = [];
    const http = {
      async get(url) {
        calls.push(url);
        if (url.includes('/artists/') && !url.includes('offset=50')) {
          return {
            data: {
              items: [{ id: 'al1', release_date: '2026-01-01' }],
              next: 'https://api.spotify.com/v1/artists/abc/albums?offset=50&limit=50&market=US',
            },
          };
        }
        if (url.includes('/artists/')) {
          return { data: { items: [{ id: 'al2', release_date: '2026-02-01' }], next: null } };
        }
        if (url.includes('/albums/al1/') && url.includes('offset=50')) {
          return {
            data: {
              items: [
                { id: 't1', name: 'One again', uri: 'spotify:track:t1', duration_ms: 1000 },
                { id: 't2', name: 'Two', uri: 'spotify:track:t2', duration_ms: 2000 },
              ],
              next: null,
            },
          };
        }
        if (url.includes('/albums/al1/')) {
          return {
            data: {
              items: [{ id: 't1', name: 'One', uri: 'spotify:track:t1', duration_ms: 1000 }],
              next: 'https://api.spotify.com/v1/albums/al1/tracks?offset=50&limit=50&market=US',
            },
          };
        }
        if (url.includes('/albums/al2/')) {
          return {
            data: {
              items: [{ id: 't3', name: 'Three', uri: 'spotify:track:t3', duration_ms: 3000 }],
              next: null,
            },
          };
        }
        throw new Error(`unexpected ${url}`);
      },
    };
    const page = await spotify.pageArtistTracks('token', 'abc', http);
    assert.equal(page.albumPages, 2);
    assert.equal(page.trackPages, 3);
    assert.deepEqual(page.tracks.map((track) => track.id), ['t1', 't2', 't3']);
    assert.equal(page.tracks[0].name, 'One');
    assert.equal(calls.some((url) => url.includes('/v1/v1/')), false);
    const tracks = await spotify.getArtistTracks('token', 'abc', http);
    assert.equal(tracks.length, 3);
  });

  it('stops a library save when development mode rejects the user', async () => {
    const calls = [];
    const http = {
      async put(_url, _data, config) {
        calls.push(config.params.uris);
        const err = new Error('forbidden');
        err.response = {
          status: 403,
          data: { error: { message: 'Check settings on https://developer.spotify.com/dashboard, the user may not be registered.' } },
        };
        throw err;
      },
    };
    await assert.rejects(
      () => spotify.saveTracks('access-token', ['a', 'b'], http),
      (err) => spotify.devModeAllowlistRejection(err),
    );
    assert.equal(calls.length, 1);
    assert.equal(spotify.devModeAllowlistRejection({ response: { status: 400, data: 'not registered' } }), false);
    assert.equal(spotify.devModeAllowlistRejection({ response: { status: 403, data: { error: { message: 'invalid id' } } } }), false);
  });
});
