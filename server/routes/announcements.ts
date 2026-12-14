import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from '../lib/ids.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { sendLineForNotification } from '../lib/line.ts';

// ประกาศจากแอดมิน (ผู้ใช้ 2569-12-08, migration 065): admin/superadmin post one to everybody — it shows as a bar at
// the top of every page until it expires or an admin takes it down (each person can also hide it for themselves,
// kept in their browser), and lands in everyone's bell; to LINE too when the admin ticks it.
export const announcementsRouter = Router();

export const ANNOUNCEMENT_TITLE = 'ประกาศจากแอดมิน';

async function isAdminActor(id?: string | null): Promise<boolean> {
  if (!id) return false;
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [id]);
  return r?.account_type === 'admin' || r?.account_type === 'superadmin';
}

const toDto = (r: RowDataPacket) => ({
  id: r.id as string, title: r.title as string, body: r.body as string, createdBy: r.created_by as string,
  createdAt: String(r.created_at_s), expiresOn: r.expires_on_s ? String(r.expires_on_s) : null, sendLine: !!r.send_line,
});
const SELECT = `SELECT id, title, body, created_by, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at_s,
  DATE_FORMAT(expires_on, '%Y-%m-%d') AS expires_on_s, send_line FROM announcement`;

// Still showing: not taken down and not past its last day (Bangkok date).
announcementsRouter.get('/', async (_req, res) => {
  try {
    const today = nowBangkokDateTime().slice(0, 10);
    const [rows] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE is_active = 1 AND (expires_on IS NULL OR expires_on >= ?) ORDER BY created_at DESC LIMIT 20`, [today]);
    res.json(rows.map(toDto));
  } catch (err) {
    console.error('GET /api/announcements failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

announcementsRouter.post('/', async (req, res) => {
  if (!(await isAdminActor(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้นที่ประกาศได้' });
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 200) : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
  const expiresOn = typeof req.body?.expiresOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.expiresOn) ? req.body.expiresOn : null;
  const sendLine = req.body?.sendLine === true;
  if (!title || !body) return res.status(400).json({ message: 'กรุณาใส่หัวข้อและข้อความประกาศ' });
  try {
    const id = newId('ANN');
    const now = nowBangkokDateTime();
    await pool.query('INSERT INTO announcement (id, title, body, created_by, created_at, expires_on, send_line) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, title, body, req.actorId, now, expiresOn, sendLine ? 1 : 0]);
    // Everyone with a working account, except whoever posted it.
    const [people] = await pool.query<RowDataPacket[]>(
      `SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE COALESCE(l.is_active, 1) = 1 AND e.id <> ?`, [req.actorId]);
    const message = `"${title}" ${body.length > 160 ? `${body.slice(0, 160)}…` : body}`;
    for (const p of people) {
      const nid = newId('notif');
      await pool.query(`INSERT INTO notification (id, target_employee_id, title, message, type, category, is_read, created_at) VALUES (?, ?, ?, ?, 'info', NULL, FALSE, ?)`,
        [nid, p.id, ANNOUNCEMENT_TITLE, message, now]);
      if (sendLine) void sendLineForNotification({ id: nid, targetEmployeeId: p.id as string, title: ANNOUNCEMENT_TITLE, message, category: null, actorId: req.actorId, lineText: `📢 ${title}\n\n${body}` });
    }
    const [[row]] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE id = ?`, [id]);
    res.status(201).json(toDto(row));
  } catch (err) {
    console.error('POST /api/announcements failed:', err);
    res.status(500).json({ message: 'ประกาศไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
  }
});

// เอาประกาศลง — the bar disappears for everyone; notifications already sent stay in people's bells.
announcementsRouter.delete('/:id', async (req, res) => {
  if (!(await isAdminActor(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้นที่เอาประกาศลงได้' });
  try {
    const [r] = await pool.query('UPDATE announcement SET is_active = 0 WHERE id = ?', [req.params.id]);
    if (!(r as { affectedRows: number }).affectedRows) return res.status(404).json({ message: 'ไม่พบประกาศนี้' });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/announcements failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
