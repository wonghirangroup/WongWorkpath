import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from '../lib/ids.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { sendLineForNotification } from '../lib/line.ts';

// ข้อความถึงแอดมิน (ผู้ใช้ 2569-12-08, migration 065): anyone sends a message (ตั้งค่า → ติดต่อแอดมิน) → every
// admin/superadmin gets a notification and sees it in ภาพรวมระบบ → an admin replies (that closes it) → the sender is
// notified with the answer. Admins see every message, everyone else only their own.
export const supportRouter = Router();

export const SUPPORT_NEW_TITLE = 'มีข้อความถึงแอดมิน';
export const SUPPORT_REPLY_TITLE = 'แอดมินตอบข้อความของคุณแล้ว';

async function accountType(id?: string | null): Promise<string | null> {
  if (!id) return null;
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [id]);
  return (r?.account_type as string) ?? null;
}
const isAdminType = (t: string | null) => t === 'admin' || t === 'superadmin';

export const SUPPORT_CATEGORIES = ['bug', 'login', 'access', 'data', 'idea', 'other'] as const;
export const SUPPORT_AREAS = ['home', 'tasks', 'calendar', 'docs', 'vault', 'people', 'reports', 'notifications', 'settings', 'line', 'other'] as const;
const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 1_500_000; // ~1.1 MB each after base64 — the page shrinks photos to ~200–400 KB first

// The list never carries the pictures (a long inbox would be megabytes) — just how many there are.
// GET /:id/images fetches them when someone opens that ticket.
const SELECT = `SELECT id, employee_id, subject, body, status, reply, replied_by, category, area,
  COALESCE(JSON_LENGTH(images), 0) AS image_count,
  DATE_FORMAT(replied_at, '%Y-%m-%d %H:%i:%s') AS replied_at_s, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at_s FROM support_ticket`;
const toDto = (r: RowDataPacket) => ({
  id: r.id as string, employeeId: r.employee_id as string, subject: r.subject as string, body: r.body as string,
  category: (r.category as string | null) ?? null, area: (r.area as string | null) ?? null, imageCount: Number(r.image_count) || 0,
  status: r.status === 'closed' ? 'closed' as const : 'open' as const, reply: (r.reply as string | null) ?? null,
  repliedBy: (r.replied_by as string | null) ?? null, repliedAt: r.replied_at_s ? String(r.replied_at_s) : null, createdAt: String(r.created_at_s),
});

async function notify(target: string, title: string, message: string, actorId?: string | null) {
  const nid = newId('notif');
  await pool.query(`INSERT INTO notification (id, target_employee_id, title, message, type, category, is_read, created_at) VALUES (?, ?, ?, ?, 'info', NULL, FALSE, ?)`,
    [nid, target, title, message, nowBangkokDateTime()]);
  void sendLineForNotification({ id: nid, targetEmployeeId: target, title, message, category: null, actorId });
}

supportRouter.get('/', async (req, res) => {
  try {
    const admin = isAdminType(await accountType(req.actorId));
    const [rows] = admin
      ? await pool.query<RowDataPacket[]>(`${SELECT} ORDER BY status = 'closed', created_at DESC LIMIT 200`)
      : await pool.query<RowDataPacket[]>(`${SELECT} WHERE employee_id = ? ORDER BY created_at DESC LIMIT 100`, [req.actorId]);
    res.json(rows.map(toDto));
  } catch (err) {
    console.error('GET /api/support failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// คำตอบสำเร็จรูป (ผู้ใช้ 2569-12-15): แอดมินกดเลือกข้อความสั้นๆ ใส่ช่องตอบ แก้ได้ก่อนส่ง · แอดมินเพิ่ม/แก้/ลบชุดข้อความเองได้
// เก็บใน app_setting "support.quick_replies" = JSON string[] (ไม่มี migration) · ยังไม่เคยตั้ง = ชุดตั้งต้น
const QUICK_KEY = 'support.quick_replies';
export const DEFAULT_QUICK_REPLIES = [
  'ได้รับฟีดแบคแล้ว ขอบคุณมากครับ',
  'แก้ไขเรียบร้อยแล้ว ลองใช้งานอีกครั้งได้เลยครับ',
  'กำลังตรวจสอบอยู่ จะแจ้งกลับอีกครั้งครับ',
  'รบกวนส่งรายละเอียดหรือรูปหน้าจอเพิ่มเติมได้ไหมครับ',
];
const MAX_QUICK = 12;

async function readQuickReplies(): Promise<string[]> {
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT v FROM app_setting WHERE k = ?', [QUICK_KEY]);
  if (!r) return DEFAULT_QUICK_REPLIES;
  try {
    const v = JSON.parse(String(r.v ?? '[]'));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : DEFAULT_QUICK_REPLIES;
  } catch { return DEFAULT_QUICK_REPLIES; }
}

supportRouter.get('/quick-replies', async (req, res) => {
  if (!isAdminType(await accountType(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้น' });
  try { res.json(await readQuickReplies()); } catch (err) {
    console.error('GET /api/support/quick-replies failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

supportRouter.put('/quick-replies', async (req, res) => {
  if (!isAdminType(await accountType(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้น' });
  const raw: unknown[] = Array.isArray(req.body?.replies) ? req.body.replies : [];
  const list = [...new Set(raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 500)).filter(Boolean))];
  if (list.length > MAX_QUICK) return res.status(400).json({ message: `ตั้งได้ไม่เกิน ${MAX_QUICK} ข้อความ` });
  try {
    await pool.query('INSERT INTO app_setting (k, v, updated_by, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)',
      [QUICK_KEY, JSON.stringify(list), req.actorId, nowBangkokDateTime()]);
    res.json(list);
  } catch (err) {
    console.error('PUT /api/support/quick-replies failed:', err);
    res.status(500).json({ message: 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
  }
});

supportRouter.get('/:id/images', async (req, res) => {
  try {
    const [[t]] = await pool.query<RowDataPacket[]>('SELECT employee_id, images FROM support_ticket WHERE id = ?', [req.params.id]);
    if (!t || (t.employee_id !== req.actorId && !isAdminType(await accountType(req.actorId)))) return res.status(404).json({ message: 'ไม่พบข้อความนี้' });
    let list: unknown = [];
    try { list = t.images ? JSON.parse(String(t.images)) : []; } catch { list = []; }
    res.json(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
  } catch (err) {
    console.error('GET /api/support/:id/images failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

supportRouter.post('/', async (req, res) => {
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 200) : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
  if (!subject || !body) return res.status(400).json({ message: 'กรุณาใส่หัวข้อและรายละเอียด' });
  const category = (SUPPORT_CATEGORIES as readonly string[]).includes(req.body?.category) ? String(req.body.category) : 'other';
  const area = (SUPPORT_AREAS as readonly string[]).includes(req.body?.area) ? String(req.body.area) : null;
  const rawImages: unknown[] = Array.isArray(req.body?.images) ? req.body.images : [];
  if (rawImages.length > MAX_IMAGES) return res.status(400).json({ message: `แนบรูปได้ไม่เกิน ${MAX_IMAGES} รูป` });
  const images = rawImages.filter((x): x is string => typeof x === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(x));
  if (images.length !== rawImages.length) return res.status(400).json({ message: 'แนบได้เฉพาะไฟล์รูปภาพ' });
  if (images.some((x) => x.length > MAX_IMAGE_CHARS)) return res.status(400).json({ message: 'รูปใหญ่เกินไป' });
  try {
    const id = newId('SUP');
    await pool.query('INSERT INTO support_ticket (id, employee_id, subject, body, category, area, images, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, req.actorId, subject, body, category, area, images.length ? JSON.stringify(images) : null, nowBangkokDateTime()]);
    const [admins] = await pool.query<RowDataPacket[]>(
      `SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.account_type IN ('admin', 'superadmin') AND COALESCE(l.is_active, 1) = 1 AND e.id <> ?`, [req.actorId]);
    for (const a of admins) await notify(a.id as string, SUPPORT_NEW_TITLE, `เรื่อง "${subject}"`, req.actorId);
    const [[row]] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE id = ?`, [id]);
    res.status(201).json(toDto(row));
  } catch (err) {
    console.error('POST /api/support failed:', err);
    res.status(500).json({ message: 'ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ตอบกลับ = ปิดเรื่อง · ปิดเฉยๆ (ไม่ต้องตอบ) ก็ได้
supportRouter.post('/:id/:step(reply|close)', async (req, res) => {
  if (!isAdminType(await accountType(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้น' });
  const reply = typeof req.body?.reply === 'string' ? req.body.reply.trim().slice(0, 4000) : '';
  if (req.params.step === 'reply' && !reply) return res.status(400).json({ message: 'กรุณาพิมพ์คำตอบ' });
  try {
    const [[t]] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE id = ?`, [req.params.id]);
    if (!t) return res.status(404).json({ message: 'ไม่พบข้อความนี้' });
    const now = nowBangkokDateTime();
    if (req.params.step === 'reply') {
      await pool.query(`UPDATE support_ticket SET reply = ?, replied_by = ?, replied_at = ?, status = 'closed' WHERE id = ?`, [reply, req.actorId, now, t.id]);
      if (t.employee_id !== req.actorId) await notify(t.employee_id as string, SUPPORT_REPLY_TITLE, `เรื่อง "${t.subject}" ${reply.length > 160 ? `${reply.slice(0, 160)}…` : reply}`, req.actorId);
    } else {
      await pool.query(`UPDATE support_ticket SET status = 'closed' WHERE id = ?`, [t.id]);
    }
    const [[row]] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE id = ?`, [t.id]);
    res.json(toDto(row));
  } catch (err) {
    console.error('POST /api/support step failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
