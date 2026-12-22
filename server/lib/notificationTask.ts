import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';

// จุดแดงของงาน (22 ธ.ค. 2569): a notification about a task carries notification.task_id, so the task can show
// "มีเรื่องใหม่" until its person opens it. Notifications are written from ~60 places (server routes, schedulers,
// and the browser through POST /api/notifications), and all of them name the task in "…" — so instead of threading
// a task id through every one, db.ts calls this right after any INSERT INTO notification and it works the task out
// from the quoted name + the project the notification points at. Meeting / announcement / holiday ones are skipped.
// Several tasks with that name (งานเดี่ยว can repeat) → the one this person is on, else the newest. No match = left empty.
export async function linkNotificationTask(notificationId: string): Promise<void> {
  try {
    const [[n]] = await pool.query<RowDataPacket[]>(
      'SELECT target_employee_id, title, message, category, link_type, link_id, task_id FROM notification WHERE id = ?', [notificationId]);
    if (!n || n.task_id || n.category === 'meeting' || (n.link_type && n.link_type !== 'project')) return;
    if (!n.category && !n.link_type) return; // announcements, holidays, support replies
    const names = [...new Set([...String(`${n.title} ${n.message}`).matchAll(/"([^"]{1,200})"/g)].map((m) => m[1]))];
    if (!names.length) return;
    const projectId = n.link_type === 'project' && n.link_id ? String(n.link_id) : null;
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, assignee_employee_ids, reviewer_employee_ids, creator_employee_id FROM project_task
       WHERE title IN (?) AND status <> 'cancelled' AND ${projectId ? 'project_id = ?' : 'project_id IS NULL'}
       ORDER BY created_at DESC`, projectId ? [names, projectId] : [names]);
    if (!rows.length) return;
    const me = String(n.target_employee_id);
    const onIt = (r: RowDataPacket) => {
      const ids: string[] = [...(r.assignee_employee_ids ? JSON.parse(r.assignee_employee_ids) : []), ...(r.reviewer_employee_ids ? JSON.parse(r.reviewer_employee_ids) : []), r.creator_employee_id];
      return ids.includes(me);
    };
    const pick = rows.find(onIt) ?? rows[0];
    await pool.query('UPDATE notification SET task_id = ? WHERE id = ? AND task_id IS NULL', [pick.id, notificationId]);
  } catch (err) {
    // Before migration 079 the column doesn't exist — the dot simply won't show for this one.
    if ((err as { code?: string }).code !== 'ER_BAD_FIELD_ERROR') console.error('linkNotificationTask failed:', err);
  }
}
