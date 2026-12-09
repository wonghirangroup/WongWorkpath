-- 070 รูปแบบการส่งงานเลือกตอนเพิ่มงาน (ผู้ใช้ 2569-12-09) แทนการเลือกตอนสร้างโครงการ
-- review_template.reviewer_mode = pick (คนเพิ่มงานเลือกเอง) / none (ไม่มีผู้ตรวจ) / head (หัวหน้าฝ่ายของคนทำ) / fixed (คนที่ระบุ)
-- review_template.reviewer_ids = JSON รายชื่อผู้ตรวจ ใช้กับ fixed · auto_flag = 1 ติดธงสำคัญ ส่งต่อผู้บริหารเอง
-- project_task.template_id = รูปแบบที่งานนี้ใช้ (ว่าง = ทั่วไป)
-- เพิ่มอย่างเดียว เว็บเดิมยังใช้ได้

ALTER TABLE review_template ADD COLUMN reviewer_mode VARCHAR(10) NULL;
ALTER TABLE review_template ADD COLUMN reviewer_ids TEXT NULL;
ALTER TABLE review_template ADD COLUMN auto_flag TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE project_task ADD COLUMN template_id VARCHAR(64) NULL
