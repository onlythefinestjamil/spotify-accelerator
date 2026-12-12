const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const cron = require('node-cron');

describe('node-cron', () => {
  it('accepts a 5-field schedule and an IANA timezone', () => {
    const task = cron.schedule('0 0 1 1 *', () => {}, {
      timezone: 'America/New_York',
      noOverlap: true,
    });
    assert.equal(typeof task.stop, 'function');
    task.stop();
    if (typeof task.destroy === 'function') task.destroy();
  });
});
