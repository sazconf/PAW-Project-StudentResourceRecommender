-- Smart Student Resource Recommender (SSR)
-- Database Schema for PostgreSQL

-- Create database (if running manually in psql):
-- CREATE DATABASE student_resource_recommender;

DROP TABLE IF EXISTS resources;

CREATE TABLE resources (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  subject VARCHAR(100) NOT NULL,
  keyword VARCHAR(255) NOT NULL,
  difficulty VARCHAR(30) NOT NULL,
  resource_type VARCHAR(50) NOT NULL,
  description TEXT,
  url TEXT NOT NULL,
  topics TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  prerequisites TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  difficulty_reason TEXT,
  analysis_confidence NUMERIC(3,2),
  analysis_status VARCHAR(20) NOT NULL DEFAULT 'none',
  analysis_timestamp TIMESTAMP,
  assessment_version INTEGER NOT NULL DEFAULT 0,
  analysis_description TEXT,
  analysis_subject VARCHAR(100),
  analysis_keyword VARCHAR(255),
  analysis_difficulty VARCHAR(30),
  analysis_resource_type VARCHAR(50),
  CONSTRAINT resources_analysis_status_check
    CHECK (analysis_status IN ('none', 'approved')),
  CONSTRAINT resources_analysis_confidence_check
    CHECK (analysis_confidence IS NULL OR (analysis_confidence >= 0 AND analysis_confidence <= 1)),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_resources_subject ON resources (subject);
CREATE INDEX IF NOT EXISTS idx_resources_difficulty ON resources (difficulty);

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
  stop_reason VARCHAR(30),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT assessment_queue_control_stop_reason_check
    CHECK (stop_reason IS NULL OR stop_reason IN ('manual', 'rate_limit'))
);

INSERT INTO assessment_queue_control (id, paused)
VALUES (1, FALSE)
ON CONFLICT (id) DO NOTHING;
