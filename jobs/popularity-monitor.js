/**
 * jobs/popularity-monitor.js
 *
 * Spotify removed track popularity and GET /tracks in February 2026.
 * The monitor stays behind POPULARITY_MONITOR and is off unless that flag
 * is 1, true, yes, or on. Even then it does not call Spotify. A replacement
 * metric has to be wired before alerts can run again.
 */
function popularityMonitorEnabled() {
  const value = String(process.env.POPULARITY_MONITOR || '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

async function runPopularityMonitor() {
  if (!popularityMonitorEnabled()) {
    console.log('[popularity] monitor off (POPULARITY_MONITOR unset). Spotify no longer returns popularity.');
    return { checked: 0, alerts: 0, enabled: false };
  }
  console.warn('[popularity] POPULARITY_MONITOR is set, but Spotify removed popularity. No catalogue call was made.');
  return { checked: 0, alerts: 0, enabled: true, skipped: 'popularity_removed' };
}

module.exports = { runPopularityMonitor, popularityMonitorEnabled };
