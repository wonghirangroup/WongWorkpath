-- Phase ของโครงการ (ข้อ 5) - a project runs in phases inside the same project
-- project_phase = one row per phase once it is closed or a later one is started
-- A project with no rows is in Phase 1 (started with the project)
-- project_requirement = notes for the next phase, turned into tasks when it starts
-- project_task.phase_no = the closed phase a task was filed under (NULL = the current one)
-- Add-only so the site on main keeps working
CREATE TABLE project_phase (
  id VARCHAR(40) PRIMARY KEY,
  project_id VARCHAR(64) NOT NULL,
  phase_no INT NOT NULL,
  started_at DATETIME NOT NULL,
  closed_at DATETIME NULL,
  closed_by VARCHAR(64) NULL,
  summary TEXT NULL,
  carried_over INT NULL,
  UNIQUE KEY uq_project_phase (project_id, phase_no)
);

CREATE TABLE project_requirement (
  id VARCHAR(40) PRIMARY KEY,
  project_id VARCHAR(64) NOT NULL,
  text TEXT NOT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NOT NULL,
  used_phase_no INT NULL,
  INDEX idx_project_requirement_project (project_id)
);

ALTER TABLE project_task ADD COLUMN phase_no INT NULL;
