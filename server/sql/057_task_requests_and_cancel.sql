-- คำขอในงาน + ลบงานแบบเก็บประวัติ — 2569-12-01 (docs/handoff/task-lifecycle-backend.md H2 H4 H5)
-- task_request: a request someone must answer.
--   kind extension = ขอเลื่อนกำหนดส่ง (new_due_date) · give_back = ขอคืนงาน
--   status pending | approved | rejected | withdrawn
-- project_task.status gets one more value, cancelled (= ลบงานแบบเก็บประวัติ), with who / when / why.
-- A cancelled task is left out of the normal task list (never counted as open work).
-- NOTE: no semicolons inside comments — the migration runner splits statements on them.

CREATE TABLE IF NOT EXISTS task_request (
  id            VARCHAR(40)  NOT NULL PRIMARY KEY,
  task_id       VARCHAR(30)  NOT NULL,
  kind          VARCHAR(20)  NOT NULL,
  requester_id  VARCHAR(64)  NOT NULL,
  new_due_date  DATE         NULL,
  reason        TEXT         NOT NULL,
  status        VARCHAR(10)  NOT NULL DEFAULT 'pending',
  decided_by    VARCHAR(64)  NULL,
  decided_at    DATETIME     NULL,
  decision_note TEXT         NULL,
  created_at    DATETIME     NOT NULL,
  INDEX idx_task_request_task (task_id, status)
);

ALTER TABLE project_task ADD COLUMN cancelled_reason TEXT NULL;

ALTER TABLE project_task ADD COLUMN cancelled_by VARCHAR(64) NULL;

ALTER TABLE project_task ADD COLUMN cancelled_at DATETIME NULL;
