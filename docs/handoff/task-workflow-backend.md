# Template การส่งงาน (Task workflow): งานที่ backend ต้องเพิ่ม

> สถานะ: **frontend ทำเสร็จแล้วบน branch `redesign`** · backend **ยังไม่ได้ทำ** (รอพี่) · ฐานข้อมูล **ยังไม่ได้แตะ**
> เขียนเมื่อ 2569-11-10

## 1. Requirement

ตอนสร้างงานจะเลือก **"รูปแบบการส่งงาน"** ได้ทีละงาน (`AddTaskModal`) งานที่ไม่ได้เลือกยังใช้ flow เดิม (ส่งงาน → ผู้ตรวจ ผ่าน/ส่งกลับ → เสร็จ)

**Template 1 คือ `single_submit` "ส่งงานครั้งเดียว — ตรวจผ่านแล้วจบงาน"** (ฝั่งไอที) มี 3 ขั้น:

```
1 ส่งงาน (ผู้รับผิดชอบ) ──▶ 2 หัวหน้า/พี่ในทีมตรวจ (reviewerEmployeeIds คนใดคนหนึ่ง)
        ▲                          │ ผ่าน                      │ ไม่ผ่าน + เหตุผล
        │                          ▼                           │
        │                 3 ผู้บริหารอนุมัติ (account_type = 'executive' คนใดคนหนึ่ง)
        │                          │ อนุมัติ → เสร็จ (done, progress 100)
        └──────────────────────────┴─ ไม่ผ่าน + เหตุผล → กลับขั้น 1 (status in_progress, reviewNote = เหตุผล)
```

- ส่งใหม่หลังถูกส่งกลับ → เริ่มที่ขั้น 2 อีกครั้งเสมอ (ไม่ข้ามไปขั้น 3 แม้ผู้บริหารเป็นคนส่งกลับ)
- ผู้บริหารมีได้ไม่เกิน 2 คน ใครกดก่อนก็มีผล (เหมือนระบบอนุมัติโครงการ)

## 2. ที่ frontend ทำไว้แล้ว

| ไฟล์ | ทำอะไร |
|---|---|
| `src/lib/taskWorkflow.ts` | นิยาม template, `workflowStep(task)` (ขั้นปัจจุบันคำนวณจาก `status` + `approvalStage`) และ type `WorkflowEvent` |
| `src/components/projectBoard/types.ts` | `ProjectTaskItem` เพิ่ม `workflowTemplate`, `approvalStage`, `workflowHistory` (**response ต้องส่ง 3 ฟิลด์นี้กลับมา**) |
| `src/lib/api.ts` (ท้ายไฟล์) | `workflowReviewPass`, `workflowExecutiveDecide` เป็นสัญญา API ในหัวข้อ 4 |
| `src/components/projectBoard/TaskWorkflowView.tsx` | หน้า "ส่งงาน/ตรวจงาน/อนุมัติ" (`/tasks?work=<taskId>`) มีแถบขั้นตอน, ฟอร์มส่งงาน, ตรวจงาน, อนุมัติ, ผลลัพธ์ และประวัติ ถ้า API ตอบ 404/503 จะขึ้นว่า "ขั้นนี้ยังไม่เปิดใช้งาน" |
| `AddTaskModal.tsx` | ช่อง "รูปแบบการส่งงาน" ส่ง `workflowTemplate` ไปกับ `POST/PUT /api/project-tasks` |
| `MyWorkPanel.tsx` | แท็บ "ต้องตรวจ" ของผู้บริหารจะรวมงานที่ `approvalStage = 'executive'` ด้วย |

**ตอนนี้ server ยังไม่เก็บ `workflowTemplate`** งานจริงทุกงานจึงโหลดมาแบบไม่มี template และใช้ flow เดิม 2 ขั้น ซึ่งใช้งานได้จริงอยู่แล้ว

## 3. ฐานข้อมูล (migration ใหม่, ยังไม่ได้เขียน/รัน)

```sql
ALTER TABLE project_task
  ADD COLUMN workflow_template VARCHAR(32) NULL,          -- 'single_submit' | NULL
  ADD COLUMN approval_stage    VARCHAR(16) NULL;          -- 'executive' ระหว่างรอผู้บริหาร, NULL ตอนอื่น

CREATE TABLE project_task_workflow_event (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  task_id     VARCHAR(64) NOT NULL,
  actor_id    VARCHAR(64) NOT NULL,                       -- employee.id (จาก token เท่านั้น)
  action      VARCHAR(32) NOT NULL,                       -- submit | review_pass | review_reject | executive_approve | executive_reject
  note        TEXT NULL,
  file_ids    JSON NULL,                                  -- LinkedDoc ids ที่แนบรอบนั้น (เฉพาะ submit)
  created_at  DATETIME NOT NULL,
  INDEX (task_id),
  FOREIGN KEY (task_id) REFERENCES project_task(id) ON DELETE CASCADE
);
```

## 4. API

**Route เดิม `PUT /api/project-tasks/:id` (ใช้อยู่แล้ว ต้องปรับเพิ่ม):**
- รับ/คืน `workflowTemplate` (validate ว่าเป็น `'single_submit'` หรือ null) ทั้งตอน POST และ PUT
- ทุกครั้งที่ status เปลี่ยนเป็น `review` (ส่งงาน) ให้บันทึก event `submit` และ **ตั้ง `approval_stage = NULL`**
- ทุกครั้งที่ผู้ตรวจส่งกลับ (`review` → `in_progress` + `reviewNote`) ให้บันทึก event `review_reject`
- **งานที่มี template ห้ามเปลี่ยน `review` → `done` ผ่าน PUT ตรงๆ** (ต้องผ่านขั้นผู้บริหาร) ให้ตอบ 409
- ทุก response ของงานต้องมี `workflowTemplate`, `approvalStage`, `workflowHistory` (event เรียงจากเก่าไปใหม่: `{ at: 'YYYY-MM-DD HH:mm', actorId, action, note?, fileIds? }`)

**Route ใหม่ (ทุกตัวคืน `ProjectTaskItem` ที่อัปเดตแล้ว):**

| Route | ใครเรียกได้ | ทำอะไร |
|---|---|---|
| `POST /api/project-tasks/:id/workflow/review-pass` `{ note? }` | คนที่อยู่ใน `reviewer_employee_ids` + งานมี template + `status = 'review'` + `approval_stage IS NULL` | ตั้ง `approval_stage = 'executive'` (status ยังเป็น `review`) + event `review_pass` + แจ้งเตือนผู้บริหารทุกคน |
| `POST /api/project-tasks/:id/workflow/executive-approve` `{ note? }` | `account_type = 'executive'` + `approval_stage = 'executive'` | `status = 'done'`, `progress = 100`, `approval_stage = NULL` + event `executive_approve` + แจ้งผู้รับผิดชอบและผู้ตรวจ |
| `POST /api/project-tasks/:id/workflow/executive-reject` `{ note }` (บังคับ) | เหมือนบรรทัดบน | `status = 'in_progress'`, `review_note = note`, `approval_stage = NULL` + event `executive_reject` + แจ้งผู้รับผิดชอบและผู้ตรวจ |

ไม่มีสิทธิ์ให้ตอบ 403 ส่วนสถานะไม่ตรงขั้นให้ตอบ 409 พร้อม `message` ภาษาไทย (หน้าเว็บจะแสดงข้อความนั้นตรงๆ)

## 5. การแจ้งเตือน

ตอนนี้หน้าเว็บสร้างแจ้งเตือน "มีงานรอตรวจ" กับ "ผลการตรวจ" เองใน `handleUpdateProjectTask` ส่วนขั้นใหม่ (ส่งต่อผู้บริหาร, ผู้บริหารอนุมัติ/ส่งกลับ) **ให้ server สร้างแจ้งเตือนเอง** ใน route ข้างบน (category `review`, `linkType: 'project'`, `linkId: projectId`)

## 6. ลำดับ deploy

1. รัน migration หัวข้อ 3 บน DB ก่อน
2. แล้วค่อย deploy backend (push `main` = VPS deploy ทันที แต่ไม่รัน migration ให้ ดู CLAUDE.md)
3. frontend ไม่ต้องแก้อะไรเพิ่ม พอ API ตอบได้ ขั้นผู้บริหารจะใช้งานได้เอง

---

## 7. Template 2: `handoff` "ส่งต่อเป็น phase: ตรวจผ่านแล้วส่งให้คนถัดไปทำต่อ"

> ⚠️ **ยกเลิกแล้ว (30 พ.ย. 2569)** — ผู้ใช้ตัด "ส่งต่อทั้งโครงการ / งานหลัก" ออก แทนด้วย **ส่งต่อข้ามแผนก** และ **งานสำคัญ 🚩 (ตรวจ 2 ขั้น)** ดู `task-lifecycle-backend.md` · เก็บส่วนนี้ไว้อ้างอิงเท่านั้น อย่าทำตาม

ตอนสร้างงานจะกำหนด **ลำดับ phase** ไว้ล่วงหน้า (อย่างน้อย 2 phase) แต่ละ phase มี `{ name, assigneeIds, dueDateISO }` (เช่น Design → Development → Testing)

> ⚠️ **เปลี่ยนเมื่อ 2569-11-16 (ผู้ใช้ตัดสินแล้ว): ผู้บริหารตรวจครั้งเดียวตอนท้าย ไม่ได้ตรวจทุก phase**
> ของเดิมที่เขียนไว้ว่า "ทุก phase วนรอบ ส่งงาน → หัวหน้าตรวจ → ผู้บริหารอนุมัติ" **ยกเลิก** ใช้ลำดับข้างล่างแทน

ลำดับ (ตัวอย่าง 2 phase ตามดีไซน์): `เน็ตส่งงาน → หัวหน้าตรวจ → หัวหน้า(คนทำ phase 2)ทำต่อและส่งงาน → ผู้บริหารตรวจ`

```
phase 1 ส่งงาน → หัวหน้าตรวจ → phase 2 ทำต่อและส่งงาน → หัวหน้าตรวจ → … → phase สุดท้าย ส่งงาน → ผู้บริหารตรวจ → เสร็จ
```

- **ส่งงาน phase ที่ยังไม่ใช่ phase สุดท้าย** → `status = 'review'` ให้หัวหน้า (`reviewer_employee_ids`) ตรวจ (เหมือนเดิม)
- **หัวหน้ากดผ่าน (`review-pass`) ใน phase ที่ยังไม่ใช่ phase สุดท้าย** → **ไม่ต้องไปผู้บริหาร** ให้ `current_phase + 1`, `status = 'todo'` (หรือ `in_progress` ถ้าถึงวันเริ่มแล้ว), ล้าง `review_note` / `submission_note` แล้ว**แจ้งเตือนคนทำ phase ถัดไป** ("งานถูกส่งต่อมาให้คุณ: Phase N")
- **ส่งงาน phase สุดท้าย** → ข้ามหัวหน้า ไปที่ผู้บริหารเลย: `status = 'review'` + `approval_stage = 'executive'` + แจ้งเตือนผู้บริหารทุกคน
- **ผู้บริหารอนุมัติ** (มีครั้งเดียว ตอนท้าย) → `status = 'done'`, `progress = 100`
- **ส่งกลับ** (หัวหน้าหรือผู้บริหาร) → อยู่ phase เดิม กลับไปขั้นส่งงานของคนทำ phase นั้น พร้อมเหตุผล
- **งานที่ไม่มี `phases` แต่เป็นแบบส่งต่อ** หน้าเว็บถือว่ามี 2 phase: phase 1 = ผู้รับผิดชอบงาน, phase 2 = หัวหน้าที่ตรวจ (`reviewer_employee_ids`) — หัวหน้าตรวจแล้วรับไปทำต่อเอง ถ้า server จะรองรับเคสนี้ให้ใช้กติกาเดียวกัน

**ฐานข้อมูลเพิ่ม (ต่อจากหัวข้อ 3):**

```sql
ALTER TABLE project_task
  ADD COLUMN phases        JSON NULL,               -- [{ "name": "Design", "assigneeIds": ["E1"], "dueDateISO": "2026-11-07" }, ...]
  ADD COLUMN current_phase INT NOT NULL DEFAULT 0;  -- 0-based
ALTER TABLE project_task_workflow_event
  ADD COLUMN phase INT NULL;                        -- phase ที่ event นั้นเกิด
```

**API:**
- `POST/PUT /api/project-tasks` รับ/คืน `phases` และคืน `currentPhase` ด้วย (หน้าเว็บส่ง `assigneeEmployeeIds` = ทุกคนจากทุก phase มาให้แล้ว)
- **ส่งงาน (status → `review`) ได้เฉพาะคนใน `phases[current_phase].assigneeIds`** คนอื่นตอบ 403
- `review-pass` ใช้ route เดิม server เป็นคนตัดสิน: phase กลางๆ → เลื่อน phase · (phase สุดท้ายจะไม่มีขั้นหัวหน้า เพราะส่งตรงไปผู้บริหาร)
- `executive-approve` ใช้ได้เฉพาะตอน `approval_stage = 'executive'` (phase สุดท้าย) → จบงาน
- ทุก event ต้องมี `phase` และ response `workflowHistory[].phase` ด้วย เพราะหน้าเว็บใช้ค่านี้แสดง timeline ย้อนหลังของแต่ละ phase

---

## 8. เทมเพลตระดับโครงการ (สร้างโครงการใหม่ → เลือกตำแหน่ง → เลือกเทมเพลต)

ตอนสร้างโครงการ ผู้ใช้เลือก **ตำแหน่ง/แผนก** แล้วเลือก **เทมเพลต** ได้ 3 แบบ คือ `single` (งานส่งครั้งเดียว), `handoff` (งานส่งต่อ), `recurring` (งานประจำ เช่น `it-weekly-meeting`, `it-system-test`, `it-backup`)

**ตอนนี้หน้าเว็บจำค่านี้ไว้ใน localStorage ของเบราว์เซอร์คนสร้างชั่วคราว** (`src/lib/projectTemplates.ts`) คนอื่นจึงไม่เห็น ต้องย้ายมาเก็บที่ server:

```sql
ALTER TABLE project
  ADD COLUMN workflow_template   VARCHAR(16) NULL,   -- 'single' | 'handoff' | 'recurring'
  ADD COLUMN template_id         VARCHAR(64) NULL,   -- เทมเพลตย่อยของแผนก (ถ้ามี)
  ADD COLUMN template_department VARCHAR(255) NULL;  -- ตำแหน่ง/แผนกที่เลือกตอนสร้าง
```

- `POST /api/projects` รับ `workflowTemplate`, `templateId`, `templateDepartment` แล้ว `GET` คืนค่าทั้ง 3 กลับมาใน ProjectRow
- พอ server มีค่านี้แล้ว ให้แจ้งทีม frontend เพื่ออ่านจาก ProjectRow แทน localStorage แล้วลบ `projectTemplates.ts`
- งานในโครงการที่เป็น `single` / `handoff` หน้าเว็บจะตั้ง `workflowTemplate` ของงานใหม่ให้ตรงกันเอง ส่วน `recurring` (รอบงานประจำ หัวข้อ ผลทดสอบ ฯลฯ) จะเขียนสเปกแยกเมื่อออกแบบหน้ารอบงานเสร็จ
