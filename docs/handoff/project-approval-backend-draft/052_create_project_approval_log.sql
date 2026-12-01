-- อนุมัติโครงการ (redesign branch): a project starts as ร่าง, its owner sends it to ผู้บริหาร
-- (status → pending_review), and only an executive can approve it (→ in_progress) or send it back
-- (→ draft, with a reason). The status itself still lives in project.status; this table only keeps
-- the history of each step — who did it, when, and the reason when it was sent back — so the
-- detail page can show "ตีกลับเพราะ ..." and a timeline.
--
-- Kept as its own table (not new columns on `project`) on purpose: every existing project query
-- keeps working unchanged whether or not this migration has been applied yet; only the approval
-- endpoints (server/routes/project-approvals.ts) read/write it.
CREATE TABLE project_approval_log (
  id VARCHAR(40) PRIMARY KEY,
  project_id VARCHAR(20) NOT NULL,
  action ENUM('submitted', 'approved', 'rejected', 'withdrawn') NOT NULL,
  actor_employee_id VARCHAR(64) NULL,
  note TEXT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_project_approval_log_project (project_id, created_at),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_employee_id) REFERENCES employee(id) ON DELETE SET NULL
);
