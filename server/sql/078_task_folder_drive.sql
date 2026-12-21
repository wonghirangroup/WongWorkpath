-- โฟลเดอร์งาน คู่กับโฟลเดอร์ใน Drive ของโครงการ (add-only)
-- doc_folder_id = document.id ของโฟลเดอร์ใน Drive ที่สร้างอัตโนมัติคู่กับโฟลเดอร์งานนี้
ALTER TABLE project_task_folder ADD COLUMN doc_folder_id VARCHAR(30) NULL;
