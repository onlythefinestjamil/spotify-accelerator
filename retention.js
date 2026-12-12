/**
 * Optional deletion of old save_events rows.
 * Unset or 0 keeps every row until the fan deletes the account.
 * Users and refresh tokens are never removed here.
 */
const logger = require('./logger');

function retentionDays(env = process.env) {
  const raw = env.SAVE_EVENT_RETENTION_DAYS;
  if (raw == null || String(raw).trim() === '' || String(raw).trim() === '0') return 0;
  if (!/^\d+$/.test(String(raw).trim())) return null;
  return Number(String(raw).trim());
}

function pruneSaveEvents(database, days) {
  if (!days) return 0;
  const result = database.prepare(`
    DELETE FROM save_events
    WHERE saved_at < datetime('now', ?)
  `).run(`-${Math.floor(days)} days`);
  return result.changes;
}

function pruneSaveEventsIfConfigured(database, env = process.env) {
  const days = retentionDays(env);
  if (!days) return 0;
  const removed = pruneSaveEvents(database, days);
  logger.info('pruned old save events', { days, removed });
  return removed;
}

module.exports = {
  retentionDays,
  pruneSaveEvents,
  pruneSaveEventsIfConfigured,
};
