# ระบบอนุมัติโครงการ — สิ่งที่ backend ต้องเพิ่ม

> สถานะ: **frontend ทำเสร็จแล้วบน branch `redesign`** · backend **ยังไม่ได้ทำ** (รอพี่) · ฐานข้อมูล **ยังไม่ได้แตะ**
> เขียนเมื่อ 2569-11-10

## 1. Requirement

พนักงานสร้างโครงการเป็น **ร่าง** ก่อน → ส่งให้ **ผู้บริหาร** อนุมัติ → อนุมัติแล้วถึงจะ **เริ่มงานได้**

```
ร่าง / ไอเดีย ──(เจ้าของกด "ส่งขออนุมัติ")──▶ รออนุมัติ ──(ผู้บริหารกด "อนุมัติ")──▶ กำลังดำเนินการ
                                                   │
                                                   ├──(ผู้บริหารกด "ตีกลับ" + กรอกสิ่งที่ต้องแก้)──▶ ร่าง
                                                   └──(เจ้าของกด "ดึงคำขอคืนมาแก้")────────────▶ ร่าง
```

ตกลงกันไว้แล้ว:

| เรื่อง | ข้อตกลง |
|---|---|
| ระหว่างยังไม่อนุมัติ (ร่าง / รออนุมัติ / ไอเดีย) | **วางแผนได้** (แก้รายละเอียด, เพิ่มงาน) แต่ **งานทุกอันต้องค้างที่ `todo` (ยังไม่เริ่ม)** เริ่มทำ/ส่งงาน/ติดปัญหา/เสร็จ ไม่ได้ |
| ใครอนุมัติ / ตีกลับ | บัญชี `account_type = 'executive'` เท่านั้น (มีได้ไม่เกิน 2 คน คนไหนกดก่อนก็มีผล) |
| ใครส่งขออนุมัติ / ดึงคืน | ผู้รับผิดชอบหลัก (`owner_employee_ids`) หรือผู้สร้างโครงการ (`created_by`) — โครงการที่ไม่มี owner เปิดให้ทุกคน (กฎ `isOwner` เดิม) |
| ไม่อนุมัติ | **ตีกลับเป็นร่าง + บังคับกรอกเหตุผล** (ไม่มี "ไม่อนุมัติถาวร") |
| ผู้บริหารสร้างโครงการเอง | ไม่ต้องขออนุมัติ เลือกสถานะอะไรก็ได้เหมือนเดิม |

**สถานะใช้คอลัมน์ `project.status` เดิม ไม่ต้องเพิ่มค่าใหม่** — `draft`, `pending_review`, `idea` = ยังไม่อนุมัติ, ที่เหลือ (`in_progress`, `on_hold`, `completed`, custom status ฯลฯ) = อนุมัติแล้ว
(หน้าเว็บเปลี่ยนชื่อที่แสดงของ `pending_review` จาก "รอตรวจสอบ" เป็น **"รออนุมัติ"** แล้ว)

## 2. ที่ frontend ทำไว้แล้ว (ไม่ต้องแก้)

| ไฟล์ | ทำอะไร |
|---|---|
| `src/lib/api.ts` (ท้ายไฟล์) | `fetchProjectApprovals`, `submitProjectApproval`, `withdrawProjectApproval`, `approveProject`, `rejectProject` + type `ProjectApprovalLog` — **นี่คือสัญญา API ที่ backend ต้องตอบให้ตรง** (หัวข้อ 3) |
| `src/context/AppDataContext.tsx` | `handleProjectApproval(id, step, text)` — เรียก API แล้วเอาโครงการที่ได้กลับมาแทนตัวเดิมใน state |
| `src/components/projectBoard/ProjectApprovalBanner.tsx` | แถบบนสุดของหน้ารายละเอียดโครงการ: ปุ่มส่งขออนุมัติ / อนุมัติ / ตีกลับ (มีช่องกรอกเหตุผล) / ดึงคืน + โชว์ "สิ่งที่ต้องแก้" จากการตีกลับครั้งล่าสุด — ถ้า API ตอบ 404/503 จะขึ้นว่า "ระบบอนุมัติฝั่งหลังบ้านยังไม่เปิดใช้งาน" |
| `src/lib/projectApproval.ts` | กฎฝั่ง client (`isApprovalGated`, `canSubmitProjectApproval`, `selectableProjectStatuses`) — **ต้องตรงกับฝั่ง server** |
| `CreateProjectModal` / `EditProjectModal` | ไม่ใช่ผู้บริหาร → dropdown สถานะเลือกได้แค่ ร่าง/ไอเดีย (และ ยกเลิก ตอนแก้ไข) |
| `ProjectDetail` / `MyWorkspace` | ซ่อนปุ่ม "ส่งงาน" ถ้าโครงการยังไม่อนุมัติ |

> ⚠️ ตอนนี้ทั้งหมดนี้เป็น **การซ่อนปุ่มฝั่งหน้าเว็บเท่านั้น** ยิง API ตรงก็ยังข้ามขั้นตอนได้ จนกว่า backend จะบังคับตามหัวข้อ 5

## 3. API ที่ต้องเพิ่ม — `/api/project-approvals` (หลัง `requireAuth`)

ทุก endpoint ใช้ `req.actorId` เป็นตัวตนของผู้ทำรายการ (ไม่เชื่อค่าจาก body) · error ตอบ `{ message: string }` ภาษาไทย (หน้าเว็บเอา `message` ไปแสดงตรงๆ)

| Method & path | ใครเรียกได้ | สถานะก่อน → หลัง | Body | ตอบกลับ |
|---|---|---|---|---|
| `GET /:projectId` | ทุกคนที่ล็อกอิน | – | – | `ProjectApprovalLog[]` เรียง **ใหม่ → เก่า** |
| `POST /:projectId/submit` | owner / ผู้สร้าง | `draft` หรือ `idea` → `pending_review` | `{ note?: string }` | `ProjectRow` (รูปแบบเดียวกับ `GET /api/projects`) |
| `POST /:projectId/withdraw` | owner / ผู้สร้าง | `pending_review` → `draft` | `{}` | `ProjectRow` |
| `POST /:projectId/approve` | executive | `pending_review` → `in_progress` | `{ note?: string }` | `ProjectRow` |
| `POST /:projectId/reject` | executive | `pending_review` → `draft` | `{ reason: string }` (**บังคับ**, ว่าง → 400) | `ProjectRow` |

```ts
// ต้องตรงกับ src/lib/api.ts
interface ProjectApprovalLog {
  id: string;
  projectId: string;
  action: 'submitted' | 'approved' | 'rejected' | 'withdrawn';
  actorEmployeeId?: string;
  note?: string;       // เหตุผลตอนตีกลับ / ข้อความแนบตอนส่งหรืออนุมัติ
  createdAt: string;   // "YYYY-MM-DD HH:mm:ss" (เวลาไทย, dateStrings ของ mysql2)
}
```

Status code ที่หน้าเว็บรองรับ: `400` ข้อมูลไม่ครบ · `403` ไม่มีสิทธิ์ · `404` ไม่พบโครงการ · `409` สถานะไม่ถูกต้องสำหรับขั้นนี้ (เช่น อนุมัติโครงการที่ไม่ได้รออนุมัติ) · `503` ตารางยังไม่ถูกสร้าง

แต่ละขั้นควรทำใน **transaction เดียว**: insert log → update `project.status` → insert notification

## 4. ฐานข้อมูล — ตารางใหม่ 1 ตาราง

แยกเป็นตารางใหม่โดยตั้งใจ **ไม่เพิ่มคอลัมน์ในตาราง `project`** query เดิมทุกตัวจะได้ไม่ต้องแก้ และรัน migration ก่อนหรือหลัง deploy ก็ไม่ทำให้ส่วนอื่นพัง

```sql
-- ร่างอยู่ที่ docs/handoff/project-approval-backend-draft/052_create_project_approval_log.sql
-- (ย้ายไป server/sql/ แล้วตั้งเลขให้ต่อจากไฟล์ล่าสุดตอนนั้น — ตอนเขียนล่าสุดคือ 051)
CREATE TABLE project_approval_log (
  id VARCHAR(40) PRIMARY KEY,
  project_id VARCHAR(20) NOT NULL,
  action ENUM('submitted', 'approved', 'rejected', 'withdrawn') NOT NULL,
  actor_employee_id VARCHAR(64) NULL,
  note TEXT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_project_approval_log_project (project_id, created_at),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_employee_id) REFERENCES employee(id) ON DELETE SET NULL
);
```

ลบโครงการแล้วประวัติหายตาม (`ON DELETE CASCADE`) ไม่ต้องแก้ `deleteProjectCascade`

## 5. กฎที่ต้องบังคับใน route เดิม (กันข้ามขั้นตอน)

| ไฟล์ / route | ต้องเปลี่ยน |
|---|---|
| `server/routes/projects.ts` → `POST /` | ผู้สร้าง **ไม่ใช่** executive → บังคับ `status` เป็น `draft` (ยกเว้นขอ `idea` ให้คงเป็น `idea`) ไม่ว่า client ส่งอะไรมา |
| `server/routes/projects.ts` → `PUT /:id` | ถ้ามี `status` ใน body และผู้แก้ไม่ใช่ executive: ห้ามตั้งเป็น `pending_review` (ต้องผ่าน `/submit`) และถ้าสถานะเดิมยังไม่อนุมัติ ห้ามเปลี่ยนเป็นสถานะทำงาน (อนุญาตแค่ draft/idea/cancelled) → `403` |
| `server/routes/change-requests.ts` → `POST /` และ `PUT /:id/decide` (ตอน approve) | ใช้กฎเดียวกับข้างบนกับ `proposedChanges.status` — ไม่งั้นยื่นคำขอแก้ไขให้ owner กดอนุมัติแทนผู้บริหารได้ (ตอน decide ให้ตรวจซ้ำ เพราะสถานะโครงการอาจเปลี่ยนไประหว่างรอ) |
| `server/routes/project-tasks.ts` → `POST /` | ถ้าโครงการยังไม่อนุมัติ → บังคับ `status = 'todo'` (เงียบๆ ไม่ต้อง error เพราะ `AddTaskModal` อาจเดาเป็น `in_progress` จากวันเริ่ม) |
| `server/routes/project-tasks.ts` → `POST /` | **ลบ** บรรทัดที่เปลี่ยนโครงการ `draft → in_progress` อัตโนมัติตอนเพิ่มงานแรก (`UPDATE project SET status = 'in_progress' ... AND status = 'draft'`) — ขัดกับ requirement ตรงๆ |
| `server/routes/project-tasks.ts` → `PUT /:id` | ถ้าโครงการยังไม่อนุมัติ และ `status` ใหม่ ≠ `todo` และ ≠ สถานะเดิมของงาน → `403` (ใช้กับทุกคน รวมผู้บริหาร — ให้อนุมัติโครงการก่อน) · บันทึกงานด้วยสถานะเดิมได้เสมอ (งานเก่าที่เป็น in_progress อยู่แล้วจะได้แก้ชื่อ/รายละเอียดได้) |
| `server/index.ts` | mount router ใหม่ `app.use('/api/project-approvals', ...)` หลัง `requireAuth` |

ข้อความ error ที่หน้าเว็บใช้อยู่ (ใช้ตามนี้จะได้ตรงกัน):
`'โครงการนี้ยังไม่ได้รับอนุมัติจากผู้บริหาร — วางแผนงานได้ แต่ยังเริ่มงานหรือส่งงานไม่ได้'`

## 6. การแจ้งเตือน

Insert ลงตาราง `notification` ฝั่ง server ได้เลย ใช้ `category = 'approval'` (มีอยู่แล้ว), `link_type = 'project'`, `link_id = projectId` · ไม่ต้องแจ้งตัวคนที่กดเอง

| เหตุการณ์ | ผู้รับ | type | หัวข้อ |
|---|---|---|---|
| submit | executive ทุกคน | `info` | มีโครงการรออนุมัติ |
| approve | owner + ผู้สร้าง | `success` | โครงการได้รับอนุมัติแล้ว |
| reject | owner + ผู้สร้าง | `warning` | โครงการถูกตีกลับ (ใส่เหตุผลในข้อความ) |
| withdraw | – | – | ไม่ต้องแจ้ง |

## 7. โค้ดร่างที่ผมเขียนไว้ (ยังไม่ได้ทดสอบ ใช้เป็นตัวอย่างได้)

อยู่ใน `docs/handoff/project-approval-backend-draft/` — ย้ายออกจาก `server/` แล้ว ไม่ได้รันอยู่:

- `project-approvals.ts.txt` — router ครบ 5 endpoint + transaction + notification + ตอบ 503 ถ้ายังไม่มีตาราง
- `projectApproval.ts.txt` — helper กฎสถานะ (`projectStatusChangeError`, `taskStatusChangeError`, `changeRequestApprovalError`)
- `existing-server-files.patch` — diff ที่แก้ใน `projects.ts`, `project-tasks.ts`, `change-requests.ts`, `index.ts` ตามหัวข้อ 5 (`git apply` ได้ ถ้าไฟล์ยังไม่ถูกแก้ไปทางอื่น)
- `052_create_project_approval_log.sql` — migration ตามหัวข้อ 4

ผ่าน `tsc --noEmit` แล้ว แต่**ยังไม่เคยรันจริงกับฐานข้อมูล** ไม่ได้ทดสอบเลย

## 8. ข้อควรระวังตอนขึ้นระบบจริง

1. **รัน migration ก่อน push ขึ้น `main`** — push = backend บน VPS deploy ทันทีและไม่รัน migration ให้ (ดู CLAUDE.md)
2. **frontend กับ backend ต้องขึ้นพร้อมกัน** — frontend ใหม่ + backend เก่า: ปุ่มอนุมัติจะขึ้นว่า "ยังไม่เปิดใช้งาน" และฝั่ง client ไม่ได้เปลี่ยนโครงการร่างเป็นกำลังดำเนินการเองแล้ว แต่ server เก่ายังเปลี่ยนอยู่ (รีเฟรชหน้าแล้วสถานะจะเด้งเปลี่ยน)
3. **ข้อมูลเดิม:** โครงการที่ตอนนี้เป็น `draft` / `idea` / `pending_review` อยู่แล้ว จะต้องผ่านผู้บริหารอนุมัติก่อนถึงจะเริ่มงานได้ · งานข้างในที่เป็น `in_progress` อยู่แล้วจะไม่ถูกเปลี่ยนกลับ แต่จะเปลี่ยนเป็นสถานะอื่นไม่ได้จนกว่าจะอนุมัติ — ควรแจ้งทีมก่อน หรือให้ผู้บริหารไล่อนุมัติโครงการที่ทำงานกันอยู่จริงให้เสร็จก่อนเปิดใช้

## Checklist

- [ ] migration `project_approval_log` (เลขถัดไปใน `server/sql/`)
- [ ] `server/routes/project-approvals.ts` 5 endpoint + mount ใน `server/index.ts`
- [ ] `projects.ts`: POST บังคับร่าง · PUT กันเปลี่ยนสถานะข้ามการอนุมัติ
- [ ] `change-requests.ts`: กันข้ามผ่านคำขอแก้ไข (ตอนยื่น + ตอนอนุมัติ)
- [ ] `project-tasks.ts`: POST บังคับ `todo` · **ลบ auto-promote** · PUT กันเปลี่ยนสถานะงาน
- [ ] แจ้งเตือน 3 เหตุการณ์
- [ ] ทดสอบ: พนักงานสร้าง → ได้ร่าง → เพิ่มงาน (ยังไม่เริ่ม) → ส่งงานไม่ได้ → ส่งขออนุมัติ → ผู้บริหารตีกลับ (เห็นเหตุผล) → ส่งใหม่ → อนุมัติ → ส่งงานได้
- [ ] ทดสอบยิง API ตรง (ไม่ผ่านหน้าเว็บ) ว่าข้ามขั้นตอนไม่ได้
