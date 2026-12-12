const http = require('node:http');
const assert = require('node:assert/strict');
const { describe, it, after } = require('node:test');

process.env.SPOTIFY_CLIENT_ID = 'public-client-id';
process.env.SPOTIFY_CLIENT_SECRET = 'client-secret-value-not-printed';
process.env.SPOTIFY_MARKET = 'US';
delete process.env.SPOTIFY_SMOKE_REFRESH_TOKEN;

const spotify = require('../spotify');
const smoke = require('../scripts/smoke-spotify');

function capture(fn) {
  const lines = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (line) => lines.push(String(line));
  console.error = (line) => lines.push(String(line));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.log = originalLog;
      console.error = originalError;
    })
    .then((result) => ({ result, text: lines.join('\n') }));
}

describe('spotify smoke script', () => {
  const originalExchange = spotify.exchangeCodeForToken;

  after(() => {
    spotify.exchangeCodeForToken = originalExchange;
  });

  it('stops when credentials are missing and does not print a secret', async () => {
    const secret = 'super-secret-value-not-for-logs';
    const { result, text } = await capture(() => smoke.cli({
      SPOTIFY_CLIENT_SECRET: secret,
    }));
    assert.equal(result, 2);
    assert.match(text, /SPOTIFY_CLIENT_ID/);
    assert.match(text, /CI does not run it/);
    assert.equal(text.includes(secret), false);
  });

  it('refuses a public redirect when there is no refresh token', async () => {
    const { result, text } = await capture(() => smoke.cli({
      SPOTIFY_CLIENT_ID: 'public-client-id',
      SPOTIFY_CLIENT_SECRET: 'client-secret-value-not-printed',
      REDIRECT_URI_DEV: 'https://example.com/callback',
    }));
    assert.equal(result, 2);
    assert.match(text, /127\.0\.0\.1 or localhost/);
    assert.equal(text.includes('client-secret-value-not-printed'), false);
  });

  it('checks follow, save, and paging without printing tokens', async () => {
    const refresh = 'refresh-token-value-not-printed';
    const access = 'access-token-value-not-printed';
    const api = {
      ARTIST_ID: 'artist123',
      async refreshAccessToken(token) {
        assert.equal(token, refresh);
        return { access_token: access };
      },
      async getMe() {
        return { display_name: 'Allowlisted Fan', id: 'fan' };
      },
      async pageArtistTracks() {
        return {
          tracks: [{ id: 't1', name: 'Sample Song' }],
          albumPages: 2,
          trackPages: 3,
        };
      },
      async followArtist() {},
      async saveTracks(_token, ids) {
        assert.deepEqual(ids, ['t1']);
        return { savedIds: ['t1'], failedIds: [] };
      },
      devModeAllowlistRejection() {
        return false;
      },
    };
    const { result, text } = await capture(() => smoke.runLive({
      SPOTIFY_ARTIST_ID: 'artist123',
      SPOTIFY_SMOKE_REFRESH_TOKEN: refresh,
    }, { api }));
    assert.equal(result, 0);
    assert.match(text, /Album pages: 2/);
    assert.match(text, /Track pages: 3/);
    assert.match(text, /Follow: ok/);
    assert.match(text, /Save: ok/);
    assert.match(text, /Sample Song/);
    assert.equal(text.includes(refresh), false);
    assert.equal(text.includes(access), false);
  });

  it('reports the development-mode allowlist rejection', async () => {
    const err = new Error('forbidden');
    err.response = {
      status: 403,
      data: { error: { message: 'the user may not be registered' } },
    };
    const api = {
      ARTIST_ID: 'artist123',
      async getMe() {
        throw err;
      },
      devModeAllowlistRejection: spotify.devModeAllowlistRejection,
    };
    const report = await smoke.runChecks({
      accessToken: 'access',
      artistId: 'artist123',
      api,
    });
    assert.equal(report.follow, 'dev_mode');
    assert.equal(report.ok, false);
    assert.match(report.note, /5 allowlisted users/);
  });

  it('catches a loopback code and does not print the access token', async () => {
    const port = await new Promise((resolve, reject) => {
      const server = http.createServer();
      server.listen(0, '127.0.0.1', () => {
        const bound = server.address().port;
        server.close((err) => (err ? reject(err) : resolve(bound)));
      });
    });
    const access = 'access-from-mock-not-printed';
    spotify.exchangeCodeForToken = async (code, redirectUri) => {
      assert.equal(code, 'auth-code');
      assert.equal(redirectUri, `http://127.0.0.1:${port}/callback`);
      return { access_token: access };
    };
    const logs = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (line) => logs.push(String(line));
    console.error = (line) => logs.push(String(line));
    const pending = smoke.authorizeInteractive(process.env, {
      url: `http://127.0.0.1:${port}/callback`,
      hostname: '127.0.0.1',
      port,
      path: '/callback',
    });
    try {
      const url = await new Promise((resolve, reject) => {
        const timer = setInterval(() => {
          const line = logs.find((entry) => entry.includes('accounts.spotify.com'));
          if (line) {
            clearInterval(timer);
            resolve(line);
          }
        }, 15);
        setTimeout(() => {
          clearInterval(timer);
          reject(new Error(`authorize URL was not printed\n${logs.join('\n')}`));
        }, 2000);
      });
      const state = new URL(url).searchParams.get('state');
      await new Promise((resolve, reject) => {
        const req = http.get(
          `http://127.0.0.1:${port}/callback?code=auth-code&state=${state}`,
          (res) => {
            res.resume();
            res.on('end', resolve);
          },
        );
        req.on('error', reject);
      });
      assert.equal(await pending, access);
      const text = logs.join('\n');
      assert.equal(text.includes(access), false);
      assert.equal(text.includes('client-secret-value-not-printed'), false);
      assert.equal(url.includes('client-secret'), false);
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }
  });
});
