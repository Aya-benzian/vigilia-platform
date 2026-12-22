-- Materialize the existing Backend fallback policy for each transaction type.
-- These are business thresholds, not the statistical thresholds selected by Training.
-- Existing active policies are left untouched; inactive versions remain in history.
INSERT INTO risk.decision_policies (
    transaction_type,
    version,
    reject_threshold,
    approve_threshold,
    uncertainty_threshold,
    ml_timeout_ms,
    max_amount_hard_limit,
    velocity_hard_cap_1h,
    is_active
)
SELECT
    tx.transaction_type,
    COALESCE((
        SELECT MAX(p.version) + 1
          FROM risk.decision_policies p
         WHERE p.transaction_type = tx.transaction_type
    ), 1),
    0.70,
    0.30,
    0.50,
    1500,
    5000.00,
    15,
    TRUE
FROM (VALUES ('PURCHASE'), ('TRANSFER')) AS tx(transaction_type)
WHERE NOT EXISTS (
    SELECT 1
      FROM risk.decision_policies active
     WHERE active.transaction_type = tx.transaction_type
       AND active.is_active = TRUE
);
