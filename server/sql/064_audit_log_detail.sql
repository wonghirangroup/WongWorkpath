-- บันทึกกิจกรรมทุกหน้า (req 2569-12-03 ข้อ 4, 8 ธ.ค. 2569)
-- actor_id = who did it (the old rows only kept a display name)
-- area = which page (task, project, meeting, document, employee, org, ...)
-- entity_id / entity_name = the thing that changed
-- changes = JSON list of field, before, after (secrets never stored)
-- Add-only with NULL defaults so old rows and old code keep working
ALTER TABLE audit_log ADD COLUMN actor_id VARCHAR(64) NULL;
ALTER TABLE audit_log ADD COLUMN area VARCHAR(32) NULL;
ALTER TABLE audit_log ADD COLUMN entity_id VARCHAR(64) NULL;
ALTER TABLE audit_log ADD COLUMN entity_name VARCHAR(255) NULL;
ALTER TABLE audit_log ADD COLUMN changes MEDIUMTEXT NULL;
CREATE INDEX idx_audit_log_timestamp ON audit_log (timestamp);
