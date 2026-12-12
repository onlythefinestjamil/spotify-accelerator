/**
 * jobs/daily.js — Manual runner for the cron jobs.
 * Usage: npm run cron:daily
 * Runs auto-save, then the popularity monitor (a no-op unless the flag is on,
 * and still no Spotify call while popularity is removed).
 */
const { runAutoSave } = require('./auto-save');
const { runPopularityMonitor } = require('./popularity-monitor');

async function main() {
  console.log('=== Daily job starting ===\n');
  try {
    const saveResult = await runAutoSave();
    console.log('\n--- auto-save result:', saveResult);
  } catch (e) {
    console.error('auto-save failed:', e.message);
  }
  try {
    const popResult = await runPopularityMonitor();
    console.log('\n--- popularity result:', popResult);
  } catch (e) {
    console.error('popularity monitor failed:', e.message);
  }
  console.log('\n=== Daily job complete ===');
  process.exit(0);
}

main();
