UPDATE risk.review_customer_interactions
SET verification_method = 'IN_APP_AUTH',
    otp_hash = NULL,
    expires_at = NULL,
    failed_attempts = 0
WHERE interaction_type = 'CONFIRMATION'
  AND status = 'AWAITING_CUSTOMER';
