-- Pulse Backend Initial Schema for Neon PostgreSQL

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_codes_phone_created
  ON otp_codes (phone, created_at DESC);

CREATE TABLE IF NOT EXISTS listeners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  rate_per_minute INTEGER NOT NULL CHECK (rate_per_minute > 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallets (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listener_id UUID NOT NULL REFERENCES listeners(id),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ENDED')),
  rate_per_minute INTEGER NOT NULL CHECK (rate_per_minute > 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  end_reason TEXT CHECK (end_reason IN ('CALLER_ENDED', 'INSUFFICIENT_BALANCE') OR end_reason IS NULL),
  billed_minutes INTEGER NOT NULL DEFAULT 0 CHECK (billed_minutes >= 0),
  total_charged INTEGER NOT NULL DEFAULT 0 CHECK (total_charged >= 0),
  idempotency_key TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_calls_one_active_per_caller
  ON calls (caller_id)
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS idx_calls_caller_idempotency
  ON calls (caller_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('TOPUP', 'CALL_CHARGE')),
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  call_id UUID REFERENCES calls(id) ON DELETE SET NULL,
  minute_index INTEGER,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_call_minute_unique
  ON wallet_transactions (call_id, minute_index)
  WHERE call_id IS NOT NULL AND minute_index IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_topup_idempotency
  ON wallet_transactions (user_id, idempotency_key)
  WHERE type = 'TOPUP' AND idempotency_key IS NOT NULL;
