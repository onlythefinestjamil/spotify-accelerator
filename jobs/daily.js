/**
 * jobs/daily.js — Manual runner for the cron jobs.
 * Usage: npm run cron:daily
 * Runs auto-save, then the popularity monitor (a no-op unless the flag is on,
 * and still no Spotify call while popularity is removed).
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
  const { runPopularityMonitor } = require('./popularity-monitor');

  logger.info('daily job starting');
  try {
    const saveResult = await runAutoSave();
    logger.info('daily auto-save result', saveResult);
  } catch (err) {
    logger.error('daily auto-save failed', logger.errorFields(err));
  }
  try {
    const popResult = await runPopularityMonitor();
    logger.info('daily popularity result', popResult);
  } catch (err) {
    logger.error('daily popularity monitor failed', logger.errorFields(err));
  }
  logger.info('daily job complete');
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code));
}

module.exports = { main };
