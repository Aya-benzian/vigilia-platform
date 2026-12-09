ALTER TABLE risk.risk_evaluations
    ADD COLUMN IF NOT EXISTS prediction_set JSONB,
    ADD COLUMN IF NOT EXISTS conformal_status VARCHAR(30),
    ADD COLUMN IF NOT EXISTS is_ambiguous BOOLEAN;
