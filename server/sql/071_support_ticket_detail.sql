-- 071 ติดต่อแอดมิน: ประเภทปัญหา + หน้าที่เกิด + รูปแนบ (ผู้ใช้ 2569-12-09)
-- category = ประเภท (bug, login, access, data, idea, other) · area = เมนูที่เกิดปัญหา
-- images = JSON รายการรูป (data URL ย่อขนาดจากหน้าเว็บแล้ว ไม่เกิน 3 รูป)
-- เพิ่มคอลัมน์อย่างเดียว เว็บรุ่นก่อนยังใช้ได้

ALTER TABLE support_ticket ADD COLUMN category VARCHAR(32) NULL;
ALTER TABLE support_ticket ADD COLUMN area VARCHAR(32) NULL;
ALTER TABLE support_ticket ADD COLUMN images MEDIUMTEXT NULL;
