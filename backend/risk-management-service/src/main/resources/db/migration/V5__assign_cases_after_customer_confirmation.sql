WITH latest_answer AS (
    SELECT DISTINCT ON (case_id)
           case_id,
           analyst_id,
           responded_at
    FROM risk.review_customer_interactions
    WHERE interaction_type = 'CONFIRMATION'
      AND status = 'ANSWERED'
      AND case_id IS NOT NULL
    ORDER BY case_id, responded_at DESC NULLS LAST, created_at DESC
)
UPDATE risk.review_cases c
SET assigned_analyst_id = COALESCE(c.assigned_analyst_id, a.analyst_id),
    status = CASE
        WHEN COALESCE(c.assigned_analyst_id, a.analyst_id) IS NULL THEN 'OPEN'
        ELSE 'CLAIMED'
    END,
    claimed_at = CASE
        WHEN COALESCE(c.assigned_analyst_id, a.analyst_id) IS NULL THEN NULL
        ELSE COALESCE(c.claimed_at, a.responded_at)
    END
FROM latest_answer a
WHERE c.id = a.case_id
  AND c.status IN ('WAITING_FOR_CUSTOMER', 'CLAIMED')
  AND (c.status = 'WAITING_FOR_CUSTOMER' OR c.assigned_analyst_id IS NULL);
