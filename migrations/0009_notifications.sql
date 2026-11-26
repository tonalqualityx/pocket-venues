-- Email notices and the notification settings screen (plan 6.6, 6.5, section 8). Additive only: nothing is dropped.
-- One switch per email a member can get, all on to start. The digest is also governed per venue (alerts on, paused).
ALTER TABLE users ADD COLUMN email_hellos INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN email_accepts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN email_digest INTEGER NOT NULL DEFAULT 1;
-- When the member closed the "Get told when artists pass near you" card on the alerts page (plan 6.5). NULL = still shown.
ALTER TABLE users ADD COLUMN alerts_card_dismissed_at TEXT;
-- The daily cap on hello and accept emails counts a member's recent rows by address.
CREATE INDEX idx_email_log_to ON email_log(to_email, created_at);
