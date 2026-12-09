ALTER TABLE review_cases
    ADD COLUMN IF NOT EXISTS sla_expiry_alert_suppressed_at TIMESTAMPTZ;

-- Preserve elapsed customer-wait time for cases that were already waiting when SLA pausing shipped.
UPDATE review_cases rc
SET sla_paused_at = COALESCE(
    (
        SELECT MAX(i.created_at)
        FROM review_customer_interactions i
        WHERE i.case_id = rc.id
          AND i.interaction_type = 'CONFIRMATION'
          AND i.status = 'AWAITING_CUSTOMER'
    ),
    NOW()
)
WHERE rc.status = 'WAITING_FOR_CUSTOMER'
  AND rc.sla_paused_at IS NULL;

-- Backfill only when there is exactly one active analyst in the auth schema.
WITH active_analysts AS (
    SELECT id
    FROM auth.users
    WHERE role = 'ANALYST' AND is_active = TRUE
), sole_analyst AS (
    SELECT id
    FROM active_analysts
    WHERE (SELECT COUNT(*) FROM active_analysts) = 1
)
UPDATE review_cases rc
SET assigned_analyst_id = analyst.id,
    status = CASE WHEN rc.status = 'OPEN' THEN 'CLAIMED' ELSE rc.status END,
    claimed_at = COALESCE(rc.claimed_at, NOW()),
    sla_expiry_alert_suppressed_at = CASE
        WHEN rc.status IN ('OPEN', 'CLAIMED') AND rc.sla_due_at <= NOW() THEN NOW()
        ELSE rc.sla_expiry_alert_suppressed_at
    END
FROM sole_analyst analyst
WHERE rc.status IN ('OPEN', 'CLAIMED', 'WAITING_FOR_CUSTOMER')
  AND rc.assigned_analyst_id IS NULL;
