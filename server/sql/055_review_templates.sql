-- แม่แบบการส่งงาน (รูปแบบการส่งงาน) — 2569-12-01
-- An executive-made template says who reviews a task. The executive step is never part of a template:
-- it comes from the 🚩 flag on a task (project_task.is_important). A project remembers which template it
-- was created from (project.template_id) so the template page can show how many projects use it.
-- steps = JSON array, first step(s) done by the doer, then 1+ review rounds:
--   [{"label":"ส่งงาน","role":"work"},{"label":"ตรวจงาน","role":"review"}]
-- department = an org_division name, NULL = ใช้ได้ทุกฝ่าย.

CREATE TABLE IF NOT EXISTS review_template (
  id          VARCHAR(64)  NOT NULL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  department  VARCHAR(255) NULL,
  steps       TEXT         NOT NULL,
  is_default  TINYINT(1)   NOT NULL DEFAULT 0,
  created_by  VARCHAR(64)  NULL,
  created_at  DATETIME     NOT NULL,
  updated_at  DATETIME     NOT NULL
);

ALTER TABLE project ADD COLUMN template_id VARCHAR(64) NULL;

-- The built-in set the web showed until now (same ids, so nothing pointing at them breaks).
INSERT IGNORE INTO review_template (id, name, department, steps, is_default, created_by, created_at, updated_at) VALUES
  ('single', 'มาตรฐาน', NULL, '[{"label":"ส่งงาน","role":"work"},{"label":"ตรวจงาน","role":"review"}]', 1, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00'),
  ('it-weekly-meeting', 'การประชุม', 'ฝ่ายพัฒนาและไอที', '[{"label":"เตรียมวาระ","role":"work"},{"label":"ประชุมและสรุป","role":"work"},{"label":"ตรวจสรุปรอบนั้น","role":"review"}]', 0, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00'),
  ('it-system-test', 'ทดสอบระบบ', 'ฝ่ายพัฒนาและไอที', '[{"label":"เตรียมผลทดสอบ","role":"work"},{"label":"ประชุมและสรุป","role":"work"},{"label":"ตรวจสรุปรอบนั้น","role":"review"}]', 0, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00'),
  ('it-maintenance', 'บำรุงรักษาระบบ', 'ฝ่ายพัฒนาและไอที', '[{"label":"ตรวจและอัปเดตระบบ","role":"work"},{"label":"บันทึกผล","role":"work"},{"label":"ตรวจรอบนั้น","role":"review"}]', 0, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00'),
  ('it-backup', 'สำรองและจัดการข้อมูล', 'ฝ่ายพัฒนาและไอที', '[{"label":"สำรองและตรวจข้อมูล","role":"work"},{"label":"แนบหลักฐาน","role":"work"},{"label":"ตรวจรอบนั้น","role":"review"}]', 0, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00'),
  ('it-security', 'ตรวจสอบความปลอดภัย', 'ฝ่ายพัฒนาและไอที', '[{"label":"ตรวจความปลอดภัย","role":"work"},{"label":"สรุปช่องโหว่","role":"work"},{"label":"ตรวจรอบนั้น","role":"review"}]', 0, NULL, '2026-12-01 00:00:00', '2026-12-01 00:00:00');
