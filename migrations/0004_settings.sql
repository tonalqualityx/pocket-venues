-- Admin settings: a small key/value table, plus an append-only record of every change (who and when).
-- Additive only. With no row for a key, the setting's default applies (for invite_only, the INVITE_ONLY Worker variable).
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE settings_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_settings_log_key ON settings_log(key, id);
