ALTER TABLE review_cases
    ADD COLUMN IF NOT EXISTS sla_paused_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS sla_expired_notified_at TIMESTAMPTZ;
