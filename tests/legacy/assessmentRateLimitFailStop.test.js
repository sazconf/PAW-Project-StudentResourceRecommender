/**
 * Assessment Rate-Limit Fail-Stop Tests
 *
 * Proves:
 * 1. One worker receiving HTTP 429 triggers global fail-stop (pauses queue, fails job + pending jobs, no retry).
 * 2. Multiple workers receiving HTTP 429 concurrently are safe and release all slots.
 * 3. No new jobs are claimed after the stop is activated.
 * 4. In-flight Gemini results are discarded if the queue was stopped while running.
 * 5. Queue remains paused after restart / recoverAbandoned().
 * 6. Non-429 transient errors preserve existing retry behavior.
 * 7. Dashboard stats report rate-limit failure reason and failed count.
 * 8. AssessmentJobModel.fail() SQL casts $1::varchar consistently.
 */

const assert = require('assert');

const dbPath = require.resolve('../../config/db');
const resourcePath = require.resolve('../../models/resourceModel');
const jobPath = require.resolve('../../models/assessmentJobModel');
const analysisPath = require.resolve('../../services/resourceAnalysis.service');
const workerPath = require.resolve('../../services/assessmentWorker.service');

const originals = {
  db: require.cache[dbPath],
  resource: require.cache[resourcePath],
  job: require.cache[jobPath],
  analysis: require.cache[analysisPath],
  worker: require.cache[workerPath]
};

function restoreAll() {
  for (const [p, saved] of Object.entries(originals)) {
    if (saved) require.cache[p] = saved;
    else delete require.cache[p];
  }
}

// ── Test Suite A: AssessmentJobModel SQL, Lock Order & Fail-Stop Transactions ─
async function runModelTests() {
  let queuePaused = false;
  let stopReason = null;
  let metadataUpdatedCount = 0;
  const sqlCalls = [];
  let lockOrderLog = [];
  const jobs = [
    { id: 1, resource_id: 10, resource_version: 0, status: 'processing', locked_by: 'w-1', attempt_count: 1, max_attempts: 3, cancellation_requested: false, last_error: null },
    { id: 2, resource_id: 11, resource_version: 0, status: 'processing', locked_by: 'w-2', attempt_count: 1, max_attempts: 3, cancellation_requested: false, last_error: null },
    { id: 3, resource_id: 12, resource_version: 0, status: 'pending', locked_by: null, attempt_count: 0, max_attempts: 3, cancellation_requested: false, last_error: null },
    { id: 4, resource_id: 13, resource_version: 0, status: 'pending', locked_by: null, attempt_count: 0, max_attempts: 3, cancellation_requested: false, last_error: null }
  ];

  const mockClient = {
    async query(sql, values = []) {
      sqlCalls.push({ sql, values });
      if (sql === 'BEGIN') {
        lockOrderLog = [];
        return { rows: [], rowCount: 0 };
      }
      if (sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO assessment_queue_control')) {
        lockOrderLog.push('control');
        if (sql.includes('paused = FALSE')) {
          queuePaused = false;
          stopReason = null;
        } else if (sql.includes("stop_reason = 'rate_limit'")) {
          queuePaused = true;
          stopReason = 'rate_limit';
        } else if (sql.includes("stop_reason = 'manual'")) {
          queuePaused = true;
          stopReason = 'manual';
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT paused') && sql.includes('assessment_queue_control')) {
        lockOrderLog.push('control');
        return { rows: [{ paused: queuePaused, stop_reason: stopReason }], rowCount: 1 };
      }
      if (sql.includes('FROM resource_assessment_jobs') && sql.includes('FOR UPDATE')) {
        lockOrderLog.push('job');
      }
      if (sql.includes('INSERT INTO resource_assessment_jobs')) {
        const id = values[0];
        jobs.push({ id: jobs.length + 1, resource_id: id, resource_version: 0, status: 'pending', locked_by: null, attempt_count: 0, max_attempts: 3, cancellation_requested: false, last_error: null });
        return { rows: [{ id: jobs.length }], rowCount: 1 };
      }
      if (sql.includes('SELECT cancellation_requested') && sql.includes('FOR UPDATE')) {
        const job = jobs.find((j) => j.id === values[0] && j.status === 'processing' && j.locked_by === values[1]);
        return job ? { rows: [{ cancellation_requested: job.cancellation_requested }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT id, resource_id, resource_version, cancellation_requested')) {
        const job = jobs.find((j) => j.id === values[0] && j.status === 'processing' && j.locked_by === values[1]);
        return job ? { rows: [job], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (sql.includes('UPDATE resource_assessment_jobs') && sql.includes("WHERE status IN ('pending', 'processing')")) {
        lockOrderLog.push('job');
        const affected = [];
        for (const j of jobs) {
          if (j.status === 'pending') {
            j.status = 'cancelled';
            j.cancellation_requested = true;
            j.locked_by = null;
            affected.push({ id: j.id, status: 'cancelled' });
          } else if (j.status === 'processing') {
            j.cancellation_requested = true;
            affected.push({ id: j.id, status: 'processing' });
          }
        }
        return { rows: affected, rowCount: affected.length };
      }
      if (sql.includes('UPDATE resource_assessment_jobs') && sql.includes("WHERE status = 'pending'")) {
        const pending = jobs.filter((j) => j.status === 'pending');
        for (const j of pending) {
          j.status = 'failed';
          j.last_error = values[0];
          j.locked_by = null;
        }
        return { rows: pending.map((j) => ({ id: j.id })), rowCount: pending.length };
      }
      if (sql.includes('UPDATE resource_assessment_jobs') && sql.includes('SET status = $1::varchar')) {
        const job = jobs.find((j) => j.id === values[values.length - 1]);
        if (job) {
          job.status = values[0];
          job.last_error = values.length === 3 ? values[1] : values[2];
          job.locked_by = null;
        }
        return { rows: [], rowCount: job ? 1 : 0 };
      }
      if (sql.includes('UPDATE resource_assessment_jobs') && sql.includes("SET status = 'failed'")) {
        const job = jobs.find((j) => j.id === values[0]);
        if (job) {
          job.status = 'failed';
          job.last_error = values[1];
          job.locked_by = null;
        }
        return { rows: [], rowCount: job ? 1 : 0 };
      }
      if (sql.includes('UPDATE resource_assessment_jobs') && sql.includes("SET status = 'cancelled'")) {
        const job = jobs.find((j) => j.id === values[0]);
        if (job) {
          job.status = 'cancelled';
          job.locked_by = null;
        }
        return { rows: [], rowCount: job ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query: async (sql, values = []) => {
        sqlCalls.push({ sql, values });
        if (sql.includes('COUNT(*)::int AS total')) {
          const rateLimitFailed = jobs.filter(
            (j) => j.status === 'failed' && values.includes(j.last_error)
          ).length;
          return {
            rows: [{
              total: jobs.length,
              pending: jobs.filter((j) => j.status === 'pending').length,
              processing: jobs.filter((j) => j.status === 'processing').length,
              completed: jobs.filter((j) => j.status === 'completed').length,
              failed: jobs.filter((j) => j.status === 'failed').length,
              cancelled: jobs.filter((j) => j.status === 'cancelled').length,
              cancelling: 0,
              finished: jobs.filter((j) => ['completed', 'failed', 'cancelled'].includes(j.status)).length,
              rate_limit_failed: rateLimitFailed,
              queue_paused: queuePaused,
              queue_stop_reason: stopReason
            }],
            rowCount: 1
          };
        }
        if (sql.includes('WHERE status = \'processing\'') && sql.includes('lock_expires_at < CURRENT_TIMESTAMP')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      },
      pool: { connect: async () => mockClient }
    }
  };

  require.cache[resourcePath] = {
    id: resourcePath,
    filename: resourcePath,
    loaded: true,
    exports: {
      updateAnalysisMetadata: async () => {
        metadataUpdatedCount += 1;
        return true;
      }
    }
  };

  delete require.cache[jobPath];
  const AssessmentJobModel = require('../../models/assessmentJobModel');

  // 1. Trigger failStopRateLimit on job 1 and verify lock order (control -> job)
  const stopResult = await AssessmentJobModel.failStopRateLimit(jobs[0], 'w-1');
  assert.deepStrictEqual(lockOrderLog, ['control', 'job'], 'failStopRateLimit must lock control before job');
  assert.strictEqual(queuePaused, true, 'Queue must be paused after HTTP 429');
  assert.strictEqual(stopReason, 'rate_limit', 'Explicit stop_reason must be rate_limit');
  assert.strictEqual(stopResult.status, 'failed', 'Triggering job marked failed');
  assert.strictEqual(stopResult.pendingFailed, 2, 'Both pending jobs marked failed');
  assert.strictEqual(jobs[0].status, 'failed');
  assert(jobs[0].last_error.includes('HTTP 429'), 'Triggering job error mentions HTTP 429');
  assert.strictEqual(jobs[2].status, 'failed');
  assert.strictEqual(jobs[3].status, 'failed');
  assert(jobs[2].last_error.includes('HTTP 429'), 'Pending job error mentions HTTP 429');

  // 2. Concurrent failStopRateLimit() + complete(): in-flight job 2 finishes after stop -> discarded
  const completeResult = await AssessmentJobModel.complete(jobs[1], { description: 'Late AI output' }, 'w-2');
  assert.deepStrictEqual(lockOrderLog, ['control', 'job'], 'complete() must lock control before job');
  assert.strictEqual(completeResult.status, 'stopped', 'In-flight job must be stopped, not completed');
  assert.strictEqual(metadataUpdatedCount, 0, 'In-flight AI metadata must NOT be saved after global stop');
  assert.strictEqual(jobs[1].status, 'failed', 'In-flight job must not remain stuck in processing');

  // 3. No new jobs can be claimed while paused
  const nextJob = await AssessmentJobModel.claimNext('w-3');
  assert.strictEqual(nextJob, null, 'claimNext must return null when queue is paused');

  // 4. Dashboard stats report persisted rate-limit failure reason and failed count
  let stats = await AssessmentJobModel.getStats();
  assert.strictEqual(stats.queuePaused, true);
  assert.strictEqual(stats.queueStopReason, 'rate_limit');
  assert.strictEqual(stats.queueStopMessage, 'Assessment stopped: Gemini API rate limit reached (HTTP 429).');
  assert.strictEqual(stats.rateLimitFailed, 4);

  // 5. New explicitly initiated batch via enqueue() resets stop_reason and resumes queue
  await AssessmentJobModel.enqueue([20], 'resource_metadata', 'admin');
  assert.strictEqual(queuePaused, false, 'enqueue() resumes queue');
  assert.strictEqual(stopReason, null, 'enqueue() resets previous stop_reason');
  stats = await AssessmentJobModel.getStats();
  assert.strictEqual(stats.queuePaused, false);
  assert.strictEqual(stats.queueStopReason, null);
  assert.strictEqual(stats.queueStopMessage, null);
  assert.strictEqual(stats.rateLimitFailed, 0, 'rateLimitFailed is 0 when queue is not stopped for rate_limit');

  // 6. Concurrent cancelAll() + complete() and cancelAll() + fail()
  const jobA = { id: 100, resource_id: 21, resource_version: 0, status: 'processing', locked_by: 'w-a', attempt_count: 1, max_attempts: 3, cancellation_requested: false, last_error: null };
  const jobB = { id: 101, resource_id: 22, resource_version: 0, status: 'processing', locked_by: 'w-b', attempt_count: 1, max_attempts: 3, cancellation_requested: false, last_error: null };
  jobs.push(jobA, jobB);

  const cancelAllResult = await AssessmentJobModel.cancelAll();
  assert.deepStrictEqual(lockOrderLog, ['control', 'job'], 'cancelAll() must lock control before job');
  assert.strictEqual(stopReason, 'manual', 'cancelAll() persists manual stop_reason');
  assert(cancelAllResult.length >= 2, 'cancelAll() marks processing jobs for cancellation');

  const completeAfterCancel = await AssessmentJobModel.complete(jobA, { description: 'Discarded' }, 'w-a');
  assert.deepStrictEqual(lockOrderLog, ['control', 'job'], 'complete() locks control before job');
  assert.strictEqual(completeAfterCancel.status, 'cancelled', 'complete() after cancelAll() discards result and marks cancelled');
  assert.strictEqual(metadataUpdatedCount, 0, 'No metadata saved after cancelAll()');
  assert.strictEqual(jobA.status, 'cancelled');

  const failAfterCancel = await AssessmentJobModel.fail(jobB, new Error('Transient'), 'w-b', true, null);
  assert.deepStrictEqual(lockOrderLog, ['control', 'job'], 'fail() locks control before job');
  assert.strictEqual(failAfterCancel, 'cancelled', 'fail() after cancelAll() marks cancelled instead of pending');
  assert.strictEqual(jobB.status, 'cancelled');

  stats = await AssessmentJobModel.getStats();
  assert.strictEqual(stats.queuePaused, true);
  assert.strictEqual(stats.queueStopReason, 'manual');
  assert.strictEqual(stats.queueStopMessage, null, 'Manual pause does not show rate-limit error message');

  // 7. Verify recoverAbandoned() SQL checks stop_reason = 'rate_limit' (so normal abandoned jobs return to pending while rate-limit stopped jobs become failed)
  await AssessmentJobModel.recoverAbandoned();
  const recoverSql = sqlCalls.find((c) => c.sql.includes('lock_expires_at < CURRENT_TIMESTAMP'));
  assert(recoverSql.sql.includes("WHEN (SELECT stop_reason FROM assessment_queue_control WHERE id = 1) = 'rate_limit' THEN 'failed'"),
    'recoverAbandoned must transition expired jobs to failed when stop_reason is rate_limit');
  assert(recoverSql.sql.includes("ELSE 'pending'"),
    'recoverAbandoned must return eligible abandoned jobs to pending');

  // 7b. Verify pauseOnStartup() SQL preserves existing paused=TRUE / stop_reason
  await AssessmentJobModel.pauseOnStartup();
  const pauseStartupSql = sqlCalls.find((c) => c.sql.includes('WHERE assessment_queue_control.paused = FALSE'));
  assert(Boolean(pauseStartupSql), 'pauseOnStartup must only pause when paused = FALSE, preserving existing stop_reason');

  // 8. Verify fail() SQL casts $1::varchar consistently (fixes inconsistent types deduced for parameter $1)
  const retryJob = { id: 200, resource_id: 14, resource_version: 0, status: 'processing', locked_by: 'w-4', attempt_count: 1, max_attempts: 3, cancellation_requested: false };
  jobs.push(retryJob);
  queuePaused = false;
  stopReason = null;
  await AssessmentJobModel.fail(retryJob, new Error('Transient error'), 'w-4', true, null);
  const failUpdateSql = sqlCalls.find((c) => c.sql.includes('next_attempt_at = CURRENT_TIMESTAMP +'));
  assert(failUpdateSql.sql.includes('SET status = $1::varchar'), 'fail() must cast $1::varchar in SET');
  assert(failUpdateSql.sql.includes('CASE WHEN $1::varchar IN'), 'fail() must cast $1::varchar in CASE');
  assert.strictEqual(retryJob.status, 'pending', 'Non-429 transient error re-queues job when not paused');

  restoreAll();
  console.log('  ✓ Model tests: lock ordering, concurrent cancelAll/failStop + complete/fail, stop_reason persistence & reset, and $1::varchar fix');
}

// ── Test Suite B: Worker Concurrency, Concurrent 429s, and Non-429 Retries ─
async function runWorkerTests() {
  let queuePaused = false;
  let failStopCalls = 0;
  let failCalls = 0;
  let completeCalls = 0;
  let pendingQueue = [
    { id: 10, resource_id: 1, resource_version: 0, attempt_count: 1, max_attempts: 3 },
    { id: 11, resource_id: 2, resource_version: 0, attempt_count: 1, max_attempts: 3 },
    { id: 12, resource_id: 3, resource_version: 0, attempt_count: 1, max_attempts: 3 },
    { id: 13, resource_id: 4, resource_version: 0, attempt_count: 1, max_attempts: 3 }
  ];

  require.cache[resourcePath] = {
    id: resourcePath,
    filename: resourcePath,
    loaded: true,
    exports: {
      findById: async (id) => ({ id, assessment_version: 0, title: `Res ${id}`, description: 'Desc' })
    }
  };

  require.cache[jobPath] = {
    id: jobPath,
    filename: jobPath,
    loaded: true,
    exports: {
      claimNext: async () => {
        if (queuePaused) return null;
        return pendingQueue.shift() || null;
      },
      isCancellationRequested: async () => false,
      runIfQueueActive: async (jobId, workerId, request) => {
        if (queuePaused) return { started: false };
        return { started: true, result: request() };
      },
      complete: async () => {
        completeCalls += 1;
        return queuePaused ? { status: 'stopped' } : { status: 'completed' };
      },
      fail: async () => {
        failCalls += 1;
        return 'pending';
      },
      failStopRateLimit: async () => {
        failStopCalls += 1;
        queuePaused = true;
        pendingQueue = [];
        return { status: 'failed', pendingFailed: 1 };
      },
      cancel: async (ids) => ids.map((id) => ({ id })),
      recoverAbandoned: async () => 0
    }
  };

  require.cache[analysisPath] = {
    id: analysisPath,
    filename: analysisPath,
    loaded: true,
    exports: {
      analyzeResource: async (resource) => {
        if (resource.id === 1 || resource.id === 2) {
          const err = new Error('Rate limit reached');
          err.status = 429;
          err.originalType = 'RATE_LIMIT_ERROR';
          throw err;
        }
        if (resource.id === 3) {
          throw new Error('Temporary 503 error');
        }
        return { description: 'ok' };
      },
      ResourceAnalysisError: class ResourceAnalysisError extends Error {
        constructor(type, message) { super(message); this.type = type; }
      }
    }
  };

  delete require.cache[workerPath];
  const worker = require('../../services/assessmentWorker.service');

  // Simulate 3 concurrent workers hitting 429 (jobs 10 & 11) and 503 (job 12)
  await Promise.all([
    worker.processOne('w-1'),
    worker.processOne('w-2'),
    worker.processOne('w-3')
  ]);

  assert.strictEqual(failStopCalls, 2, 'Both concurrent 429 workers triggered failStopRateLimit');
  assert.strictEqual(failCalls, 1, 'Non-429 worker used standard fail() path');
  assert.strictEqual(completeCalls, 0, 'No failed job called complete()');
  assert.strictEqual(queuePaused, true, 'Queue is paused after 429');

  // Verify slots and geminiRequests are all released
  const state = worker.getWorkerState();
  assert.strictEqual(state.activeRequests, 0, 'All worker slots released');
  assert.strictEqual(state.geminiRequests, 0, 'All Gemini request counters released');

  // Verify subsequent poll claims nothing
  const claimedAfterStop = await worker.processOne('w-4');
  assert.strictEqual(claimedAfterStop, false, 'No jobs claimed after global stop');

  // Verify non-429 transient error still retries when queue is NOT paused
  queuePaused = false;
  failCalls = 0;
  failStopCalls = 0;
  pendingQueue = [{ id: 20, resource_id: 3, resource_version: 0, attempt_count: 1, max_attempts: 3 }];
  await worker.processOne('w-5');
  assert.strictEqual(failCalls, 1, 'Transient non-429 error uses fail() retry path');
  assert.strictEqual(failStopCalls, 0, 'Transient non-429 error does not trigger 429 fail-stop');

  restoreAll();
  console.log('  ✓ Worker tests: concurrent 429 fail-stop, slot release, paused poll, and non-429 retry');
}

async function run() {
  console.log('Assessment rate-limit fail-stop tests:');
  await runModelTests();
  await runWorkerTests();
  console.log('Assessment rate-limit fail-stop tests: all passed');
}

run().catch((error) => {
  restoreAll();
  console.error('Assessment rate-limit fail-stop tests: FAILED', error);
  process.exitCode = 1;
});
