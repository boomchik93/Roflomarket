ALTER TABLE events ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome IS NULL OR outcome IN ('YES', 'NO'));
ALTER TABLE events ADD COLUMN IF NOT EXISTS cancellation_retry_at timestamptz;
CREATE INDEX IF NOT EXISTS events_due_close ON events(closes_at) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS events_due_cancel ON events(closed_at) WHERE status = 'AWAITING_OUTCOME';
CREATE TABLE IF NOT EXISTS event_notifications (
  event_id uuid PRIMARY KEY REFERENCES events(id),
  user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS event_notifications_by_user ON event_notifications(user_id, created_at, event_id);
