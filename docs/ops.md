# Operations

This is a runbook for the pre-save server. It does not deploy, restart a host, or schedule anything. Secret values stay in the environment.

## Encryption key

`TOKEN_ENCRYPTION_KEY` is 64 hex characters (`openssl rand -hex 32`). The server will not start without it. Do not commit it.

Changing the key without rewriting the database makes every stored refresh token unreadable. Those fans have to authorize again. Auto-save skips a fan whose token cannot be decrypted.

To keep the existing tokens, stop the server first, then rewrite them:

```bash
# OLD_TOKEN_ENCRYPTION_KEY is the key the database uses now.
# TOKEN_ENCRYPTION_KEY is the new key.
OLD_TOKEN_ENCRYPTION_KEY=... TOKEN_ENCRYPTION_KEY=... DB_PATH=./data/accelerator.db node scripts/rotate-token-key.js
```

The script prints how many rows changed. It does not print token values. Start the server with the new key only. Keep the old key until you have confirmed a fan can still be refreshed, then discard the old key. Do not commit either value.

If a row cannot be decrypted with the old key, it is skipped and that fan must authorize again.

## Restore a backup

Backups are manual. See [backup.md](backup.md).

1. Stop the server so nothing writes the live file.
2. Copy the backup over `DB_PATH`. Keep a copy of the file you are replacing until the restore has been checked.
3. Start the server with the same `TOKEN_ENCRYPTION_KEY` that was in use when the backup was made. A different key cannot read the tokens in that file.
4. Open `/health`. `status` is `ok` when SQLite can be read. A failure is `status: error` and does not include the path or the exception text.

## Spotify is down

`/health` does not call Spotify. It only checks the process and SQLite.

What fans see:

- If authorization fails, the landing page says Spotify authorization did not complete and nothing was saved.
- If Spotify rejects someone who is not on the development-mode allowlist, the page says so. That is not an outage.
- The daily auto-save records a failed save for a fan when the library call fails, then continues with the next fan.

A track is written into the catalogue before each fan is saved. If Spotify fails after that write, the next run does not treat that track as new, so it is not tried again. To retry one release, stop auto-save first, delete that track's row from `saved_tracks`, and let the next run discover it. Do not delete rows from `users` or `save_events` for this. Deleting a user is what `/account` does, and it stops future saves for that fan.

Wait until Spotify's developer status is clear before restarting the process in a loop. Restarting does not make a down API succeed.
