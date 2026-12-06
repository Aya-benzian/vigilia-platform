ALTER TABLE review_cases ALTER COLUMN status TYPE VARCHAR(32);

CREATE TABLE review_customer_interactions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id             UUID REFERENCES review_cases(id),
    transaction_id      UUID NOT NULL,
    customer_id         UUID NOT NULL,
    analyst_id          UUID,
    interaction_type    VARCHAR(40) NOT NULL,
    status              VARCHAR(32) NOT NULL,
    analyst_message     TEXT,
    customer_message    TEXT,
    customer_response   VARCHAR(32),
    resolution_message  TEXT,
    otp_hash            VARCHAR(64),
    expires_at          TIMESTAMPTZ,
    failed_attempts     INTEGER NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    responded_at        TIMESTAMPTZ,
    resolved_at         TIMESTAMPTZ
);

CREATE INDEX idx_review_interactions_customer_pending
    ON review_customer_interactions(customer_id, interaction_type, status, created_at DESC);
CREATE INDEX idx_review_interactions_analyst_queue
    ON review_customer_interactions(interaction_type, status, created_at DESC);
