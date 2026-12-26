const assert = require('assert');

const resourcePath = require.resolve('../../models/resourceModel');
const jobPath = require.resolve('../../models/assessmentJobModel');
const workerPath = require.resolve('../../services/assessmentWorker.service');
const controllerPath = require.resolve('../../controllers/assessmentController');
const originalResource = require.cache[resourcePath];
const originalJob = require.cache[jobPath];
const originalWorker = require.cache[workerPath];
const originalController = require.cache[controllerPath];
let queuedMode;
let activatedCount = 0;

require.cache[resourcePath] = {
  id: resourcePath,
  filename: resourcePath,
  loaded: true,
  exports: {
    findAssessmentIds: async (mode) => mode === 'all' ? [1, 2, 3] : [2],
    findExistingIds: async (ids) => ids
  }
};
require.cache[jobPath] = {
  id: jobPath,
  filename: jobPath,
  loaded: true,
  exports: {
    enqueue: async (ids) => {
      queuedMode = ids;
      return { queued: ids.length, skipped: 0 };
    },
    cancelAll: async () => [
      { id: 8, status: 'cancelled' },
      { id: 9, status: 'processing' }
    ]
  }
};
require.cache[workerPath] = {
  id: workerPath,
  filename: workerPath,
  loaded: true,
  exports: {
    activateAssessmentWorker: () => {
      activatedCount += 1;
    }
  }
};
delete require.cache[controllerPath];
const controller = require('../../controllers/assessmentController');

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

async function runTests() {
  let res = response();
  await controller.queueAssessment({ body: { mode: 'all', confirmed: true }, session: { adminUser: 'admin' } }, res, (e) => { throw e; });
  assert.deepStrictEqual(queuedMode, [1, 2, 3]);

  res = response();
  await controller.queueAssessment({ body: { mode: 'unassessed', confirmed: true }, session: { adminUser: 'admin' } }, res, (e) => { throw e; });
  assert.deepStrictEqual(queuedMode, [2]);

  res = response();
  await controller.queueAssessment({ body: { mode: 'selected', ids: [4, 5], confirmed: true }, session: { adminUser: 'admin' } }, res, (e) => { throw e; });
  assert.deepStrictEqual(queuedMode, [4, 5]);
  assert.strictEqual(activatedCount, 3);

  res = response();
  await controller.queueAssessment({ body: { mode: 'selected', ids: [], confirmed: true }, session: { adminUser: 'admin' } }, res, () => {});
  assert.strictEqual(res.statusCode, 400);

  res = response();
  await controller.cancelAllAssessmentJobs({ body: { confirmed: false } }, res, () => {});
  assert.strictEqual(res.statusCode, 400);

  res = response();
  await controller.cancelAllAssessmentJobs({ body: { confirmed: true } }, res, (e) => { throw e; });
  assert.strictEqual(res.body.data.pendingCancelled, 1);
  assert.strictEqual(res.body.data.processingRequested, 1);

  if (originalResource) require.cache[resourcePath] = originalResource;
  else delete require.cache[resourcePath];
  if (originalJob) require.cache[jobPath] = originalJob;
  else delete require.cache[jobPath];
  if (originalWorker) require.cache[workerPath] = originalWorker;
  else delete require.cache[workerPath];
  if (originalController) require.cache[controllerPath] = originalController;
  else delete require.cache[controllerPath];
  console.log('Assessment action tests: passed');
}

runTests().catch((error) => {
  console.error('Assessment action tests: failed', error);
  process.exitCode = 1;
});
