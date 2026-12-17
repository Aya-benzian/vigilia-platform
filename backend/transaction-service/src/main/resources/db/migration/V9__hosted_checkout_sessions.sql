CREATE TABLE transaction.checkout_sessions (
    id UUID PRIMARY KEY,
    merchant_id UUID NOT NULL REFERENCES transaction.merchants(id),
    external_order_id VARCHAR(120) NOT NULL,
    description VARCHAR(200) NOT NULL,
    amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
    currency VARCHAR(3) NOT NULL,
    return_url VARCHAR(2048) NOT NULL,
    status VARCHAR(32) NOT NULL,
    transaction_id UUID NULL REFERENCES transaction.transactions(id),
    customer_id UUID NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_checkout_merchant_order UNIQUE (merchant_id, external_order_id)
);

CREATE INDEX idx_checkout_sessions_transaction ON transaction.checkout_sessions(transaction_id);
CREATE INDEX idx_checkout_sessions_expiry ON transaction.checkout_sessions(status, expires_at);
