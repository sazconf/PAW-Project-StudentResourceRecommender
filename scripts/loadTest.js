/**
 * HTTP Load Testing Script for Smart Student Resource Recommender (SSR)
 *
 * Sends configurable concurrent HTTP requests against a live SSR server and
 * reports p50, p95, p99 latency, RPS, and HTTP status breakdowns (200, 4xx,
 * 5xx, timeouts, and network errors).
 *
 * Usage:
 *   node scripts/loadTest.js --target http://localhost:3000 --requests 200 --concurrency 20
 *   node scripts/loadTest.js --endpoints "/health,/,/api/resources?page=1&limit=12" --output results.json
 */

const fs = require('fs');
const path = require('path');

/**
 * Parse CLI arguments into load test configuration.
 *
 * @param {string[]} argv - Raw CLI arguments (`process.argv.slice(2)`).
 * @returns {Object} Parsed load test options.
 */
function parseArgs(argv) {
  const options = {
    target: 'http://localhost:3000',
    requests: 200,
    concurrency: 20,
    timeoutMs: 10000,
    endpoints: ['/health', '/', '/api/resources?page=1&limit=12'],
    output: null
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--target' && next) {
      options.target = next.replace(/\/$/, '');
      i += 1;
    } else if (arg === '--requests' && next) {
      options.requests = Math.max(1, Number.parseInt(next, 10) || 200);
      i += 1;
    } else if (arg === '--concurrency' && next) {
      options.concurrency = Math.max(1, Number.parseInt(next, 10) || 20);
      i += 1;
    } else if (arg === '--timeout' && next) {
      options.timeoutMs = Math.max(500, Number.parseInt(next, 10) || 10000);
      i += 1;
    } else if (arg === '--endpoints' && next) {
      options.endpoints = next
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg === '--output' && next) {
      options.output = next;
      i += 1;
    }
  }

  return options;
}

/**
 * Compute a percentile from an ascending sorted numeric array.
 *
 * @param {number[]} sortedValues - Ascending sorted duration samples in ms.
 * @param {number} percentile - Percentile value between 0 and 100.
 * @returns {number} Rounded percentile value in milliseconds.
 */
function calculatePercentile(sortedValues, percentile) {
  if (!sortedValues.length) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1)
  );
  return Math.round(sortedValues[idx] * 100) / 100;
}

/**
 * Format a map of HTTP status counts into a compact display string.
 *
 * @param {Object<string, number>} statusCounts - Status code to count map.
 * @param {number} timeouts - Number of timed-out requests.
 * @param {number} networkErrors - Number of connection/network errors.
 * @returns {string} Summary text for table display.
 */
function formatStatusSummary(statusCounts, timeouts, networkErrors) {
  const parts = Object.entries(statusCounts)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([code, count]) => `${code}: ${count}`);
  if (timeouts > 0) parts.push(`timeout: ${timeouts}`);
  if (networkErrors > 0) parts.push(`error: ${networkErrors}`);
  return parts.join(', ') || 'none';
}

/**
 * Run a concurrent HTTP load benchmark against a single endpoint.
 *
 * @param {Object} params - Benchmark configuration.
 * @param {string} params.target - Base server URL (e.g. `http://localhost:3000`).
 * @param {string} params.endpoint - Relative endpoint path (e.g. `/health`).
 * @param {number} params.requests - Total requests to execute.
 * @param {number} params.concurrency - Maximum concurrent in-flight requests.
 * @param {number} params.timeoutMs - Per-request abort timeout in milliseconds.
 * @returns {Promise<Object>} Latency percentiles, RPS, and status breakdown.
 */
async function runEndpointBenchmark({ target, endpoint, requests, concurrency, timeoutMs }) {
  const url = `${target}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const durations = [];
  const statusCounts = {};
  let timeouts = 0;
  let networkErrors = 0;
  let nextIndex = 0;

  const startedAt = performance.now();

  async function worker() {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= requests) return;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const reqStart = performance.now();
      try {
        const res = await fetch(url, { signal: controller.signal });
        await res.arrayBuffer();
        const elapsed = performance.now() - reqStart;
        durations.push(elapsed);
        const key = String(res.status);
        statusCounts[key] = (statusCounts[key] || 0) + 1;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          timeouts += 1;
        } else {
          networkErrors += 1;
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const workerCount = Math.min(concurrency, requests);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const totalDurationSec = Math.max((performance.now() - startedAt) / 1000, 0.001);
  durations.sort((a, b) => a - b);

  const okCount = Object.entries(statusCounts)
    .filter(([code]) => Number(code) >= 200 && Number(code) < 300)
    .reduce((sum, [, count]) => sum + count, 0);
  const client4xx = Object.entries(statusCounts)
    .filter(([code]) => Number(code) >= 400 && Number(code) < 500)
    .reduce((sum, [, count]) => sum + count, 0);
  const server5xx = Object.entries(statusCounts)
    .filter(([code]) => Number(code) >= 500)
    .reduce((sum, [, count]) => sum + count, 0);

  return {
    endpoint,
    url,
    requests,
    concurrency: workerCount,
    durationSec: Math.round(totalDurationSec * 100) / 100,
    p50Ms: calculatePercentile(durations, 50),
    p95Ms: calculatePercentile(durations, 95),
    p99Ms: calculatePercentile(durations, 99),
    rps: Math.round((requests / totalDurationSec) * 100) / 100,
    statusCounts,
    okCount,
    client4xx,
    server5xx,
    timeouts,
    networkErrors
  };
}

/**
 * Print benchmark results as a formatted Markdown/console table.
 *
 * @param {Object[]} results - Per-endpoint benchmark summaries.
 * @returns {void}
 */
function printResultsTable(results) {
  console.log('\n| Endpoint | p50 | p95 | p99 | RPS | HTTP Status |');
  console.log('| :--- | ---: | ---: | ---: | ---: | :--- |');
  for (const r of results) {
    console.log(
      `| ${r.endpoint} | ${r.p50Ms} ms | ${r.p95Ms} ms | ${r.p99Ms} ms | ${r.rps} | ${formatStatusSummary(r.statusCounts, r.timeouts, r.networkErrors)} |`
    );
  }
  console.log('');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  console.log(
    `Starting load test against ${options.target} (${options.requests} requests, concurrency ${options.concurrency})...`
  );

  const results = [];
  for (const endpoint of options.endpoints) {
    const result = await runEndpointBenchmark({
      target: options.target,
      endpoint,
      requests: options.requests,
      concurrency: options.concurrency,
      timeoutMs: options.timeoutMs
    });
    results.push(result);
  }

  printResultsTable(results);

  const payload = {
    executedAt: new Date().toISOString(),
    target: options.target,
    requestsPerEndpoint: options.requests,
    concurrency: options.concurrency,
    timeoutMs: options.timeoutMs,
    results
  };

  if (options.output) {
    const resolved = path.resolve(options.output);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`Saved load test JSON report to ${resolved}`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Load test failed:', err.message);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  calculatePercentile,
  runEndpointBenchmark
};
