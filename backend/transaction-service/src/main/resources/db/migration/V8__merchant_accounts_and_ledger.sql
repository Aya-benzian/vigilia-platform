-- Merchant settlement profiles and append-only balance ledger.
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS owner_user_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_merchants_owner_user_id
    ON merchants(owner_user_id) WHERE owner_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS merchant_accounts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id         UUID NOT NULL REFERENCES merchants(id),
    currency            CHAR(3) NOT NULL,
    available_balance   NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (available_balance >= 0),
    version             BIGINT NOT NULL DEFAULT 0,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_merchant_account_currency UNIQUE (merchant_id, currency)
);

CREATE TABLE IF NOT EXISTS merchant_ledger (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_account_id UUID NOT NULL REFERENCES merchant_accounts(id),
    transaction_id      UUID NOT NULL REFERENCES transactions(id),
    entry_type          VARCHAR(30) NOT NULL,
    amount              NUMERIC(18,2) NOT NULL CHECK (amount > 0),
    balance_after       NUMERIC(18,2) NOT NULL CHECK (balance_after >= 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_merchant_ledger_transaction_type
        UNIQUE (merchant_account_id, transaction_id, entry_type)
);

CREATE INDEX IF NOT EXISTS idx_merchant_ledger_account_created
    ON merchant_ledger(merchant_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_merchant_ledger_transaction
    ON merchant_ledger(transaction_id);

CREATE OR REPLACE FUNCTION transaction.merchant_ledger_immutable()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'merchant_ledger is append-only: UPDATE and DELETE are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_merchant_ledger_immutable ON merchant_ledger;
CREATE TRIGGER trg_merchant_ledger_immutable
    BEFORE UPDATE OR DELETE ON merchant_ledger
    FOR EACH ROW EXECUTE FUNCTION transaction.merchant_ledger_immutable();

-- Local presentation merchant. The owner user is seeded by auth V5.
INSERT INTO merchants (merchant_code, name, category, country, owner_user_id, status)
VALUES ('TECHSTORE_DEMO', 'TechStore', 'ELECTRONICS', 'US',
        'a0000000-0000-0000-0000-000000000004', 'ACTIVE')
ON CONFLICT (merchant_code) DO UPDATE
SET owner_user_id = COALESCE(merchants.owner_user_id, EXCLUDED.owner_user_id),
    updated_at = CURRENT_TIMESTAMP;

INSERT INTO merchant_accounts (merchant_id, currency)
SELECT id, 'USD' FROM merchants WHERE merchant_code = 'TECHSTORE_DEMO'
ON CONFLICT (merchant_id, currency) DO NOTHING;
