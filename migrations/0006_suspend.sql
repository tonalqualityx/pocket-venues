-- Suspend and restore a member (card 1.7), and the admin action log. Additive only: nothing is dropped or deleted.
-- A suspended member has suspended_at set. Their profiles and tours are hidden with admin_hidden = 2 ("hidden while the owner is
-- suspended"), which every public query already treats as hidden; restoring clears only the 2s, so a moderator's own hide (1) stays.
ALTER TABLE users ADD COLUMN suspended_at TEXT;
ALTER TABLE users ADD COLUMN suspended_reason TEXT;
ALTER TABLE users ADD COLUMN suspended_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX idx_users_suspended ON users(suspended_at);

-- Every admin action: who, what, on which record, the note, when. Append only; read on /admin/log.
CREATE TABLE admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_admin_log_target ON admin_log(target_type, target_id);
