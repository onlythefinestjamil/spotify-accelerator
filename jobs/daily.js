/**
 * jobs/daily.js — Manual runner for the cron jobs.
 * Usage: npm run cron:daily
 * Runs both auto-save and popularity monitor in sequence.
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
