const crypto = require('crypto');
const { query, pool } = require('../config/db');

const DEFAULT_MAX_ATTEMPTS = 3;
const LOCK_TIMEOUT_MS = Number.parseInt(process.env.ASSESSMENT_LOCK_TIMEOUT_MS || '300000', 10);
const RATE_LIMIT_STOP_MESSAGE = 'Assessment stopped: Gemini API rate limit reached (HTTP 429).';
const RATE_LIMIT_BATCH_STOP_MESSAGE = 'Batch stopped: Gemini API rate limit reached (HTTP 429).';

function safeErrorMessage(error) {
  return String(error && error.message || 'Assessment failed.')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 1000);
}

class AssessmentJobModel {
  static async enqueue(resourceIds, assessmentType = 'resource_metadata', requestedBy = 'admin') {
    if (!Array.isArray(resourceIds) || resourceIds.length === 0) return { queued: 0, skipped: 0 };
    const client = await pool.connect();
    let queued = 0;
    let skipped = 0;
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO assessment_queue_control (id, paused, stop_reason)
         VALUES (1, FALSE, NULL)
         ON CONFLICT (id) DO UPDATE SET paused = FALSE, stop_reason = NULL, updated_at = CURRENT_TIMESTAMP`
      );
      for (const resourceId of [...new Set(resourceIds)]) {
        const result = await client.query(
          `INSERT INTO resource_assessment_jobs (
             resource_id, assessment_type, resource_version, status,
             attempt_count, max_attempts, requested_by
           )
           SELECT id, $2, assessment_version, 'pending', 0, $3, $4
           FROM resources
           WHERE id = $1
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [resourceId, assessmentType, DEFAULT_MAX_ATTEMPTS, requestedBy]
        );
        if (result.rowCount === 1) queued += 1;
        else skipped += 1;
      }
      await client.query('COMMIT');
      return { queued, skipped };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async getStats() {
    const result = await query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
         COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
         COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
         COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
         COUNT(*) FILTER (WHERE status = 'processing' AND cancellation_requested)::int AS cancelling,
         COUNT(*) FILTER (WHERE status IN ('completed', 'failed', 'cancelled'))::int AS finished,
         COUNT(*) FILTER (
           WHERE status = 'failed'
             AND last_error IN ($1, $2)
         )::int AS rate_limit_failed,
         COALESCE((SELECT paused FROM assessment_queue_control WHERE id = 1), FALSE) AS queue_paused,
         (SELECT stop_reason FROM assessment_queue_control WHERE id = 1) AS queue_stop_reason
       FROM resource_assessment_jobs`,
      [RATE_LIMIT_STOP_MESSAGE, RATE_LIMIT_BATCH_STOP_MESSAGE]
    );
    const stats = result.rows[0];
    const finished = Number(stats.finished);
    const queuePaused = Boolean(stats.queue_paused);
    const queueStopReason = queuePaused ? (stats.queue_stop_reason || null) : null;
    const rateLimitFailed = queueStopReason === 'rate_limit'
      ? Number(stats.rate_limit_failed || 0)
      : 0;
    return {
      total: Number(stats.total),
      pending: Number(stats.pending),
      processing: Number(stats.processing),
      completed: Number(stats.completed),
      failed: Number(stats.failed),
      cancelled: Number(stats.cancelled),
      cancelling: Number(stats.cancelling || 0),
      queuePaused,
      queueStopReason,
      queueStopMessage: queueStopReason === 'rate_limit' ? RATE_LIMIT_STOP_MESSAGE : null,
      rateLimitFailed,
      progress: Number(stats.total) === 0
        ? 0
        : Math.round((finished / Number(stats.total)) * 100)
    };
  }

  static async getRecent(limit = 20) {
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 100);
    const result = await query(
      `WITH latest_per_resource AS (
         SELECT DISTINCT ON (j.resource_id)
                j.id, j.resource_id, r.title, j.assessment_type, j.status,
                j.attempt_count, j.max_attempts, j.created_at, j.started_at,
                j.completed_at, j.last_error, j.requested_by,
                j.cancellation_requested
         FROM resource_assessment_jobs j
         LEFT JOIN resources r ON r.id = j.resource_id
         ORDER BY j.resource_id, j.created_at DESC, j.id DESC
       )
       SELECT *
       FROM latest_per_resource
       ORDER BY CASE
         WHEN status = 'processing' THEN 0
         WHEN status = 'pending' THEN 1
         ELSE 2
       END ASC,
       COALESCE(completed_at, started_at, created_at) DESC,
       id DESC
       LIMIT $1`,
      [safeLimit]
    );
    return result.rows;
  }

  static async getCurrentProcessing() {
    const result = await query(
      `SELECT j.id, j.resource_id, r.title, j.started_at,
              j.attempt_count, j.max_attempts, j.cancellation_requested
       FROM resource_assessment_jobs j
       LEFT JOIN resources r ON r.id = j.resource_id
       WHERE j.status = 'processing'
       ORDER BY j.started_at ASC`
    );
    return result.rows;
  }

  static async recoverAbandoned() {
    const result = await query(
      `UPDATE resource_assessment_jobs
       SET status = CASE
         WHEN cancellation_requested THEN 'cancelled'
         WHEN (SELECT stop_reason FROM assessment_queue_control WHERE id = 1) = 'rate_limit' THEN 'failed'
         WHEN attempt_count >= max_attempts THEN 'failed'
         ELSE 'pending'
       END,
           started_at = NULL,
           locked_by = NULL,
           lock_expires_at = NULL,
           completed_at = CASE
             WHEN cancellation_requested THEN CURRENT_TIMESTAMP
             WHEN (SELECT stop_reason FROM assessment_queue_control WHERE id = 1) = 'rate_limit' THEN CURRENT_TIMESTAMP
             WHEN attempt_count >= max_attempts THEN CURRENT_TIMESTAMP
             ELSE completed_at
           END,
           next_attempt_at = CURRENT_TIMESTAMP,
           last_error = COALESCE(last_error, 'Worker stopped before completing the assessment.')
       WHERE status = 'processing'
         AND lock_expires_at IS NOT NULL
         AND lock_expires_at < CURRENT_TIMESTAMP
       RETURNING id`
    );
    return result.rowCount;
  }

  static async pauseOnStartup() {
    await query(
      `INSERT INTO assessment_queue_control (id, paused, stop_reason, updated_at)
       VALUES (1, TRUE, NULL, CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE
       SET paused = TRUE,
           updated_at = CURRENT_TIMESTAMP
       WHERE assessment_queue_control.paused = FALSE`
    );
  }

  static async claimNext(workerId = crypto.randomUUID()) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const control = await client.query(
        `SELECT paused
         FROM assessment_queue_control
         WHERE id = 1
         FOR UPDATE`
      );
      if (control.rowCount !== 1 || control.rows[0].paused) {
        await client.query('ROLLBACK');
        return null;
      }
      await client.query(
        `UPDATE resource_assessment_jobs
         SET status = CASE
           WHEN cancellation_requested THEN 'cancelled'
           WHEN attempt_count >= max_attempts THEN 'failed'
           ELSE 'pending'
         END,
             started_at = NULL,
             locked_by = NULL,
             lock_expires_at = NULL,
             completed_at = CASE WHEN cancellation_requested THEN CURRENT_TIMESTAMP ELSE completed_at END
         WHERE status = 'processing'
           AND lock_expires_at IS NOT NULL
           AND lock_expires_at < CURRENT_TIMESTAMP`
      );
      const result = await client.query(
        `WITH candidate AS (
           SELECT id
           FROM resource_assessment_jobs
           WHERE status = 'pending'
             AND cancellation_requested = FALSE
             AND attempt_count < max_attempts
             AND next_attempt_at <= CURRENT_TIMESTAMP
           ORDER BY created_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT 1
         )
         UPDATE resource_assessment_jobs j
         SET status = 'processing',
             attempt_count = j.attempt_count + 1,
             started_at = CURRENT_TIMESTAMP,
             locked_by = $1,
             lock_expires_at = CURRENT_TIMESTAMP + ($2 * INTERVAL '1 millisecond')
         FROM candidate
         WHERE j.id = candidate.id
         RETURNING j.*`,
        [workerId, LOCK_TIMEOUT_MS]
      );
      await client.query('COMMIT');
      return result.rows[0] || null;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async complete(job, metadata, workerId) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const control = await client.query(
        `SELECT paused, stop_reason
         FROM assessment_queue_control
         WHERE id = 1
         FOR SHARE`
      );
      const updated = await client.query(
        `SELECT id, resource_id, resource_version, cancellation_requested
         FROM resource_assessment_jobs
         WHERE id = $1 AND status = 'processing' AND locked_by = $2
         FOR UPDATE`,
        [job.id, workerId]
      );
      if (updated.rowCount !== 1) {
        await client.query('ROLLBACK');
        return { status: 'stale' };
      }
      if (updated.rows[0].cancellation_requested) {
        await client.query(
          `UPDATE resource_assessment_jobs
           SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP,
               last_error = 'Cancellation requested by administrator.',
               locked_by = NULL, lock_expires_at = NULL
           WHERE id = $1`,
          [job.id]
        );
        await client.query('COMMIT');
        return { status: 'cancelled' };
      }
      if (control.rowCount === 1 && control.rows[0].paused) {
        const stopMessage = control.rows[0].stop_reason === 'manual'
          ? 'Batch stopped by administrator.'
          : RATE_LIMIT_BATCH_STOP_MESSAGE;
        await client.query(
          `UPDATE resource_assessment_jobs
           SET status = 'failed', completed_at = CURRENT_TIMESTAMP,
               last_error = $2,
               locked_by = NULL, lock_expires_at = NULL
           WHERE id = $1`,
          [job.id, stopMessage]
        );
        await client.query('COMMIT');
        return { status: 'stopped' };
      }
      const resourceUpdated = await require('../models/resourceModel')
        .updateAnalysisMetadata(client, job.resource_id, job.resource_version, metadata);
      if (!resourceUpdated) {
        await client.query(
          `UPDATE resource_assessment_jobs
           SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP,
               last_error = 'Resource changed or was deleted before completion.',
               locked_by = NULL, lock_expires_at = NULL
           WHERE id = $1`,
          [job.id]
        );
        await client.query('COMMIT');
        return { status: 'stale' };
      }
      await client.query(
        `UPDATE resource_assessment_jobs
         SET status = 'completed', completed_at = CURRENT_TIMESTAMP,
             locked_by = NULL, lock_expires_at = NULL, last_error = NULL
         WHERE id = $1`,
        [job.id]
      );
      await client.query('COMMIT');
      return { status: 'completed' };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async fail(job, error, workerId, retryable = true, delayMs = null) {
    const message = safeErrorMessage(error);
    const backoffSeconds = Math.min(300, 2 ** Math.max(job.attempt_count - 1, 0) * 5);
    const nextStatus = retryable && job.attempt_count < job.max_attempts ? 'pending' : 'failed';
    const retryDelaySeconds = delayMs === null
      ? backoffSeconds
      : Math.min(300, Math.max(0, delayMs) / 1000);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const control = await client.query(
        `SELECT paused, stop_reason
         FROM assessment_queue_control
         WHERE id = 1
         FOR SHARE`
      );
      const current = await client.query(
        `SELECT cancellation_requested
         FROM resource_assessment_jobs
         WHERE id = $1 AND status = 'processing' AND locked_by = $2
         FOR UPDATE`,
        [job.id, workerId]
      );
      if (current.rowCount !== 1) {
        await client.query('ROLLBACK');
        return 'stale';
      }
      const cancelled = current.rows[0].cancellation_requested === true;
      const queuePaused = control.rowCount === 1 && control.rows[0].paused === true;
      const finalStatus = cancelled ? 'cancelled' : (queuePaused ? 'failed' : nextStatus);
      const stopMessage = control.rowCount === 1 && control.rows[0].stop_reason === 'manual'
        ? 'Batch stopped by administrator.'
        : RATE_LIMIT_BATCH_STOP_MESSAGE;
      const finalMessage = cancelled
        ? 'Cancellation requested by administrator.'
        : (queuePaused && nextStatus === 'pending' ? stopMessage : message);
      await client.query(
        `UPDATE resource_assessment_jobs
         SET status = $1::varchar,
             next_attempt_at = CURRENT_TIMESTAMP + ($2 * INTERVAL '1 second'),
             completed_at = CASE WHEN $1::varchar IN ('failed', 'cancelled') THEN CURRENT_TIMESTAMP ELSE NULL END,
             last_error = $3,
             locked_by = NULL,
             lock_expires_at = NULL
         WHERE id = $4`,
        [
          finalStatus,
          finalStatus === 'pending' ? retryDelaySeconds : 0,
          finalMessage,
          job.id
        ]
      );
      await client.query('COMMIT');
      return finalStatus;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async failStopRateLimit(job, workerId) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO assessment_queue_control (id, paused, stop_reason, updated_at)
         VALUES (1, TRUE, 'rate_limit', CURRENT_TIMESTAMP)
         ON CONFLICT (id) DO UPDATE SET paused = TRUE, stop_reason = 'rate_limit', updated_at = CURRENT_TIMESTAMP`
      );
      const current = await client.query(
        `SELECT cancellation_requested
         FROM resource_assessment_jobs
         WHERE id = $1 AND status = 'processing' AND locked_by = $2
         FOR UPDATE`,
        [job.id, workerId]
      );
      let jobStatus = 'stale';
      if (current.rowCount === 1) {
        const cancelled = current.rows[0].cancellation_requested === true;
        jobStatus = cancelled ? 'cancelled' : 'failed';
        const jobMessage = cancelled
          ? 'Cancellation requested by administrator.'
          : RATE_LIMIT_STOP_MESSAGE;
        await client.query(
          `UPDATE resource_assessment_jobs
           SET status = $1::varchar,
               completed_at = CURRENT_TIMESTAMP,
               last_error = $2,
               locked_by = NULL,
               lock_expires_at = NULL
           WHERE id = $3`,
          [jobStatus, jobMessage, job.id]
        );
      }
      const pendingResult = await client.query(
        `UPDATE resource_assessment_jobs
         SET status = 'failed',
             completed_at = CURRENT_TIMESTAMP,
             last_error = $1,
             locked_by = NULL,
             lock_expires_at = NULL
         WHERE status = 'pending'
         RETURNING id`,
        [RATE_LIMIT_BATCH_STOP_MESSAGE]
      );
      await client.query('COMMIT');
      return {
        status: jobStatus,
        pendingFailed: pendingResult.rowCount || 0
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async retry(jobId) {
    const result = await query(
      `UPDATE resource_assessment_jobs
       SET status = 'pending', attempt_count = 0, next_attempt_at = CURRENT_TIMESTAMP,
           started_at = NULL, completed_at = NULL, last_error = NULL,
           locked_by = NULL, lock_expires_at = NULL
       WHERE id = $1 AND status = 'failed' AND cancellation_requested = FALSE
       RETURNING id`,
      [jobId]
    );
    return result.rowCount === 1;
  }

  static async cancel(jobIds) {
    const result = await query(
      `UPDATE resource_assessment_jobs
       SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
           cancellation_requested = TRUE,
           completed_at = CASE WHEN status = 'pending' THEN CURRENT_TIMESTAMP ELSE completed_at END,
           last_error = CASE WHEN status = 'pending'
             THEN 'Cancelled by administrator.'
             ELSE 'Cancellation requested by administrator.' END,
           locked_by = CASE WHEN status = 'pending' THEN NULL ELSE locked_by END,
           lock_expires_at = CASE WHEN status = 'pending' THEN NULL ELSE lock_expires_at END
       WHERE id = ANY($1::bigint[]) AND status IN ('pending', 'processing')
       RETURNING id`,
      [jobIds]
    );
    return result.rows;
  }

  static async cancelAll() {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO assessment_queue_control (id, paused, stop_reason, updated_at)
         VALUES (1, TRUE, 'manual', CURRENT_TIMESTAMP)
         ON CONFLICT (id) DO UPDATE SET paused = TRUE, stop_reason = 'manual', updated_at = CURRENT_TIMESTAMP`
      );
      const result = await client.query(
        `UPDATE resource_assessment_jobs
         SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
             cancellation_requested = TRUE,
             completed_at = CASE WHEN status = 'pending' THEN CURRENT_TIMESTAMP ELSE completed_at END,
             last_error = CASE WHEN status = 'pending'
               THEN 'Cancelled by administrator.'
               ELSE 'Cancellation requested by administrator.' END,
             locked_by = CASE WHEN status = 'pending' THEN NULL ELSE locked_by END,
             lock_expires_at = CASE WHEN status = 'pending' THEN NULL ELSE lock_expires_at END
         WHERE status IN ('pending', 'processing')
         RETURNING id, status`,
      );
      await client.query('COMMIT');
      return result.rows;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async isCancellationRequested(jobId) {
    const result = await query(
      `SELECT cancellation_requested
       FROM resource_assessment_jobs
       WHERE id = $1 AND status = 'processing'`,
      [jobId]
    );
    return result.rowCount === 1 && result.rows[0].cancellation_requested === true;
  }

  static async runIfQueueActive(jobId, workerId, request) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const control = await client.query(
        `SELECT paused
         FROM assessment_queue_control
         WHERE id = 1
         FOR UPDATE`
      );
      const job = await client.query(
        `SELECT id
         FROM resource_assessment_jobs
         WHERE id = $1
           AND status = 'processing'
           AND locked_by = $2
           AND cancellation_requested = FALSE
         FOR UPDATE`,
        [jobId, workerId]
      );
      if (control.rowCount !== 1 || control.rows[0].paused || job.rowCount !== 1) {
        await client.query('ROLLBACK');
        return { started: false };
      }

      // Start Gemini before releasing the control-row lock so Stop All
      // serializes with the exact point external work begins.
      const result = request();
      await client.query('COMMIT');
      return { started: true, result };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = AssessmentJobModel;
