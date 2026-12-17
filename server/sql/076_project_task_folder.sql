-- โฟลเดอร์งานในโครงการ (add-only so the site on main keeps working)
-- project_task_folder = collapsible task groups inside a project's "งาน" tab
-- project_task.folder_id = NULL means "งานที่ไม่อยู่ในโฟลเดอร์"
CREATE TABLE project_task_folder (
  id VARCHAR(40) PRIMARY KEY,
  project_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_project_task_folder_project (project_id),
  UNIQUE KEY uq_project_task_folder_name (project_id, name)
);

ALTER TABLE project_task ADD COLUMN folder_id VARCHAR(40) NULL;
ALTER TABLE project_task ADD INDEX idx_project_task_folder_id (folder_id);
