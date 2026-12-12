/**
 * Opt-in schema changes. Each one copies the database, checks that copy,
 * and stops if the database is in use or the copy does not match.
 * Startup does not call these. Pass --force to skip only the in-use check.
 */
const fs = require('fs');
const path = require('path');
const { verifiedBackup, defaultDest } = require('./backup-sqlite');
const { assertDatabaseIdle, parseFlags } = require('./db-lock');

async function openAfterBackup(env, argv = []) {
  const sourcePath = path.resolve(env.DB_PATH || './data/accelerator.db');
  const destPath = path.resolve(env.MIGRATE_BACKUP_PATH || defaultDest(sourcePath));
  if (destPath === sourcePath) {
    throw new Error('Refusing to write the backup on top of the live database.');
  }
  if (!fs.existsSync(sourcePath)) {
    throw new Error('Database file was not found. Set DB_PATH. Nothing was changed.');
  }
  const flags = parseFlags(argv);
  assertDatabaseIdle(sourcePath, env, { force: flags.force });
  await verifiedBackup(sourcePath, destPath, { timeoutMs: env.BACKUP_TIMEOUT_MS });
  const Database = require('better-sqlite3');
  const database = new Database(sourcePath);
  return { database, backupPath: destPath };
}

function dropPopularity(database) {
  const beforeUsers = database.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  const beforeEvents = database.prepare('SELECT COUNT(*) AS count FROM save_events').get().count;
  const snapshots = database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'popularity_snapshots'",
  ).get();
  let droppedTable = false;
  if (snapshots) {
    database.exec('DROP TABLE popularity_snapshots');
    droppedTable = true;
  }
  const columns = database.prepare('PRAGMA table_info(saved_tracks)').all();
  let droppedColumn = false;
  if (columns.some((column) => column.name === 'popularity')) {
    database.pragma('foreign_keys = OFF');
    try {
      database.exec('ALTER TABLE saved_tracks DROP COLUMN popularity');
      droppedColumn = true;
    } finally {
      database.pragma('foreign_keys = ON');
    }
  }
  const afterUsers = database.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  const afterEvents = database.prepare('SELECT COUNT(*) AS count FROM save_events').get().count;
  if (afterUsers !== beforeUsers || afterEvents !== beforeEvents) {
    throw new Error('Fan rows changed during the popularity drop. Restore the backup.');
  }
  return { droppedTable, droppedColumn, users: afterUsers, saveEvents: afterEvents };
}

function clearLegacyProfile(database) {
  const before = database.prepare('SELECT id, spotify_id, refresh_token_enc FROM users ORDER BY id').all();
  const columns = database.prepare('PRAGMA table_info(users)').all();
  const names = new Set(columns.map((column) => column.name));
  const token = columns.find((column) => column.name === 'refresh_token_enc');
  if (!token) throw new Error('users table has no refresh_token_enc column');
  let rebuilt = false;
  if (token.notnull === 1 || !names.has('session_token_hash')) {
    const sessionSelect = names.has('session_token_hash') ? 'session_token_hash' : 'NULL';
    const rebuild = database.transaction(() => {
      database.exec(`
        CREATE TABLE users_relaxed (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          spotify_id TEXT UNIQUE NOT NULL,
          display_name TEXT,
          email TEXT,
          refresh_token_enc TEXT,
          country TEXT,
          product TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_auto_save DATETIME,
          follower_count INTEGER DEFAULT 0,
          session_token_hash TEXT
        );
        INSERT INTO users_relaxed (
          id, spotify_id, display_name, email, refresh_token_enc, country, product,
          created_at, last_seen, last_auto_save, follower_count, session_token_hash
        )
        SELECT
          id, spotify_id, display_name, NULL, refresh_token_enc, NULL, NULL,
          created_at, last_seen, last_auto_save, follower_count, ${sessionSelect}
        FROM users;
        DROP TABLE users;
        ALTER TABLE users_relaxed RENAME TO users;
      `);
    });
    database.pragma('foreign_keys = OFF');
    try {
      rebuild();
    } finally {
      database.pragma('foreign_keys = ON');
    }
    rebuilt = true;
  }
  const cleared = database.prepare(`
    UPDATE users
    SET email = NULL, country = NULL, product = NULL
    WHERE email IS NOT NULL OR country IS NOT NULL OR product IS NOT NULL
  `).run().changes;
  const after = database.prepare('SELECT id, spotify_id, refresh_token_enc FROM users ORDER BY id').all();
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    throw new Error('Fan ids or refresh tokens changed. Restore the backup.');
  }
  return { rebuilt, cleared, users: after.length };
}

async function runDropPopularity(env = process.env, argv = []) {
  let opened;
  try {
    opened = await openAfterBackup(env, argv);
  } catch (err) {
    console.error(err.message);
    console.error('Nothing was dropped.');
    return 1;
  }
  try {
    const summary = dropPopularity(opened.database);
    console.log(`Backup written to ${opened.backupPath}`);
    console.log(`Popularity column dropped: ${summary.droppedColumn}. Snapshot table dropped: ${summary.droppedTable}.`);
    console.log(`Users kept: ${summary.users}. Save events kept: ${summary.saveEvents}.`);
    return 0;
  } catch (err) {
    console.error(err.message);
    return 1;
  } finally {
    opened.database.close();
  }
}

async function runClearProfile(env = process.env, argv = []) {
  let opened;
  try {
    opened = await openAfterBackup(env, argv);
  } catch (err) {
    console.error(err.message);
    console.error('Nothing was cleared.');
    return 1;
  }
  try {
    const summary = clearLegacyProfile(opened.database);
    console.log(`Backup written to ${opened.backupPath}`);
    console.log(`Users table rebuilt: ${summary.rebuilt}. Profile fields cleared on ${summary.cleared} row(s).`);
    console.log(`Users kept: ${summary.users}. Refresh tokens were not printed.`);
    return 0;
  } catch (err) {
    console.error(err.message);
    return 1;
  } finally {
    opened.database.close();
  }
}

module.exports = {
  dropPopularity,
  clearLegacyProfile,
  runDropPopularity,
  runClearProfile,
  openAfterBackup,
};
