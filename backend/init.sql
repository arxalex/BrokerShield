CREATE TABLE IF NOT EXISTS family_members (
  id VARCHAR(64) PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  relationship VARCHAR(64) NOT NULL DEFAULT 'Family',
  privacy_email VARCHAR(255) NOT NULL UNIQUE,
  jurisdiction VARCHAR(16) NOT NULL DEFAULT 'US-CA',
  city VARCHAR(120) NOT NULL DEFAULT '',
  region VARCHAR(120) NOT NULL DEFAULT '',
  aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS data_brokers (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(180) NOT NULL,
  privacy_email VARCHAR(255) NOT NULL,
  opt_out_url TEXT NOT NULL,
  category VARCHAR(64) NOT NULL,
  registries JSONB NOT NULL DEFAULT '[]'::jsonb,
  supports_email_opt_out BOOLEAN NOT NULL DEFAULT TRUE,
  typical_difficulty VARCHAR(16) NOT NULL DEFAULT 'Medium',
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS removal_requests (
  id VARCHAR(64) PRIMARY KEY,
  reference_id VARCHAR(32) NOT NULL UNIQUE,
  member_id VARCHAR(64) NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  broker_id VARCHAR(64) NOT NULL REFERENCES data_brokers(id) ON DELETE CASCADE,
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  sent_at TIMESTAMPTZ NULL,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deadline_at TIMESTAMPTZ NULL,
  follow_up_count INTEGER NOT NULL DEFAULT 0,
  broker_ticket_id VARCHAR(64) NULL,
  last_excuse_type VARCHAR(64) NULL,
  UNIQUE (member_id, broker_id)
);

CREATE TABLE IF NOT EXISTS correspondence_logs (
  id VARCHAR(64) PRIMARY KEY,
  request_id VARCHAR(64) NOT NULL REFERENCES removal_requests(id) ON DELETE CASCADE,
  direction VARCHAR(16) NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  excuse_type VARCHAR(64) NULL
);

CREATE TABLE IF NOT EXISTS email_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode VARCHAR(32) NOT NULL DEFAULT 'provider',
  provider_key VARCHAR(32) NOT NULL DEFAULT 'gmail',
  smtp_host VARCHAR(255) NOT NULL DEFAULT 'smtp.gmail.com',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_security VARCHAR(16) NOT NULL DEFAULT 'STARTTLS',
  smtp_username VARCHAR(255) NOT NULL DEFAULT '',
  smtp_password_encrypted TEXT NULL,
  imap_host VARCHAR(255) NOT NULL DEFAULT 'imap.gmail.com',
  imap_port INTEGER NOT NULL DEFAULT 993,
  imap_security VARCHAR(16) NOT NULL DEFAULT 'SSL_TLS',
  imap_folder VARCHAR(120) NOT NULL DEFAULT 'INBOX',
  imap_poll_minutes INTEGER NOT NULL DEFAULT 15,
  imap_use_body_peek BOOLEAN NOT NULL DEFAULT TRUE,
  batch_delay_seconds INTEGER NOT NULL DEFAULT 20,
  daily_send_limit INTEGER NOT NULL DEFAULT 35,
  container_domain VARCHAR(255) NOT NULL DEFAULT 'privacy.home.arpa',
  container_hostname VARCHAR(255) NOT NULL DEFAULT 'mail.privacy.home.arpa',
  container_dkim_selector VARCHAR(32) NOT NULL DEFAULT 'bs2026',
  container_enable_spf_dkim BOOLEAN NOT NULL DEFAULT TRUE,
  container_enable_imap BOOLEAN NOT NULL DEFAULT TRUE,
  last_verified_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_removal_requests_member ON removal_requests(member_id);
CREATE INDEX IF NOT EXISTS idx_removal_requests_status ON removal_requests(status);
CREATE INDEX IF NOT EXISTS idx_correspondence_request ON correspondence_logs(request_id);
