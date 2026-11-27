-- Saved artists and spaces (plan 6.14). Additive only: nothing is dropped.
-- A member's private list. Nobody else can read it: no count, notice or email ever reaches the saved profile's owner.
-- target_id is an artists.id or venues.id depending on target_type. It has no foreign key (two tables), so the
-- save route only writes ids of profiles that exist and are publicly visible, and the /saved page joins back to them.
CREATE TABLE saves (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('artist', 'venue')),
  target_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_type, target_id)
);
-- Listing one member's saves of one kind, newest first.
CREATE INDEX idx_saves_user_recent ON saves(user_id, target_type, created_at);
