# เช็คลิสต์ขึ้นระบบจริง: รีดีไซน์ SYNCZAG (branch `redesign` → `main`)

> เตรียมเมื่อ 3 ธ.ค. 2569 · push `main` = เว็บ (Vercel) และ backend (VPS ผ่าน GitHub Actions) ขึ้นจริงทันที

## สรุปสั้น

| เรื่อง | สถานะ |
|---|---|
| โครงสร้าง DB ที่ต้องใช้ (migration 052–061) | ✅ อยู่ใน DB จริงครบแล้ว (เช็คแบบอ่านอย่างเดียว 3 ธ.ค.) · ทุกอันเพิ่มอย่างเดียว เว็บเก่ายังใช้ได้ |
| ค่าตั้งค่า (env) บน VPS | ✅ ไม่ต้องเพิ่ม: backend ใหม่ใช้ชุดเดิมทุกตัว |
| `main` มีงานใหม่ที่ชนกันไหม | ✅ ไม่มี: merge ได้ตรง (fast-forward) |
| ทดสอบ | ✅ lint · build · API 70/70 · เปิด 30 หน้า 4 บทบาท กับ DB จริง (บัญชี E2E ลบแล้ว) · OTP อีเมล |
| Vercel Preview ของ `redesign` | ✅ ปิดแล้วใน `vercel.json` |
| ต้องรัน migration ตอนขึ้นไหม | ❌ ไม่ต้อง (062 แจ้งเตือน LINE ก็ลง DB จริงแล้ว 3 ธ.ค.) |
| **ค่าตั้งค่า LINE บน VPS** | ⚠️ **ต้องเพิ่มเองใน `/opt/workpath-backend/.env` ก่อน push** (ดูหัวข้อ "LINE" ด้านล่าง) |

## LINE (เพิ่ม 3 ธ.ค. 2569) — ต้องทำก่อน push

- [ ] เพิ่มใน `.env` บน VPS (ค่าเดียวกับเครื่องพัฒนา ยกเว้น 2 บรรทัดสุดท้าย) แล้วไม่ต้อง restart เอง — deploy จะ build ใหม่ให้:
  ```
  LINE_MESSAGING_ACCESS_TOKEN=...
  LINE_MESSAGING_CHANNEL_SECRET=...
  LINE_LOGIN_CHANNEL_ID=...
  LINE_LOGIN_CHANNEL_SECRET=...
  LINE_LOGIN_CALLBACK_URL=https://workpath-api.wonghiran.com/api/line/callback
  WEB_BASE_URL=https://workpath.wonghiran.com
  DEADLINE_SCHEDULER=on
  ```
  `DEADLINE_SCHEDULER=on` ใส่**เฉพาะบน VPS** (ตัวเตือนใกล้ครบกำหนดจากเซิร์ฟเวอร์) — ห้ามใส่ในเครื่องพัฒนา เพราะต่อ DB จริง
- [ ] LINE Developers → LINE Login channel → Callback URL = `https://workpath-api.wonghiran.com/api/line/callback` และตั้ง **Linked OA** = OA ของบริษัท (ให้ระบบชวนแอดเพื่อนตอนเชื่อม)
- [ ] หลังขึ้น: ตั้งค่า → แจ้งเตือนทาง LINE → เชื่อมต่อ LINE → ส่งข้อความทดสอบ ต้องเด้งใน LINE
- [ ] **ปุ่มในการ์ด LINE (8 ธ.ค.):** LINE Developers → Messaging API channel → Webhook URL = `https://workpath-api.wonghiran.com/api/line/webhook` → กด Verify → เปิด **Use webhook** (ใช้ `LINE_MESSAGING_CHANNEL_SECRET` ที่มีอยู่แล้ว ไม่ต้องเพิ่มค่าใหม่) · ทำ**หลัง** push backend (ก่อนหน้านั้น Verify จะไม่ผ่าน)

## ก่อนขึ้น (วันขึ้นระบบ)

- [ ] เลือกเวลาคนใช้น้อย (เย็นหลัง 18:00 หรือเสาร์–อาทิตย์) และแจ้งพนักงานล่วงหน้า: "ระบบจะปิดปรับปรุงประมาณ 15 นาที หน้าตาจะเปลี่ยน"
- [ ] **สำรอง DB ทั้งก้อน** ไว้ที่ `C:\Users\User\WongWorkpath-backups\before-redesign-<วันที่>` (ไฟล์สำรองมีข้อมูลลับ ห้ามแชร์)
- [ ] จดเลข commit ปัจจุบันของ `main` ไว้ย้อนกลับ: `93c0740`
- [ ] เช็คว่า backend จริงปกติ: `https://workpath-api.wonghiran.com/api/health`
- [ ] บนเครื่อง: `npm.cmd run lint` ผ่าน และ `git status` สะอาด

## ขึ้นระบบ

```
git checkout main
git pull --ff-only origin main
git merge --ff-only redesign
git push origin main
```

- หน้าเว็บ: Vercel build เอง (ประมาณ 1–3 นาที) ดูที่หน้า Deployments ของ Vercel
- backend: GitHub Actions → lint → ส่งให้ VPS → backup → build → เช็ค health · **ถ้าไม่ผ่านย้อนกลับเอง** ดูที่แท็บ Actions ของ GitHub
- ระหว่างรอ (หน้าเว็บกับ backend ขึ้นไม่พร้อมกัน) อาจล็อกอินหรือเรียกข้อมูลไม่ได้ชั่วครู่: ปกติ

## หลังขึ้น (เช็คภายใน 15 นาที)

- [ ] `https://workpath-api.wonghiran.com/api/health` ตอบปกติ
- [ ] เปิด `workpath.wonghiran.com` → ล็อกอินได้ หน้าตาใหม่ (SYNCZAG น้ำเงิน)
- [ ] ล็อกอินค้างจากเดิมยังใช้ได้ (ใช้ `JWT_SECRET` เดิม ไม่ต้องล็อกอินใหม่)
- [ ] บัญชีพนักงาน: หน้าของฉัน · เปิดงาน · กดเริ่ม/ส่งงานได้
- [ ] บัญชีผู้บริหาร: รออนุมัติ · มอบหมายงาน · รายงาน (ทั้ง 2 แท็บ)
- [ ] บัญชีแอดมิน: ภาพรวมระบบ · จัดการพนักงาน · บันทึกกิจกรรม
- [ ] ลืมรหัสผ่าน (OTP อีเมล) ใช้ได้
- [ ] ถ้าหน้าเว็บยังเป็นแบบเก่า: ให้กด Ctrl+F5 (แคชเบราว์เซอร์)

## ถ้ามีปัญหา: ย้อนกลับ

DB **ไม่ต้องย้อน** (migration เพิ่มอย่างเดียว โค้ดเก่าใช้กับ DB ปัจจุบันได้)

1. **เร็วที่สุด (หน้าเว็บ):** Vercel → Deployments → เลือกตัวก่อนหน้า → **Promote to Production** (ทันที)
2. **ย้อนทั้งคู่ผ่าน git:**
   ```
   git checkout main
   git revert --no-edit 93c0740..HEAD
   git push origin main
   ```
   → Vercel และ VPS deploy โค้ดเก่ากลับเอง
3. **backend ด่วน (คนที่มี SSH root):** `rm -rf /opt/workpath-backend && cp -a /opt/workpath-backend.bak-<เวลา> /opt/workpath-backend` แล้ว `docker compose up -d --build` ใน `/opt/workpath-backend` (ดู `docs/project-docs/Setup_Deployment_Guide.md`) · อย่าแตะอะไรนอกโฟลเดอร์นี้ และอย่า SSH ถี่

## ⚠️ ข้อควรรู้

- **นัดประชุมส่วนตัว:** ตั้งแต่ migration 061 ถ้ามีใครสร้างนัดส่วนตัวจากเครื่องพัฒนา เว็บเก่าจะมองเห็น หลังขึ้นระบบเรื่องนี้จะหายไปเอง
- **ระยะเวลาการทำงาน:** งานที่สร้างก่อนวันขึ้นระบบ ประวัติเก่าไม่มีชื่อคนทำ ตัวเลขของงานเก่าบางงานอาจไม่ครบ งานใหม่ถูกทุกงาน
- **วันหยุดบริษัท:** ยังนับเป็นวันทำงาน (ทำเพิ่มทีหลัง)
- **LINE:** ยังไม่มี รอ LINE OA + Messaging API และรอผู้บริหารเลือกว่าจะแจ้งเรื่องอะไร
