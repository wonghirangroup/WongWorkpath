-- หัวหน้ารับหัวข้อจากผู้บริหาร (รับงานแล้ว) - when the doer accepted a topic an executive handed them
-- A column instead of a new status so the site on main never sees an unknown status
ALTER TABLE project_task ADD COLUMN accepted_at DATETIME NULL;
