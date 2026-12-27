const crypto = require('crypto');
const { recordRequest } = require('../services/metrics.service');

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Resolve a safe correlation ID from an incoming `X-Request-Id` header or
 * generate a new unique identifier (`req-<hex>`).
 *
 * @param {Object} request - Express request object.
 * @returns {string} Validated or newly generated request ID.
 */
function resolveRequestId(request) {
  const incoming =
    request && request.headers ? request.headers['x-request-id'] : undefined;
  if (typeof incoming === 'string' && SAFE_REQUEST_ID_PATTERN.test(incoming.trim())) {
    return incoming.trim();
  }
  return `req-${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Extract the request path without query string parameters so sensitive query
 * values are never written into structured logs.
 *
 * @param {Object} request - Express request object.
 * @returns {string} Sanitized path string.
 */
function getLogPath(request) {
  const raw = request && typeof request.originalUrl === 'string'
    ? request.originalUrl
    : (request && typeof request.url === 'string' ? request.url : '/');
  return raw.split('?')[0] || '/';
}

/**
 * Structured HTTP request logger and metrics collector middleware.
 * Assigns `X-Request-Id`, measures request duration with high-resolution time,
 * updates runtime metrics, and logs JSON without query parameters or secrets.
 *
 * @param {Object} request - Express request object.
 * @param {Object} response - Express response object.
 * @param {Function} next - Express next middleware callback.
 * @returns {void}
 */
function requestLogger(request, response, next) {
  const requestId = resolveRequestId(request);
  const startTime = process.hrtime.bigint();
  const timestamp = new Date().toISOString();

  request.requestId = requestId;
  if (typeof response.setHeader === 'function') {
    response.setHeader('X-Request-Id', requestId);
  }

  response.on('finish', () => {
    const durationMs =
      Math.round((Number(process.hrtime.bigint() - startTime) / 1e6) * 100) / 100;
    const statusCode = response.statusCode;

    recordRequest({ statusCode, durationMs });

    console.log(
      JSON.stringify({
        timestamp,
        request_id: requestId,
        method: request.method,
        path: getLogPath(request),
        status: statusCode,
        response_time_ms: durationMs
      })
    );
  });

  next();
}

module.exports = requestLogger;
module.exports.resolveRequestId = resolveRequestId;
module.exports.getLogPath = getLogPath;
