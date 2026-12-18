ALTER TABLE events ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome IS NULL OR outcome IN ('YES', 'NO'));
ALTER TABLE events ADD COLUMN IF NOT EXISTS cancellation_retry_at timestamptz;
CREATE INDEX IF NOT EXISTS events_due_close ON events(closes_at) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS events_due_cancel ON events(closed_at) WHERE status = 'AWAITING_OUTCOME';
