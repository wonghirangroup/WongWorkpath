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

const SELECT = `SELECT id, employee_id, subject, body, status, reply, replied_by,
  DATE_FORMAT(replied_at, '%Y-%m-%d %H:%i:%s') AS replied_at_s, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at_s FROM support_ticket`;
const toDto = (r: RowDataPacket) => ({
  id: r.id as string, employeeId: r.employee_id as string, subject: r.subject as string, body: r.body as string,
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

supportRouter.post('/', async (req, res) => {
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 200) : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
  if (!subject || !body) return res.status(400).json({ message: 'กรุณาใส่หัวข้อและรายละเอียด' });
  try {
    const id = newId('SUP');
    await pool.query('INSERT INTO support_ticket (id, employee_id, subject, body, created_at) VALUES (?, ?, ?, ?, ?)', [id, req.actorId, subject, body, nowBangkokDateTime()]);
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
