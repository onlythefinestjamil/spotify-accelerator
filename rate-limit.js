/**
 * rate-limit.js — small in-memory limits for public routes.
 * The dashboard login limiter stays in server.js because it counts failures,
 * not every request. Counters are not written to SQLite.
 */

function readInt(name, fallback, min) {
  const raw = process.env[name];
  const number = Number(raw == null || String(raw).trim() === '' ? fallback : raw);
  if (!Number.isFinite(number) || number < min) return fallback;
  return Math.floor(number);
}

function createLimiter({ maxName, maxDefault, windowName, windowDefault }) {
  const buckets = new Map();

  function max() {
    return readInt(maxName, maxDefault, 1);
  }

  function windowMs() {
    return readInt(windowName, windowDefault, 1000);
  }

  return {
    reset() {
      buckets.clear();
    },
    take(key) {
      const now = Date.now();
      for (const [id, entry] of buckets) {
        if (entry.resetAt <= now) buckets.delete(id);
      }
      const current = buckets.get(key);
      if (!current || current.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs() });
        return { allowed: true, retryAfter: Math.ceil(windowMs() / 1000) };
      }
      if (current.count >= max()) {
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
        };
      }
      current.count += 1;
      return {
        allowed: true,
        retryAfter: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      };
    },
  };
}

const oauthLimiter = createLimiter({
  maxName: 'OAUTH_RATE_LIMIT_MAX',
  maxDefault: 20,
  windowName: 'OAUTH_RATE_LIMIT_WINDOW_MS',
  windowDefault: 15 * 60 * 1000,
});

const deleteLimiter = createLimiter({
  maxName: 'DELETE_RATE_LIMIT_MAX',
  maxDefault: 10,
  windowName: 'DELETE_RATE_LIMIT_WINDOW_MS',
  windowDefault: 15 * 60 * 1000,
});

const publicApiLimiter = createLimiter({
  maxName: 'PUBLIC_API_RATE_LIMIT_MAX',
  maxDefault: 120,
  windowName: 'PUBLIC_API_RATE_LIMIT_WINDOW_MS',
  windowDefault: 60 * 1000,
});

function resetRateLimits() {
  oauthLimiter.reset();
  deleteLimiter.reset();
  publicApiLimiter.reset();
}

module.exports = {
  oauthLimiter,
  deleteLimiter,
  publicApiLimiter,
  resetRateLimits,
};
