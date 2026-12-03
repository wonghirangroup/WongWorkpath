-- แจ้งเตือนผ่าน LINE (3 ธ.ค. 2569)
-- line_user_id = the person's LINE user id from LINE Login (same provider as the Messaging API), NULL = not linked
-- line_linked_at = when they linked it
-- line_muted_topics = JSON array of LINE topics they switched off, NULL = every topic on
-- Add-only with NULL defaults so the site on main keeps working
ALTER TABLE employee ADD COLUMN line_user_id VARCHAR(64) NULL;
ALTER TABLE employee ADD COLUMN line_linked_at DATETIME NULL;
ALTER TABLE employee ADD COLUMN line_muted_topics TEXT NULL;
CREATE UNIQUE INDEX uq_employee_line_user ON employee (line_user_id);
