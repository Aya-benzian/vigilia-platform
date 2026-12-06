ALTER TABLE risk.review_decisions
    DROP CONSTRAINT IF EXISTS review_decisions_case_id_key;

CREATE INDEX IF NOT EXISTS idx_review_decisions_case_created
    ON risk.review_decisions(case_id, created_at DESC);
