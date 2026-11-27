-- Medium (plan 6.11b). Additive only.
-- artists.medium: what kind of act this is. One of music, comedy, theatre, spoken_word, other. Every existing artist is music.
-- Venue alerts and passing through are not filtered by medium.
ALTER TABLE artists ADD COLUMN medium TEXT NOT NULL DEFAULT 'music';
