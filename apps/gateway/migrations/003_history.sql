CREATE INDEX IF NOT EXISTS account_entries_history ON account_entries(user_id, created_at DESC, id DESC);
