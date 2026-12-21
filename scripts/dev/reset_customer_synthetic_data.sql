-- Explicitly destructive LOCAL DEVELOPMENT reset for synthetic transaction data.
-- This file is not mounted or run by Docker Compose. To execute, opt in with:
-- PGOPTIONS='-c vigilia.allow_destructive_reset=yes' psql ... -f this-file
-- Never run against a shared or production database.

DO $$
BEGIN
    IF current_setting('vigilia.allow_destructive_reset', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION 'Destructive reset blocked; explicitly set vigilia.allow_destructive_reset=yes';
    END IF;
END;
$$;

BEGIN;

DELETE FROM risk.review_decisions;
DELETE FROM risk.review_notes;
DELETE FROM risk.review_cases;
DELETE FROM risk.customer_activity;
DELETE FROM risk.risk_evaluations;

ALTER TABLE transaction.wallet_ledger DISABLE TRIGGER USER;
ALTER TABLE transaction.merchant_ledger DISABLE TRIGGER USER;
DELETE FROM transaction.merchant_ledger;
DELETE FROM transaction.wallet_ledger;
ALTER TABLE transaction.merchant_ledger ENABLE TRIGGER USER;
ALTER TABLE transaction.wallet_ledger ENABLE TRIGGER USER;

DELETE FROM transaction.payments;
DELETE FROM transaction.transfers;
DELETE FROM transaction.transactions;
DELETE FROM transaction.merchant_accounts
 WHERE merchant_id IN (SELECT id FROM transaction.merchants WHERE merchant_code <> 'TECHSTORE_DEMO');
DELETE FROM transaction.wallets;
DELETE FROM customer.beneficiaries;
DELETE FROM customer.customer_preferences;
DELETE FROM customer.customers
 WHERE user_id <> 'a0000000-0000-0000-0000-000000000003'::uuid;
DELETE FROM transaction.merchants WHERE merchant_code <> 'TECHSTORE_DEMO';
DELETE FROM auth.users
 WHERE role = 'CUSTOMER' AND email <> 'customer@vigilia.ma';

COMMIT;
