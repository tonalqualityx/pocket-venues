-- Hellos inbox (plan 6.3, section 8). Additive only: nothing is dropped.
-- seen_at: when the recipient opened the hello's page. sender_seen_at: when the sender opened its answer.
ALTER TABLE hellos ADD COLUMN seen_at TEXT;
ALTER TABLE hellos ADD COLUMN sender_seen_at TEXT;
CREATE INDEX idx_hellos_seen ON hellos(to_user_id, seen_at);
-- Hellos answered before this migration were already read in the old list: they get no dot.
UPDATE hellos SET seen_at = COALESCE(responded_at, created_at), sender_seen_at = COALESCE(responded_at, created_at) WHERE status != 'pending';
