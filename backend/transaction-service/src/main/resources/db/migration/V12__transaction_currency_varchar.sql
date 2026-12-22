-- Align the transactions table with the JPA String mapping.
ALTER TABLE transaction.transactions
    ALTER COLUMN currency TYPE VARCHAR(3)
    USING RTRIM(currency::text);
