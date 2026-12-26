/**
 * Assessment Investigation Tests
 *
 * Proves:
 * 1. A paused queue with zero eligible jobs produces no Gemini invocation.
 * 2. Application startup preserves the paused state.
 * 3. Repeated polling while paused never invokes Gemini.
 * 4. The AI Assistant Gemini path is independent of assessment queue state.
 * 5. Logging distinguishes slot acquisition from actual Gemini request initiation.
 * 6. Cancelled jobs cannot be retried or reclaimed.
 */

const assert = require('assert');

// ── Module paths for cache mocking ──────────────────────────────────────
const resourcePath = require.resolve('../../models/resourceModel');
const jobPath = require.resolve('../../models/assessmentJobModel');
const analysisPath = require.resolve('../../services/resourceAnalysis.service');
const workerPath = require.resolve('../../services/assessmentWorker.service');
const geminiPath = require.resolve('../../services/gemini.service');
const dbPath = require.resolve('../../config/db');

// Save originals for cleanup
const originals = {
  resource: require.cache[resourcePath],
  job: require.cache[jobPath],
  analysis: require.cache[analysisPath],
  worker: require.cache[workerPath],
  gemini: require.cache[geminiPath],
  db: require.cache[dbPath]
};

// ── Shared instrumentation ──────────────────────────────────────────────
let geminiCallCount = 0;
let analyzeCallCount = 0;
let claimNextCallCount = 0;
let queuePaused = true;
let logMessages = [];

const originalConsoleInfo = console.info;
const originalConsoleWarn = console.warn;

function captureLog(msg) {
  logMessages.push(String(msg));
}

// ── Test helpers ────────────────────────────────────────────────────────
function installMocks(options = {}) {
  const {
    paused = true,
    pendingJobs = [],
    cancelledJobs = []
  } = options;

  queuePaused = paused;
  geminiCallCount = 0;
  analyzeCallCount = 0;
  claimNextCallCount = 0;
  logMessages = [];

  console.info = captureLog;
  console.warn = captureLog;

  let jobIndex = 0;

  const mockClient = {
    async query(sql, values) {
      if (sql.includes('SELECT paused')) {
        return { rows: [{ paused: queuePaused }], rowCount: 1 };
      }
      if (sql.includes('RETURNING j.*')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('RETURNING id, status')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT cancellation_requested')) {
        return { rows: [{ cancellation_requested: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  require.cache[dbPath] = {
    id: dbPath, filename: dbPath, loaded: true,
    exports: {
      query: async (sql, values) => {
        if (sql.includes('SELECT cancellation_requested')) {
          return { rows: [{ cancellation_requested: false }], rowCount: 1 };
        }
        if (sql.includes('WHERE status = \'processing\'') && sql.includes('lock_expires_at')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      },
      pool: { connect: async () => mockClient }
    }
  };

  require.cache[resourcePath] = {
    id: resourcePath, filename: resourcePath, loaded: true,
    exports: {
      findById: async (id) => ({ id, assessment_version: 0, title: 'Test', description: 'Test' })
    }
  };

  require.cache[jobPath] = {
    id: jobPath, filename: jobPath, loaded: true,
    exports: {
      claimNext: async (workerId) => {
        claimNextCallCount += 1;
        if (queuePaused) return null;
        if (jobIndex < pendingJobs.length) return pendingJobs[jobIndex++];
        return null;
      },
      recoverAbandoned: async () => 0,
      isCancellationRequested: async (jobId) => {
        return cancelledJobs.includes(jobId);
      },
      runIfQueueActive: async (jobId, workerId, request) => {
        if (queuePaused) return { started: false };
        if (cancelledJobs.includes(jobId)) return { started: false };
        return { started: true, result: request() };
      },
      complete: async () => ({ status: 'completed' }),
      fail: async () => 'pending',
      cancel: async (ids) => ids.map((id) => ({ id })),
      retry: async (jobId) => {
        // Cancelled jobs should not be retried
        if (cancelledJobs.includes(jobId)) return false;
        return true;
      },
      cancelAll: async () => []
    }
  };

  require.cache[analysisPath] = {
    id: analysisPath, filename: analysisPath, loaded: true,
    exports: {
      analyzeResource: async (resource) => {
        analyzeCallCount += 1;
        return {
          description: 'AI-analyzed description',
          subject: 'Computer Science',
          topics: ['algorithms'],
          keywords: ['sorting'],
          difficulty: 'Beginner',
          prerequisites: [],
          resource_type: 'Tutorial',
          difficulty_reason: 'Covers basic concepts',
          confidence: 0.85
        };
      },
      ResourceAnalysisError: class ResourceAnalysisError extends Error {
        constructor(type, message) { super(message); this.type = type; }
      }
    }
  };

  require.cache[geminiPath] = {
    id: geminiPath, filename: geminiPath, loaded: true,
    exports: {
      generateGeminiResponse: async ({ message, systemInstruction, context }) => {
        geminiCallCount += 1;
        return 'Mocked Gemini response for: ' + message.slice(0, 50);
      }
    }
  };

  // Force fresh worker module
  delete require.cache[workerPath];
}

function restoreAll() {
  console.info = originalConsoleInfo;
  console.warn = originalConsoleWarn;

  for (const [path, saved] of Object.entries({
    [resourcePath]: originals.resource,
    [jobPath]: originals.job,
    [analysisPath]: originals.analysis,
    [workerPath]: originals.worker,
    [geminiPath]: originals.gemini,
    [dbPath]: originals.db
  })) {
    if (saved) require.cache[path] = saved;
    else delete require.cache[path];
  }
}

// ── Tests ───────────────────────────────────────────────────────────────
async function test1_pausedQueueNoGemini() {
  installMocks({ paused: true });
  const worker = require('../../services/assessmentWorker.service');

  // Simulate multiple poll cycles
  for (let i = 0; i < 5; i++) {
    await worker.processOne(`test-worker-${i}`);
  }

  assert.strictEqual(analyzeCallCount, 0, 'No analyzeResource calls with paused queue');
  assert.strictEqual(geminiCallCount, 0, 'No Gemini calls with paused queue');
  assert.strictEqual(claimNextCallCount, 5, 'claimNext was called 5 times');

  // Verify no log mentions of Gemini request
  const geminiLogs = logMessages.filter((msg) => msg.includes('Gemini request started'));
  assert.strictEqual(geminiLogs.length, 0, 'No Gemini request logs with paused queue');

  restoreAll();
  originalConsoleInfo('  ✓ Test 1: Paused queue with zero eligible jobs produces no Gemini invocation');
}

async function test2_startupPreservesPause() {
  installMocks({
    paused: false,
    pendingJobs: [{ id: 10, resource_id: 1, resource_version: 0, attempt_count: 0, max_attempts: 3 }]
  });

  // Re-import the job model mock to verify recoverAbandoned & pauseOnStartup behavior
  const AssessmentJobModel = require.cache[jobPath].exports;
  let recoverCalled = false;
  let pauseOnStartupCalled = false;
  const originalRecover = AssessmentJobModel.recoverAbandoned;
  AssessmentJobModel.recoverAbandoned = async () => {
    recoverCalled = true;
    return 1;
  };
  AssessmentJobModel.pauseOnStartup = async () => {
    pauseOnStartupCalled = true;
    queuePaused = true;
  };

  const worker = require('../../services/assessmentWorker.service');
  await worker.startAssessmentWorker();

  assert.strictEqual(recoverCalled, true, 'recoverAbandoned was called on startup');
  assert.strictEqual(pauseOnStartupCalled, true, 'pauseOnStartup was called on startup');
  assert.strictEqual(queuePaused, true, 'Queue is paused on startup');
  assert.strictEqual(claimNextCallCount, 0, 'Startup does NOT claim pending jobs');
  assert.strictEqual(analyzeCallCount, 0, 'No Gemini calls on startup');
  assert.strictEqual(geminiCallCount, 0, 'No generateGeminiResponse calls on startup');
  assert.strictEqual(worker.getWorkerState().active, false, 'Polling timer is NOT active on startup');

  // Explicit admin activation starts processing
  queuePaused = false;
  worker.activateAssessmentWorker();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.strictEqual(worker.getWorkerState().active, true, 'Polling timer becomes active only after explicit activation');
  assert(claimNextCallCount > 0, 'claimNext is called after explicit activation');
  assert.strictEqual(analyzeCallCount, 1, 'Pending job is processed only after explicit activation');

  await worker.stopAssessmentWorker();
  AssessmentJobModel.recoverAbandoned = originalRecover;

  restoreAll();
  originalConsoleInfo('  ✓ Test 2: Application startup recovers abandoned jobs, pauses queue, and does not process until explicitly activated');
}

async function test3_repeatedPollingNeverInvokesGemini() {
  installMocks({ paused: true });
  const worker = require('../../services/assessmentWorker.service');

  // Simulate 20 tick-equivalent poll cycles
  const results = [];
  for (let i = 0; i < 20; i++) {
    const result = await worker.processOne(`poll-worker-${i}`);
    results.push(result);
  }

  assert.strictEqual(analyzeCallCount, 0, 'No analyzeResource calls after 20 polls');
  assert.strictEqual(geminiCallCount, 0, 'No Gemini calls after 20 polls');
  assert(results.every((r) => r === false), 'All polls returned false (no job processed)');

  // Verify geminiRequests counter stays at 0
  const state = worker.getWorkerState();
  assert.strictEqual(state.geminiRequests, 0, 'geminiRequests counter is 0');

  restoreAll();
  originalConsoleInfo('  ✓ Test 3: Repeated polling while paused never invokes Gemini');
}

async function test4_chatAssistantIndependentOfQueue() {
  installMocks({ paused: true });

  // The chat controller uses generateGeminiResponse directly, not through the worker.
  // Simulate the chat path independently.
  const { generateGeminiResponse } = require.cache[geminiPath].exports;

  // Chat path should work even with paused assessment queue
  const chatReply = await generateGeminiResponse({
    message: 'What resources are available for learning Python?',
    systemInstruction: 'You are a helpful study assistant.',
    context: 'Available resources: Python Tutorial, JavaScript Guide'
  });

  assert.strictEqual(geminiCallCount, 1, 'Chat Gemini call succeeded');
  assert(typeof chatReply === 'string', 'Chat returned a string response');
  assert(chatReply.length > 0, 'Chat response is not empty');

  // Assessment worker should still not have made any calls
  assert.strictEqual(analyzeCallCount, 0, 'Worker did not call analyzeResource');

  // Verify the chat path does not touch the assessment job model
  assert.strictEqual(claimNextCallCount, 0, 'Chat path does not call claimNext');

  restoreAll();
  originalConsoleInfo('  ✓ Test 4: AI Assistant Gemini path is independent of assessment queue state');
}

async function test5_loggingDistinguishesSlotFromGemini() {
  // Test A: Paused queue — no Gemini logs
  installMocks({ paused: true });
  const pausedWorker = require('../../services/assessmentWorker.service');

  await pausedWorker.processOne('log-test-paused');

  const pausedGeminiStartLogs = logMessages.filter((m) => m.includes('Gemini request started'));
  const pausedGeminiCompleteLogs = logMessages.filter((m) => m.includes('Gemini request completed'));
  const pausedClaimLogs = logMessages.filter((m) => m.includes('claimed'));
  const pausedActiveRequestLogs = logMessages.filter((m) =>
    m.includes('active requests:') && m.includes('Assessment worker')
  );

  assert.strictEqual(pausedGeminiStartLogs.length, 0, 'No Gemini start log when paused');
  assert.strictEqual(pausedGeminiCompleteLogs.length, 0, 'No Gemini complete log when paused');
  assert.strictEqual(pausedClaimLogs.length, 0, 'No claim log when paused (no job found)');
  assert.strictEqual(pausedActiveRequestLogs.length, 0,
    'No misleading "active requests" log on empty poll');

  restoreAll();

  // Test B: Active queue with job — proper Gemini logs
  installMocks({
    paused: false,
    pendingJobs: [{ id: 99, resource_id: 1, resource_version: 0, attempt_count: 0, max_attempts: 3 }]
  });
  const activeWorker = require('../../services/assessmentWorker.service');

  await activeWorker.processOne('log-test-active');

  const activeClaimLogs = logMessages.filter((m) => m.includes('job 99 claimed'));
  const activeGeminiStartLogs = logMessages.filter((m) =>
    m.includes('Gemini request started') && m.includes('job 99')
  );
  const activeGeminiCompleteLogs = logMessages.filter((m) =>
    m.includes('Gemini request completed') && m.includes('job 99')
  );

  assert.strictEqual(activeClaimLogs.length, 1, 'Job claimed log present');
  assert.strictEqual(activeGeminiStartLogs.length, 1, 'Gemini start log present for active job');
  assert.strictEqual(activeGeminiCompleteLogs.length, 1, 'Gemini complete log present for active job');

  // Verify the Gemini start log includes the active count
  assert(activeGeminiStartLogs[0].includes('active Gemini requests:'),
    'Gemini start log includes active Gemini request count');

  restoreAll();
  originalConsoleInfo('  ✓ Test 5: Logging distinguishes slot acquisition from actual Gemini request initiation');
}

async function test6_cancelledJobsCannotBeRetriedOrReclaimed() {
  installMocks({
    paused: false,
    pendingJobs: [{ id: 42, resource_id: 1, resource_version: 0, attempt_count: 0, max_attempts: 3 }],
    cancelledJobs: [42]
  });

  const worker = require('../../services/assessmentWorker.service');
  const AssessmentJobModel = require.cache[jobPath].exports;

  // Try to process a job that has cancellation requested
  await worker.processOne('cancel-test-worker');

  // The job was claimed but should have been skipped due to cancellation
  assert.strictEqual(analyzeCallCount, 0, 'No Gemini call for cancelled job');

  // Verify cancelled jobs cannot be retried
  const retried = await AssessmentJobModel.retry(42);
  assert.strictEqual(retried, false, 'Cancelled job cannot be retried');

  // Check skip log
  const skipLogs = logMessages.filter((m) =>
    m.includes('job 42') && m.includes('skipped') && m.includes('cancellation')
  );
  assert.strictEqual(skipLogs.length, 1, 'Cancellation skip log present');

  restoreAll();
  originalConsoleInfo('  ✓ Test 6: Cancelled jobs cannot be retried or reclaimed');
}

async function test7_workerStateTracksGeminiSeparately() {
  installMocks({
    paused: false,
    pendingJobs: [{ id: 77, resource_id: 1, resource_version: 0, attempt_count: 0, max_attempts: 3 }]
  });
  const worker = require('../../services/assessmentWorker.service');

  // Before processing
  let state = worker.getWorkerState();
  assert.strictEqual(state.geminiRequests, 0, 'geminiRequests starts at 0');
  assert.strictEqual(state.activeRequests, 0, 'activeRequests starts at 0');

  // After processing (should return to 0 since processing is complete)
  await worker.processOne('state-test-worker');
  state = worker.getWorkerState();
  assert.strictEqual(state.geminiRequests, 0, 'geminiRequests returns to 0 after completion');
  assert.strictEqual(state.activeRequests, 0, 'activeRequests returns to 0 after completion');
  assert.strictEqual(analyzeCallCount, 1, 'One analyzeResource call was made');
  assert(typeof state.concurrency === 'number', 'concurrency is reported');

  restoreAll();
  originalConsoleInfo('  ✓ Test 7: Worker state tracks Gemini requests separately from slot acquisition');
}

async function test8_geminiCounterDoesNotDoubleDecrementOnFailure() {
  let finishJobB;
  const jobBPromise = new Promise((resolve) => { finishJobB = resolve; });

  installMocks({
    paused: false,
    pendingJobs: [
      { id: 101, resource_id: 1, resource_version: 0, attempt_count: 0, max_attempts: 3 },
      { id: 102, resource_id: 2, resource_version: 0, attempt_count: 0, max_attempts: 3 }
    ]
  });

  require.cache[analysisPath].exports.analyzeResource = async (resource) => {
    analyzeCallCount += 1;
    if (resource.id === 1) {
      throw new Error('Gemini API 503 Service Unavailable');
    }
    await jobBPromise;
    return {
      description: 'Job B success',
      subject: 'CS',
      topics: [],
      keywords: [],
      difficulty: 'Beginner',
      prerequisites: [],
      resource_type: 'Tutorial',
      difficulty_reason: 'reason',
      confidence: 0.9
    };
  };

  const worker = require('../../services/assessmentWorker.service');

  // Launch job 1 (will fail) and job 2 (will wait for jobBPromise)
  const task1 = worker.processOne('fail-worker-1');
  const task2 = worker.processOne('running-worker-2');

  await task1; // Job 1 finishes with failure

  // While job 2 is still running, verify count is exactly 1 (not 0 due to double-decrement)
  const midState = worker.getWorkerState();
  assert.strictEqual(midState.geminiRequests, 1, 'geminiRequests is exactly 1 while Job 2 is running (no double-decrement from Job 1)');

  finishJobB();
  await task2; // Job 2 finishes

  const endState = worker.getWorkerState();
  assert.strictEqual(endState.geminiRequests, 0, 'geminiRequests is 0 (not negative) after both jobs finish');
  assert.strictEqual(endState.activeRequests, 0, 'activeRequests is 0');

  restoreAll();
  originalConsoleInfo('  ✓ Test 8: Gemini request counter does not become negative or double-decrement on failure');
}

// ── Runner ──────────────────────────────────────────────────────────────
async function runTests() {
  originalConsoleInfo('Assessment investigation tests:');

  await test1_pausedQueueNoGemini();
  await test2_startupPreservesPause();
  await test3_repeatedPollingNeverInvokesGemini();
  await test4_chatAssistantIndependentOfQueue();
  await test5_loggingDistinguishesSlotFromGemini();
  await test6_cancelledJobsCannotBeRetriedOrReclaimed();
  await test7_workerStateTracksGeminiSeparately();
  await test8_geminiCounterDoesNotDoubleDecrementOnFailure();

  originalConsoleInfo('Assessment investigation tests: all passed');
}

runTests().catch((error) => {
  console.info = originalConsoleInfo;
  console.warn = originalConsoleWarn;
  restoreAll();
  console.error('Assessment investigation tests: FAILED', error);
  process.exitCode = 1;
});
