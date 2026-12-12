/**
 * jobs/popularity-monitor.js
 *
 * Spotify removed track popularity and GET /tracks in February 2026.
 * The monitor stays behind POPULARITY_MONITOR and is off unless that flag
 * is 1, true, yes, or on. Even then it does not call Spotify. A replacement
 * metric has to be wired before alerts can run again.
 */
const logger = require('../logger');

function popularityMonitorEnabled() {
  const value = String(process.env.POPULARITY_MONITOR || '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

async function runPopularityMonitor() {
  if (!popularityMonitorEnabled()) {
    logger.info('popularity monitor off');
    return { checked: 0, alerts: 0, enabled: false };
  }
  logger.warn('popularity monitor skipped because Spotify removed the field');
  return { checked: 0, alerts: 0, enabled: true, skipped: 'popularity_removed' };
}

module.exports = { runPopularityMonitor, popularityMonitorEnabled };
