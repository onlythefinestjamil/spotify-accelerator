# Handoff

This repository is the Spotify pre-save server (Node, Express, SQLite). It is not the iOS or Android app. Expo install, expo-doctor, prebuild, export, splash, and expo-secure-store do not apply. There is no TypeScript project, so `tsc` does not apply. No EAS build, signing, store submission, or deploy was run.

Secrets stay in the environment. Do not commit them. The secret names are `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `DASHBOARD_TOKEN`, `ALERT_WEBHOOK_URL`, `DROPLET_IP`, `SSH_USER`, and `SPOTIFY_SMOKE_REFRESH_TOKEN`. Non-secret settings are listed in `.env.example`. `CONTACT_EMAIL` is public, not a secret.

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
- OAuth scopes are `user-library-modify` and `user-follow-modify`. `user-read-email` and `user-read-private` are not requested. Email, country, and subscription plan are not stored. Startup clears those columns on existing rows.
- A missing refresh token does not crash the callback. If a token is already stored, it is kept. A new fan with no refresh token is stored, the current save still runs with the access token, and later auto-save skips that fan.
- Auto-save returns track-level `saved` and `failed` counts. A rejected save, a thrown library call, and a fan with no refresh token each write a `failed` save event. A track is counted saved only when Spotify accepted that id.
- The popularity monitor is off unless `POPULARITY_MONITOR` is `1`, `true`, `yes`, or `on`. Turning it on still does not call Spotify, because the popularity field and `GET /tracks` were removed. The dashboard catalogue has no popularity column and does not show country or plan. The public catalogue does not return popularity.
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

## How to verify

```bash
npm ci
npm test
npm run test:coverage
npm run lint
npm run check
npm audit
```

`npm test` is 62 passing tests. They mock `PUT /me/library`, the full authorize-then-save-then-delete path, a short GCM tag, a missing CSRF token, the development-mode 403, shutdown, and the backup copy. `npm run test:coverage` on Node 22 reported 92.43% lines, 77.45% branches, and 87.43% functions, and the script fails below 90% lines. Node 20.20 does not accept `--test-coverage-exclude`, so that version still runs coverage and the same floor, and the report includes the test files. `npm audit` reports 0 vulnerabilities. `npm run check` is `node --check` on the JavaScript files.

Before `npm start`, set `TOKEN_ENCRYPTION_KEY` (`openssl rand -hex 32`) and the Spotify client id and secret. Set `DASHBOARD_TOKEN` to open the dashboard. In production set `REDIRECT_URI_PROD`. Leave `POPULARITY_MONITOR` unset. Set `CONTACT_EMAIL` when the privacy contact is real.

Live Spotify calls were not made from this pass. The manual script is `npm run smoke` (`docs/smoke-test.md`). CI on GitHub is the check that Node 20, 22, and 24 all install `better-sqlite3`.

## Needs Jamil

1. Ship the real iOS app (and Android) as its own project. This repo has no bundle id, package name, version, build number, icons, splash, permission strings, or EAS config. The public store links are the existing App Store id `6741298697` and Play package `com.jukethemovement`. Point the store privacy URL at this server's deployed `/privacy`. If the mobile app creates these Spotify connections, it must offer the same deletion path. Sign in with Apple does not apply to this server.
2. Bulk auto-save of future releases is still scheduled. Deletion stops it. Decide whether that job is allowed under Spotify's developer policy. It was not removed.
3. Rotate or restrict SSH on the host that used to be committed. On `main` the address was `deploy/deploy.sh:13` and `README.md:69`. The SSH account was `deploy/deploy.sh:15` and `README.md:69`. Both are now `DROPLET_IP` and `SSH_USER`. Do not commit the values.
4. Set a stable `TOKEN_ENCRYPTION_KEY` before restart. If a live database was written while the key was unset, those refresh tokens used a random key that was never stored. They cannot be decrypted. Those fans must authorize again.
5. Set `DASHBOARD_TOKEN` in the server environment. Until then the dashboard returns 503. The login cookie is a random session id, not that token.
6. Confirm `CRON_TIMEZONE`. The default is `America/New_York` (auto-save at 09:00). The 6-hour popularity job is not scheduled while `POPULARITY_MONITOR` is unset.
7. Email is not collected. `user-read-email` was removed in this pass. Existing fans do not need to re-consent for a scope that is no longer requested. Stored email, country, and plan values are cleared the next time the server starts.
8. Set `REDIRECT_URI_PROD` in production and `REDIRECT_URI_DEV` for any tunnel. The Host header is no longer accepted as a redirect URI.
9. No Google Maps API key is committed in this repository, so none was moved.
10. Confirm the Spotify app's quota mode and apply for extended access. Since March 9, 2026, a development-mode app requires a Premium owner and is capped at 5 authorized users. A fan who is not allowlisted now sees that message instead of a generic error. Extended quota mode is what a public pre-save needs if more than 5 fans will authorize. The February 6, 2026 blog (updated March 9) postponed the narrower endpoint list for existing apps; the Premium rule and the 5-user cap were not postponed.
11. Popularity alerts are disabled pending a replacement metric. Spotify removed track `popularity` and `GET /tracks`. Leave `POPULARITY_MONITOR` unset. `ALERT_WEBHOOK_URL` is unused until a replacement exists. Do not commit the webhook URL.
12. Replace the privacy contact. `/privacy` shows `TODO for Jamil` and `privacy-todo@example.com` until `CONTACT_EMAIL` is set. That address is public. It is not a secret.
13. Run `npm run smoke` with the Premium development app. The checklist is `docs/smoke-test.md`. Do not commit `SPOTIFY_SMOKE_REFRESH_TOKEN`.
14. Backups are manual. `docs/backup.md`. Nothing in this repo schedules them.
