/**
 * logger.js — one JSON object per line.
 * Tokens, secrets, cookies, and authorization headers are redacted.
 * Pass Axios failures through errorFields so request headers are not logged.
 */
const SECRET_ENV = [
  'SPOTIFY_CLIENT_SECRET',
  'TOKEN_ENCRYPTION_KEY',
  'DASHBOARD_TOKEN',
  'ALERT_WEBHOOK_URL',
  'SPOTIFY_SMOKE_REFRESH_TOKEN',
];

const REDACT_KEY = /token|secret|password|authorization|cookie|encryption|webhook|credential|refresh/i;
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function currentLevel() {
  const name = String(process.env.LOG_LEVEL || 'info').trim().toLowerCase();
  return LEVELS[name] || LEVELS.info;
}

function secretValues() {
  const values = [];
  for (const name of SECRET_ENV) {
    const value = process.env[name];
    if (typeof value === 'string' && value.length >= 8) values.push(value);
  }
  const id = process.env.SPOTIFY_CLIENT_ID;
  const secret = process.env.SPOTIFY_CLIENT_SECRET;
  if (typeof id === 'string' && typeof secret === 'string' && secret.length >= 8) {
    values.push(Buffer.from(`${id}:${secret}`).toString('base64'));
  }
  return values.sort((left, right) => right.length - left.length);
}

function redactString(text) {
  let out = String(text);
  for (const value of secretValues()) {
    if (out.includes(value)) out = out.split(value).join('[redacted]');
  }
  out = out.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
  out = out.replace(
    /(refresh_token|access_token|client_secret|id_token|code)=([^&\s]+)/gi,
    '$1=[redacted]',
  );
  return out;
}

function redact(value, depth = 0) {
  if (depth > 6) return '[truncated]';
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message || ''),
      code: value.code,
      status: value.response && value.response.status,
    };
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  if (typeof value !== 'object') return redactString(String(value));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (REDACT_KEY.test(key)) out[key] = '[redacted]';
    else out[key] = redact(item, depth + 1);
  }
  return out;
}

function errorFields(err) {
  if (!err || typeof err !== 'object') return {};
  const data = err.response && err.response.data;
  let detail = '';
  if (typeof data === 'string') detail = data.slice(0, 300);
  else if (data && data.error && typeof data.error.message === 'string') detail = data.error.message;
  else if (data && typeof data.error === 'string') detail = data.error;
  else if (data && typeof data.error_description === 'string') detail = data.error_description;
  return {
    message: redactString(err.message || ''),
    code: err.code,
    status: err.response && err.response.status,
    detail: detail ? redactString(detail).slice(0, 300) : undefined,
  };
}

function write(level, msg, fields) {
  if ((LEVELS[level] || LEVELS.info) < currentLevel()) return;
  const entry = {
    time: new Date().toISOString(),
    level,
    msg: redactString(msg),
  };
  if (fields && typeof fields === 'object') Object.assign(entry, redact(fields));
  const line = JSON.stringify(entry);
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}

module.exports = {
  debug: (msg, fields) => write('debug', msg, fields),
  info: (msg, fields) => write('info', msg, fields),
  warn: (msg, fields) => write('warn', msg, fields),
  error: (msg, fields) => write('error', msg, fields),
  redact,
  redactString,
  errorFields,
};
