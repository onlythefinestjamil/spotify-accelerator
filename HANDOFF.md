# Handoff

This repository is the Spotify pre-save server (Node, Express, SQLite). It is not the iOS or Android app. Expo install, expo-doctor, prebuild, export, splash, and expo-secure-store do not apply. There is no TypeScript project, so `tsc` does not apply. No EAS build, signing, store submission, or deploy was run.

Secrets stay in the environment. Do not commit them. The secret names are `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `DASHBOARD_TOKEN`, `DROPLET_IP`, `SSH_USER`, `SPOTIFY_SMOKE_REFRESH_TOKEN`, and, only while rotating keys, `OLD_TOKEN_ENCRYPTION_KEY`. Non-secret settings are listed in `.env.example`. `CONTACT_EMAIL` is public, not a secret. `ALERT_WEBHOOK_URL` and `POPULARITY_MONITOR` are no longer read. A leftover value in the environment is ignored.

## What changed

First pass (still in this branch):

- The server refuses to boot if `TOKEN_ENCRYPTION_KEY` is missing or not 64 hex characters. Bad ciphertext returns null instead of aborting a job.
- Album paging uses Spotify's `next` URL and requests a market. Track ids are deduped.
- Authorization results are rendered from the real follow and save outcome. Opening `/success` directly does not claim the library was updated.
- Fans can delete the stored Spotify connection at `/account`, including by signing in again with `intent=delete`. The fan session cookie is random, not the Spotify id. Privacy policy: `/privacy`.
- `/dashboard`, `/api/stats`, and `/api/alerts` stay closed unless `DASHBOARD_TOKEN` is set. Save counts no longer overwrite the API `success` flag. API errors do not return exception text.
- Redirect URIs come from `REDIRECT_URI_DEV` / `REDIRECT_URI_PROD`, not the Host header. CORS is same-origin unless `CORS_ORIGINS` is set. Nginx sends HSTS.
- Rotated refresh tokens are stored. Cron uses `CRON_TIMEZONE` (default `America/New_York`).
- The Play Store link is separate from the App Store. Dashboard text is escaped. Google Fonts are not loaded.
- `node-cron` is 4.6.0. ESLint, `npm test`, and GitHub Actions CI are in the repo.
- The server address and SSH account were removed from `deploy/deploy.sh` and `README.md`. Set `DROPLET_IP` and `SSH_USER` in the environment.

Second pass (Spotify's February 2026 Web API changelog, checked against the current changelog and the February 6, 2026 developer blog):

- Follow and save use `PUT /me/library` with Spotify URIs. Tracks use `user-library-modify`. The artist URI uses `user-follow-modify`. A request holds at most 40 URIs. A failed batch is not retried one track at a time.
- Catalogue reads stay on `GET /artists/{id}/albums` and `GET /albums/{id}/tracks`. Nothing calls `GET /tracks`, `PUT /me/tracks`, `PUT /me/following`, or `GET /artists/{id}/top-tracks`.
- OAuth scopes are `user-library-modify` and `user-follow-modify`. `user-read-email` and `user-read-private` are not requested. Email, country, and subscription plan are not stored on new writes. A returning fan keeps any older values until `npm run migrate:clear-profile`. Signing in does not clear them. That command copies the database first. Startup does not clear them.
- A missing refresh token does not crash the callback. If a token is already stored, it is kept. A new fan with no refresh token is stored, the current save still runs with the access token, and later auto-save skips that fan.
- Auto-save returns track-level `saved` and `failed` counts. A rejected save, a thrown library call, and a fan with no refresh token each write a `failed` save event. A track is counted saved only when Spotify accepted that id.
- The popularity monitor was added behind a flag and later removed. Spotify removed track popularity and `GET /tracks`. The dashboard catalogue has no popularity column and does not show country or plan. The public catalogue does not return popularity. Leftover `POPULARITY_MONITOR` and `ALERT_WEBHOOK_URL` values are ignored.
- Dashboard login allows 8 failures per 15 minutes per IP (`DASHBOARD_LOGIN_MAX`, `DASHBOARD_LOGIN_WINDOW_MS`). The cookie is a random session id. The raw `DASHBOARD_TOKEN` is not stored in the cookie. `Authorization: Bearer <DASHBOARD_TOKEN>` still opens the API. A new login replaces the previous session.
- The success page again includes the Join Membership card (Locked In $14.99, The Movement $24.99, Premium $50, Elite $100), linking to `MEMBERSHIP_URL` or `https://jukethemovement.com`.
- `better-sqlite3` is 12.11.1, which installs on Node 20, 22, and 24. `engines` is `20.x || 22.x || 24.x`. CI runs those three versions. `npm audit` reports 0 vulnerabilities.

The March 9, 2026 update on the February 6 blog postponed the narrower endpoint list for existing development-mode apps. The Premium requirement, the 5 authorized-user cap, and one client id per developer still took effect that day. This server follows the changelog's removed endpoints and fields anyway, because the old save, follow, and popularity calls were failing closed.

Third pass:

- CI uses `actions/checkout@v7` and `actions/setup-node@v7`. Those majors run on Node 24. v4 was still on Node 20 and warned on current GitHub runners. The workflow does not use `pull_request_target`.
- Responses send a strict Content-Security-Policy (`default-src 'self'`, no `unsafe-inline`) plus the usual headers: nosniff, frame deny, referrer, permissions policy, COOP, CORP, and HSTS in production. This is a small middleware, not the `helmet` package, so the dependency tree stays the same. Page scripts are `/js/landing.js` and `/js/dashboard.js`.
- OAuth start and callback share a limit (default 20 per 15 minutes per IP). Account deletion has its own (10 per 15 minutes). `/api/site`, `/api/tracks`, and `/health` share one (120 per minute). Dashboard login keeps its own failure limit. Counters are in memory.
- SIGTERM and SIGINT stop cron, close the HTTP server, and close SQLite.
- Startup checks env vars and prints every problem without repeating secret values. `.env.example` lists every name.
- Logs are one JSON object per line. Token, secret, cookie, and authorization values are redacted. Axios failures log status and message, not request headers.
- `npm run backup` copies SQLite with the online backup API. It is documented in `docs/backup.md` and is not scheduled.
- Tests cover the OAuth pre-save, the next auto-save, and account deletion with Spotify mocked. `npm run test:coverage` fails under 90% line coverage. This pass measured 62 tests, 92.43% lines, 77.45% branches, 87.43% functions.
- `npm run smoke` is a manual Premium development-app check for follow, save, and paging. It is documented in `docs/smoke-test.md` and is not in CI.
- A Spotify 403 that says the user may not be registered is shown as the development-mode 5-user cap. The fan is not stored.
- `/privacy` covers what is collected, retention, deletion, and contact. The contact line is `TODO for Jamil` and `privacy-todo@example.com` until `CONTACT_EMAIL` is set.
- Pages have skip links, form labels, focus outlines, stronger secondary text (`#8a8a8a` on `#0a0a0a`), Open Graph tags, `/favicon.svg`, and a single-column layout under 640px.
- Decrypt requires a 16-byte GCM auth tag (`authTagLength: 16`). A shorter or longer tag returns null.
- `POST /account/delete` and `POST /dashboard/login` require a hidden `csrf` field that matches the `csrf_token` cookie. `SameSite=Lax` remains. A missing or mismatched token is 403 and does not delete or open the dashboard.

No deploy, release build, or production process was run.

Fourth pass:

- Shutdown waits for in-flight HTTP requests up to `SHUTDOWN_DRAIN_MS` (default 10 seconds) and only then destroys the remaining sockets.
- `form-action 'self'` stays. Delete and dashboard login post to this origin. Spotify sign-in is a redirect, not a form post. The browser suite loads landing, success, privacy, account, dashboard login, and the dashboard under the production content security policy, including `upgrade-insecure-requests`. It submits delete and login. It checks that the pre-save link points at `/auth/spotify` and that the server answers that path with a redirect to `https://accounts.spotify.com/authorize`. It does not open Spotify's login page. The console had no Content-Security-Policy violations. The dashboard login document is HTTP 401 until the token is accepted, which Chrome logs as a failed resource load. That is not a CSP error.
- `deploy/nginx.conf` no longer sends `X-Frame-Options SAMEORIGIN` or `X-XSS-Protection 1`. The app sends `DENY` and `0`. Nginx still sends HSTS and `nosniff`.
- `public/og.png` is 1200 by 630. It is a green circle and the words Juke The Movement. No outside artwork.
- The popularity monitor, `POPULARITY_MONITOR`, and `ALERT_WEBHOOK_URL` are removed from the running app. Startup leaves the old column and snapshot table in place and ignores them. `npm run migrate:drop-popularity` removes them after a backup. Historical alert rows are still readable. This can come back if Jamil picks a replacement metric.
- `/health` returns `status: error` with no path or exception text when SQLite cannot be read.
- Dependabot watches npm and GitHub Actions weekly. `SECURITY.md` uses the same TODO contact as the privacy page. `docs/ops.md` covers key rotation, restoring a backup, and a Spotify outage. `scripts/rotate-token-key.js` rewrites tokens and does not print them.

Fifth pass:

- Startup does not drop the popularity column, drop `popularity_snapshots`, rebuild `users`, or clear email, country, and plan. It still creates missing tables and can add `session_token_hash`.
- `npm run migrate:drop-popularity` and `npm run migrate:clear-profile` each copy the database first and stop if the copy fails. A test checks that the fan, the refresh token, and the save event survive, and that the backup still has the old email and popularity column.
- `SAVE_EVENT_RETENTION_DAYS` is unset by default. A number of days removes only older `save_events` on the daily job. The privacy page says which rule is active. Fans and refresh tokens are not removed.
- CI runs a Playwright Chromium suite (`npm run test:e2e`) against the production content security policy. It fails on a policy violation in the console, submits delete and dashboard login, checks that the pre-save link redirects to the Spotify authorize URL without opening Spotify, and blocks any Spotify request.

Sixth pass:

- Key rotation writes a verified backup before it rewrites tokens, using the same helper as the migrations. The copy must pass `PRAGMA integrity_check`, and every table's row count must match the live database. A fifo, a device, or a path under `/proc`, `/dev`, or `/sys` is refused so the copy cannot block. The copy loop stops after `BACKUP_TIMEOUT_MS` (default 120000).
- A skipped row, whether the token is empty or the old key cannot read it, rolls the rewrite back and exits non-zero. `--allow-skips` keeps the rows that could be rewritten and exits 0. `--force` is the only way past the in-use check.
- `npm run migrate:drop-popularity` and `npm run migrate:clear-profile` use that same verified backup and the same in-use check: a SQLite lock, a process with the file open, a live PM2 pid for `spotify-accelerator`, or a live pid in `PIDFILE` or `spotify-accelerator.pid` next to the database.
- `upsertUser` no longer clears email, country, or plan for a returning fan. New rows still store those columns as NULL. Clearing them remains `npm run migrate:clear-profile`.
- CI already sets `cache: npm` on `actions/setup-node`. The Node 20 log on this branch was a cache hit, and `npm ci` still took about a minute because `better-sqlite3` compiles on that version. Node 22 and 24 install a prebuild in a couple of seconds. The workflow was left as it is.

## How to verify

```bash
npm ci
npm test
npm run test:coverage
npm run lint
npm run check
npm run test:e2e
npm audit
```

`npm test` is 73 passing tests. They mock `PUT /me/library`, the full authorize-then-save-then-delete path, a short GCM tag, a missing CSRF token, the development-mode 403, shutdown drain, a quiet health failure, key rotation that rolls back when a row is skipped, a verified backup, an in-use database, legacy schema left in place until the opt-in scripts, save-event retention, and a returning fan keeping an old email. `npm run test:e2e` is 5 Playwright tests. `npm run test:coverage` on Node 22 reported 92.71% lines, 76.71% branches, and 91.56% functions, and the script fails below 90% lines. Node 20.20 does not accept `--test-coverage-exclude`, so that version still runs coverage and the same floor, and the report includes the test files. `npm audit` reports 0 vulnerabilities. `npm run check` is `node --check` on the JavaScript files. CI installs Chromium and runs the browser suite on Node 20, 22, and 24. `actions/setup-node` already caches npm. Node 20's `npm ci` is still about a minute because `better-sqlite3` compiles there.

Before `npm start`, set `TOKEN_ENCRYPTION_KEY` (`openssl rand -hex 32`) and the Spotify client id and secret. Set `DASHBOARD_TOKEN` to open the dashboard. In production set `REDIRECT_URI_PROD`. Set `CONTACT_EMAIL` when the privacy contact is real.

Live Spotify calls were not made from this pass. The manual script is `npm run smoke` (`docs/smoke-test.md`). CI on GitHub is the check that Node 20, 22, and 24 all install `better-sqlite3`.

## Needs Jamil

Ordered for a public launch. Do not commit any of the secret values.

1. Apply for extended Spotify access before fans outside the allowlist can authorize. Since March 9, 2026, a development-mode app requires a Premium owner and is capped at the owner plus 5 users. The site explains that rejection. Extended quota mode is what a public pre-save needs.
2. Put production values in the server environment, not in git: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY` (64 hex characters, stable across restarts), `REDIRECT_URI_PROD`, and `DASHBOARD_TOKEN`. If a live database was written while the encryption key was missing, those refresh tokens cannot be decrypted and those fans must authorize again.
3. If the live database already exists, stop the server and run `npm run migrate:clear-profile`, then `npm run migrate:drop-popularity`. Each command copies the database, checks the copy, and stops if the database is open. `--force` skips only that in-use check. Startup will not clear email, country, or plan, and signing in again will not clear them either. Startup will not drop the popularity column. See `docs/ops.md`. Until the profile migration runs, an old database still requires a refresh token on every row, and any stored email, country, or plan remains. Key rotation is the same backup and the same in-use check. A skipped token exits non-zero unless you pass `--allow-skips`.
4. Set `CONTACT_EMAIL`. Until then `/privacy` and `SECURITY.md` show `TODO for Jamil` and `privacy-todo@example.com`.
5. Confirm `CRON_TIMEZONE`. The default is `America/New_York`. Auto-save runs at 09:00. There is no popularity job.
6. Run `npm run smoke` with the Premium development app. The checklist is `docs/smoke-test.md`. Do not commit `SPOTIFY_SMOKE_REFRESH_TOKEN`.
7. Decide whether the daily auto-save of later releases is allowed under Spotify's developer policy. Deleting an account stops it for that fan. The job was not removed.
8. Rotate or restrict SSH on the host that used to be committed. On `main` the address was `deploy/deploy.sh:13` and `README.md:69`. The SSH account was `deploy/deploy.sh:15` and `README.md:69`. Both are now `DROPLET_IP` and `SSH_USER`.
9. When the iOS and Android apps ship, point their store privacy URL at this server's `/privacy`. Those apps are not in this repo. If they create these Spotify connections, they need the same deletion path. Store links stay App Store id `6741298697` and Play package `com.jukethemovement`.
10. Popularity collection stays removed until you pick a replacement metric. `POPULARITY_MONITOR` and `ALERT_WEBHOOK_URL` are ignored if they are still set. Do not commit a webhook URL.
11. Backups stay manual (`docs/backup.md`). Nothing here schedules them. `SAVE_EVENT_RETENTION_DAYS` is off until you set it.
