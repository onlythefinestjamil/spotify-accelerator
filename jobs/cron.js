/**
 * jobs/cron.js — Starts scheduled background jobs on the same process.
 *
 * 1. Auto-save: every 24h, check for new Juke releases and save to all authorized users.
 * 2. Popularity monitor: every 6h, pull track popularity and alert when any hits 20+.
 */
const cron = require('node-cron');
const { runAutoSave } = require('./auto-save');
const { runPopularityMonitor } = require('./popularity-monitor');

function startCronJobs() {
  const timezone = process.env.CRON_TIMEZONE || 'America/New_York';
  const options = { timezone, noOverlap: true };

  // Auto-save new releases — daily at 9 AM in CRON_TIMEZONE
  cron.schedule('0 9 * * *', async () => {
    console.log('[cron] running daily auto-save');
    try {
      await runAutoSave();
    } catch (e) {
      console.error('[cron] auto-save error:', e.message);
    }
  }, options);

  // Popularity monitor — every 6 hours
  cron.schedule('0 */6 * * *', async () => {
    console.log('[cron] running popularity monitor');
    try {
      await runPopularityMonitor();
    } catch (e) {
      console.error('[cron] popularity monitor error:', e.message);
    }
  }, options);

  // Also run auto-save + popularity on startup so data is fresh immediately
  setTimeout(async () => {
    try {
      await runAutoSave();
      await runPopularityMonitor();
    } catch (e) {
      console.error('[cron] startup run error:', e.message);
    }
  }, 5000);

  console.log(`[cron] jobs scheduled: auto-save (9 AM ${timezone} daily), popularity (every 6h, ${timezone})`);
}

module.exports = { startCronJobs };
