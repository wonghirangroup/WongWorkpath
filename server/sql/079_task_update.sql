-- 079 อัปเดตงาน + จุดแดง (add-only, เว็บเก่าไม่ใช้ตารางพวกนี้)
-- task_update = บันทึกความคืบหน้าที่คนรับผิดชอบงานเขียน (ข้อความ + ลิงก์ + ไฟล์ใน Drive)
CREATE TABLE IF NOT EXISTS task_update (
  id VARCHAR(40) PRIMARY KEY,
  task_id VARCHAR(30) NOT NULL,
  author_employee_id VARCHAR(64) NULL,
  body TEXT NULL,
  links TEXT NULL,
  file_ids TEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_task_update_task (task_id, created_at),
  FOREIGN KEY (task_id) REFERENCES project_task(id) ON DELETE CASCADE,
  FOREIGN KEY (author_employee_id) REFERENCES employee(id) ON DELETE SET NULL
);

-- ใครเปิดดูอัปเดตไหนแล้ว (ใช้ทั้ง เห็นแล้ว + รูปโปรไฟล์ และจุดแดง)
CREATE TABLE IF NOT EXISTS task_update_seen (
  update_id VARCHAR(40) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  seen_at DATETIME NOT NULL,
  PRIMARY KEY (update_id, employee_id),
  INDEX idx_task_update_seen_emp (employee_id),
  FOREIGN KEY (update_id) REFERENCES task_update(id) ON DELETE CASCADE,
  FOREIGN KEY (employee_id) REFERENCES employee(id) ON DELETE CASCADE
);

-- แจ้งเตือนผูกกับงาน (ว่าง = ไม่ใช่เรื่องของงาน / แจ้งเตือนเก่า) เพื่อให้จุดแดงรู้ว่าแจ้งเตือนนี้ของงานไหน
ALTER TABLE notification ADD COLUMN task_id VARCHAR(30) NULL;
CREATE INDEX idx_notification_task ON notification (target_employee_id, task_id, is_read);
