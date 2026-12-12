/**
 * jobs/daily.js — Manual runner for the cron jobs.
 * Usage: npm run cron:daily
 * Runs auto-save once. Track popularity is not collected.
 */
require('dotenv').config();
const logger = require('../logger');
const { validateConfig } = require('../config');

async function main() {
  try {
    validateConfig();
  } catch (err) {
    console.error(err.message);
    return 1;
  }

  // Loaded after validation so a missing key is reported with the other
  // configuration errors, before SQLite opens.
  const { runAutoSave } = require('./auto-save');
  const { pruneSaveEventsIfConfigured } = require('../retention');
  const db = require('../db');

  logger.info('daily job starting');
  try {
    const saveResult = await runAutoSave();
    logger.info('daily auto-save result', saveResult);
  } catch (err) {
    logger.error('daily auto-save failed', logger.errorFields(err));
  }
  try {
    const removed = pruneSaveEventsIfConfigured(db.db);
    logger.info('daily save-event prune result', { removed });
  } catch (err) {
    logger.error('daily save-event prune failed', logger.errorFields(err));
  }
  logger.info('daily job complete');
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code));
}

module.exports = { main };
