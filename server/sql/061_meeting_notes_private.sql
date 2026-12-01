-- บันทึกการประชุม + ประชุมส่วนตัว (ข้อ 6)
-- visibility = public or private, private only for a meeting not tied to a project and seen by its creator and attendees alone
-- notes / notes_links (JSON of label and url) / notes_file_ids (JSON of Drive document ids) = the meeting notes
-- Add-only with defaults so the site on main keeps working
ALTER TABLE meeting ADD COLUMN visibility VARCHAR(10) NOT NULL DEFAULT 'public';
ALTER TABLE meeting ADD COLUMN notes TEXT NULL;
ALTER TABLE meeting ADD COLUMN notes_links TEXT NULL;
ALTER TABLE meeting ADD COLUMN notes_file_ids TEXT NULL;
ALTER TABLE meeting ADD COLUMN notes_updated_by VARCHAR(64) NULL;
ALTER TABLE meeting ADD COLUMN notes_updated_at DATETIME NULL;
ALTER TABLE meeting ADD COLUMN notes_sent_at DATETIME NULL;
