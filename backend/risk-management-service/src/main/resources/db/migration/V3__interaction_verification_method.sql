ALTER TABLE review_customer_interactions
    ADD COLUMN verification_method VARCHAR(24) NOT NULL DEFAULT 'NOT_APPLICABLE';

UPDATE review_customer_interactions
SET verification_method = CASE WHEN otp_hash IS NULL THEN 'IN_APP_AUTH' ELSE 'EMAIL_OTP' END
WHERE interaction_type = 'CONFIRMATION';
