import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { isSuperadminActor } from '../lib/ownership.ts';
import { parseMutedCategories } from '../lib/notificationCategories.ts';
import { hiddenFrom } from './project-tasks.ts';
import { sendLineForNotification } from '../lib/line.ts';

// อัปเดตงาน + จุดแดง (ผู้ใช้ 22 ธ.ค. 2569, mockup v115)
// - อัปเดตงาน = a running log the task's assignee writes whenever (text + links + Drive files). Only the people
//   responsible for the task write one (comments stay open to everyone). Writing one sends no bell/LINE.
// - "เห็นแล้ว": opening the task records who has seen each update (task_update_seen) — shown under it with avatars.
// - จุดแดง: per person, a task "has something new" = unread notifications linked to it (notification.task_id,
//   see server/lib/notificationTask.ts) + updates they haven't seen. Update dots only go to the project team for a
//   project task, everyone for a public standalone task, and the task's own people for a private one.
// Mounted on /api/project-tasks before projectTasksRouter.
export const taskUpdatesRouter = Router();

const MAX_BODY = 5000;
const MAX_LINKS = 10;
const MAX_FILES = 20;
const NEWS_DAYS = 30; // older unseen updates don't light up (a new account would otherwise see every old one)

type Link = { label: string; url: string };
const parse = <T,>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};
const ids = (raw: unknown): string[] => parse<unknown[]>(raw, []).map(String);

function cleanLinks(raw: unknown): Link[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out: Link[] = [];
  for (const l of raw.slice(0, MAX_LINKS)) {
    const url = typeof l?.url === 'string' ? l.url.trim() : '';
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 1000) return null;
    out.push({ url, label: typeof l?.label === 'string' ? l.label.trim().slice(0, 200) : '' });
  }
  return out;
}
async function cleanFiles(raw: unknown, taskId: string): Promise<string[] | null> {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const want = [...new Set(raw.filter((x): x is string => typeof x === 'string' && !!x))].slice(0, MAX_FILES);
  if (!want.length) return [];
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id FROM document WHERE id IN (?) AND task_id = ?', [want, taskId]);
  const ok = new Set(rows.map((r) => String(r.id)));
  return want.filter((x) => ok.has(x));
}

/** Who gets the red dot for this task's updates. */
async function updateAudience(t: RowDataPacket, me: string): Promise<boolean> {
  const people = [...ids(t.assignee_employee_ids), ...ids(t.reviewer_employee_ids), t.creator_employee_id];
  if (people.includes(me)) return true;
  if (t.visibility === 'private') return false;
  if (!t.project_id) return true;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [t.project_id]);
  return [...ids(p?.owner_employee_ids), ...ids(p?.member_employee_ids)].includes(me);
}

async function loadUpdates(taskId: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id, author_employee_id, body, links, file_ids, is_problem, created_at, updated_at FROM task_update WHERE task_id = ? ORDER BY created_at DESC, id DESC', [taskId]);
  if (!rows.length) return [];
  const [seen] = await pool.query<RowDataPacket[]>(
    'SELECT update_id, employee_id, seen_at FROM task_update_seen WHERE update_id IN (?) ORDER BY seen_at ASC', [rows.map((r) => r.id)]);
  return rows.map((r) => ({
    id: String(r.id),
    authorId: r.author_employee_id ?? undefined,
    body: r.body ?? '',
    links: parse<Link[]>(r.links, []),
    fileIds: ids(r.file_ids),
    problem: Boolean(Number(r.is_problem)),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    seenBy: seen.filter((s) => s.update_id === r.id && s.employee_id !== r.author_employee_id).map((s) => ({ id: String(s.employee_id), at: s.seen_at })),
  }));
}

const TASK_COLS = 'id, project_id, title, status, blocked_reason, visibility, assignee_employee_ids, reviewer_employee_ids, creator_employee_id';
const fail = (res: any, where: string, err: unknown) => {
  console.error(`${where} failed:`, err);
  res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
};

// What's new for me, per task: { [taskId]: { updates: n, notes: [titles of unread notifications] } }.
taskUpdatesRouter.get('/news', async (req, res) => {
  const me = req.actorId as string;
  try {
    const [[emp]] = await pool.query<RowDataPacket[]>('SELECT muted_notification_categories FROM employee WHERE id = ?', [me]);
    const muted = parseMutedCategories(emp?.muted_notification_categories);
    const [notes] = await pool.query<RowDataPacket[]>(
      `SELECT task_id, title FROM notification WHERE target_employee_id = ? AND is_read = 0 AND task_id IS NOT NULL
       ${muted.length ? `AND (category IS NULL OR category NOT IN (${muted.map(() => '?').join(',')}))` : ''}
       ORDER BY created_at DESC LIMIT 500`, [me, ...muted]);
    const [ups] = await pool.query<RowDataPacket[]>(
      `SELECT u.task_id, COUNT(*) n FROM task_update u
       WHERE (u.author_employee_id IS NULL OR u.author_employee_id <> ?) AND u.created_at >= DATE_SUB(?, INTERVAL ${NEWS_DAYS} DAY)
         AND NOT EXISTS (SELECT 1 FROM task_update_seen s WHERE s.update_id = u.id AND s.employee_id = ?)
       GROUP BY u.task_id`, [me, nowBangkokDateTime(), me]);
    const out: Record<string, { updates: number; notes: string[] }> = {};
    const slot = (id: string) => (out[id] ??= { updates: 0, notes: [] });
    for (const n of notes) { const s = slot(String(n.task_id)); if (!s.notes.includes(n.title)) s.notes.push(n.title); }
    if (ups.length) {
      const [tasks] = await pool.query<RowDataPacket[]>(`SELECT ${TASK_COLS} FROM project_task WHERE id IN (?) AND status <> 'cancelled'`, [ups.map((u) => u.task_id)]);
      for (const t of tasks) {
        if (!(await updateAudience(t, me))) continue;
        const u = ups.find((x) => x.task_id === t.id);
        slot(String(t.id)).updates = Number(u?.n ?? 0);
      }
    }
    res.json(out);
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_NO_SUCH_TABLE' || (err as { code?: string }).code === 'ER_BAD_FIELD_ERROR') return res.json({});
    fail(res, 'GET /api/project-tasks/news', err);
  }
});

// หน้าของฉัน → ความเคลื่อนไหวล่าสุด: the newest updates on tasks I follow (same audience as the red dot), seen or not.
taskUpdatesRouter.get('/recent-updates', async (req, res) => {
  const me = req.actorId as string;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.task_id, u.author_employee_id, u.body, u.links, u.file_ids, u.created_at,
         EXISTS (SELECT 1 FROM task_update_seen s WHERE s.update_id = u.id AND s.employee_id = ?) seen
       FROM task_update u WHERE (u.author_employee_id IS NULL OR u.author_employee_id <> ?) AND u.created_at >= DATE_SUB(?, INTERVAL ${NEWS_DAYS} DAY)
       ORDER BY u.created_at DESC LIMIT 60`, [me, me, nowBangkokDateTime()]);
    if (!rows.length) return res.json([]);
    const [tasks] = await pool.query<RowDataPacket[]>(`SELECT ${TASK_COLS} FROM project_task WHERE id IN (?) AND status <> 'cancelled'`, [[...new Set(rows.map((r) => r.task_id))]]);
    const ok = new Map<string, RowDataPacket>();
    for (const t of tasks) if (await updateAudience(t, me)) ok.set(String(t.id), t);
    res.json(rows.filter((r) => ok.has(r.task_id)).slice(0, 10).map((r) => {
      const attach = parse<unknown[]>(r.links, []).length + ids(r.file_ids).length;
      return { id: String(r.id), taskId: String(r.task_id), taskTitle: ok.get(r.task_id)!.title, authorId: r.author_employee_id ?? undefined,
        body: String(r.body ?? '').slice(0, 160) || (attach ? 'แนบไฟล์/ลิงก์' : ''), at: r.created_at, seen: Boolean(Number(r.seen)) };
    }));
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_NO_SUCH_TABLE') return res.json([]);
    fail(res, 'GET /api/project-tasks/recent-updates', err);
  }
});

// ตารางอัปเดต of a project: each task's latest update + how many it has (project tasks are readable company-wide).
taskUpdatesRouter.get('/latest-updates', async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ message: 'กรุณาระบุโครงการ' });
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.task_id, u.author_employee_id, u.body, u.links, u.file_ids, u.is_problem, u.created_at, c.n
       FROM task_update u
       JOIN (SELECT u2.task_id, COUNT(*) n, MAX(u2.created_at) last FROM task_update u2 JOIN project_task t ON t.id = u2.task_id
             WHERE t.project_id = ? AND t.status <> 'cancelled' AND t.visibility <> 'private' GROUP BY u2.task_id) c
         ON c.task_id = u.task_id AND c.last = u.created_at
       ORDER BY u.created_at DESC`, [projectId]);
    const out: Record<string, { count: number; authorId?: string; body: string; attachments: number; problem: boolean; createdAt: string }> = {};
    for (const r of rows) {
      if (out[r.task_id]) continue;
      out[r.task_id] = { count: Number(r.n), authorId: r.author_employee_id ?? undefined, body: r.body ?? '', attachments: parse<unknown[]>(r.links, []).length + ids(r.file_ids).length, problem: Boolean(Number(r.is_problem)), createdAt: r.created_at };
    }
    res.json(out);
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_NO_SUCH_TABLE') return res.json({});
    fail(res, 'GET /api/project-tasks/latest-updates', err);
  }
});

// Opening the task: its notifications for me count as read, and I've now seen every update in it.
taskUpdatesRouter.post('/:id/seen', async (req, res) => {
  const me = req.actorId as string;
  try {
    if (await hiddenFrom(req.params.id, me)) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const [r]: any = await pool.query('UPDATE notification SET is_read = TRUE WHERE target_employee_id = ? AND task_id = ? AND is_read = 0', [me, req.params.id]);
    await pool.query(
      `INSERT IGNORE INTO task_update_seen (update_id, employee_id, seen_at)
       SELECT id, ?, ? FROM task_update WHERE task_id = ? AND (author_employee_id IS NULL OR author_employee_id <> ?)`,
      [me, nowBangkokDateTime(), req.params.id, me]);
    res.json({ notificationsRead: Number(r?.affectedRows ?? 0) });
  } catch (err) { fail(res, 'POST /api/project-tasks/:id/seen', err); }
});

taskUpdatesRouter.get('/:id/updates', async (req, res) => {
  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    res.json(await loadUpdates(req.params.id));
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_NO_SUCH_TABLE') return res.json([]);
    fail(res, 'GET /api/project-tasks/:id/updates', err);
  }
});

// ติดปัญหา (ผู้ใช้ 22 ธ.ค. 2569 — replaces the checkbox in the edit-task form): the newest update decides it.
// Ticked → the task becomes ติดปัญหา (blocked, the update text is the reason) and the project's owners, the task's
// reviewers and its creator are told once · a newer update without the tick → back to กำลังทำ.
// Only while the work is open (todo / in_progress / blocked) — a task waiting for review or done isn't touched.
async function applyProblem(t: RowDataPacket, problem: boolean, body: string, me: string): Promise<string[]> {
  if (problem) {
    if (!['todo', 'in_progress', 'blocked'].includes(t.status)) return [];
    const reason = body.slice(0, 1000) || null;
    await pool.query(`UPDATE project_task SET status = 'blocked', blocked_reason = ?, updated_at = ? WHERE id = ?`, [reason, nowBangkokDateTime(), t.id]);
    if (t.status === 'blocked') return [];
    let owners: string[] = [];
    let projectTitle = '';
    if (t.project_id) {
      const [[p]] = await pool.query<RowDataPacket[]>('SELECT title, owner_employee_ids FROM project WHERE id = ?', [t.project_id]);
      owners = ids(p?.owner_employee_ids);
      projectTitle = p?.title ?? '';
    }
    const targets = [...new Set([...owners, ...ids(t.reviewer_employee_ids), t.creator_employee_id].filter((x) => x && x !== me))];
    const title = 'งานติดปัญหา';
    const message = `งาน "${t.title}" ${projectTitle ? `ในโครงการ ${projectTitle} ` : ''}ติดปัญหา: ${reason ?? 'ไม่ได้ระบุ'}`;
    const now = nowBangkokDateTime();
    for (const target of targets) {
      const nid = newId('notif');
      await pool.query(
        `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, task_id, is_read, created_at)
         VALUES (?, ?, ?, ?, 'warning', 'blocked', ?, ?, ?, FALSE, ?)`,
        [nid, target, title, message, t.project_id ? 'project' : null, t.project_id, t.id, now]);
      void sendLineForNotification({ id: nid, targetEmployeeId: target, title, message, category: 'blocked', actorId: me });
    }
    return targets;
  } else if (t.status === 'blocked') {
    await pool.query(`UPDATE project_task SET status = 'in_progress', blocked_reason = NULL, updated_at = ? WHERE id = ?`, [nowBangkokDateTime(), t.id]);
  }
  return [];
}

// แจ้งเตือนอัปเดตงาน (ผู้ใช้ 23 ธ.ค. 2569 — was red-dot only): every new update goes to the bell of the same people who get
// its red dot · project task = the project team (+ the task's own people) · public standalone task = everyone ·
// private = the task's people. Web bell only — no LINE (ผู้ใช้ 23 ธ.ค.: updates are frequent, LINE stays for the
// important ones · "งานติดปัญหา" still goes to LINE). Edits don't notify. Whoever just got "งานติดปัญหา" for this
// same update isn't told twice.
async function notifyUpdate(t: RowDataPacket, me: string, body: string, skip: string[]) {
  const direct = [...ids(t.assignee_employee_ids), ...ids(t.reviewer_employee_ids), t.creator_employee_id];
  let audience: string[] = direct;
  if (t.visibility !== 'private' && t.project_id) {
    const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [t.project_id]);
    audience = [...direct, ...ids(p?.owner_employee_ids), ...ids(p?.member_employee_ids)];
  } else if (t.visibility !== 'private') {
    const [all] = await pool.query<RowDataPacket[]>("SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE COALESCE(l.is_active, 1) = 1 AND e.account_type <> 'superadmin'");
    audience = [...direct, ...all.map((r) => String(r.id))];
  }
  const targets = [...new Set(audience.filter((x) => x && x !== me && !skip.includes(x)))];
  if (!targets.length) return;
  const [[who]] = await pool.query<RowDataPacket[]>('SELECT name, nickname FROM employee WHERE id = ?', [me]);
  const name = who ? (who.nickname || who.name) : 'มีคน';
  const title = 'มีอัปเดตงานใหม่';
  const snippet = body.replace(/\s+/g, ' ').slice(0, 140) || 'แนบไฟล์/ลิงก์';
  const message = `${name} อัปเดตงาน "${t.title}": ${snippet}`;
  const now = nowBangkokDateTime();
  for (const target of targets) {
    const nid = newId('notif');
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, task_id, is_read, created_at)
       VALUES (?, ?, ?, ?, 'info', 'assignment', ?, ?, ?, FALSE, ?)`,
      [nid, target, title, message, t.project_id ? 'project' : null, t.project_id, t.id, now]);
  }
}

taskUpdatesRouter.post('/:id/updates', async (req, res) => {
  const me = req.actorId as string;
  try {
    if (await hiddenFrom(req.params.id, me)) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const [[t]] = await pool.query<RowDataPacket[]>(`SELECT ${TASK_COLS} FROM project_task WHERE id = ?`, [req.params.id]);
    if (!t) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    if (!ids(t.assignee_employee_ids).includes(me)) return res.status(403).json({ message: 'เขียนอัปเดตได้เฉพาะผู้รับผิดชอบงานนี้' });
    if (t.status === 'cancelled') return res.status(409).json({ message: 'งานนี้ถูกลบแล้ว' });
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (body.length > MAX_BODY) return res.status(400).json({ message: `ข้อความยาวเกิน ${MAX_BODY} ตัวอักษร` });
    const links = cleanLinks(req.body?.links);
    if (!links) return res.status(400).json({ message: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' });
    const files = await cleanFiles(req.body?.fileIds, req.params.id);
    if (!files) return res.status(400).json({ message: 'ไฟล์ไม่ถูกต้อง' });
    if (!body && !links.length && !files.length) return res.status(400).json({ message: 'กรุณาเขียนอัปเดต แนบไฟล์ หรือใส่ลิงก์' });
    const problem = req.body?.problem === true;
    if (problem && !body) return res.status(400).json({ message: 'เขียนบอกด้วยว่าติดปัญหาอะไร' });
    const id = newId('TUPD');
    const now = nowBangkokDateTime();
    await pool.query(
      'INSERT INTO task_update (id, task_id, author_employee_id, body, links, file_ids, is_problem, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, req.params.id, me, body || null, JSON.stringify(links), JSON.stringify(files), problem ? 1 : 0, now, now]);
    const told = await applyProblem(t, problem, body, me);
    await notifyUpdate(t, me, body, told).catch((e) => console.error('notifyUpdate failed:', e));
    res.status(201).json((await loadUpdates(req.params.id)).find((u) => u.id === id));
  } catch (err) { fail(res, 'POST /api/project-tasks/:id/updates', err); }
});

// ติดปัญหา chip by the task title → "แก้ได้แล้ว" (ผู้ใช้ 22 ธ.ค. 2569): untick without writing a new update.
// The task's assignee or creator · only while it is blocked · the updates keep their ติดปัญหา chip as history.
taskUpdatesRouter.post('/:id/problem-solved', async (req, res) => {
  const me = req.actorId as string;
  try {
    if (await hiddenFrom(req.params.id, me)) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const [[t]] = await pool.query<RowDataPacket[]>(`SELECT ${TASK_COLS} FROM project_task WHERE id = ?`, [req.params.id]);
    if (!t) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    if (!ids(t.assignee_employee_ids).includes(me) && t.creator_employee_id !== me) return res.status(403).json({ message: 'เฉพาะผู้รับผิดชอบงานนี้' });
    if (t.status !== 'blocked') return res.status(409).json({ message: 'งานนี้ไม่ได้ติดปัญหาแล้ว' });
    await applyProblem(t, false, '', me);
    res.json({ ok: true });
  } catch (err) { fail(res, 'POST /api/project-tasks/:id/problem-solved', err); }
});

async function ownUpdate(req: any, res: any): Promise<RowDataPacket | null> {
  if (await hiddenFrom(req.params.id, req.actorId)) { res.status(404).json({ message: 'ไม่พบงานนี้' }); return null; }
  const [[u]] = await pool.query<RowDataPacket[]>('SELECT * FROM task_update WHERE id = ? AND task_id = ?', [req.params.updateId, req.params.id]);
  if (!u) { res.status(404).json({ message: 'ไม่พบอัปเดตนี้' }); return null; }
  if (u.author_employee_id !== req.actorId && !(await isSuperadminActor(req.actorId))) { res.status(403).json({ message: 'แก้หรือลบได้เฉพาะคนเขียน' }); return null; }
  return u;
}

taskUpdatesRouter.put('/:id/updates/:updateId', async (req, res) => {
  try {
    const u = await ownUpdate(req, res);
    if (!u) return;
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (body.length > MAX_BODY) return res.status(400).json({ message: `ข้อความยาวเกิน ${MAX_BODY} ตัวอักษร` });
    const links = cleanLinks(req.body?.links);
    if (!links) return res.status(400).json({ message: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' });
    const files = await cleanFiles(req.body?.fileIds, req.params.id);
    if (!files) return res.status(400).json({ message: 'ไฟล์ไม่ถูกต้อง' });
    if (!body && !links.length && !files.length) return res.status(400).json({ message: 'กรุณาเขียนอัปเดต แนบไฟล์ หรือใส่ลิงก์' });
    const problem = req.body?.problem === true;
    if (problem && !body) return res.status(400).json({ message: 'เขียนบอกด้วยว่าติดปัญหาอะไร' });
    await pool.query('UPDATE task_update SET body = ?, links = ?, file_ids = ?, is_problem = ?, updated_at = ? WHERE id = ?',
      [body || null, JSON.stringify(links), JSON.stringify(files), problem ? 1 : 0, nowBangkokDateTime(), u.id]);
    // Editing the newest update can raise or clear ติดปัญหา too.
    const [[latest]] = await pool.query<RowDataPacket[]>('SELECT id FROM task_update WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [req.params.id]);
    if (latest?.id === u.id) {
      const [[t]] = await pool.query<RowDataPacket[]>(`SELECT ${TASK_COLS} FROM project_task WHERE id = ?`, [req.params.id]);
      if (t) await applyProblem(t, problem, body, req.actorId);
    }
    res.json((await loadUpdates(req.params.id)).find((x) => x.id === u.id));
  } catch (err) { fail(res, 'PUT /api/project-tasks/:id/updates/:updateId', err); }
});

taskUpdatesRouter.delete('/:id/updates/:updateId', async (req, res) => {
  try {
    const u = await ownUpdate(req, res);
    if (!u) return;
    await pool.query('DELETE FROM task_update WHERE id = ?', [u.id]);
    res.status(204).end();
  } catch (err) { fail(res, 'DELETE /api/project-tasks/:id/updates/:updateId', err); }
});
