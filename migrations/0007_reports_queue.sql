-- Reports queue and email log (card 1.9). Additive only: nothing is dropped or deleted.
-- A resolved report remembers what was done, by whom, and the admin's note (plan 6.19).
-- resolution is one of hide_profile | hide_sender | suspend | dismiss. Reports resolved before this migration have all three empty.
ALTER TABLE reports ADD COLUMN resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE reports ADD COLUMN resolution TEXT;
ALTER TABLE reports ADD COLUMN resolution_note TEXT;
CREATE INDEX idx_reports_resolved ON reports(resolved_at, id);

-- The email log page lists the newest 100 and counts the last 24 hours.
CREATE INDEX idx_email_log_created ON email_log(created_at);

-- Reports resolved before this migration but after 0006 already have their action and admin in admin_log
-- (dismiss: target_type 'report', target_id = the report; hides: note "From report N: <reason>"). Copy them over
-- so the Resolved tab can say what was done and by whom. Fills empty columns only; nothing is overwritten or deleted.
UPDATE reports SET
  resolved_by = (SELECT l.admin_user_id FROM admin_log l
    WHERE (l.action = 'report_dismissed' AND l.target_type = 'report' AND l.target_id = reports.id)
       OR (l.action IN ('profile_hidden', 'sender_hidden') AND l.note LIKE 'From report ' || reports.id || ':%')
    ORDER BY l.id LIMIT 1),
  resolution = (SELECT CASE l.action WHEN 'report_dismissed' THEN 'dismiss' WHEN 'profile_hidden' THEN 'hide_profile' WHEN 'sender_hidden' THEN 'hide_sender' END FROM admin_log l
    WHERE (l.action = 'report_dismissed' AND l.target_type = 'report' AND l.target_id = reports.id)
       OR (l.action IN ('profile_hidden', 'sender_hidden') AND l.note LIKE 'From report ' || reports.id || ':%')
    ORDER BY l.id LIMIT 1),
  resolution_note = (SELECT l.note FROM admin_log l
    WHERE (l.action = 'report_dismissed' AND l.target_type = 'report' AND l.target_id = reports.id)
       OR (l.action IN ('profile_hidden', 'sender_hidden') AND l.note LIKE 'From report ' || reports.id || ':%')
    ORDER BY l.id LIMIT 1)
WHERE resolved_at IS NOT NULL AND resolution IS NULL;
