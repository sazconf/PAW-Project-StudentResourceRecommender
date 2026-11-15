const crypto = require('crypto');
const ResourceModel = require('../models/resourceModel');
const AssessmentJobModel = require('../models/assessmentJobModel');
const {
  analyzeResource,
  ResourceAnalysisError
} = require('./resourceAnalysis.service');

const MAX_CONCURRENCY = 3;
const configuredConcurrency = Number.parseInt(process.env.ASSESSMENT_CONCURRENCY || '3', 10);
const concurrency = Number.isInteger(configuredConcurrency) && configuredConcurrency > 0
  ? Math.min(configuredConcurrency, MAX_CONCURRENCY)
  : MAX_CONCURRENCY;
const pollIntervalMs = Math.max(
  Number.parseInt(process.env.ASSESSMENT_WORKER_POLL_MS || '1000', 10),
  250
);

let timer = null;
let activeRequests = 0;
let geminiRequests = 0;
let tickInProgress = false;
let stopping = false;
const slotWaiters = [];

function acquireSlot() {
  if (stopping) return Promise.resolve(false);
  if (activeRequests < concurrency) {
    activeRequests += 1;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => slotWaiters.push(resolve));
}

function releaseSlot() {
  activeRequests -= 1;
  const next = slotWaiters.shift();
  if (next && !stopping) {
    activeRequests += 1;
    next(true);
  } else if (next) {
    next(false);
  }
}

function isRateLimitError(error) {
  return error && (
    error.status === 429 ||
    error.originalType === 'RATE_LIMIT_ERROR' ||
    error.type === 'RATE_LIMIT_ERROR'
  );
}

function retryDelayMs(error, attemptCount) {
  if (isRateLimitError(error) && Number.isFinite(error.retryAfterMs)) {
    return Math.min(300000, Math.max(1000, error.retryAfterMs));
  }
  const base = Math.min(300000, 5000 * (2 ** Math.max(attemptCount - 1, 0)));
  return Math.min(300000, base + Math.floor(Math.random() * Math.max(250, base * 0.25)));
}

function isRetryable(error) {
  return !(error instanceof ResourceAnalysisError && error.type === 'VALIDATION_ERROR');
}

async function processOne(workerId) {
  const acquired = await acquireSlot();
  if (!acquired) return false;
  try {
    const job = await AssessmentJobModel.claimNext(workerId);
    if (!job) {
      // Slot acquired but no eligible job (queue paused or empty).
      return false;
    }
    console.info(`Assessment worker: job ${job.id} claimed by ${workerId}`);
    await processClaimedJob(job, workerId);
    return true;
  } catch (error) {
    throw error;
  } finally {
    releaseSlot();
  }
}

async function processClaimedJob(job, workerId) {
  try {
    if (await AssessmentJobModel.isCancellationRequested(job.id)) {
      console.info(`Assessment worker: job ${job.id} skipped (cancellation requested)`);
      await AssessmentJobModel.complete(job, null, workerId);
      return;
    }
    const resource = await ResourceModel.findById(job.resource_id);
    if (!resource || Number(resource.assessment_version) !== Number(job.resource_version)) {
      console.info(`Assessment worker: job ${job.id} skipped (resource changed or deleted)`);
      await AssessmentJobModel.cancel([job.id]);
      await AssessmentJobModel.complete(job, null, workerId);
      return;
    }
    const request = await AssessmentJobModel.runIfQueueActive(
      job.id,
      workerId,
      () => {
        geminiRequests += 1;
        console.info(`Assessment worker: Gemini request started for job ${job.id} (active Gemini requests: ${geminiRequests}/${concurrency})`);
        return analyzeResource(resource);
      }
    );
    if (!request.started) {
      console.info(`Assessment worker: job ${job.id} skipped (queue paused or cancelled)`);
      await AssessmentJobModel.cancel([job.id]);
      await AssessmentJobModel.complete(job, null, workerId);
      return;
    }
    try {
      const metadata = await request.result;
      console.info(`Assessment worker: Gemini request completed for job ${job.id}`);
      await AssessmentJobModel.complete(job, metadata, workerId);
    } finally {
      geminiRequests -= 1;
    }
  } catch (error) {
    if (isRateLimitError(error)) {
      console.warn(`Assessment job ${job.id} hit Gemini HTTP 429 rate limit; activating global fail-stop.`);
      await AssessmentJobModel.failStopRateLimit(job, workerId);
      return;
    }
    const retryable = isRetryable(error);
    await AssessmentJobModel.fail(job, error, workerId, retryable, null);
  }
}

async function tick() {
  if (stopping || tickInProgress) return;
  tickInProgress = true;
  const tasks = [];
  try {
    while (tasks.length < concurrency && !stopping) {
      const workerId = `ssr-${process.pid}-${crypto.randomUUID()}`;
      tasks.push(
        processOne(workerId).catch((error) => {
          console.error('Assessment worker job failed:', error.message);
          return false;
        })
      );
    }
    await Promise.all(tasks);
  } finally {
    tickInProgress = false;
  }
}

async function startAssessmentWorker() {
  stopping = false;
  await AssessmentJobModel.recoverAbandoned();
  if (typeof AssessmentJobModel.pauseOnStartup === 'function') {
    await AssessmentJobModel.pauseOnStartup();
  }
}

function activateAssessmentWorker() {
  stopping = false;
  if (!timer) {
    timer = setInterval(() => {
      tick().catch((error) => {
        console.error('Assessment worker tick failed:', error.message);
      });
    }, pollIntervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }
  tick().catch((error) => {
    console.error('Assessment worker tick failed:', error.message);
  });
}

async function stopAssessmentWorker() {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
  while (slotWaiters.length) slotWaiters.shift()(false);
  while (activeRequests > 0) await new Promise((resolve) => setTimeout(resolve, 25));
}

module.exports = {
  startAssessmentWorker,
  activateAssessmentWorker,
  stopAssessmentWorker,
  processOne,
  isRetryable,
  getWorkerState: () => ({
    running: activeRequests,
    activeRequests,
    geminiRequests,
    concurrency,
    active: Boolean(timer)
  }),
  retryDelayMs,
  isRateLimitError
};
