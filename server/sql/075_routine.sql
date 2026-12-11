-- งานประจำ (ผู้ใช้ 11 ธ.ค. 2569): a งานเดี่ยว that repeats. One row = the setup, the server makes one normal task per
-- round (per doer). The rule picks each round's due day (moved off weekends and holidays), the task is handed out
-- at 08:00 of the due day or due_offset_days before it. Additive only: the web on main ignores both the new table and the new project_task columns.
CREATE TABLE IF NOT EXISTS routine (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  assignee_ids TEXT NOT NULL,
  reviewer_ids TEXT NULL,
  priority INT NULL,
  template_id VARCHAR(40) NULL,
  visibility VARCHAR(10) NOT NULL DEFAULT 'public',
  rule TEXT NOT NULL,
  due_offset_days INT NOT NULL DEFAULT 0,
  due_time VARCHAR(5) NULL,
  start_date DATE NOT NULL,
  end_date DATE NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_round DATE NULL,
  created_by VARCHAR(40) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  KEY idx_routine_active (active),
  KEY idx_routine_created_by (created_by)
);

-- Which setup + round a task came from (the round = its planned date, before any move past a holiday).
ALTER TABLE project_task ADD COLUMN routine_id VARCHAR(40) NULL;
ALTER TABLE project_task ADD COLUMN routine_round DATE NULL;
ALTER TABLE project_task ADD UNIQUE KEY uq_task_routine_round (routine_id, routine_round, assignee_employee_ids(80));
