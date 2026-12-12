/**
 * Close an HTTP server after in-flight requests finish.
 * server.close() stops new connections and waits. If that wait exceeds
 * timeoutMs, open sockets are destroyed.
 */
const logger = require('./logger');

function closeHttpServer(server, timeoutMs) {
  const limit = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? Math.floor(timeoutMs) : 10000;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      logger.warn('shutdown drain timed out', { timeoutMs: limit });
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      finish();
    }, limit);
    if (typeof timer.unref === 'function') timer.unref();
    server.close(() => finish());
  });
}

module.exports = { closeHttpServer };
