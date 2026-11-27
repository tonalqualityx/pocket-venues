-- Stepped onboarding (plan 6.10). Additive only.
-- users.onboarded_at: set when a member publishes their first profile from the onboarding steps. Until then, signing in
-- returns them to /welcome, which resumes where they left off.
-- Members who already confirmed 18+ went through the old one-form start, so they count as onboarded.
-- Draft profiles use the existing status column with a new value, 'draft': every public query already lists only
-- status = 'active', so a draft is seen by its owner alone until the safety step publishes it.
ALTER TABLE users ADD COLUMN onboarded_at TEXT;
UPDATE users SET onboarded_at = adult_confirmed_at WHERE adult_confirmed_at IS NOT NULL AND onboarded_at IS NULL;
