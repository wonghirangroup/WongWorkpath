-- หัวหน้าฝ่าย + ผู้แทน + วันลา (docs/handoff/task-lifecycle-backend.md §2 "056" / §8, 2569-11-30).
-- Set by admin/superadmin in จัดการพนักงาน → หัวหน้าฝ่าย. Replaces the web guessing the head from a
-- position containing "หัวหน้า". Work for a ฝ่าย goes to the head, or the deputy while the head is on leave.

ALTER TABLE org_division ADD COLUMN head_employee_id VARCHAR(64) NULL;

ALTER TABLE org_division ADD COLUMN deputy_employee_id VARCHAR(64) NULL;

-- On leave through this date (inclusive). NULL = not on leave.
ALTER TABLE employee ADD COLUMN on_leave_until DATE NULL;
