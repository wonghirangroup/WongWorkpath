-- 067 ตั้งค่าโครงการ (ผู้ใช้ 2569-12-08) สวิตช์ อนุมัติงานก่อนเริ่ม + ผู้แทนผู้บริหารเฉพาะโครงการนี้
-- project.task_approval = 1 แล้วงานใหม่ในโครงการต้องรอผู้บริหารหรือผู้แทนอนุมัติก่อนเริ่ม (ค่าเริ่ม 0 = ปิด)
-- project.approval_delegate_id = คนที่อนุมัติแทนผู้บริหารได้ เฉพาะงานในโครงการนี้
-- project_task.exec_ok = wait / ok / no (ว่าง = งานนี้ไม่ต้องอนุมัติ) + เหตุผล คนตอบ เวลา
-- เพิ่มอย่างเดียว เว็บเดิมยังใช้ได้

ALTER TABLE project ADD COLUMN task_approval TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE project ADD COLUMN approval_delegate_id VARCHAR(64) NULL;
ALTER TABLE project_task ADD COLUMN exec_ok VARCHAR(8) NULL;
ALTER TABLE project_task ADD COLUMN exec_ok_reason TEXT NULL;
ALTER TABLE project_task ADD COLUMN exec_ok_by VARCHAR(64) NULL;
ALTER TABLE project_task ADD COLUMN exec_ok_at DATETIME NULL
