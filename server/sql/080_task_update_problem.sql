-- 080: ติดปัญหา on a task update (ผู้ใช้ 22 ธ.ค. 2569) - the assignee ticks it while writing an update, the update shows a red ติดปัญหา chip and the task becomes blocked
ALTER TABLE task_update ADD COLUMN is_problem TINYINT(1) NOT NULL DEFAULT 0;
