import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { isNotificationCategory, parseMutedCategories } from '../lib/notificationCategories.ts';

export const notificationsRouter = Router();

const TYPES = ['info', 'success', 'warning'];

interface NotificationRowDb extends RowDataPacket {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning';
  link_type: string | null;
  link_id: string | null;
  task_id?: string | null;
  is_read: number;
  created_at: string;
}

function toNotification(r: NotificationRowDb) {
  return {
    id: r.id,
    title: r.title,
    message: r.message,
    type: r.type,
    linkType: r.link_type ?? undefined,
    linkId: r.link_id ?? undefined,
    taskId: r.task_id ?? undefined,
    read: Boolean(r.is_read),
    timestamp: r.created_at,
  };
}

const SELECT_FIELDS = `id, title, message, type, link_type, link_id, task_id, is_read, created_at`;

// Newest 50 for the current employee — the bell dropdown only ever shows a short recent list, and
// this also caps how much a single poll transfers.
notificationsRouter.get('/', async (req, res) => {
  // Always the caller's own inbox — the employeeId the client sends is ignored, so nobody can read
  // someone else's notifications by asking for them.
  const employeeId = req.actorId!;
  try {
    // Categories this person muted in Settings → การแจ้งเตือน are hidden here rather than never
    // created, so the rows stay in the table and reappear if they switch a category back on. A row
    // with no category (legacy handover ones) is never filtered. The LIMIT applies after the
    // filter, so muted rows never crowd out the 50 that are actually shown.
    const [[employee]] = await pool.query<RowDataPacket[]>('SELECT muted_notification_categories FROM employee WHERE id = ?', [employeeId]);
    const muted = parseMutedCategories(employee?.muted_notification_categories);
    const mutedClause = muted.length > 0 ? `AND (category IS NULL OR category NOT IN (${muted.map(() => '?').join(',')}))` : '';
    const [rows] = await pool.query<NotificationRowDb[]>(
      `SELECT ${SELECT_FIELDS} FROM notification WHERE target_employee_id = ? ${mutedClause} ORDER BY created_at DESC LIMIT 50`,
      [employeeId, ...muted]
    );
    res.json(rows.map(toNotification));
  } catch (err) {
    console.error('GET /api/notifications failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Some callers (the due-soon/overdue/meeting-soon periodic check) pass a deterministic id on
// purpose so a repeat poll's INSERT collides on the primary key instead of creating a duplicate —
// that collision (ER_DUP_ENTRY) is treated as success here, not an error, so the client never
// needs its own "have I already notified this one" bookkeeping.
notificationsRouter.post('/', async (req, res) => {
  const n = req.body ?? {};
  if (!n.targetEmployeeId || typeof n.targetEmployeeId !== 'string') {
    return res.status(400).json({ message: 'กรุณาระบุผู้รับการแจ้งเตือน' });
  }
  if (!n.title || typeof n.title !== 'string' || !n.message || typeof n.message !== 'string') {
    return res.status(400).json({ message: 'กรุณาระบุหัวข้อและข้อความ' });
  }
  const type = TYPES.includes(n.type) ? n.type : 'info';
  const category = isNotificationCategory(n.category) ? n.category : null;
  const id = typeof n.id === 'string' && n.id ? n.id : `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    const now = nowBangkokDateTime();
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE, ?)`,
      [id, n.targetEmployeeId, n.title.trim(), n.message.trim(), type, category, n.linkType || null, n.linkId || null, now]
    );
    const [[row]] = await pool.query<NotificationRowDb[]>(`SELECT ${SELECT_FIELDS} FROM notification WHERE id = ?`, [id]);
    // Only a brand-new row goes to LINE — a repeat poll (ER_DUP_ENTRY below) never sends twice.
    void sendLineForNotification({ id, targetEmployeeId: n.targetEmployeeId, title: n.title, message: n.message, category, actorId: req.actorId });
    res.status(201).json(toNotification(row));
  } catch (err) {
    const mysqlErr = err as { code?: string };
    if (mysqlErr.code === 'ER_DUP_ENTRY') {
      const [[row]] = await pool.query<NotificationRowDb[]>(`SELECT ${SELECT_FIELDS} FROM notification WHERE id = ?`, [id]);
      return res.status(200).json(toNotification(row));
    }
    console.error('POST /api/notifications failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Is what this notification is about gone? (ผู้ใช้ 14 ธ.ค. 2569: กดเข้าแจ้งเตือนของโครงการที่ลบไปแล้ว ควรบอกว่าถูกลบ)
// project = its project row no longer exists · task = the task named in "…" is only left as deleted (ถังขยะ)
// · meeting = the meeting named in "…" is only left as cancelled. Renamed things simply aren't flagged.
notificationsRouter.get('/:id/gone', async (req, res) => {
  try {
    const [[n]] = await pool.query<RowDataPacket[]>('SELECT title, message, link_type, link_id FROM notification WHERE id = ? AND target_employee_id = ?', [req.params.id, req.actorId]);
    if (!n) return res.status(404).json({ message: 'ไม่พบการแจ้งเตือนนี้' });
    const projectId = n.link_type === 'project' && n.link_id ? String(n.link_id) : null;
    if (projectId) {
      const [[p]] = await pool.query<RowDataPacket[]>('SELECT id FROM project WHERE id = ?', [projectId]);
      if (!p) return res.json({ gone: 'project' });
    }
    const meetingId = n.link_type === 'meeting' && n.link_id ? String(n.link_id) : null;
    if (meetingId) {
      const [[m]] = await pool.query<RowDataPacket[]>('SELECT status FROM meeting WHERE id = ?', [meetingId]);
      if (!m || m.status === 'cancelled') return res.json({ gone: 'meeting' });
    }
    const names = [...String(`${n.title} ${n.message}`).matchAll(/"([^"]{1,200})"/g)].map((m) => m[1]);
    if (names.length) {
      const [tasks] = await pool.query<RowDataPacket[]>(
        `SELECT status FROM project_task WHERE title IN (?) AND ${projectId ? 'project_id = ?' : 'project_id IS NULL'}`, projectId ? [names, projectId] : [names]);
      if (tasks.length && tasks.every((t) => t.status === 'cancelled')) return res.json({ gone: 'task' });
      if (!tasks.length && /ประชุม/.test(`${n.title} ${n.message}`)) {
        const [ms] = await pool.query<RowDataPacket[]>('SELECT status FROM meeting WHERE title IN (?)', [names]);
        if (ms.length && ms.every((m) => m.status === 'cancelled')) return res.json({ gone: 'meeting' });
      }
    }
    res.json({ gone: null });
  } catch (err) {
    console.error('GET /api/notifications/:id/gone failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

notificationsRouter.patch('/:id/read', async (req, res) => {
  try {
    await pool.query('UPDATE notification SET is_read = TRUE WHERE id = ? AND target_employee_id = ?', [req.params.id, req.actorId]);
    res.status(204).send();
  } catch (err) {
    console.error('PATCH /api/notifications/:id/read failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

notificationsRouter.post('/mark-all-read', async (req, res) => {
  try {
    await pool.query('UPDATE notification SET is_read = TRUE WHERE target_employee_id = ?', [req.actorId]);
    res.status(204).send();
  } catch (err) {
    console.error('POST /api/notifications/mark-all-read failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
