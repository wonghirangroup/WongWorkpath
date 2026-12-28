-- 081 ใครเปิดดูบันทึกการประชุมแล้ว ("เห็นแล้ว" ใต้แต่ละบันทึก เหมือนอัปเดตงาน) · add-only
-- entry_id = meeting_note_entry.id หรือ "m:<meeting id>" สำหรับบันทึกแบบเดิมในตาราง meeting
-- (จึงไม่มี foreign key ที่ entry_id · route ลบแถวเองตอนลบบันทึก/นัด)
CREATE TABLE IF NOT EXISTS meeting_note_seen (
  entry_id VARCHAR(80) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  seen_at DATETIME NOT NULL,
  PRIMARY KEY (entry_id, employee_id),
  INDEX idx_meeting_note_seen_emp (employee_id),
  FOREIGN KEY (employee_id) REFERENCES employee(id) ON DELETE CASCADE
);
