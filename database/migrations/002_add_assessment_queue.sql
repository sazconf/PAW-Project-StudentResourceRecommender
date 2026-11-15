-- Phase 6C: persistent administrator-controlled resource assessment queue.

ALTER TABLE resources
  ADD COLUMN IF NOT EXISTS assessment_version INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS analysis_description TEXT,
  ADD COLUMN IF NOT EXISTS analysis_subject VARCHAR(100),
  ADD COLUMN IF NOT EXISTS analysis_keyword VARCHAR(255),
  ADD COLUMN IF NOT EXISTS analysis_difficulty VARCHAR(30),
  ADD COLUMN IF NOT EXISTS analysis_resource_type VARCHAR(50);

CREATE TABLE IF NOT EXISTS resource_assessment_jobs (
  id BIGSERIAL PRIMARY KEY,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  assessment_type VARCHAR(30) NOT NULL DEFAULT 'resource_metadata',
  resource_version INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TIMESTAMP,
  completed_at TIMESTAMP,
  next_attempt_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT,
  locked_by VARCHAR(120),
  lock_expires_at TIMESTAMP,
  requested_by VARCHAR(120),
  cancellation_requested BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT resource_assessment_jobs_status_check
    CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled')),
  CONSTRAINT resource_assessment_jobs_attempts_check
    CHECK (attempt_count >= 0 AND max_attempts > 0 AND attempt_count <= max_attempts)
);

ALTER TABLE resource_assessment_jobs
  ADD COLUMN IF NOT EXISTS cancellation_requested BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_assessment_jobs_claim
  ON resource_assessment_jobs (status, next_attempt_at, created_at);

CREATE INDEX IF NOT EXISTS idx_assessment_jobs_resource
  ON resource_assessment_jobs (resource_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_assessment_jobs_active_resource
  ON resource_assessment_jobs (resource_id, assessment_type)
  WHERE status IN ('pending', 'processing');

CREATE TABLE IF NOT EXISTS assessment_queue_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO assessment_queue_control (id, paused)
VALUES (1, FALSE)
ON CONFLICT (id) DO NOTHING;
