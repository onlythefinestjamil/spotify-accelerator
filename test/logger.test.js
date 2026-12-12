const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const logger = require('../logger');

function capture(level, fn) {
  const lines = [];
  const original = console[level];
  console[level] = (line) => lines.push(String(line));
  try {
    fn();
  } finally {
    console[level] = original;
  }
  return lines;
}

describe('logger', () => {
  it('redacts secrets, bearer tokens, and authorization fields', () => {
    const previousDashboard = process.env.DASHBOARD_TOKEN;
    const previousSecret = process.env.SPOTIFY_CLIENT_SECRET;
    const previousId = process.env.SPOTIFY_CLIENT_ID;
    process.env.SPOTIFY_CLIENT_ID = 'public-client';
    process.env.SPOTIFY_CLIENT_SECRET = 'client-secret-value';
    process.env.DASHBOARD_TOKEN = 'dashboard-secret-value';
    try {
      const lines = capture('log', () => {
        logger.info('saw dashboard-secret-value and Bearer abc.def.ghi', {
          access_token: 'access-secret-value',
          note: 'safe',
          nested: { refresh_token: 'refresh-secret-value' },
        });
      });
      const text = lines.join('\n');
      const parsed = JSON.parse(lines[0]);
      assert.equal(parsed.level, 'info');
      assert.equal(parsed.note, 'safe');
      assert.equal(parsed.access_token, '[redacted]');
      assert.equal(parsed.nested.refresh_token, '[redacted]');
      assert.equal(text.includes('dashboard-secret-value'), false);
      assert.equal(text.includes('client-secret-value'), false);
      assert.equal(text.includes('abc.def.ghi'), false);
      assert.match(parsed.msg, /Bearer \[redacted\]/);
    } finally {
      if (previousDashboard === undefined) delete process.env.DASHBOARD_TOKEN;
      else process.env.DASHBOARD_TOKEN = previousDashboard;
      if (previousSecret === undefined) delete process.env.SPOTIFY_CLIENT_SECRET;
      else process.env.SPOTIFY_CLIENT_SECRET = previousSecret;
      if (previousId === undefined) delete process.env.SPOTIFY_CLIENT_ID;
      else process.env.SPOTIFY_CLIENT_ID = previousId;
    }
  });

  it('logs an axios failure without its request headers', () => {
    const err = new Error('request failed');
    err.response = { status: 403, data: { error: { message: 'nope' } } };
    err.config = { headers: { Authorization: 'Bearer super-secret-token' } };
    const lines = capture('error', () => {
      logger.error('spotify call failed', logger.errorFields(err));
    });
    const text = lines.join('\n');
    assert.match(text, /"status":403/);
    assert.match(text, /nope/);
    assert.equal(text.includes('super-secret-token'), false);
    assert.equal(text.includes('Authorization'), false);
  });
});