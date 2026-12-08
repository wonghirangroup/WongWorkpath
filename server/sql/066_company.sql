-- 066 บริษัท (ผู้ใช้ 2569-12-08) แท็กบอกว่าโครงการอยู่บริษัทไหน 1 โครงการมีได้หลายบริษัท
-- company = รายการกลาง แอดมิน + ผู้บริหารจัดการ (ชื่อ + สีแท็ก)
-- project.company_ids = JSON array ของ company.id แบบเดียวกับ owner_employee_ids
-- เพิ่มอย่างเดียว เว็บเดิมยังใช้ได้

CREATE TABLE IF NOT EXISTS company (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  color VARCHAR(9) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_company_name (name)
);

ALTER TABLE project ADD COLUMN company_ids TEXT NULL
