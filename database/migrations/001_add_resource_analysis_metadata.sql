-- Stage 2: add approved resource-analysis metadata without replacing existing data.
-- Run this migration against an existing SSR database before using approved
-- analysis metadata in resource create/update requests.

ALTER TABLE resources
  ADD COLUMN IF NOT EXISTS topics TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS prerequisites TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS difficulty_reason TEXT,
  ADD COLUMN IF NOT EXISTS analysis_confidence NUMERIC(3,2),
  ADD COLUMN IF NOT EXISTS analysis_status VARCHAR(20) NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS analysis_timestamp TIMESTAMP;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'resources_analysis_status_check'
      AND conrelid = 'resources'::regclass
  ) THEN
    ALTER TABLE resources
      ADD CONSTRAINT resources_analysis_status_check
      CHECK (analysis_status IN ('none', 'approved'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'resources_analysis_confidence_check'
      AND conrelid = 'resources'::regclass
  ) THEN
    ALTER TABLE resources
      ADD CONSTRAINT resources_analysis_confidence_check
      CHECK (
        analysis_confidence IS NULL
        OR (analysis_confidence >= 0 AND analysis_confidence <= 1)
      );
  END IF;
END $$;
