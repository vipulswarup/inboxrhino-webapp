CREATE TABLE admin_users (
  email TEXT PRIMARY KEY,
  firebase_uid TEXT,
  display_name TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  totp_secret TEXT,
  recovery_codes_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
ALTER TABLE users ADD COLUMN admin_email_override TEXT;
ALTER TABLE users ADD COLUMN admin_display_name_override TEXT;
ALTER TABLE users ADD COLUMN admin_email_verified_override INTEGER;
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_sessions_expiry ON admin_sessions(expires_at);
CREATE TABLE admin_events (
  id TEXT PRIMARY KEY,
  actor_email TEXT,
  account_id TEXT,
  api_key_id TEXT,
  category TEXT NOT NULL,
  event_name TEXT NOT NULL,
  route TEXT,
  method TEXT,
  status_code INTEGER,
  duration_ms INTEGER,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_events_created ON admin_events(created_at);
CREATE INDEX idx_admin_events_account ON admin_events(account_id, created_at);
CREATE INDEX idx_admin_events_name ON admin_events(event_name, created_at);
CREATE TABLE admin_audit (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  request_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  details_json TEXT
);
CREATE INDEX idx_admin_audit_created ON admin_audit(created_at);
CREATE TABLE admin_alert_state (
  alert_key TEXT PRIMARY KEY,
  active INTEGER NOT NULL DEFAULT 1,
  account_id TEXT,
  details_json TEXT,
  last_notified_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE admin_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE account_overrides (
  organisation_id TEXT PRIMARY KEY,
  plan TEXT,
  inbox_limit INTEGER,
  email_limit INTEGER,
  quota_expires_at INTEGER,
  plan_effective_at INTEGER,
  disabled INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE TABLE daily_message_counts (
  organisation_id TEXT NOT NULL,
  day TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  most_recent_received_at INTEGER,
  PRIMARY KEY (organisation_id, day)
);
CREATE INDEX idx_daily_message_counts_day ON daily_message_counts(day);
CREATE TABLE daily_api_counts (
  account_id TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  method TEXT NOT NULL,
  api_key_id TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  total_duration_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day, route, method, api_key_id, status_code)
);
CREATE INDEX idx_daily_api_day ON daily_api_counts(day);
CREATE INDEX idx_daily_api_account ON daily_api_counts(account_id, day);
CREATE TABLE daily_console_counts (
  account_id TEXT NOT NULL,
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day, route, event_name)
);
CREATE INDEX idx_daily_console_day ON daily_console_counts(day);
CREATE INDEX idx_daily_console_account ON daily_console_counts(account_id, day);
