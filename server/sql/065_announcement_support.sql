-- 065 ประกาศจากแอดมิน + กล่องข้อความถึงแอดมิน (ผู้ใช้ 2569-12-08)
-- announcement = แอดมินประกาศถึงทุกคน (แถบบนหน้าเว็บ + แจ้งเตือน, LINE ได้ถ้าเลือก) จนกว่าจะหมดอายุหรือแอดมินเอาลง
-- support_ticket = พนักงานส่งเรื่องถึงแอดมิน (ตั้งค่า → ติดต่อแอดมิน) แอดมินตอบกลับ แล้วเรื่องปิด
-- เพิ่มตารางใหม่อย่างเดียว ไม่แตะตารางเดิม

CREATE TABLE IF NOT EXISTS announcement (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  expires_on DATE NULL,
  send_line TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  INDEX idx_announcement_active (is_active, created_at)
);

CREATE TABLE IF NOT EXISTS support_ticket (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  employee_id VARCHAR(64) NOT NULL,
  subject VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  reply TEXT NULL,
  replied_by VARCHAR(64) NULL,
  replied_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_ticket_status (status, created_at),
  INDEX idx_ticket_employee (employee_id, created_at)
);
