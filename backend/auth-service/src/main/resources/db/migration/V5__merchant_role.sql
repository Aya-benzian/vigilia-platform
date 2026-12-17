-- Merchant accounts are provisioned by staff. Public registration remains CUSTOMER-only.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
    ADD CONSTRAINT users_role_check CHECK (role IN ('CUSTOMER', 'ANALYST', 'ADMIN', 'MERCHANT'));

-- Local presentation account. As with the other seeded demo users, its password is
-- Vigilia2026!; never use this credential outside a local/demo environment.
INSERT INTO users (id, email, full_name, password_hash, role, is_active, created_at, updated_at)
VALUES (
    'a0000000-0000-0000-0000-000000000004',
    'merchant@vigilia.ma',
    'TechStore Merchant',
    '$2b$12$5OiHqlbnGqapcz6/GJI6pOjrLNXKAAXaPxpwFWE8Cp/ZhYuIhu.s.',
    'MERCHANT',
    true,
    NOW(),
    NOW()
)
ON CONFLICT (email) DO NOTHING;
