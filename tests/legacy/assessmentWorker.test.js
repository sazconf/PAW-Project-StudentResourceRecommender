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
let currentJob;
let completed = 0;
let failed = 0;
let cancelled = 0;
let cancellationRequested = false;
let queuePaused = false;
let analyzed = 0;
let cancelDuringAnalysis = false;
let discarded = 0;

require.cache[resourcePath] = {
  id: resourcePath, filename: resourcePath, loaded: true,
  exports: { findById: async () => ({ id: 4, assessment_version: 2 }) }
};
require.cache[jobPath] = {
  id: jobPath, filename: jobPath, loaded: true,
  exports: {
    claimNext: async () => currentJob,
    isCancellationRequested: async () => cancellationRequested,
    runIfQueueActive: async (jobId, workerId, request) => {
      if (cancellationRequested || queuePaused) return { started: false };
      return { started: true, result: request() };
    },
    complete: async () => {
      completed += 1;
      if (cancellationRequested) {
        discarded += 1;
        return { status: 'cancelled' };
      }
      return { status: 'completed' };
    },
    fail: async () => { failed += 1; return 'pending'; },
    cancel: async () => { cancelled += 1; return [{ id: currentJob.id }]; }
  }
};
require.cache[analysisPath] = {
  id: analysisPath, filename: analysisPath, loaded: true,
  exports: {
    analyzeResource: async () => {
      analyzed += 1;
      if (cancelDuringAnalysis) cancellationRequested = true;
      return { description: 'validated', subject: 'Networking' };
    },
    ResourceAnalysisError: class ResourceAnalysisError extends Error {
      constructor(type, message) { super(message); this.type = type; }
    }
  }
};
delete require.cache[workerPath];
const worker = require('../../services/assessmentWorker.service');

async function runTests() {
  currentJob = { id: 1, resource_id: 4, resource_version: 2 };
  await worker.processOne('worker-1');
  assert.strictEqual(completed, 1);
  assert.strictEqual(failed, 0);

  currentJob = { id: 2, resource_id: 4, resource_version: 1 };
  await worker.processOne('worker-2');
  assert.strictEqual(cancelled, 1);

  cancellationRequested = true;
  currentJob = { id: 3, resource_id: 4, resource_version: 2 };
  await worker.processOne('worker-3');
  assert.strictEqual(analyzed, 1);
  assert.strictEqual(completed, 3);

  cancellationRequested = false;
  cancelDuringAnalysis = true;
  currentJob = { id: 4, resource_id: 4, resource_version: 2 };
  await worker.processOne('worker-4');
  assert.strictEqual(analyzed, 2);
  assert.strictEqual(discarded, 2);

  queuePaused = true;
  currentJob = { id: 5, resource_id: 4, resource_version: 2 };
  await worker.processOne('worker-after-stop-all');
  assert.strictEqual(analyzed, 2);

  queuePaused = false;
  cancellationRequested = true;
  currentJob = { id: 6, resource_id: 4, resource_version: 2 };
  await worker.processOne('worker-after-recovery');
  assert.strictEqual(analyzed, 2);

  assert.strictEqual(worker.isRetryable(new Error('temporary')), true);
  const invalid = new (require('../../services/resourceAnalysis.service').ResourceAnalysisError)('VALIDATION_ERROR', 'invalid');
  assert.strictEqual(worker.isRetryable(invalid), false);

  for (const [path, saved] of Object.entries({
    [resourcePath]: original.resource,
    [jobPath]: original.job,
    [analysisPath]: original.analysis,
    [workerPath]: original.worker
  })) {
    if (saved) require.cache[path] = saved;
    else delete require.cache[path];
  }
  console.log('Assessment worker tests: passed');
}

runTests().catch((error) => {
  console.error('Assessment worker tests: failed', error);
  process.exitCode = 1;
});
