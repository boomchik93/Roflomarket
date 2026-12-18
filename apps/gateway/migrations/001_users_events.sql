CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  login text NOT NULL,
  login_key text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  balance bigint NOT NULL CHECK (balance >= 0)
);
CREATE TABLE IF NOT EXISTS account_entries (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES accounts(user_id),
  kind text NOT NULL,
  amount bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS account_initial_once ON account_entries(user_id) WHERE kind = 'initial';
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id uuid PRIMARY KEY,
  creator_id uuid NOT NULL REFERENCES users(id),
  question text NOT NULL,
  resolution_criteria text NOT NULL,
  closes_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OPEN'
);
CREATE TABLE IF NOT EXISTS event_banks (
  event_id uuid PRIMARY KEY REFERENCES events(id),
  balance bigint NOT NULL CHECK (balance >= 0)
);
CREATE TABLE IF NOT EXISTS event_entries (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events(id),
  kind text NOT NULL,
  amount bigint NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS event_initial_reserve_once ON event_entries(event_id) WHERE kind = 'initial_reserve';
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id uuid NOT NULL REFERENCES users(id),
  operation text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  PRIMARY KEY (user_id, operation, key)
);
