-- นัดประชุมประจำ + แจ้งเตือนล่วงหน้า (ผู้ใช้ขอ 9 ธ.ค. 2569)
-- series_id: every meeting created from one recurring rule shares it (one row per date)
-- recurrence: the rule as JSON (freq/days/monthly/until) kept on each row of the series
-- reminders: JSON array of minutes before the start, sent by the server scheduler to every attendee
ALTER TABLE meeting ADD COLUMN series_id VARCHAR(30) NULL;
ALTER TABLE meeting ADD COLUMN recurrence TEXT NULL;
ALTER TABLE meeting ADD COLUMN reminders VARCHAR(255) NULL;
CREATE INDEX idx_meeting_series ON meeting (series_id);
