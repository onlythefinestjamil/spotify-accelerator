# Handoff

This repository is the Spotify pre-save server (Node, Express, SQLite). It is not the iOS or Android app. Expo install, expo-doctor, prebuild, export, splash, and expo-secure-store do not apply. There is no TypeScript project, so `tsc` does not apply. No EAS build, signing, store submission, or deploy was run.

## What changed

- The server refuses to boot if `TOKEN_ENCRYPTION_KEY` is missing or not 64 hex characters. Bad ciphertext returns null instead of aborting a job.
- Follow requests send artist ids in the query. Album paging uses Spotify's `next` URL, requests a market, dedupes track ids, and fills popularity from `/tracks`.
- Authorization results are rendered from the real follow and save outcome. Opening `/success` directly does not claim the library was updated.
- Fans can delete the stored Spotify connection at `/account`, including by signing in again with `intent=delete`. The session cookie is random, not the Spotify id. Privacy policy: `/privacy`.
- `/dashboard`, `/api/stats`, and `/api/alerts` stay closed unless `DASHBOARD_TOKEN` is set. Save counts no longer overwrite the API `success` flag. API errors do not return exception text.
- Redirect URIs come from `REDIRECT_URI_DEV` / `REDIRECT_URI_PROD`, not the Host header. CORS is same-origin unless `CORS_ORIGINS` is set. Nginx sends HSTS.
- Rotated refresh tokens are stored. The popularity job does not recurse on an empty catalogue and does not re-alert every 6 hours.
- The Play Store link is shown separately from the App Store. Dashboard text is escaped. Google Fonts are not loaded. Cron uses `CRON_TIMEZONE` (default `America/New_York`).
- `node-cron` is 4.6.0 (clears the `uuid` advisory). ESLint, `npm test`, and GitHub Actions CI are in the repo.
- The server address and SSH account were removed from `deploy/deploy.sh` and `README.md`. Set `DROPLET_IP` and `SSH_USER` in the environment.

## How to verify

```bash
npm ci
npm test
npm run lint
npm run check
npm audit
```

`npm test` is 26 passing tests. `npm audit` reports 0 vulnerabilities. `npm run check` is `node --check` on the server files.

Before `npm start`, set `TOKEN_ENCRYPTION_KEY` (`openssl rand -hex 32`) and the Spotify client id and secret. Set `DASHBOARD_TOKEN` to open the dashboard. In production set `REDIRECT_URI_PROD`.

## Needs Jamil

1. Ship the real iOS app (and Android) as its own project. This repo has no bundle id, package name, version, build number, icons, splash, permission strings, or EAS config. The public store links are the existing App Store id `6741298697` and Play package `com.jukethemovement`. Point the store privacy URL at this server's deployed `/privacy`. If the mobile app creates these Spotify connections, it must offer the same deletion path. Sign in with Apple does not apply to this server.
2. Bulk auto-save of future releases is still scheduled. Deletion stops it. Decide whether that job is allowed under Spotify's developer policy. It was not removed.
3. Rotate or restrict SSH on the host that used to be committed. On `main` the address was `deploy/deploy.sh:13` and `README.md:69`. The SSH account was `deploy/deploy.sh:15` and `README.md:69`. Both are now `DROPLET_IP` and `SSH_USER`. Do not commit the values.
4. Set a stable `TOKEN_ENCRYPTION_KEY` before restart. If a live database was written while the key was unset, those refresh tokens used a random key that was never stored. They cannot be decrypted. Those fans must authorize again.
5. Set `DASHBOARD_TOKEN` in the server environment. Until then the dashboard returns 503.
6. Confirm `CRON_TIMEZONE`. The default is `America/New_York` (auto-save at 09:00, popularity every 6 hours).
7. `user-read-email` was added because email was stored but never requested. Existing fans must re-consent. Say if email should not be collected.
8. Set `REDIRECT_URI_PROD` in production and `REDIRECT_URI_DEV` for any tunnel. The Host header is no longer accepted as a redirect URI.
9. No Google Maps API key is committed in this repository, so none was moved.
