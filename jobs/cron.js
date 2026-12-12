/**
 * jobs/cron.js — Starts scheduled background jobs on the same process.
 *
 * Auto-save runs daily at 09:00 in CRON_TIMEZONE.
 * startCronJobs() returns a handle. shutdown calls stop() so the timers end.
 */
const cron = require('node-cron');
const logger = require('../logger');
const { runAutoSave } = require('./auto-save');
const { pruneSaveEventsIfConfigured } = require('../retention');
const db = require('../db');

async function runScheduled() {
  try {
    await runAutoSave();
  } catch (err) {
    logger.error('cron auto-save failed', logger.errorFields(err));
  }
  try {
    pruneSaveEventsIfConfigured(db.db);
  } catch (err) {
    logger.error('cron save-event prune failed', logger.errorFields(err));
  }
}

function startCronJobs() {
  const timezone = process.env.CRON_TIMEZONE || 'America/New_York';
  const options = { timezone, noOverlap: true };
  const tasks = [];

  tasks.push(cron.schedule('0 9 * * *', async () => {
    logger.info('cron running auto-save');
    await runScheduled();
  }, options));

  const delay = Number(process.env.CRON_STARTUP_DELAY_MS ?? 5000);
  const startupTimer = setTimeout(() => {
    runScheduled();
  }, Number.isFinite(delay) && delay >= 0 ? delay : 5000);

  logger.info('cron scheduled', { timezone });

  return {
    stop() {
      clearTimeout(startupTimer);
      for (const task of tasks) {
        task.stop();
        if (typeof task.destroy === 'function') task.destroy();
      }
    },
  };
}

module.exports = { startCronJobs };
