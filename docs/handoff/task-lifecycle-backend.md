# วงจรชีวิตงาน (Task lifecycle) — สิ่งที่ backend ต้องเพิ่ม

> เขียน 30 พ.ย. 2569 จาก mockup ที่ผู้ใช้ตกลงแล้ว (https://claude.ai/artifact/M91vCjCrTsUZwnuhRnVQvp)
> รวมทุกเรื่องที่หน้าเว็บทำหน้าตาไว้แต่ยังขึ้น "ยังไม่เปิดใช้งาน" ไว้ที่เดียว
> **แทนที่** ส่วน "ส่งต่อทั้งโครงการ / phase / งานหลัก" ใน `task-workflow-backend.md` §7 (ตัดออกแล้ว) — §1–§6 ของไฟล์นั้นยังใช้ได้
> ระบบอนุมัติโครงการยังอยู่ที่ `project-approval-backend.md` (ไฟล์นี้อ้างถึงแค่จุดที่เกี่ยวกัน)

⚠️ **ก่อนเริ่ม:** เครื่องพัฒนาต่อ DB จริง · migration ต้องรันเองก่อน push · push `main` = ขึ้นจริง (ดู CLAUDE.md §1)

---

## 0. สรุปสั้นๆ

| # | เรื่อง | ต้องมีอะไร |
|---|---|---|
| A | ย้ายการเปลี่ยนสถานะไปไว้ที่เซิร์ฟเวอร์ | endpoint `POST /:id/actions` + ประวัติงาน (`task_event`) |
| B | งานเดี่ยว (ไม่อยู่ในโปรเจกต์) | `project_id` ว่างได้ |
| C | งานส่วนตัว | `visibility` + กรองที่ `GET` |
| D | ไม่มีผู้ตรวจ → ปิดงานเอง | ผู้ตรวจว่างได้ + action `close_self` |
| E | งานสำคัญ 🚩 = หัวหน้าตรวจ แล้วผู้บริหารตรวจต่อ | `is_important` + `review_stage` |
| F | ส่งต่อข้ามแผนก | ตาราง `task_relay_leg` |
| G | หัวหน้าฝ่าย + ผู้แทนเมื่อลา | ช่องในโครงสร้างองค์กร |
| H | 10 กรณีในเมนู ⋯ ของงาน | actions + `task_request` |
| I | ผู้บริหารมอบ "โปรเจกต์" | ใช้ endpoint สร้างโครงการเดิม + ข้ามการอนุมัติ |

ลำดับที่แนะนำ: **A → D → E → B/C → H → G → F → I** (A เป็นฐานของทุกข้อ)

---

## 1. ปัญหาของหลังบ้านตอนนี้ (ต้องแก้ก่อน ไม่งั้นกฎใหม่บังคับไม่ได้)

1. **สถานะงานเปลี่ยนผ่าน `PUT /api/project-tasks/:id` ทั่วไป** — client ส่ง `status` อะไรมาก็ได้ เซิร์ฟเวอร์ไม่เช็คว่าใครทำขั้นไหน (เช่น คนทำส่ง `status:'done'` เองได้)
2. **ผู้ตรวจคนไหนก็กดผ่านได้** (`reviewer_employee_ids` เป็นรายชื่อ ใครคนหนึ่งผ่าน = เสร็จ) → ตรวจ 2 ขั้นทำไม่ได้
   - ตอนนี้หน้า "มอบหมายงาน" แก้ขัดไว้: งานสำคัญใส่ผู้ตรวจ = `[หัวหน้า, ผู้บริหาร]` (ใครผ่านก่อนก็จบ) — **ต้องเปลี่ยนเป็นข้อ E**
3. **งานแม่ปิดเองเมื่องานย่อยเสร็จครบ** (`recomputeAncestorStatuses`) → ผู้ใช้ตกลงว่า **งานแม่ต้องส่งตรวจเอง** เมื่องานย่อยครบ (ข้อ H9)
4. **สร้างงานแรกในโครงการ `draft` → โครงการเปลี่ยนเป็น `in_progress` เอง** (POST บรรทัด ~173) ข้ามการอนุมัติ — ลบตาม `project-approval-backend.md`
5. **`GET /api/project-tasks` ส่งทุกงานให้ทุกคน** → งานส่วนตัวหลุดได้ ต้องกรองที่ SQL (ข้อ C)
6. ประวัติงานไม่มี — เก็บแค่ `submission_note` / `review_note` ล่าสุด

---

## 2. ฐานข้อมูล (migration ใหม่ เริ่มเลข 052)

> ทุกคอลัมน์ใหม่ต้องมีค่าเริ่มต้นที่ทำให้งานเก่าทำงานเหมือนเดิม (หน้าเว็บบน `main` ยังใช้ตารางเดียวกัน)

### 052 `project_task` เพิ่มคอลัมน์
```sql
ALTER TABLE project_task
  MODIFY project_id VARCHAR(20) NULL,                          -- B งานเดี่ยว
  ADD COLUMN visibility VARCHAR(10) NOT NULL DEFAULT 'public',  -- C 'public' | 'private'
  ADD COLUMN is_important TINYINT(1) NOT NULL DEFAULT 0,        -- E 🚩
  ADD COLUMN review_stage TINYINT NOT NULL DEFAULT 0,           -- E 0=ยังไม่ส่ง 1=รอผู้ตรวจ 2=รอผู้บริหาร
  ADD COLUMN from_executive_id VARCHAR(64) NULL,                -- งานที่ผู้บริหารมอบ (ใครมอบ)
  ADD COLUMN cancelled_at DATETIME NULL,                        -- H2 ลบแบบเก็บประวัติ
  ADD COLUMN cancelled_by VARCHAR(64) NULL,
  ADD COLUMN cancel_reason TEXT NULL,
  ADD COLUMN current_leg INT NULL,                              -- F ขาปัจจุบันของงานส่งต่อ (NULL = ไม่ใช่งานส่งต่อ)
  ADD INDEX idx_task_visibility (visibility, creator_employee_id);
```
- สถานะ: เพิ่ม `'cancelled'` ใน `STATUSES` (ไม่ต้องแก้ schema — เป็น VARCHAR)
- `reviewer_employee_ids` ยังเป็น array แต่**ความหมายใหม่ = ผู้ตรวจขั้นที่ 1 คนเดียว** (หน้าเว็บส่งมา 1 คนแล้ว) · ผู้บริหารไม่อยู่ในรายการนี้ ใช้ `is_important` แทน
- FK `project_id → project ON DELETE CASCADE` ยังใช้ได้กับค่า NULL

### 053 `task_event` — ประวัติงาน (ทุก action เขียนที่นี่)
```sql
CREATE TABLE task_event (
  id VARCHAR(30) PRIMARY KEY,
  task_id VARCHAR(30) NOT NULL,
  actor_id VARCHAR(64) NULL,
  kind VARCHAR(30) NOT NULL,     -- created|started|submitted|passed|sent_back|approved|closed_self|flagged|unflagged|
                                 -- relay_next|relay_back|reopened|cancelled|reassigned|ext_requested|ext_decided|give_back_requested|moved
  note TEXT NULL,                -- เหตุผล / ข้อความส่งงาน
  data TEXT NULL,                -- JSON เสริม เช่น {"from":"E1","to":"E3"}, {"due":"2026-12-10"}
  created_at DATETIME NOT NULL,
  FOREIGN KEY (task_id) REFERENCES project_task(id) ON DELETE CASCADE,
  INDEX idx_event_task (task_id, created_at)
);
```

### 054 `task_relay_leg` — ส่งต่อข้ามแผนก (F)
```sql
CREATE TABLE task_relay_leg (
  task_id VARCHAR(30) NOT NULL,
  leg_no INT NOT NULL,                 -- 0, 1, 2 …
  division_id VARCHAR(30) NOT NULL,    -- org_division.id
  assignee_id VARCHAR(64) NULL,        -- คนทำขานี้ (ค่าตั้งต้น = หัวหน้า/ผู้แทนของฝ่าย)
  reviewer_id VARCHAR(64) NULL,        -- ผู้ตรวจขานี้ (ค่าตั้งต้น = หัวหน้า/ผู้แทนของฝ่าย)
  passed_at DATETIME NULL,
  PRIMARY KEY (task_id, leg_no),
  FOREIGN KEY (task_id) REFERENCES project_task(id) ON DELETE CASCADE
);
```

### 055 `task_request` — คำขอที่ต้องมีคนตอบ (H4 ขอเลื่อน, H5 ขอคืนงาน)
```sql
CREATE TABLE task_request (
  id VARCHAR(30) PRIMARY KEY,
  task_id VARCHAR(30) NOT NULL,
  kind VARCHAR(20) NOT NULL,           -- 'extension' | 'give_back'
  requester_id VARCHAR(64) NOT NULL,
  new_due_date DATE NULL,              -- extension
  reason TEXT NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'pending',  -- pending|approved|rejected|withdrawn
  decided_by VARCHAR(64) NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  FOREIGN KEY (task_id) REFERENCES project_task(id) ON DELETE CASCADE
);
```
(ไม่ใช้ `change_request` เดิม เพราะอันนั้นคือ "ขอแก้/ลบงานของคนอื่น" ความหมายต่างกัน)

### 056 หัวหน้าฝ่าย + ผู้แทน (G)
```sql
ALTER TABLE org_division
  ADD COLUMN head_employee_id VARCHAR(64) NULL,
  ADD COLUMN deputy_employee_id VARCHAR(64) NULL;
ALTER TABLE employee
  ADD COLUMN on_leave_until DATE NULL;   -- NULL = ไม่ได้ลา
```
- ตอนนี้หน้าเว็บ**เดา**หัวหน้าจากตำแหน่งที่มีคำว่า "หัวหน้า" ในฝ่ายเดียวกัน → พอมีคอลัมน์นี้ให้ API `employees`/`org-structure` ส่ง `headEmployeeId` / `deputyEmployeeId` แล้วหน้าเว็บเลิกเดา
- ต้องมีหน้าตั้งค่าให้ superadmin/ผู้บริหารเลือกหัวหน้า/ผู้แทน (หน้าเว็บยังไม่มี — รอบหน้า)

### 057 คำขอเปิดโครงการอีกครั้ง (H10)
ใช้ตาราง `project_approval` จาก `project-approval-backend.md` โดยเพิ่ม `kind = 'reopen'` (ไม่ต้องสร้างตารางใหม่)

---

## 3. การเปลี่ยนสถานะ — ย้ายไปที่เซิร์ฟเวอร์ (A)

**Endpoint ใหม่:** `POST /api/project-tasks/:id/actions` body `{ action, note?, data? }`
ทุก action: เช็คสิทธิ์ → อัปเดตงานใน transaction → เขียน `task_event` → ส่งแจ้งเตือน → คืนงานที่อัปเดตแล้ว

แล้ว **`PUT /:id` ต้องไม่รับ `status`, `review_stage`, `is_important`, `cancelled_*`, `current_leg` อีก** (ไม่สนใจค่าที่ส่งมา) — ใช้แก้แค่ชื่อ/รายละเอียด/วันที่/เช็คลิสต์/ความเร่งด่วน/คน

### ตารางสถานะ

```
todo ──start──▶ in_progress ──submit──▶ review(stage 1) ──pass──▶ done                (งานทั่วไป)
                     ▲                      │      └──pass + สำคัญ──▶ review(stage 2) ──approve──▶ done
                     └──────send_back───────┘                            │
                     ▲                                                    │
                     └──────────────send_back (ผู้บริหาร)─────────────────┘
ไม่มีผู้ตรวจ:  todo / in_progress ──close_self──▶ done
ทุกสถานะ (ยกเว้น done บางกรณี) ──cancel──▶ cancelled
done ──reopen──▶ in_progress (มี review_note = เหตุผล → หน้าเว็บโชว์ "ต้องแก้ไข")
```

### actions และสิทธิ์

| action | ใครทำได้ | จาก → ไป | หมายเหตุ |
|---|---|---|---|
| `start` | คนทำ | todo → in_progress | |
| `submit` | คนทำ | in_progress → review, stage 1 | `note` = บันทึกถึงผู้ตรวจ · **ถ้ามีงานย่อยที่ยังไม่ done → 409** (H9) · ไม่มีผู้ตรวจ → 409 ให้ใช้ `close_self` · ถ้าคนทำ = ผู้ตรวจ และงานสำคัญ → ข้ามไป stage 2 เลย (H6) |
| `pass` | ผู้ตรวจขั้น 1 | review/1 → done หรือ review/2 (ถ้า `is_important`) | งานส่งต่อ: ดูข้อ F · ถ้าผู้ตรวจเป็นผู้บริหารเอง → done (ไม่ซ้ำขั้น) |
| `approve` | ผู้บริหารคนที่มอบงาน (`from_executive_id`) · ถ้าไม่มี = ผู้บริหารคนไหนก็ได้ | review/2 → done | แบบ ข (ข้อ 6) |
| `send_back` | ผู้ตรวจของขั้นปัจจุบัน | review → in_progress | `note` บังคับ → เก็บใน `review_note` · stage กลับเป็น 0 |
| `close_self` | คนทำ (เมื่อไม่มีผู้ตรวจ) หรือคนทำ = ผู้ตรวจและไม่สำคัญ | todo/in_progress → done | H6 |
| `flag` / `unflag` | ผู้บริหาร · เจ้าของโปรเจกต์ (งานในโปรเจกต์) · หัวหน้าฝ่ายของคนทำ (งานเดี่ยว) | ตั้ง `is_important` | **ห้ามกดธงงานของตัวเอง** · ห้ามกับงานส่วนตัว · ตั้งธงตอน done (ผ่านหัวหน้าแล้ว) → ไป review/2 เลย · เอาธงออกตอน review/2 = ผู้บริหารเท่านั้น → done |
| `cancel` | คนสร้าง · คนมอบ (`from_executive_id`) · ผู้ตรวจ · เจ้าของโปรเจกต์ · หัวหน้าฝ่ายของคนทำ | → cancelled | H2 (ดูข้อ 5) |
| `reopen` | ผู้ตรวจ · เจ้าของโปรเจกต์ · คนสร้าง · ผู้บริหาร | done → in_progress | `note` บังคับ |
| `reassign` | คนมอบ · ผู้ตรวจ · เจ้าของโปรเจกต์ · หัวหน้าฝ่ายของคนทำ · ผู้บริหาร (ถ้างานจากผู้บริหาร) | เปลี่ยน `assignee_employee_ids` | `data.to` ต้องอยู่ในทีมโปรเจกต์ (งานเดี่ยว = ใครก็ได้) · ปิดคำขอคืนงานที่ค้าง |
| `request_extension` | คนทำ | — | สร้าง `task_request(kind='extension')` |
| `decide_extension` | ผู้ตรวจ หรือคนมอบ | — | approved → อัปเดต `due_date` |
| `request_give_back` | คนทำ | — | สร้าง `task_request(kind='give_back')` → คนมอบ/ผู้ตรวจไป `reassign` |
| `relay_add` | คนทำ/ผู้ตรวจขาปัจจุบัน | — | เพิ่มแผนกต่อท้ายระหว่างทาง |
| `relay_back` | คนทำ/ผู้ตรวจขาปัจจุบัน (ขาที่ 2 ขึ้นไป) · ผู้บริหารตอน review/2 | ย้อน 1 ขา → in_progress | `note` บังคับ |
| `make_public` | คนสร้าง | visibility private → public | H8 |
| `move_to_project` | คนสร้าง | ตั้ง `project_id` | H8 · ต้องเป็นสมาชิกโปรเจกต์นั้น |

**"คนทำ"** = อยู่ใน `assignee_employee_ids` · **"ผู้ตรวจ"** = อยู่ใน `reviewer_employee_ids` · ใช้ `req.actorId` เสมอ (ไม่ใช้ค่าจาก body)

---

## 4. งานเดี่ยว / งานส่วนตัว / ไม่มีผู้ตรวจ (B, C, D)

- **POST** รับ `projectId` ว่างได้ (= งานเดี่ยว) · `visibility: 'private'` ได้เฉพาะงานเดี่ยว · `reviewerEmployeeIds` ว่างได้เฉพาะงานเดี่ยว (งานในโปรเจกต์ต้องมีผู้ตรวจ 1 คน — หน้าเว็บบังคับแล้ว ให้เซิร์ฟเวอร์บังคับด้วย)
- **งานส่วนตัว** เห็นได้แค่ คนสร้าง + คนทำ — **ผู้บริหารก็ไม่เห็น** · กรองใน SQL ของ `GET /api/project-tasks`:
  ```sql
  WHERE (visibility = 'public'
         OR creator_employee_id = ?
         OR JSON_CONTAINS(COALESCE(assignee_employee_ids,'[]'), JSON_QUOTE(?)))
  ```
  และทุก route ที่อ่านงานรายตัว (`/:id`, `/:id/comments`, การแจ้งเตือน, ค้นหา) ต้องเช็คแบบเดียวกัน → 404 ถ้าไม่มีสิทธิ์
- งานส่วนตัว: ห้ามติดธง · ห้ามส่งต่อแผนก
- **โปรเจกต์ตั้งเป็นส่วนตัวไม่ได้แล้ว** (ยกเลิกข้อ 25 พ.ย.) · นัดประชุมส่วนตัวยังมีอยู่ (แยกเรื่อง)
- งานเดี่ยวไม่มีโฟลเดอร์ Drive ของโปรเจกต์ → ไฟล์แนบไปอยู่ "ส่วนตัว" ของคนสร้าง
- รายงานภาพรวมบริษัทไม่นับงานส่วนตัว

---

## 5. ลบงาน = ลบจริง หรือ เก็บประวัติ (H2)

ผู้ใช้ตกลงให้มีปุ่มเดียว "ลบงาน":
- **ยังไม่มีใครทำอะไร** (status `todo`, ไม่มี `task_event` นอกจาก `created`, ไม่มีคอมเมนต์/ไฟล์) → `DELETE /:id` ลบจริงเหมือนเดิม
- **เริ่มทำ/ส่ง/มีความคืบหน้าแล้ว** → action `cancel` + เหตุผลบังคับ → `status='cancelled'` เก็บไว้ · หน้าเว็บโชว์ในแท็บ "ลบแล้ว" ดูได้อย่างเดียว
- งานที่ `cancelled` ไม่นับเป็นงานค้าง ไม่เข้ารายงาน ไม่แจ้งเตือนกำหนดส่ง
- เซิร์ฟเวอร์เป็นคนตัดสินว่า "ลบจริงได้ไหม" → `DELETE` คืน 409 `{ requiresReason: true }` ถ้าต้อง cancel แทน

---

## 6. งานสำคัญ 🚩 / ตรวจ 2 ขั้น (E)

- กฎผู้บริหาร (30 พ.ย.): **ไม่สำคัญ = หัวหน้า/ผู้ตรวจตรวจคนเดียวจบ · สำคัญ = ผู้ตรวจผ่านแล้วส่งต่อผู้บริหารตรวจ**
- **ใคร approve ขั้น 2 (ตกลงแล้ว 30 พ.ย. — แบบ ข):** งานที่ผู้บริหารมอบ (`from_executive_id` มีค่า) → **เฉพาะผู้บริหารคนที่มอบ** approve / ส่งกลับได้ · งานที่ไม่มีผู้บริหารมอบ (เช่น เจ้าของโปรเจกต์ติดธงเอง) → ผู้บริหารคนไหนก็ได้ · ถ้าผู้บริหารคนที่มอบลาออก/ถูกลบ → ผู้บริหารคนอื่นรับช่วง · (ทางสำรองถ้าค้างนาน เช่น 2 วันแล้วให้อีกคนกดแทน — ยังไม่ตัดสิน)
- งานจากหน้า "มอบหมายงาน":
  - มอบให้คน: `assignee = [คน]`, `reviewer = [ผู้ตรวจที่ผู้บริหารเลือก]`, `is_important` ตามปุ่ม, `from_executive_id = ผู้บริหาร`
  - มอบให้หัวหน้าฝ่าย: `assignee = [หัวหน้า/ผู้แทน]`, สำคัญ → `reviewer = []` + `is_important=1` (ส่งแล้วไปผู้บริหารเลย) · ทั่วไป → `reviewer = [หัวหน้าเอง]` (ปิดเองได้)
- **หน้าเว็บต้องแก้ตาม (หลังหลังบ้านเสร็จ):** `AssignView.tsx` เลิกใส่ผู้บริหารใน `reviewerEmployeeIds`

---

## 7. ส่งต่อข้ามแผนก (F)

ตัวอย่าง: การตลาด → ออกแบบ → IT
- ตอนสร้าง: `relay: [divisionId, …]` (แผนกแรก = แผนกของคนทำ) → สร้าง `task_relay_leg` ขา 0..n · `current_leg = 0`
- `pass` ที่ขา k (ไม่ใช่ขาสุดท้าย) → `passed_at` ขา k · `current_leg = k+1` · คนทำ/ผู้ตรวจของงาน = ของขา k+1 (หัวหน้า/ผู้แทนแผนกนั้น) · status → todo · แจ้งหัวหน้าแผนกถัดไป
- `pass` ขาสุดท้าย → done หรือ review/2 ถ้าสำคัญ
- หัวหน้าที่ถืองานอยู่ "มอบต่อให้ลูกทีม" = `reassign` ภายในขา (ตัวเองยังเป็นผู้ตรวจขานั้น)
- `relay_back` → ย้อนไปขา k-1 เป็น in_progress + review_note
- ผู้บริหาร `send_back` ตอน review/2 ของงานส่งต่อ → กลับไปขาสุดท้าย

---

## 8. หัวหน้าลา / ไม่มีหัวหน้า (G, H7)

ฟังก์ชันเดียวใช้ทุกที่ `resolveDivisionHead(divisionId)`:
1. หัวหน้าไม่ลา (`on_leave_until` ว่างหรือผ่านไปแล้ว) → หัวหน้า
2. ไม่งั้น → ผู้แทน (ถ้ามีและไม่ลา)
3. ไม่งั้น → ผู้บริหาร (คนแรก)

ใช้ตอน: มอบให้หัวหน้าฝ่าย · ส่งต่อแผนก · หาคนกดธงงานเดี่ยว

---

## 9. 10 กรณีในเมนู ⋯ — โยงกับ action

| # | กรณี | action |
|---|---|---|
| H1 | ส่งกลับแผนกก่อนหน้า | `relay_back` |
| H2 | ลบงาน (เก็บประวัติ) | `cancel` / `DELETE` |
| H3 | เปิดงานใหม่ | `reopen` |
| H4 | ขอเลื่อนกำหนดส่ง | `request_extension` / `decide_extension` |
| H5 | ขอคืนงาน / เปลี่ยนคนทำ | `request_give_back` / `reassign` |
| H6 | คนทำ = ผู้ตรวจ | `close_self` (ทั่วไป) / `submit` → stage 2 (สำคัญ) |
| H7 | หัวหน้าลา | ข้อ 8 |
| H8 | เปลี่ยนเป็นสาธารณะ / ย้ายเข้าโปรเจกต์ | `make_public` / `move_to_project` |
| H9 | งานแม่ส่งไม่ได้ถ้างานย่อยยังไม่ครบ | เช็คใน `submit` + **เลิก** `recomputeAncestorStatuses` เปลี่ยนงานแม่เป็น done เอง (ยังเปลี่ยน todo → in_progress ตอนมีงานย่อยแรกได้) |
| H10 | เปิดโครงการที่ปิดแล้วอีกครั้ง | ผู้บริหาร: `PUT /api/projects/:id` status → in_progress ได้เลย · เจ้าของ: สร้าง `project_approval(kind='reopen')` เข้าคิวรออนุมัติ |

---

## 10. ผู้บริหารมอบ "โปรเจกต์" (I)

- ใช้ `POST /api/projects` เดิม · ผู้บริหารสร้าง = `in_progress` ทันที ไม่ต้องอนุมัติ
- คนแรกที่เลือก = `ownerEmployeeIds`, ที่เหลือ = `memberEmployeeIds` · มอบให้หัวหน้าฝ่าย = หัวหน้าเป็นเจ้าของ
- เก็บ `from_executive_id` ที่ตาราง `project` ด้วย (ใช้แสดงในตาราง "งานที่ฉันมอบหมาย") — เพิ่มคอลัมน์ใน migration 052 ได้

---

## 11. การแจ้งเตือน (ใช้ตาราง `notification` เดิม)

| เหตุการณ์ | แจ้งใคร |
|---|---|
| สร้าง/มอบงาน · `reassign` | คนทำใหม่ |
| `submit` | ผู้ตรวจขั้น 1 (หรือผู้บริหารถ้าข้ามไป stage 2) |
| `pass` → stage 2 | ผู้บริหาร (+ คนทำ: "ผ่านหัวหน้าแล้ว รอผู้บริหาร") |
| `pass`/`approve` → done | คนทำ (+ คนมอบถ้าเป็นงานจากผู้บริหาร) |
| `send_back` · `relay_back` · `reopen` | คนทำ พร้อมเหตุผล |
| `flag` | คนทำ ("งานนี้ถูกตั้งเป็นงานสำคัญ") |
| `relay` ไปขาถัดไป | หัวหน้าแผนกถัดไป |
| `request_extension` / `request_give_back` | ผู้ตรวจ + คนมอบ |
| ตอบคำขอ | คนขอ |
| `cancel` | คนทำ + ผู้ตรวจ |

- **งานส่วนตัวห้ามสร้างแจ้งเตือนถึงคนอื่น** นอกจากคนทำ
- LINE: ส่งเฉพาะรายการคงที่ (รอผู้บริหารยืนยัน) — ดู CLAUDE.md 25 พ.ย. ข้อ 1ข

---

## 12. หน้าเว็บที่ต้องแก้หลังหลังบ้านเสร็จ (ตอนนี้ขึ้น `NOT_READY`)

- `lib/api.ts`: เพิ่ม `taskAction(id, action, note?, data?)` → ใช้แทนการ `PUT status` ทุกที่ (`TaskWorkflowView`, `TaskPopup`, `ApprovalQueue`, บอร์ด)
- `ProjectTaskItem` เพิ่ม `visibility`, `isImportant`, `reviewStage`, `fromExecutiveId`, `cancelledAt/By/Reason`, `relay`, `currentLeg`, `events`
- ฟอร์มเพิ่มงาน: ช่องโปรเจกต์ "ไม่ผูกโปรเจกต์ (งานเดี่ยว)" · สาธารณะ/ส่วนตัว · "ไม่มีผู้ตรวจ" · ส่งต่อแผนก · ปุ่มธง
- ป๊อปอัพงาน: เมนู ⋯ (10 กรณี) · ประวัติจาก `task_event` · ป้าย "สำคัญ"
- งานทั้งหมด: แท็บ "งานส่วนตัว" · "ลบแล้ว" · ตัวกรองงานเดี่ยว
- `AssignView`: เลิกใส่ผู้บริหารเป็นผู้ตรวจ · เปิด "โปรเจกต์" · เลิกเดาหัวหน้า
- `lib/approvalQueue.ts`: คิวผู้บริหาร = งาน `review_stage=2` + คำขอเลื่อน/คืนงาน + คำขอเปิดโครงการ

---

## 13. ลำดับขึ้นระบบ (ระวัง: DB ใช้ร่วมกับระบบจริง)

1. เขียน migration 052–057 → **ทดสอบบน DB สำรองก่อน** (สำรองแบบ `C:\Users\User\WongWorkpath-backups\`)
2. รัน migration บน DB จริง — ทุกคอลัมน์มีค่าเริ่มต้น หน้าเว็บบน `main` ยังทำงานได้
3. ขึ้น backend ที่รับ action ใหม่ **แต่ยังรับ `PUT status` แบบเดิมไว้ชั่วคราว** (หน้าเว็บเก่ายังใช้)
4. ขึ้นหน้าเว็บใหม่ที่ใช้ action
5. ปิดการรับ `status` ใน `PUT` (ขั้นนี้คือที่ทำให้กฎปลอดภัยจริง)
6. ข้อมูลทดสอบชื่อขึ้นต้น `E2E_` และลบทิ้งทุกครั้ง

---

## 14. คำถามที่ยังต้องถามผู้ใช้ / ผู้บริหาร

- ~~ผู้บริหาร approve ขั้น 2 ได้ทุกคน หรือเฉพาะคนที่มอบงาน~~ → ตอบแล้ว: เฉพาะคนที่มอบ (แบบ ข) · ยังค้าง: มีทางสำรองเมื่อค้างนานไหม
- เลือกคนทำหลายคน: ตอนนี้ = คนละ 1 งาน (ยังมีงานเก่าที่มีหลายคนในงานเดียว — ให้คงไว้ไหม)
- งานที่ผู้ตรวจลาออก/ถูกลบ: ใครรับช่วง (เสนอ: เจ้าของโปรเจกต์ → หัวหน้าฝ่าย)
- ผู้ตรวจข้ามแผนก (คนนอกทีมโปรเจกต์) เห็นงานอื่นในโปรเจกต์ไหม
- รายการที่ส่งเข้า LINE
- Phase: โครงการเดิมต่อ หรือสร้างใหม่แล้วลิงก์กัน (ยังไม่อยู่ในไฟล์นี้)

## Checklist

- [ ] 052–057 migration + ทดสอบบน DB สำรอง
- [ ] `POST /:id/actions` + สิทธิ์ตามตารางข้อ 3 + `task_event`
- [ ] `PUT` เลิกรับฟิลด์สถานะ (หลังหน้าเว็บย้ายแล้ว)
- [ ] กรองงานส่วนตัวทุก route ที่อ่านงาน
- [ ] `submit` เช็คงานย่อย + เลิกปิดงานแม่อัตโนมัติ
- [ ] ลบ auto-promote `draft → in_progress`
- [ ] `resolveDivisionHead` + หน้าตั้งหัวหน้า/ผู้แทน
- [ ] relay legs
- [ ] `task_request` (เลื่อน / คืนงาน)
- [ ] แจ้งเตือนตามข้อ 11
- [ ] หน้าเว็บตามข้อ 12
