# Live Spotify smoke test

This checks follow, save, and catalogue paging against a real Spotify development app. CI does not run it. It reads credentials from the environment and does not print access tokens, refresh tokens, or the client secret.

## Before you start

1. The Spotify app is a development-mode app whose owner has Spotify Premium.
2. The Spotify account you will use is the owner, or one of the 5 users on the app's User Management allowlist. A different account gets a 403 that says the user may not be registered. The site shows that as a development-mode message. This script prints `dev_mode` instead of a pass.
3. Redirect URI in the Dashboard matches `REDIRECT_URI_DEV`. The interactive sign-in only listens on `127.0.0.1` or `localhost`. The default is `http://127.0.0.1:8787/callback` when `REDIRECT_URI_DEV` is unset. Add that exact URI to the Dashboard, or set `REDIRECT_URI_DEV` to the loopback URI you already registered.
4. `.env` has `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`. Do not commit those values.

## Checklist

```bash
cp .env.example .env
# fill SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, and a loopback REDIRECT_URI_DEV
npm run smoke
```

1. The script prints an authorize URL. Open it in a browser signed into the allowlisted Premium account.
2. Approve the follow and library scopes. The browser tab can be closed after it says to return to the terminal.
3. The terminal prints album page count, track page count, `Follow: ok`, and `Save: ok`. `Result: pass` means paging returned at least one page and one track, the follow was accepted, and one sample track was saved.
4. The sample save is one track, not the whole catalogue. Remove it in the Spotify app if you do not want it kept.
5. Confirm the output does not contain the access token, refresh token, or client secret.

To skip the browser on a later run, set `SPOTIFY_SMOKE_REFRESH_TOKEN` to a refresh token from an allowlisted account. That name is a secret. Leave it out of git.

A public redirect URI, or a missing client id or secret, makes the script exit before it calls Spotify.
