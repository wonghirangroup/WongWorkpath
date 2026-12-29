-- 082 ผู้นัดประชุมหลายคน (ผู้ใช้ 29 ธ.ค.) · add-only
-- created_by = ผู้นัดคนแรก (เหมือนเดิม) · co_organizer_ids = ผู้นัดคนอื่น (JSON array ของ employee id)
-- ผู้นัดร่วมทุกคนอยู่ใน attendee_ids ด้วยเสมอ (route ใส่ให้) จึงเห็นนัด/ได้แจ้งเตือนแบบผู้เข้าร่วม
ALTER TABLE meeting ADD COLUMN co_organizer_ids TEXT NULL AFTER created_by
