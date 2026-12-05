-- Idempotent seed data for Pulse assessment
-- 1. Seeded caller: +910000000001 starting at ₹0
INSERT INTO users (id, phone, name)
VALUES ('00000000-0000-4000-8000-000000000001', '+910000000001', 'Demo Caller')
ON CONFLICT (phone) DO NOTHING;

INSERT INTO wallets (user_id, balance, currency)
SELECT id, 0, 'INR'
FROM users
WHERE phone = '+910000000001'
ON CONFLICT (user_id) DO NOTHING;

-- 2. Seeded listener: "Asha" at ₹1/min
INSERT INTO listeners (id, name, rate_per_minute, is_available)
VALUES ('11111111-1111-4111-8111-111111111111', 'Asha', 1, TRUE)
ON CONFLICT (name) DO NOTHING;
