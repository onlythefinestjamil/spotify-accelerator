# SQLite backup

The live database is `DB_PATH` (default `./data/accelerator.db`). It holds encrypted refresh tokens. A backup is a copy of that file, still encrypted. This script is not scheduled and it is not part of CI or deploy.

## Run it by hand

From the app directory, with `DB_PATH` set if you do not use the default:

```bash
npm run backup
# or
node scripts/backup-sqlite.js /secure/backups/accelerator.db
```

The default destination is `data/backups/accelerator-<timestamp>.db` next to the live file. The script refuses to write on top of the live database. It uses SQLite's online backup API, so a running server can keep the file open.

## Afterward

- Store the copy with the same care as the live database. Do not commit it.
- Restoring means stopping the server, replacing the live file with the copy, and starting again. Use the same `TOKEN_ENCRYPTION_KEY` the copy was written with.
- Do not add this command to cron, PM2, or `deploy/deploy.sh` from this repo. If you want a schedule, set it on the host yourself and keep the copies off the git tree.
