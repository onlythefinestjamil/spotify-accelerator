#!/usr/bin/env node
/**
 * Manual check against a real Spotify Premium development app.
 * CI does not run this. It reads credentials from the environment and does
 * not print access tokens, refresh tokens, or the client secret.
 *
 *   node scripts/smoke-spotify.js
 *
 * See docs/smoke-test.md for the checklist.
 */
const crypto = require('crypto');
const http = require('http');

const spotify = require('../spotify');

function requiredNames(env) {
  const missing = [];
  if (!String(env.SPOTIFY_CLIENT_ID || '').trim()) missing.push('SPOTIFY_CLIENT_ID');
  if (!String(env.SPOTIFY_CLIENT_SECRET || '').trim()) missing.push('SPOTIFY_CLIENT_SECRET');
  return missing;
}

function loopbackRedirect(env) {
  const value = String(env.REDIRECT_URI_DEV || 'http://127.0.0.1:8787/callback').trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { error: 'REDIRECT_URI_DEV is not a URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'REDIRECT_URI_DEV must be http or https' };
  }
  const host = parsed.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return { error: 'Interactive smoke sign-in only listens on 127.0.0.1 or localhost. Set SPOTIFY_SMOKE_REFRESH_TOKEN to skip the browser.' };
  }
  const port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
  return {
    url: parsed.toString(),
    hostname: host === 'localhost' ? '127.0.0.1' : host,
    port,
    path: parsed.pathname || '/',
  };
}

function startCodeListener(redirect) {
  return new Promise((resolve, reject) => {
    let settle;
    const done = new Promise((resolveDone) => {
      settle = resolveDone;
    });
    let closed = false;
    function closeServer() {
      return new Promise((resolveClose) => {
        if (closed) return resolveClose();
        closed = true;
        server.close(() => resolveClose());
      });
    }
    const server = http.createServer((req, res) => {
      let url;
      try {
        url = new URL(req.url, 'http://127.0.0.1');
      } catch {
        res.statusCode = 400;
        res.end('Bad request');
        return;
      }
      if (url.pathname !== redirect.path) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Connection', 'close');
      res.end('<!DOCTYPE html><title>Spotify smoke test</title><p>You can close this tab and return to the terminal.</p>');
      closeServer().then(() => {
        settle({
          code: url.searchParams.get('code') || '',
          state: url.searchParams.get('state') || '',
          oauthError: url.searchParams.get('error') || '',
        });
      });
    });
    server.on('error', reject);
    server.listen(redirect.port, redirect.hostname, () => {
      const address = server.address();
      resolve({
        done,
        port: address.port,
        close: closeServer,
      });
    });
  });
}

async function authorizeInteractive(env, redirect) {
  const listener = await startCodeListener(redirect);
  const state = crypto.randomBytes(16).toString('hex');
  const url = spotify.getAuthorizationUrl(state, redirect.url);
  console.log('Open this URL in a browser signed into an allowlisted Premium account:');
  console.log(url);
  console.log('Waiting for the redirect. Tokens are not printed.');
  try {
    const result = await listener.done;
    if (result.oauthError) {
      console.error(`Spotify returned an authorization error: ${result.oauthError}`);
      return '';
    }
    if (!result.code || result.state !== state) {
      console.error('The redirect state did not match. Nothing was saved.');
      return '';
    }
    const tokenData = await spotify.exchangeCodeForToken(result.code, redirect.url);
    return (tokenData && tokenData.access_token) || '';
  } finally {
    await listener.close().catch(() => {});
  }
}

async function runChecks({ accessToken, artistId, api }) {
  const report = {
    displayName: '',
    albumPages: 0,
    trackPages: 0,
    trackCount: 0,
    follow: 'failed',
    save: 'failed',
    note: '',
    ok: false,
  };
  try {
    const me = await api.getMe(accessToken);
    report.displayName = (me && (me.display_name || me.id)) || '';
  } catch (err) {
    if (api.devModeAllowlistRejection(err)) {
      report.follow = 'dev_mode';
      report.save = 'dev_mode';
      report.note = 'Spotify rejected this account. Development mode allows the owner and 5 allowlisted users.';
      return report;
    }
    report.note = 'Profile request failed. Nothing was saved.';
    return report;
  }

  try {
    const page = await api.pageArtistTracks(accessToken, artistId);
    report.albumPages = page.albumPages;
    report.trackPages = page.trackPages;
    report.trackCount = page.tracks.length;
    report.sample = page.tracks[0] || null;
  } catch (err) {
    if (api.devModeAllowlistRejection(err)) {
      report.follow = 'dev_mode';
      report.save = 'dev_mode';
      report.note = 'Spotify rejected this account while paging the catalogue. Development mode allows the owner and 5 allowlisted users.';
      return report;
    }
    report.note = 'Catalogue paging failed.';
    return report;
  }

  try {
    await api.followArtist(accessToken, artistId);
    report.follow = 'ok';
  } catch (err) {
    report.follow = api.devModeAllowlistRejection(err) ? 'dev_mode' : 'failed';
  }

  if (!report.sample) {
    report.save = 'skipped';
    report.note = 'Paging returned no tracks, so nothing was saved.';
  } else {
    try {
      const result = await api.saveTracks(accessToken, [report.sample.id]);
      const saved = result && Array.isArray(result.savedIds) && result.savedIds.includes(report.sample.id);
      report.save = saved ? 'ok' : 'failed';
    } catch (err) {
      report.save = api.devModeAllowlistRejection(err) ? 'dev_mode' : 'failed';
    }
  }

  if (report.follow === 'dev_mode' || report.save === 'dev_mode') {
    report.note = 'Spotify rejected this account. Development mode allows the owner and 5 allowlisted users. Nothing else was printed from the token.';
  }
  report.ok = report.follow === 'ok' && report.save === 'ok' && report.albumPages > 0 && report.trackCount > 0;
  return report;
}

function printReport(report) {
  const lines = [
    'Spotify smoke test',
    `Profile: ${report.displayName || 'unknown'}`,
    `Album pages: ${report.albumPages}`,
    `Track pages: ${report.trackPages}`,
    `Tracks paged: ${report.trackCount}`,
    `Follow: ${report.follow}`,
    `Save: ${report.save}`,
  ];
  if (report.sample && report.sample.name) lines.push(`Sample track: ${report.sample.name}`);
  if (report.note) lines.push(report.note);
  lines.push(report.ok ? 'Result: pass' : 'Result: fail');
  console.log(lines.join('\n'));
}

async function runLive(env, deps) {
  const api = deps.api;
  let accessToken;
  const refresh = String(env.SPOTIFY_SMOKE_REFRESH_TOKEN || '').trim();
  if (deps.authorize) {
    accessToken = await deps.authorize(env);
  } else if (refresh) {
    const tokenData = await api.refreshAccessToken(refresh);
    accessToken = (tokenData && tokenData.access_token) || '';
  } else {
    accessToken = await authorizeInteractive(env, deps.redirect);
  }
  if (!accessToken) {
    console.error('Spotify did not return an access token. The token value was not printed.');
    return 1;
  }
  const report = await runChecks({
    accessToken,
    artistId: env.SPOTIFY_ARTIST_ID || api.ARTIST_ID,
    api,
  });
  printReport(report);
  return report.ok ? 0 : 1;
}

async function cli(env = process.env, deps = {}) {
  const missing = requiredNames(env);
  if (missing.length > 0) {
    console.error(`Missing environment variables: ${missing.join(', ')}`);
    console.error('This check is manual. CI does not run it. See docs/smoke-test.md. Do not commit credential values.');
    return 2;
  }
  const refresh = String(env.SPOTIFY_SMOKE_REFRESH_TOKEN || '').trim();
  let redirect = null;
  if (!refresh && !deps.authorize) {
    redirect = loopbackRedirect(env);
    if (redirect.error) {
      console.error(redirect.error);
      return 2;
    }
  }
  return runLive(env, {
    api: deps.api || spotify,
    redirect,
    authorize: deps.authorize,
  });
}

if (require.main === module) {
  require('dotenv').config();
  cli(process.env).then((code) => process.exit(code));
}

module.exports = {
  requiredNames,
  loopbackRedirect,
  startCodeListener,
  authorizeInteractive,
  runChecks,
  printReport,
  runLive,
  cli,
};
