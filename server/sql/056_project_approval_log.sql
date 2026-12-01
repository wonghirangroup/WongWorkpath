-- อนุมัติโครงการ + ส่งปิด/เปิดอีกครั้ง — 2569-12-01 (docs/handoff/project-approval-backend.md)
-- Every approval step is one row. The project status stays in project.status, and "waiting to close / to reopen"
-- is the latest close*/reopen* row being a *_requested one (server/routes/project-approvals.ts).
-- action: submitted | approved | rejected | withdrawn
--       | close_requested | closed | close_rejected | close_withdrawn
--       | reopen_requested | reopened | reopen_rejected
-- No foreign keys on purpose (id column types differ across old tables), deleteProjectCascade removes the rows.

CREATE TABLE IF NOT EXISTS project_approval_log (
  id                VARCHAR(40)  NOT NULL PRIMARY KEY,
  project_id        VARCHAR(64)  NOT NULL,
  action            VARCHAR(24)  NOT NULL,
  actor_employee_id VARCHAR(64)  NULL,
  note              TEXT         NULL,
  created_at        DATETIME     NOT NULL,
  INDEX idx_project_approval_log_project (project_id, created_at)
);
