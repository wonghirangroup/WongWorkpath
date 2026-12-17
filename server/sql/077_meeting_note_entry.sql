-- 077 บันทึกการประชุมแบบแยกตามผู้เขียน (add-only, ไม่กระทบ meeting.notes เดิม)
CREATE TABLE IF NOT EXISTS meeting_note_entry (
  id VARCHAR(40) PRIMARY KEY,
  meeting_id VARCHAR(64) NOT NULL,
  author_employee_id VARCHAR(64) NOT NULL,
  body TEXT NULL,
  links TEXT NULL,
  file_ids TEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_meeting_note_entry_meeting (meeting_id, created_at)
);
