/**
 * config.js — check environment variables before the server listens.
 * Error text names the variable and the expected shape. It does not repeat
 * secret values.
 */

const NODE_ENVS = new Set(['development', 'production', 'test']);
const POPULARITY = new Set(['', '0', '1', 'true', 'false', 'yes', 'no', 'on', 'off']);
const LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error']);

function isHttpUrl(value, { httpsOnly = false } = {}) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') return true;
    if (!httpsOnly && parsed.protocol === 'http:') return true;
  } catch {
    return false;
  }
  return false;
}

function isOrigin(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.pathname === '/' && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function isTimeZone(value) {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function validateConfig(env = process.env) {
  const errors = [];
  const nodeEnv = String(env.NODE_ENV || 'development').trim();
  if (!NODE_ENVS.has(nodeEnv)) {
    errors.push('NODE_ENV must be development, production, or test');
  }

  const key = typeof env.TOKEN_ENCRYPTION_KEY === 'string' ? env.TOKEN_ENCRYPTION_KEY.trim() : '';
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    errors.push('TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes). Generate one with: openssl rand -hex 32');
  }

  if (!String(env.SPOTIFY_CLIENT_ID || '').trim()) errors.push('SPOTIFY_CLIENT_ID is required');
  if (!String(env.SPOTIFY_CLIENT_SECRET || '').trim()) errors.push('SPOTIFY_CLIENT_SECRET is required');

  const prodRedirect = String(env.REDIRECT_URI_PROD || '').trim();
  if (nodeEnv === 'production' && !prodRedirect) {
    errors.push('REDIRECT_URI_PROD is required when NODE_ENV is production');
  } else if (prodRedirect && !isHttpUrl(prodRedirect)) {
    errors.push('REDIRECT_URI_PROD must be an http or https URL');
  }

  const devRedirect = String(env.REDIRECT_URI_DEV || '').trim();
  if (devRedirect && !isHttpUrl(devRedirect)) {
    errors.push('REDIRECT_URI_DEV must be an http or https URL');
  }

  function optionalInt(name, min, max) {
    const raw = env[name];
    if (raw == null || String(raw).trim() === '') return undefined;
    if (!/^\d+$/.test(String(raw).trim())) {
      errors.push(`${name} must be a whole number from ${min} to ${max}`);
      return undefined;
    }
    const number = Number(String(raw).trim());
    if (number < min || number > max) {
      errors.push(`${name} must be a whole number from ${min} to ${max}`);
      return undefined;
    }
    return number;
  }

  const port = optionalInt('PORT', 1, 65535);
  optionalInt('DASHBOARD_LOGIN_MAX', 1, 1000);
  optionalInt('DASHBOARD_LOGIN_WINDOW_MS', 1000, 24 * 60 * 60 * 1000);
  optionalInt('OAUTH_RATE_LIMIT_MAX', 1, 10000);
  optionalInt('OAUTH_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000);
  optionalInt('DELETE_RATE_LIMIT_MAX', 1, 10000);
  optionalInt('DELETE_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000);
  optionalInt('PUBLIC_API_RATE_LIMIT_MAX', 1, 100000);
  optionalInt('PUBLIC_API_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000);
  optionalInt('CRON_STARTUP_DELAY_MS', 0, 600000);
  optionalInt('SHUTDOWN_DRAIN_MS', 0, 120000);

  const market = String(env.SPOTIFY_MARKET || '').trim();
  if (market && !/^[A-Za-z]{2}$/.test(market)) {
    errors.push('SPOTIFY_MARKET must be a two-letter market code');
  }

  const artistId = String(env.SPOTIFY_ARTIST_ID || '').trim();
  if (artistId && !/^[A-Za-z0-9]+$/.test(artistId)) {
    errors.push('SPOTIFY_ARTIST_ID must be a Spotify artist id');
  }

  const timezone = String(env.CRON_TIMEZONE || '').trim();
  if (timezone && !isTimeZone(timezone)) {
    errors.push('CRON_TIMEZONE must be an IANA timezone name, such as America/New_York');
  }

  const popularity = String(env.POPULARITY_MONITOR || '').trim().toLowerCase();
  if (!POPULARITY.has(popularity)) {
    errors.push('POPULARITY_MONITOR must be empty or one of 1, true, yes, on, 0, false, no, off');
  }

  const logLevel = String(env.LOG_LEVEL || '').trim().toLowerCase();
  if (logLevel && !LOG_LEVELS.has(logLevel)) {
    errors.push('LOG_LEVEL must be debug, info, warn, or error');
  }

  const cors = String(env.CORS_ORIGINS || '').trim();
  if (cors) {
    for (const item of cors.split(',').map((part) => part.trim()).filter(Boolean)) {
      if (!isOrigin(item)) errors.push(`CORS_ORIGINS has an entry that is not an http or https origin: ${item}`);
    }
  }

  const urlNames = [
    'APP_STORE_URL',
    'PLAY_STORE_URL',
    'WEBSITE_URL',
    'SHOP_URL',
    'MEMBERSHIP_URL',
    'INSTAGRAM_URL',
    'TIKTOK_URL',
    'YOUTUBE_URL',
    'PUBLIC_BASE_URL',
  ];
  for (const name of urlNames) {
    const value = String(env[name] || '').trim();
    if (value && !isHttpUrl(value)) errors.push(`${name} must be an http or https URL`);
  }

  const webhook = String(env.ALERT_WEBHOOK_URL || '').trim();
  if (webhook && !isHttpUrl(webhook, { httpsOnly: true })) {
    errors.push('ALERT_WEBHOOK_URL must be an https URL');
  }

  const contact = String(env.CONTACT_EMAIL || '').trim();
  if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
    errors.push('CONTACT_EMAIL must be an email address');
  }

  if (env.DB_PATH != null && String(env.DB_PATH).trim() === '') {
    errors.push('DB_PATH must not be empty when it is set');
  }
  if (typeof env.DB_PATH === 'string' && /[\0\r\n]/.test(env.DB_PATH)) {
    errors.push('DB_PATH must be a file path');
  }

  if (env.DROPLET_IP != null && String(env.DROPLET_IP).trim() !== '' && /\s/.test(String(env.DROPLET_IP))) {
    errors.push('DROPLET_IP must not contain spaces');
  }
  if (env.SSH_USER != null && String(env.SSH_USER).trim() !== '' && !/^[A-Za-z0-9._-]+$/.test(String(env.SSH_USER).trim())) {
    errors.push('SSH_USER must be a user name');
  }

  if (errors.length > 0) {
    const err = new Error(`Invalid configuration:\n${errors.map((line) => `- ${line}`).join('\n')}`);
    err.code = 'CONFIG';
    throw err;
  }

  return {
    nodeEnv,
    port: port == null ? 3000 : port,
    artistName: String(env.ARTIST_NAME || 'Juke The Movement').trim() || 'Juke The Movement',
    redirectUriDev: devRedirect || 'http://127.0.0.1:3000/callback',
    redirectUriProd: prodRedirect,
    contactEmail: contact,
  };
}

module.exports = { validateConfig };
