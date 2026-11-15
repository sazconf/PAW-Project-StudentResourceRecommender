-- Phase 6C incremental migration: add cancellation support to an existing
-- database where migration 002 was already applied.
--
-- This migration is additive. It preserves all assessment jobs, statuses,
-- attempts, metadata, and queue history.

BEGIN;

ALTER TABLE resource_assessment_jobs
  ADD COLUMN IF NOT EXISTS cancellation_requested BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS assessment_queue_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO assessment_queue_control (id, paused)
VALUES (1, FALSE)
ON CONFLICT (id) DO NOTHING;

COMMIT;
