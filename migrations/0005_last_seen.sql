-- Admin members list: when a signed-in member was last seen. Additive only; written at most once an hour per member.
ALTER TABLE users ADD COLUMN last_seen_at TEXT;
