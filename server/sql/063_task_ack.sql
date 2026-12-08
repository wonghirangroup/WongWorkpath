-- หัวหน้าฝ่ายรับทราบงานที่พนักงานสร้าง (8 ธ.ค. 2569)
-- ack_status = NULL (no acknowledgement needed) / wait / ok / no
-- ack_head_id = the head (or deputy when no head) asked to acknowledge
-- ack_reason = why the head did not approve (required for no)
-- ack_by / ack_at = who answered and when
-- Add-only with NULL defaults so the site on main keeps working
ALTER TABLE project_task ADD COLUMN ack_status VARCHAR(8) NULL;
ALTER TABLE project_task ADD COLUMN ack_head_id VARCHAR(64) NULL;
ALTER TABLE project_task ADD COLUMN ack_reason TEXT NULL;
ALTER TABLE project_task ADD COLUMN ack_by VARCHAR(64) NULL;
ALTER TABLE project_task ADD COLUMN ack_at DATETIME NULL;
