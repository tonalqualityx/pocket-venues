-- Round 2: invite-only signup with member invites, and photos in R2.

-- An invite is a random 128-bit code. Only its sha256 is stored, so a database leak does not leak working invites.
CREATE TABLE invites (
  id INTEGER PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  inviter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_email TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX idx_invites_inviter ON invites(inviter_user_id, created_at);

-- Who invited whom (NULL for founders and seed accounts), and whether a member may hand out invites.
ALTER TABLE users ADD COLUMN invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN can_invite INTEGER NOT NULL DEFAULT 1;

-- The invite a sign-in link was asked with. It is spent only when the link creates a new account.
ALTER TABLE login_tokens ADD COLUMN invite_id INTEGER;

-- Photos can live in R2. 'd1' rows keep their bytes in images.data; 'r2' rows keep an empty value there.
ALTER TABLE images ADD COLUMN storage TEXT NOT NULL DEFAULT 'd1';
