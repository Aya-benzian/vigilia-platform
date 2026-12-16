ALTER TABLE risk.risk_evaluations
    ADD COLUMN IF NOT EXISTS explanation_model_name VARCHAR(100),
    ADD COLUMN IF NOT EXISTS explanation_model_version VARCHAR(50),
    ADD COLUMN IF NOT EXISTS explanation_feature_spec_version VARCHAR(50);
