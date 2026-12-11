-- 074 วันหยุดบริษัท / นักขัตฤกษ์ (ผู้ใช้ 2569-12-09, ปรับ 2569-12-11)
-- division_id ว่าง = วันหยุดกลางของทั้งบริษัท (ผู้บริหาร + แอดมิน แก้ได้)
-- division_id = id ของ org_division = วันหยุดเฉพาะฝ่าย (หัวหน้า/ผู้แทนฝ่ายนั้น แก้ได้ + ผู้บริหาร + แอดมิน)
-- คนในฝ่ายเห็นวันหยุดกลาง + ของฝ่ายตัวเอง
-- ตารางใหม่อย่างเดียว ไม่แตะตารางเดิม

CREATE TABLE IF NOT EXISTS company_holiday (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  holiday_date DATE NOT NULL,
  name VARCHAR(160) NOT NULL,
  division_id VARCHAR(30) NOT NULL DEFAULT '',
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  UNIQUE KEY uq_company_holiday_date (holiday_date, division_id),
  KEY idx_company_holiday_division (division_id)
);
