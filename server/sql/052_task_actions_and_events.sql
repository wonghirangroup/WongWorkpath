-- วงจรชีวิตงาน ขั้นที่ 1 (docs/handoff/task-lifecycle-backend.md §2–§3, 2569-11-30).
-- The step a task is on now changes only through POST /api/project-tasks/:id/actions, and every step is
-- written to task_event (ประวัติงาน). Every new column has a default, so the live site on `main` (which
-- still changes status through PUT) keeps working unchanged after this runs.

-- งานสำคัญ 🚩: after the reviewer passes it, an executive approves it (two-step review).
ALTER TABLE project_task ADD COLUMN is_important TINYINT(1) NOT NULL DEFAULT 0;

-- Which review step a task in 'review' is waiting on: 1 = the reviewer, 2 = the executive. 0 = not in review.
ALTER TABLE project_task ADD COLUMN review_stage TINYINT NOT NULL DEFAULT 0;

-- The executive who assigned it (มอบหมายงาน). Only they approve its executive step (decided 2569-11-30, แบบ ข).
ALTER TABLE project_task ADD COLUMN from_executive_id VARCHAR(64) NULL;

-- ประวัติงาน: one row per action (started, submitted, passed, sent back, approved, reopened, flagged …).
CREATE TABLE task_event (
  id VARCHAR(30) PRIMARY KEY,
  task_id VARCHAR(30) NOT NULL,
  actor_id VARCHAR(64) NULL,
  kind VARCHAR(30) NOT NULL,
  note TEXT NULL,
  data TEXT NULL,
  created_at DATETIME NOT NULL,
  FOREIGN KEY (task_id) REFERENCES project_task(id) ON DELETE CASCADE,
  INDEX idx_task_event_task (task_id, created_at)
);
