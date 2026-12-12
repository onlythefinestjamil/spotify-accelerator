# Operations

This is a runbook for the pre-save server. It does not deploy, restart a host, or schedule anything. Secret values stay in the environment.

## Legacy schema

Startup creates missing tables and can add the session column. It does not drop columns, drop the popularity snapshot table, or clear stored email, country, or plan. Those steps are irreversible, so they wait until you run them.

Stop the server first. Each command refuses to change the database when another process has it open. That includes a SQLite lock, a process with the file open, a live PM2 pid named `spotify-accelerator`, and a live pid in `PIDFILE` or in `spotify-accelerator.pid` next to the database. `--force` skips that check and still verifies the backup.

Each command copies the database, runs `PRAGMA integrity_check` on the copy, and compares the row count of every table with the live file. If the copy fails those checks, the command stops and the live file is unchanged. The copy lands next to the live file under `data/backups/` unless you set `MIGRATE_BACKUP_PATH`. A fifo, a device, or a path under `/proc`, `/dev`, or `/sys` is refused so the copy cannot block. The copy also stops if it runs longer than `BACKUP_TIMEOUT_MS` (default 120000).

Signing in again does not clear email, country, or plan. Those values stay until `migrate:clear-profile`.

```bash
npm run migrate:drop-popularity
npm run migrate:clear-profile
```

`migrate:drop-popularity` removes the unused `popularity` column and `popularity_snapshots`. Fans, refresh tokens, and save events stay.

`migrate:clear-profile` clears email, country, and subscription plan, and lets a row exist without a refresh token. It keeps the encrypted token text. It does not print tokens or email addresses.

Check `/health` after you start the server again. If you do not like the result, stop the server and copy the backup back over `DB_PATH`.

## Encryption key

`TOKEN_ENCRYPTION_KEY` is 64 hex characters (`openssl rand -hex 32`). The server will not start without it. Do not commit it.

Changing the key without rewriting the database makes every stored refresh token unreadable. Those fans have to authorize again. Auto-save skips a fan whose token cannot be decrypted.

To keep the existing tokens, stop the server first. The script takes the same verified backup as the migrations before it changes a row. Set `MIGRATE_BACKUP_PATH` to choose the file. It refuses to run while the database is in use unless you pass `--force`.

```bash
# OLD_TOKEN_ENCRYPTION_KEY is the key the database uses now.
# TOKEN_ENCRYPTION_KEY is the new key.
OLD_TOKEN_ENCRYPTION_KEY=... TOKEN_ENCRYPTION_KEY=... DB_PATH=./data/accelerator.db node scripts/rotate-token-key.js
```

Exit 0 means every stored token was rewritten. A row with an empty token, or a token the old key cannot read, is skipped. Any skip rolls the rewrite back and exits non-zero, so a wrong old key is not reported as success and does not leave a mix of keys. Pass `--allow-skips` only when those fans should authorize again. That flag keeps the rows that were rewritten, leaves the skipped rows in place, and exits 0.

The script prints the counts. It does not print token values. Start the server with the new key only after an exit 0. Keep the old key until you have confirmed a fan can still be refreshed, then discard the old key. Do not commit either value.

## Restore a backup

Backups are manual. See [backup.md](backup.md).

1. Stop the server so nothing writes the live file.
2. Copy the backup over `DB_PATH`. Keep a copy of the file you are replacing until the restore has been checked.
3. Start the server with the same `TOKEN_ENCRYPTION_KEY` that was in use when the backup was made. A different key cannot read the tokens in that file.
4. Open `/health`. `status` is `ok` when SQLite can be read. A failure is `status: error` and does not include the path or the exception text.

## Save history

`SAVE_EVENT_RETENTION_DAYS` is unset by default, so save events stay until the fan deletes the account. Set it to a number of days to remove older `save_events` rows on the daily job, or run `npm run prune:save-events` once. That does not delete fans or refresh tokens. The privacy page says which of the two is in effect. Stop the server before a one-off prune if you want no other job writing the file at the same time.

## Spotify is down

`/health` does not call Spotify. It only checks the process and SQLite.

What fans see:

- If authorization fails, the landing page says Spotify authorization did not complete and nothing was saved.
- If Spotify rejects someone who is not on the development-mode allowlist, the page says so. That is not an outage.
- The daily auto-save records a failed save for a fan when the library call fails, then continues with the next fan.

A track is written into the catalogue before each fan is saved. If Spotify fails after that write, the next run does not treat that track as new, so it is not tried again. To retry one release, stop auto-save first, delete that track's row from `saved_tracks`, and let the next run discover it. Do not delete rows from `users` or `save_events` for this. Deleting a user is what `/account` does, and it stops future saves for that fan.

Wait until Spotify's developer status is clear before restarting the process in a loop. Restarting does not make a down API succeed.
