# Juke The Movement — Spotify pre-save

Fans authorize Spotify once. The server follows Juke The Movement, saves the current tracks to their library, and stores an encrypted refresh token. A daily job saves later releases until the fan deletes the connection at `/account`.

This repository is the Node, Express, and SQLite server. It is not the iOS or Android app. Saves and follows use Spotify's `PUT /me/library`. Track popularity is not collected, because Spotify removed that field.

## Requirements

Node.js 20, 22, or 24. The app reads settings from the environment. Copy the names from `.env.example` and put the values in `.env`. Do not commit `.env`.

Required before `npm start`:

| Name | Purpose |
| --- | --- |
| `SPOTIFY_CLIENT_ID` | Spotify app client id |
| `SPOTIFY_CLIENT_SECRET` | Spotify app client secret |
| `TOKEN_ENCRYPTION_KEY` | 64 hex characters. `openssl rand -hex 32` |

In production, `REDIRECT_URI_PROD` is also required. Leave `DASHBOARD_TOKEN` empty to keep `/dashboard` closed. The full list, including rate limits, timezone, and store links, is in `.env.example`.

Secret names, and only the names, are also listed in `HANDOFF.md`.

## Local setup

```bash
npm ci
cp .env.example .env
# fill the required names above
npm start
```

The process exits if a required value is missing or a value has the wrong shape. Open http://127.0.0.1:3000.

`npm run dev` restarts on file changes. `npm run cron:daily` runs auto-save once in the foreground.

## Tests

```bash
npm test
npm run test:e2e
npm run test:coverage
npm run lint
npm run check
npm audit
```

`npm test` is the Node test runner. Spotify is mocked. `npm run test:e2e` loads the pages in Chromium under the production content security policy. `npm run test:coverage` prints line, branch, and function coverage and fails if line coverage drops below 90%. `npm run check` is a syntax check. CI runs the browser suite, coverage, lint, the syntax check, and `npm audit` on Node 20, 22, and 24.

`npm run smoke` is a manual live check. It is not part of CI. See [docs/smoke-test.md](docs/smoke-test.md).

`/health` is `status: ok` when SQLite can be read. A failure is `status: error` with no path and no exception text.

Key rotation, restoring a backup, and a Spotify outage are in [docs/ops.md](docs/ops.md). Report a vulnerability using [SECURITY.md](SECURITY.md).

## Backup

`npm run backup` copies the SQLite file with the online backup API. It is not scheduled. See [docs/backup.md](docs/backup.md).

Startup does not delete old columns or old profile fields, and signing in again does not clear email, country, or plan. After you stop the server, `npm run migrate:clear-profile` and `npm run migrate:drop-popularity` each copy the database, check that copy, and then apply the change. They refuse to run while the database is open. See [docs/ops.md](docs/ops.md).

`SAVE_EVENT_RETENTION_DAYS` is unset by default, so save history stays until the fan deletes the account. Set a number of days to remove older save events only.

## What the pages do

- `/` starts Spotify authorization. If Spotify rejects an account that is not on the development-mode allowlist, the page says so. A development-mode app allows the owner and 5 other users.
- `/success` reports the real follow and save result.
- `/privacy` says what is stored, how long it is kept, how to delete it, and who to contact. Until `CONTACT_EMAIL` is set, the contact line is a placeholder marked TODO for Jamil.
- `/account` deletes the stored Spotify connection. The form includes a security token in addition to the `SameSite=Lax` cookie.
- `/dashboard` is private. Login is rate-limited and uses the same security token. The session cookie is random. It is not `DASHBOARD_TOKEN`.

## Deploy

These steps are documentation. Nothing in this repo runs them, and this pass did not deploy, publish, or build a release.

1. Set `DROPLET_IP` and `SSH_USER` in the environment of the machine you deploy from. Do not commit them.
2. On the server, create `/opt/spotify-accelerator/.env` from `.env.example` with production values. Set `NODE_ENV=production` and `REDIRECT_URI_PROD`.
3. From a checkout of this repo, run `bash deploy/deploy.sh`. It syncs files over SSH, runs `npm ci --production`, and reloads PM2. It does not print secret values from `.env`.
4. Point DNS at the host, install nginx, copy `deploy/nginx.conf`, and run certbot for `jukethemovement.com` and `www.jukethemovement.com`.
5. Confirm `/health` returns `status: ok`, then try one real authorization with an allowlisted Premium account.

PM2 is started from `ecosystem.config.js`. Nginx already sends HSTS. The Node process also sends a content security policy and the other response headers.

## Spotify app

| Field | Value |
| --- | --- |
| Redirect URIs | `http://127.0.0.1:3000/callback`, `https://jukethemovement.com/callback` |
| Scopes | `user-library-modify`, `user-follow-modify` |
| Artist | [open.spotify.com/artist/1dQXIw1Lu5KKCulsfnj0pn](https://open.spotify.com/artist/1dQXIw1Lu5KKCulsfnj0pn) |

Development mode, since March 9, 2026, requires a Premium owner and caps the app at the owner plus 5 allowlisted users. A public pre-save needs extended quota mode. The old save, follow, and popularity endpoints removed in February 2026 are not called.

## License

Proprietary — Juke The Movement / Jamil Mateen Johnson
