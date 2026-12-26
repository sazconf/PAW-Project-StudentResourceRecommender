const assert = require('assert');

const resourcePath = require.resolve('../../models/resourceModel');
const jobPath = require.resolve('../../models/assessmentJobModel');
const analysisPath = require.resolve('../../services/resourceAnalysis.service');
const workerPath = require.resolve('../../services/assessmentWorker.service');
const original = {
  resource: require.cache[resourcePath],
  job: require.cache[jobPath],
  analysis: require.cache[analysisPath],
  worker: require.cache[workerPath]
};

let nextJob = 1;
let active = 0;
let maximumActive = 0;
const resolvers = [];

require.cache[resourcePath] = {
  id: resourcePath, filename: resourcePath, loaded: true,
  exports: { findById: async (id) => ({ id, assessment_version: 0 }) }
};
require.cache[jobPath] = {
  id: jobPath, filename: jobPath, loaded: true,
  exports: {
    claimNext: async () => ({ id: nextJob++, resource_id: nextJob, resource_version: 0 }),
    isCancellationRequested: async () => false,
    runIfQueueActive: async (jobId, workerId, request) => ({ started: true, result: request() }),
    canStart: async () => true,
    complete: async () => ({ status: 'completed' }),
    fail: async () => 'pending'
  }
};
require.cache[analysisPath] = {
  id: analysisPath, filename: analysisPath, loaded: true,
  exports: {
    analyzeResource: async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => resolvers.push(resolve));
      active -= 1;
      return { description: 'validated' };
    },
    ResourceAnalysisError: class ResourceAnalysisError extends Error {}
  }
};
delete require.cache[workerPath];
const worker = require('../../services/assessmentWorker.service');

async function runTests() {
  const jobs = [1, 2, 3, 4].map((id) => worker.processOne(`worker-${id}`));
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(active, 3);
  assert.strictEqual(maximumActive, 3);
  assert.strictEqual(nextJob, 4);

  resolvers.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(active, 3);
  assert.strictEqual(maximumActive, 3);
  assert.strictEqual(nextJob, 5);

  while (resolvers.length) resolvers.shift()();
  await Promise.all(jobs);
  assert.strictEqual(maximumActive, 3);

  assert.strictEqual(worker.retryDelayMs({ status: 429, retryAfterMs: 12000 }, 1), 12000);
  const fallbackDelay = worker.retryDelayMs({ status: 429 }, 1);
  assert(fallbackDelay >= 5000 && fallbackDelay <= 6250);
  assert.strictEqual(worker.isRateLimitError({ originalType: 'RATE_LIMIT_ERROR' }), true);

  for (const [path, saved] of Object.entries({
    [resourcePath]: original.resource,
    [jobPath]: original.job,
    [analysisPath]: original.analysis,
    [workerPath]: original.worker
  })) {
    if (saved) require.cache[path] = saved;
    else delete require.cache[path];
  }
  console.log('Assessment concurrency tests: passed');
}

runTests().catch((error) => {
  console.error('Assessment concurrency tests: failed', error);
  process.exitCode = 1;
});
