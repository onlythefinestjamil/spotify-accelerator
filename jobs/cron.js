/**
 * jobs/cron.js — Starts scheduled background jobs on the same process.
 *
 * Auto-save runs daily at 09:00 in CRON_TIMEZONE. The popularity monitor is
 * not scheduled unless POPULARITY_MONITOR is on, and that job does not call
 * Spotify while the popularity field is gone.
 * startCronJobs() returns a handle. shutdown calls stop() so the timers end.
 */
const cron = require('node-cron');
const logger = require('../logger');
const { runAutoSave } = require('./auto-save');
const { runPopularityMonitor, popularityMonitorEnabled } = require('./popularity-monitor');

function startCronJobs() {
  const timezone = process.env.CRON_TIMEZONE || 'America/New_York';
  const options = { timezone, noOverlap: true };
  const tasks = [];

  tasks.push(cron.schedule('0 9 * * *', async () => {
    logger.info('cron running auto-save');
    try {
      await runAutoSave();
    } catch (err) {
      logger.error('cron auto-save failed', logger.errorFields(err));
    }
  }, options));

  if (popularityMonitorEnabled()) {
    tasks.push(cron.schedule('0 */6 * * *', async () => {
      logger.info('cron running popularity monitor');
      try {
        await runPopularityMonitor();
      } catch (err) {
        logger.error('cron popularity monitor failed', logger.errorFields(err));
      }
    }, options));
  }

  const delay = Number(process.env.CRON_STARTUP_DELAY_MS ?? 5000);
  const startupTimer = setTimeout(async () => {
    try {
      await runAutoSave();
      if (popularityMonitorEnabled()) await runPopularityMonitor();
    } catch (err) {
      logger.error('cron startup run failed', logger.errorFields(err));
    }
  }, Number.isFinite(delay) && delay >= 0 ? delay : 5000);

  logger.info('cron scheduled', {
    timezone,
    popularity: popularityMonitorEnabled(),
  });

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
