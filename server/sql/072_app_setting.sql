-- 072 ค่าตั้งของระบบแบบ key-value (ผู้ใช้ 2569-12-09)
-- ตอนนี้ใช้เก็บ review.executive_ids = รายชื่อผู้บริหารที่เป็นผู้ตรวจตั้งต้น (JSON)
-- ใช้กับงานในโครงการที่ไม่มีผู้แทนตรวจ (project.approval_delegate_id)
-- ตารางใหม่อย่างเดียว ไม่แตะตารางเดิม

CREATE TABLE IF NOT EXISTS app_setting (
  k VARCHAR(64) NOT NULL PRIMARY KEY,
  v TEXT NULL,
  updated_by VARCHAR(64) NULL,
  updated_at DATETIME NULL
);
