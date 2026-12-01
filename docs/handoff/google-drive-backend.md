# เชื่อมต่อ Google Drive (ระดับ 3: เชื่อมเต็มรูปแบบ) — สิ่งที่ backend ต้องเพิ่ม

> สถานะ: **frontend หน้า "เอกสาร Drive" รีดีไซน์เสร็จแล้วบน branch `redesign`** (ยังใช้ระบบเก็บไฟล์เดิม) · backend **ยังไม่ได้ทำ** (รอพี่) · ฐานข้อมูล **ยังไม่ได้แตะ**
> เขียนเมื่อ 2569-11-10 · ท้ายไฟล์มีรายการงาน backend อื่นๆ ที่ค้างจากการรีดีไซน์หน้าอื่นด้วย (หัวข้อ 7)

## 1. ตอนนี้ระบบเก็บไฟล์ยังไง (ของเดิม)

- ตาราง `document` เก็บโฟลเดอร์/ไฟล์/ลิงก์เป็นต้นไม้ (`parent_id`) ฝั่ง route คือ `server/routes/documents.ts`
- **ไฟล์ถูกเก็บเป็น base64 data URL ในคอลัมน์ `file_data_url` ใน MySQL โดยตรง** (`express.json({ limit: '6mb' })` ใน `server/index.ts`) จึงอัปไฟล์ใหญ่ไม่ได้ และทำให้ DB บวมเร็ว
- สิทธิ์การเห็น: `ส่วนตัว` = ผู้สร้างเท่านั้น, `โครงการ` = เจ้าของ/สมาชิกโครงการ (`server/lib/access.ts` → `canSeeDocument`) **กฎนี้ต้องคงไว้เหมือนเดิม** ไม่ว่าไฟล์จะย้ายไปอยู่ไหน

## 2. เป้าหมาย (ระดับ 3)

ให้ไฟล์จริงไปอยู่ใน **Google Drive ของบริษัท** แทน MySQL โดยหน้าเว็บยังทำงานเหมือนเดิมทุกอย่าง (สร้างโฟลเดอร์, อัปโหลด, ลิงก์, เปลี่ยนชื่อ, ย้ายแบบลากวาง, ลบ, พรีวิว, ดาวน์โหลด):

| เรื่อง | ข้อเสนอ |
|---|---|
| บัญชีที่ใช้ | **Service Account + Shared Drive ของบริษัท** (ไม่ใช่ Drive ส่วนตัวของพนักงาน) — พนักงานไม่ต้องล็อกอิน Google, ไฟล์ไม่หายตอนคนลาออก |
| ใครเห็นอะไร | **ยังให้ระบบเรา (MySQL) เป็นตัวตัดสินสิทธิ์** เหมือนเดิม ไม่แชร์ไฟล์ใน Google ให้รายบุคคล — หน้าเว็บโหลด/ดาวน์โหลดผ่าน backend เท่านั้น |
| โครงสร้างโฟลเดอร์ใน Drive | สะท้อนต้นไม้ใน `document` (โฟลเดอร์ระบบ ↔ โฟลเดอร์ Drive 1:1) แนะนำราก: `/WongWorkpath/โครงการ/<รหัสโครงการ> <ชื่อ>/…` และ `/WongWorkpath/ส่วนตัว/<employee id>/…` |
| ไฟล์เก่าใน `file_data_url` | สคริปต์ย้ายครั้งเดียว (หัวข้อ 5) แล้วค่อยเลิกใช้คอลัมน์ |
| ลิงก์ (`kind = 'link'`) | ไม่ต้องขึ้น Drive เก็บใน MySQL เหมือนเดิม |

## 3. ฐานข้อมูล (migration ใหม่ — ยังไม่ได้เขียน/รัน)

```sql
ALTER TABLE document
  ADD COLUMN drive_file_id   VARCHAR(128) NULL,      -- id ของไฟล์/โฟลเดอร์ใน Google Drive
  ADD COLUMN drive_web_url   VARCHAR(512) NULL,      -- webViewLink (เปิดใน Google ได้ถ้ามีสิทธิ์)
  ADD COLUMN drive_synced_at DATETIME NULL,
  ADD INDEX idx_document_drive_file_id (drive_file_id);
-- file_data_url: ยังไม่ลบจนกว่าจะย้ายไฟล์เก่าครบ แล้วค่อย DROP ใน migration ถัดไป
```

`.env` ที่ต้องเพิ่ม (ทั้ง VPS และเครื่อง dev): `GOOGLE_SERVICE_ACCOUNT_JSON` (หรือ path ไฟล์ key), `GOOGLE_DRIVE_ROOT_FOLDER_ID` (โฟลเดอร์ราก/Shared Drive) — **ห้าม commit key ลง git**

## 4. API — สัญญาที่หน้าเว็บใช้อยู่ (ไม่ต้องเปลี่ยน) + ที่ต้องเพิ่ม

หน้าเว็บเรียกผ่าน `src/lib/api.ts` (`fetchDocuments`, `createDocument`, `updateDocument`, `deleteDocument`) และ type `LinkedDoc` ใน `src/types.ts` **ให้ response รูปเดิม** แล้วเปลี่ยนแค่ข้างใน:

| Route เดิม | เปลี่ยนข้างในเป็น |
|---|---|
| `POST /api/documents` (`kind=folder`) | สร้างโฟลเดอร์ใน Drive ใต้ parent ที่ตรงกัน → เก็บ `drive_file_id` |
| `POST /api/documents` (`kind=file`) | ระยะแรกยังรับ `fileDataUrl` ได้ (ไม่ต้องแก้หน้าเว็บ) → อัปขึ้น Drive แล้ว **ไม่เก็บ base64 ลง DB** |
| `PUT /api/documents/:id` (ชื่อ/ย้าย parent) | `files.update` (เปลี่ยนชื่อ / `addParents`+`removeParents`) |
| `DELETE /api/documents/:id` | ย้ายเข้าถังขยะของ Drive (`trashed: true`) ไม่ลบถาวร — กู้คืนได้ |
| `GET /api/documents` | **อย่าส่ง `fileDataUrl` ในรายการอีก** (ตอนนี้ส่ง base64 ทุกไฟล์มาทั้งก้อน หน้าโหลดช้า) |

ที่ต้องเพิ่ม:

| Route ใหม่ | ทำอะไร |
|---|---|
| `GET /api/documents/:id/content` | สตรีมไฟล์จาก Drive ผ่าน backend (เช็ค `canSeeDocument` ก่อน) — แทน `fileDataUrl` สำหรับพรีวิว/ดาวน์โหลด · ส่ง `Content-Type` + `Content-Disposition` |
| `POST /api/documents/upload` (multipart, เช่น `multer`) | อัปไฟล์ใหญ่โดยไม่ผ่าน JSON 6 MB — ใช้ Drive resumable upload · ตอบกลับเป็น `LinkedDoc` |
| `GET /api/drive/status` | `{ connected: boolean, lastSyncAt?: string }` — หน้าเว็บจะใช้แสดงสถานะ "เชื่อมต่อแล้ว" (ตอนนี้ซ่อนไว้) |

พอ 2 route แรกพร้อม บอกเราได้เลย → frontend จะเปลี่ยน `openFile` / พรีวิวใน `DocVault.tsx` ให้ใช้ `/content` และเปลี่ยนการอัปโหลดเป็น multipart (แก้ฝั่งเราเอง)

## 5. ย้ายไฟล์เก่า (สคริปต์ครั้งเดียว)

1. สำรอง DB ก่อน
2. ไล่ `document` ตามลำดับความลึก (โฟลเดอร์แม่ก่อน) → สร้างโฟลเดอร์/อัปไฟล์ใน Drive → อัปเดต `drive_file_id`
3. ตรวจจำนวน/ขนาดให้ตรง แล้วค่อยล้าง `file_data_url` (migration แยก)
4. ทำตอนคนใช้น้อย — ระหว่างย้าย ไฟล์ยังเปิดได้จาก `file_data_url` เดิม (route `/content` ควร fallback ไปอ่านคอลัมน์เดิมถ้ายังไม่มี `drive_file_id`)

## 6. สิ่งที่หน้าเว็บใหม่โชว์ และข้อมูลที่ยังขาด

หน้าใหม่ (`src/components/DocVault.tsx`): แท็บ ทั้งหมด / ของฉัน / แชร์กับฉัน / ตามโครงการ · การ์ดโฟลเดอร์ (สีตามโครงการ, จำนวนรายการ, รหัสโครงการ) · ตารางไฟล์ (ผู้แก้ไขล่าสุด, วันที่แก้ไข, ขนาด) · แผงขวา (ภาพรวม, ขนาดรวม, เจ้าของ, ผู้ที่เข้าถึงได้, ไปที่โครงการ)

- **"แชร์กับฉัน"** ตอนนี้คิดจาก "เอกสารโครงการที่คนอื่นสร้าง" (ยังไม่มีระบบแชร์รายคน) — ถ้าอยากให้แชร์ไฟล์ส่วนตัวให้คนอื่นได้จริง ต้องมีตาราง `document_share (document_id, employee_id)` + แก้ `canSeeDocument` — **รอเจ้าของงานตัดสินใจก่อนทำ**
- **"ผู้แก้ไขล่าสุด"** ใช้ `updated_by` ที่เป็น *ชื่อ* แล้วหน้าเว็บจับคู่กับพนักงานเอง → ถ้าเพิ่ม `updated_by_employee_id` ใน response จะแม่นกว่า (ชื่อซ้ำ/เปลี่ยนชื่อเล่นแล้วจะไม่หลุด)
- **ขนาดรวมโฟลเดอร์** คำนวณบนหน้าเว็บจาก `fileSize` ของไฟล์ข้างใน — ใช้ได้ ไม่ต้องทำเพิ่ม

## 7. งาน backend อื่นที่ค้างจากการรีดีไซน์หน้าอื่น

| หน้า | ต้องการอะไรจาก backend | ตอนนี้หน้าเว็บทำแทนยังไง |
|---|---|---|
| ระบบอนุมัติโครงการ | ดู `docs/handoff/project-approval-backend.md` (มี draft migration/route ให้แล้ว) | แถบอนุมัติขึ้นว่า "ยังไม่เปิดใช้งาน" |
| คลังรหัสผ่าน | ส่ง `updatedAt` (เวลาแก้ไขล่าสุด) ใน `GET /api/credentials` | คอลัมน์แสดง "สร้างเมื่อ" (`createdAt`) แทน "แก้ไขล่าสุด" |
| ตั้งค่า → เปลี่ยนรหัสผ่าน | ให้ endpoint เปลี่ยนรหัสผ่าน **เช็ครหัสผ่านปัจจุบัน** ก่อน (`currentPassword` + bcrypt.compare) และจำกัด **วันละ 1 ครั้ง** ตามที่หน้าเว็บบอกผู้ใช้ | หน้าเว็บโชว์ข้อความ "เปลี่ยนได้วันละ 1 ครั้ง" แต่ยังไม่ได้บังคับจริง |
| ตั้งค่า → ออกจากระบบทุกอุปกรณ์ | token ตอนนี้เป็น HMAC ไร้สถานะ อายุ 30 วัน → ต้องมี `login.token_version` (เพิ่มเลขแล้ว token เก่าใช้ไม่ได้) เช็คใน `requireAuth` · ควรเพิ่มเลขอัตโนมัติตอนเปลี่ยนรหัสผ่านด้วย | ยังไม่มีปุ่ม |
| พนักงาน / แผนผังองค์กร | ข้อมูล **หัวหน้าฝ่าย/หัวหน้าแผนก** (เช่น `org_division.head_employee_id`, `org_section.head_employee_id`) เพื่อโชว์ป้าย "หัวหน้าทีม" | แผนผังโชว์แค่ผู้บริหาร + จำนวนคนต่อฝ่าย/แผนก |
| งาน (tasks) | ฟิลด์ **Phase/ระยะงาน** ของงาน (ถ้าจะใช้ template งานแบบแบ่งเฟสจริง) | template (`workTemplates.ts`) เป็นแค่ตัวอย่างพรีวิว ยังไม่บันทึกเฟส |

⚠️ ทุกข้อที่แตะ schema: **apply migration บน DB ก่อน push** (push `main` = backend VPS deploy ทันทีแต่ไม่รัน migration — ดู CLAUDE.md)
