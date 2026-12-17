-- Match the JPA String mapping (@Column(length = 3)), which expects VARCHAR(3).
-- V8 introduced CHAR(3), causing transaction-service schema validation to fail
-- on PostgreSQL (bpchar vs varchar) after the hosted-checkout migration.
ALTER TABLE transaction.merchant_accounts
    ALTER COLUMN currency TYPE VARCHAR(3)
    USING RTRIM(currency::text);
