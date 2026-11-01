-- Round 1 review fixes: random image keys, decoy login tokens, report snapshots, one open hello per pair.

-- Images are addressed by a random 128-bit key, never by the sequential id.
ALTER TABLE images ADD COLUMN key TEXT;
UPDATE images SET key = lower(hex(randomblob(16))) WHERE key IS NULL;
CREATE UNIQUE INDEX idx_images_key ON images(key);

-- Demo mode answers every email the same way. A decoy token looks live but can never sign anyone in.
ALTER TABLE login_tokens ADD COLUMN decoy INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_login_tokens_exp ON login_tokens(expires_at);
CREATE INDEX idx_sessions_exp ON sessions(expires_at);

-- Reports keep what was reported even if the hello or profile later changes or goes away.
ALTER TABLE reports ADD COLUMN snapshot TEXT;
ALTER TABLE reports ADD COLUMN sender_type TEXT;
ALTER TABLE reports ADD COLUMN sender_id INTEGER;
CREATE INDEX idx_reports_open ON reports(resolved_at, created_at);

-- Hellos are never deleted (withdrawn is a status). Two races are closed in the database:
-- only one open hello per profile pair.
CREATE UNIQUE INDEX uq_hello_open ON hellos(from_type, from_id, to_type, to_id) WHERE status IN ('pending','accepted');
