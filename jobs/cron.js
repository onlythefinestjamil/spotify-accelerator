/**
 * jobs/cron.js — Starts scheduled background jobs on the same process.
 *
 * Auto-save runs daily at 09:00 in CRON_TIMEZONE. The popularity monitor is
 * not scheduled unless POPULARITY_MONITOR is on, and that job does not call
 * Spotify while the popularity field is gone.
 */
const cron = require('node-cron');
const { runAutoSave } = require('./auto-save');
const { runPopularityMonitor, popularityMonitorEnabled } = require('./popularity-monitor');

function startCronJobs() {
  const timezone = process.env.CRON_TIMEZONE || 'America/New_York';
  const options = { timezone, noOverlap: true };

  cron.schedule('0 9 * * *', async () => {
    console.log('[cron] running daily auto-save');
    try {
      await runAutoSave();
    } catch (e) {
      console.error('[cron] auto-save error:', e.message);
    }
  }, options);

  if (popularityMonitorEnabled()) {
    cron.schedule('0 */6 * * *', async () => {
      console.log('[cron] running popularity monitor');
      try {
        await runPopularityMonitor();
      } catch (e) {
        console.error('[cron] popularity monitor error:', e.message);
      }
    }, options);
  }

  setTimeout(async () => {
    try {
      await runAutoSave();
      if (popularityMonitorEnabled()) await runPopularityMonitor();
    } catch (e) {
      console.error('[cron] startup run error:', e.message);
    }
  }, 5000);

  const popularityNote = popularityMonitorEnabled()
    ? 'popularity flag on, but Spotify removed the field so no alerts are sent'
    : 'popularity monitor off';
  console.log(`[cron] jobs scheduled: auto-save (9 AM ${timezone} daily), ${popularityNote}`);
}

module.exports = { startCronJobs };
