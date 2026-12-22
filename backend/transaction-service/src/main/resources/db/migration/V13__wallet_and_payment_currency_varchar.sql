-- Align legacy transaction-owned currency columns with their JPA String mappings.
ALTER TABLE transaction.wallets
    ALTER COLUMN currency TYPE VARCHAR(3)
    USING RTRIM(currency::text);

ALTER TABLE transaction.payment_sessions
    ALTER COLUMN currency TYPE VARCHAR(3)
    USING RTRIM(currency::text);
