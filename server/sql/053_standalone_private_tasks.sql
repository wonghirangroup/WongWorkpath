-- วงจรชีวิตงาน ขั้นที่ 2 (docs/handoff/task-lifecycle-backend.md §4, 2569-11-30):
--  · งานเดี่ยว — a task may live outside any project (project_id NULL). No executive approval needed.
--  · ส่วนตัว — a standalone task only its creator and its doer can see (executives included: they can't).
-- Existing tasks keep their project and stay 'public'.

ALTER TABLE project_task MODIFY project_id VARCHAR(20) NULL;

ALTER TABLE project_task ADD COLUMN visibility VARCHAR(10) NOT NULL DEFAULT 'public';
