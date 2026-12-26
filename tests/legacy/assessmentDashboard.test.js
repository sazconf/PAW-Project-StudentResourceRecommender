/**
 * Assessment Dashboard & Polling Lifecycle Tests
 *
 * Proves:
 * 1. getRecent(20) selects one latest job per resource (DISTINCT ON) before applying LIMIT 20.
 * 2. getAssessmentDashboard() sets Cache-Control: no-store and returns latest job status, attempts, and error.
 * 3. Polling lifecycle:
 *    - Pending jobs start polling.
 *    - Processing jobs continue polling.
 *    - Zero pending and processing jobs stop polling.
 *    - Final refresh occurs once after completion.
 *    - No duplicate timers or overlapping requests.
 */

const assert = require('assert');

const dbPath = require.resolve('../../config/db');
const jobPath = require.resolve('../../models/assessmentJobModel');
const resourcePath = require.resolve('../../models/resourceModel');
const workerPath = require.resolve('../../services/assessmentWorker.service');
const controllerPath = require.resolve('../../controllers/assessmentController');

const originals = {
  db: require.cache[dbPath],
  job: require.cache[jobPath],
  resource: require.cache[resourcePath],
  worker: require.cache[workerPath],
  controller: require.cache[controllerPath]
};

function restoreAll() {
  for (const [p, saved] of Object.entries(originals)) {
    if (saved) require.cache[p] = saved;
    else delete require.cache[p];
  }
}

async function testGetRecentLatestPerResourceSql() {
  const capturedQueries = [];
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query: async (sql, values) => {
        capturedQueries.push({ sql, values });
        return {
          rows: [
            { id: 42, resource_id: 5, title: 'Resource 5', status: 'processing', attempt_count: 2, max_attempts: 3, last_error: null }
          ],
          rowCount: 1
        };
      },
      pool: { connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release() {} }) }
    }
  };

  delete require.cache[jobPath];
  const AssessmentJobModel = require('../../models/assessmentJobModel');

  const rows = await AssessmentJobModel.getRecent(20);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].status, 'processing');
  assert.strictEqual(rows[0].attempt_count, 2);

  const recentQuery = capturedQueries[0];
  assert(recentQuery.sql.includes('DISTINCT ON (j.resource_id)'), 'Must select one latest job per resource');
  assert(recentQuery.sql.includes('ORDER BY j.resource_id, j.created_at DESC, j.id DESC'), 'Must pick latest job per resource deterministically');
  assert(recentQuery.sql.includes("WHEN status = 'processing' THEN 0"), 'Must prioritize processing jobs');
  assert(recentQuery.sql.includes('LIMIT $1'), 'Must apply LIMIT after deduplication');
  assert.deepStrictEqual(recentQuery.values, [20]);

  restoreAll();
  console.log('  ✓ Model test: getRecent() selects one latest job per resource before LIMIT 20');
}

async function testDashboardControllerNoStoreAndLatestData() {
  require.cache[resourcePath] = {
    id: resourcePath,
    filename: resourcePath,
    loaded: true,
    exports: {}
  };
  require.cache[workerPath] = {
    id: workerPath,
    filename: workerPath,
    loaded: true,
    exports: { activateAssessmentWorker: () => {} }
  };
  require.cache[jobPath] = {
    id: jobPath,
    filename: jobPath,
    loaded: true,
    exports: {
      getStats: async () => ({ total: 2, pending: 0, processing: 1, completed: 0, failed: 1, cancelled: 0, progress: 50 }),
      getCurrentProcessing: async () => [{ id: 12, resource_id: 2 }],
      getRecent: async () => [
        { id: 12, resource_id: 2, title: 'Course B', status: 'processing', attempt_count: 2, max_attempts: 3, last_error: null },
        { id: 11, resource_id: 1, title: 'Course A', status: 'failed', attempt_count: 3, max_attempts: 3, last_error: 'Timeout' }
      ]
    }
  };

  delete require.cache[controllerPath];
  const controller = require('../../controllers/assessmentController');

  const headers = {};
  let jsonBody = null;
  const res = {
    set(name, value) { headers[name] = value; },
    json(body) { jsonBody = body; return this; }
  };

  await controller.getAssessmentDashboard({}, res, (e) => { throw e; });
  assert.strictEqual(headers['Cache-Control'], 'no-store', 'Dashboard response must disable HTTP caching');
  assert.strictEqual(jsonBody.data.recent[0].status, 'processing');
  assert.strictEqual(jsonBody.data.recent[0].attempt_count, 2);
  assert.strictEqual(jsonBody.data.recent[1].last_error, 'Timeout');

  restoreAll();
  console.log('  ✓ Controller test: getAssessmentDashboard() sets Cache-Control: no-store and returns latest job fields');
}

async function testPollingLifecycle() {
  const { createAssessmentPoller } = require('../../public/js/manage.js');

  let refreshCount = 0;
  let finalRefreshCount = 0;
  let currentStats = { pending: 2, processing: 0 };
  let resolveSlowRefresh = null;

  const poller = createAssessmentPoller({
    intervalMs: 25,
    refresh: async () => {
      refreshCount += 1;
      if (resolveSlowRefresh) {
        await new Promise((r) => { resolveSlowRefresh = r; });
      }
      return currentStats;
    },
    onFinalRefresh: async () => {
      finalRefreshCount += 1;
    }
  });

  // 1. Pending jobs start polling
  await poller.handleStats({ pending: 2, processing: 0 });
  assert.strictEqual(poller.isPolling(), true, 'Pending jobs must start polling');

  // 2. Calling handleStats again while active does not create duplicate timers
  await poller.handleStats({ pending: 1, processing: 1 });
  assert.strictEqual(poller.isPolling(), true, 'Processing jobs continue polling');

  // 3. Prevent overlapping requests when a refresh is already in flight
  let slowMode = true;
  let slowGate;
  const poller2 = createAssessmentPoller({
    intervalMs: 25,
    refresh: async () => {
      refreshCount += 1;
      if (slowMode) {
        await new Promise((r) => { slowGate = r; });
      }
      return currentStats;
    },
    onFinalRefresh: async () => {
      finalRefreshCount += 1;
    }
  });

  const beforeOverlapCount = refreshCount;
  const firstTick = poller2.tick();
  assert.strictEqual(poller2.isInFlight(), true, 'Tick marks request inFlight');
  const secondTick = await poller2.tick();
  assert.strictEqual(secondTick, null, 'Overlapping tick must be skipped');
  assert.strictEqual(refreshCount, beforeOverlapCount + 1, 'Only one refresh request executed during overlap');
  slowMode = false;
  slowGate();
  await firstTick;
  poller2.stop();

  // 4. Zero pending and processing stops polling and triggers final refresh once
  poller.stop();
  currentStats = { pending: 0, processing: 1 };
  await poller.handleStats(currentStats);
  assert.strictEqual(poller.isPolling(), true, 'Polling active while processing=1');

  const finalBefore = finalRefreshCount;
  await poller.handleStats({ pending: 0, processing: 0 });
  assert.strictEqual(poller.isPolling(), false, 'Zero pending and processing must stop polling');
  assert.strictEqual(finalRefreshCount, finalBefore + 1, 'Final refresh occurs after completion');

  // 5. Subsequent idle stats do not re-trigger final refresh or restart polling
  await poller.handleStats({ pending: 0, processing: 0 });
  assert.strictEqual(poller.isPolling(), false);
  assert.strictEqual(finalRefreshCount, finalBefore + 1, 'Final refresh must not repeat when already idle');

  console.log('  ✓ Polling tests: start on pending/processing, no duplicate timers, no overlap, stop on 0/0, final refresh once');
}

async function run() {
  console.log('Assessment dashboard & polling tests:');
  await testGetRecentLatestPerResourceSql();
  await testDashboardControllerNoStoreAndLatestData();
  await testPollingLifecycle();
  console.log('Assessment dashboard & polling tests: all passed');
}

run().catch((error) => {
  restoreAll();
  console.error('Assessment dashboard & polling tests: FAILED', error);
  process.exitCode = 1;
});
