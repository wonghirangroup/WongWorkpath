import { pool } from '../db.ts';
import { nowBangkokDateTime } from './datetime.ts';
import { newId } from './ids.ts';
import { sendLineForNotification } from './line.ts';

// ตั้งค่าโครงการ (ผู้ใช้ขอ 9 ธ.ค.): whoever is newly made the project's ผู้ตรวจงาน or ผู้แทนผู้บริหาร is told so —
// web + LINE (topic project_added, see BY_TITLE in line.ts). People already in the role, and the person
// making the change, get nothing.
export const ROLE_TITLES = {
  reviewer: 'คุณถูกตั้งเป็นผู้ตรวจงานของโครงการ',
  delegate: 'คุณถูกตั้งเป็นผู้แทนผู้บริหาร',
} as const;

export async function notifyProjectRole(role: keyof typeof ROLE_TITLES, before: string[], after: string[], projectId: string, actorId: string | undefined): Promise<void> {
  const added = [...new Set(after)].filter((id) => id && !before.includes(id) && id !== actorId);
  if (!added.length) return;
  const [[p]] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT title FROM project WHERE id = ?', [projectId]);
  const name = p?.title ?? '';
  const title = ROLE_TITLES[role];
  const message = role === 'reviewer'
    ? `งานใหม่ในโครงการ "${name}" จะส่งมาให้คุณตรวจ`
    : `คุณอนุมัติงานแทนผู้บริหารในโครงการ "${name}" ได้`;
  const now = nowBangkokDateTime();
  for (const target of added) {
    const nid = newId('notif');
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
       VALUES (?, ?, ?, ?, 'info', 'assignment', 'project', ?, FALSE, ?)`,
      [nid, target, title, message, projectId, now]);
    void sendLineForNotification({ id: nid, targetEmployeeId: target, title, message, category: 'assignment', actorId });
  }
}
