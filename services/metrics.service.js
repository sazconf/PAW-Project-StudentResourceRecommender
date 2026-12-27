/**
 * Runtime Performance Metrics Service
 *
 * Tracks bounded in-memory HTTP request latency samples, status code counts,
 * error counters (4xx / 5xx), uptime, and Node.js memory usage for monitoring
 * via `GET /api/metrics`.
 */

const MAX_LATENCY_SAMPLES = 5000;

let totalRequests = 0;
let client4xxCount = 0;
let server5xxCount = 0;
const statusCounts = new Map();
const latencySamples = [];
const startedAtMs = Date.now();

/**
 * Calculate a percentile value from an ascending sorted array of numbers.
 *
 * @param {number[]} sortedValues - Ascending sorted numeric samples.
 * @param {number} percentile - Percentile between 0 and 100 (e.g. 50, 95, 99).
 * @returns {number} Rounded percentile value in milliseconds (0 if empty).
 */
function calculatePercentile(sortedValues, percentile) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) {
    return 0;
  }
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1)
  );
  return Math.round(sortedValues[index] * 100) / 100;
}

/**
 * Record a completed HTTP request into the in-memory metrics store.
 *
 * @param {Object} entry - Completed request metrics.
 * @param {number} entry.statusCode - HTTP status code returned to the client.
 * @param {number} entry.durationMs - Processing duration in milliseconds.
 * @returns {void}
 */
function recordRequest({ statusCode, durationMs }) {
  const numericStatus = Number(statusCode) || 0;
  const safeDuration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;

  totalRequests += 1;
  statusCounts.set(numericStatus, (statusCounts.get(numericStatus) || 0) + 1);

  if (numericStatus >= 400 && numericStatus < 500) {
    client4xxCount += 1;
  } else if (numericStatus >= 500) {
    server5xxCount += 1;
  }

  latencySamples.push(safeDuration);
  if (latencySamples.length > MAX_LATENCY_SAMPLES) {
    latencySamples.shift();
  }
}

/**
 * Convert bytes to megabytes rounded to two decimals.
 *
 * @param {number} bytes - Memory size in bytes.
 * @returns {number} Size in megabytes.
 */
function bytesToMb(bytes) {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

/**
 * Return a snapshot of current backend performance metrics and memory usage.
 *
 * @returns {Object} Structured runtime metrics summary.
 */
function getMetricsSummary() {
  const sorted = [...latencySamples].sort((a, b) => a - b);
  const memory = process.memoryUsage();
  const httpStatusCounts = {};
  for (const [code, count] of statusCounts.entries()) {
    httpStatusCounts[String(code)] = count;
  }

  return {
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round((Date.now() - startedAtMs) / 1000),
    totalRequests,
    sampleCount: sorted.length,
    latencyMs: {
      p50: calculatePercentile(sorted, 50),
      p95: calculatePercentile(sorted, 95),
      p99: calculatePercentile(sorted, 99)
    },
    httpStatusCounts,
    errorCounts: {
      client4xx: client4xxCount,
      server5xx: server5xxCount
    },
    memoryUsageMb: {
      rss: bytesToMb(memory.rss),
      heapUsed: bytesToMb(memory.heapUsed),
      heapTotal: bytesToMb(memory.heapTotal)
    }
  };
}

/**
 * Reset all collected metrics counters and latency samples (intended for tests).
 *
 * @returns {void}
 */
function resetMetrics() {
  totalRequests = 0;
  client4xxCount = 0;
  server5xxCount = 0;
  statusCounts.clear();
  latencySamples.length = 0;
}

module.exports = {
  MAX_LATENCY_SAMPLES,
  calculatePercentile,
  recordRequest,
  getMetricsSummary,
  resetMetrics
};
