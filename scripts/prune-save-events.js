#!/usr/bin/env node
/**
 * Delete save_events older than SAVE_EVENT_RETENTION_DAYS.
 * Unset or 0 does nothing. Does not delete users or refresh tokens.
 *
 *   SAVE_EVENT_RETENTION_DAYS=365 npm run prune:save-events
 */
require('dotenv').config();
const { retentionDays, pruneSaveEvents } = require('../retention');

function main(env = process.env) {
  const days = retentionDays(env);
  if (days == null) {
    console.error('SAVE_EVENT_RETENTION_DAYS must be a whole number of days, or unset.');
    return 1;
  }
  if (!days) {
    console.log('Save-event retention is off. Nothing was deleted.');
    return 0;
  }
  const db = require('../db');
  const removed = pruneSaveEvents(db.db, days);
  console.log(`Removed ${removed} save event(s) older than ${days} days. Users and tokens were not changed.`);
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { main };
