CREATE TABLE IF NOT EXISTS positions (
  event_id uuid NOT NULL REFERENCES event_banks(event_id),
  user_id uuid NOT NULL REFERENCES accounts(user_id),
  outcome text NOT NULL CHECK (outcome IN ('YES', 'NO')),
  shares bigint NOT NULL CHECK (shares >= 0),
  PRIMARY KEY (event_id, user_id, outcome)
);
CREATE INDEX IF NOT EXISTS positions_by_user ON positions(user_id, event_id) WHERE shares > 0;

-- The two ledger entries and their trade share a UUID.
CREATE TABLE IF NOT EXISTS trades (
  id uuid PRIMARY KEY REFERENCES account_entries(id) REFERENCES event_entries(id),
  event_id uuid NOT NULL REFERENCES event_banks(event_id),
  user_id uuid NOT NULL REFERENCES accounts(user_id),
  side text NOT NULL CHECK (side IN ('BUY', 'SELL')),
  outcome text NOT NULL CHECK (outcome IN ('YES', 'NO')),
  amount bigint NOT NULL CHECK (amount > 0),
  shares bigint NOT NULL CHECK (shares > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS trades_by_event ON trades(event_id, user_id);
CREATE INDEX IF NOT EXISTS trades_by_user ON trades(user_id, created_at, id);
