-- Phase 6C incremental migration: persist explicit queue stop reason
-- ('manual' or 'rate_limit') on assessment_queue_control.
--
-- This migration is additive and preserves all existing queue and job records.

BEGIN;

ALTER TABLE assessment_queue_control
  ADD COLUMN IF NOT EXISTS stop_reason VARCHAR(30);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'assessment_queue_control_stop_reason_check'
      AND conrelid = 'assessment_queue_control'::regclass
  ) THEN
    ALTER TABLE assessment_queue_control
      ADD CONSTRAINT assessment_queue_control_stop_reason_check
      CHECK (stop_reason IS NULL OR stop_reason IN ('manual', 'rate_limit'));
  END IF;
END $$;

COMMIT;
