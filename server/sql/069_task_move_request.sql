-- 069 ย้ายงานเดี่ยวเข้าโครงการแล้วชื่อซ้ำ (ผู้ใช้ 2569-12-08)
-- task_request kind move = ขอย้ายงานเข้าโครงการ รอคนสร้างงานเดิมหรือผู้บริหารเลือก ย้ายทับ / เก็บทั้งคู่ / ไม่ย้าย
-- target_project_id = โครงการปลายทาง · target_task_id = งานเดิมที่ชื่อซ้ำ
-- เพิ่มอย่างเดียว เว็บเดิมยังใช้ได้

ALTER TABLE task_request ADD COLUMN target_project_id VARCHAR(40) NULL;
ALTER TABLE task_request ADD COLUMN target_task_id VARCHAR(30) NULL
