import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { daysUntilBangkokDate, nowBangkokDateTime } from './datetime.ts';
import { sendLineForNotification } from './line.ts';

// ใกล้ถึงวันส่งงาน from the server (3 ธ.ค. 2569) — until now only a person's own open browser tab could remind them,
// so nobody heard anything with the site closed. This runs the same task scan as AppDataContext on the server and
// writes the SAME notification ids (nd_<me>_<task>_<lead>_<due>), so a reminder the browser already made is never made
// twice, and vice versa. เลยกำหนดส่ง is the server's alone (15 ธ.ค. 2569): no_<me>_<task>_<due> — one per due date, so a
// task that runs late again after its due date was moved is told again. New rows also go to LINE (topic "deadline").
// Only where DEADLINE_SCHEDULER=on (the VPS .env) — the dev machine shares the real DB and must not run it.
// Same-day tasks with a due time (minute reminders) stay with the browser for now.
// Kept self-contained on purpose: the VPS only receives server/ and src/data/, not src/lib/.

const DEFAULT_LEADS = [2]; // must match DEFAULT_DEADLINE_REMINDER_DAYS in src/lib/deadlineReminders.ts
const EVERY_MS = 10 * 60 * 1000;

// Same rule as pickReminderLead: the smallest chosen lead that still covers the days left.
const pickLead = (daysLeft: number, leads: number[]) => {
  if (daysLeft < 0) return null;
  const c = leads.filter((n) => n >= daysLeft).sort((a, b) => a - b);
  return c.length ? c[0] : null;
};
const daysBetween = (a: string | null, b: string | null) => (a && b ? Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) : null);
// Same rule as effectiveReminderLeads: the person's own choice (day-based only), trimmed to the task's span — else the default.
function leadsFor(raw: string | undefined, start: string | null, due: string | null): number[] {
  if (!raw) return DEFAULT_LEADS;
  let chosen: unknown;
  try { chosen = JSON.parse(raw); } catch { return DEFAULT_LEADS; }
  if (!Array.isArray(chosen)) return DEFAULT_LEADS;
  const days = chosen.filter((n): n is number => Number.isInteger(n) && n > 0);
  const span = daysBetween(start, due);
  return span === null ? days : days.filter((n) => n <= span);
}
// Tightest lead already announced for this deadline (also the old notif_duesoon_<task> id = the 2-day default).
function remindedLead(ids: Set<string>, me: string, taskId: string, due: string): number | null {
  const head = `nd_${me}_${taskId}_`; const tail = `_${due}`;
  let best: number | null = ids.has(`notif_duesoon_${taskId}`) ? 2 : null;
  for (const id of ids) {
    if (!id.startsWith(head) || !id.endsWith(tail) || id.length <= head.length + tail.length) continue;
    const n = Number(id.slice(head.length, id.length - tail.length));
    if (Number.isInteger(n) && (best === null || n < best)) best = n;
  }
  return best;
}

// Office hours only (Mon–Fri 08:00–18:59 Bangkok) — nobody gets a LINE ping at night or at the weekend.
function inOfficeHours(): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})/.exec(nowBangkokDateTime());
  if (!m) return false;
  const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
  return day >= 1 && day <= 5 && +m[4] >= 8 && +m[4] < 19;
}

async function insert(id: string, target: string, title: string, message: string, projectId: string | null): Promise<boolean> {
  try {
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
       VALUES (?, ?, ?, ?, 'warning', 'deadline', ?, ?, FALSE, ?)`,
      [id, target, title, message, projectId ? 'project' : null, projectId, nowBangkokDateTime()]);
    void sendLineForNotification({ id, targetEmployeeId: target, title, message, category: 'deadline' });
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return false; // the browser (or an earlier run) already did it
    throw err;
  }
}

/** `only` limits the scan to these people (tests use it so real staff are never touched). */
export async function runDeadlineScan(only?: string[]): Promise<number> {
  const [tasks] = await pool.query<RowDataPacket[]>(
    `SELECT t.id, t.title, t.project_id, t.assignee_employee_ids, t.start_date, t.due_date, t.due_time, p.title AS project_title
       FROM project_task t LEFT JOIN project p ON p.id = t.project_id
      WHERE t.status NOT IN ('done', 'cancelled') AND t.due_date IS NOT NULL`);
  if (!tasks.length) return 0;
  const [idRows] = await pool.query<RowDataPacket[]>(
    `SELECT id, DATE_FORMAT(created_at, '%Y-%m-%d') sent FROM notification WHERE id LIKE 'nd\\_%' OR id LIKE 'no\\_%' OR id LIKE 'notif\\_overdue\\_%' OR id LIKE 'notif\\_duesoon\\_%'`);
  const ids = new Set(idRows.map((r) => r.id as string));
  // Overdue alerts made before 15 ธ.ค. have no due date in their id (no_<me>_<task>, older notif_overdue_<task>): they
  // count for the current due date only when sent after it (sent before = an earlier due date the task has moved from).
  const sentOn = new Map(idRows.map((r) => [r.id as string, String(r.sent)]));
  const oldOverdueCovers = (id: string, due: string) => (sentOn.get(id) ?? '') > due;
  const [rem] = await pool.query<RowDataPacket[]>(`SELECT employee_id, entity_id, lead_days FROM deadline_reminder WHERE entity_type = 'task'`);
  const chosen = new Map(rem.map((r) => [`${r.employee_id}:${r.entity_id}`, r.lead_days as string]));
  let made = 0;
  for (const t of tasks) {
    const due = String(t.due_date).slice(0, 10);
    const start = t.start_date ? String(t.start_date).slice(0, 10) : null;
    if (start === due && t.due_time) continue; // minute-mode — the browser handles it
    const daysLeft = daysUntilBangkokDate(due);
    if (daysLeft === undefined) continue;
    const where = t.project_title ? ` ในโครงการ ${t.project_title}` : '';
    for (const me of (t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) : []) as string[]) {
      if (only && !only.includes(me)) continue;
      if (daysLeft < 0) {
        if (ids.has(`no_${me}_${t.id}_${due}`) || oldOverdueCovers(`no_${me}_${t.id}`, due) || oldOverdueCovers(`notif_overdue_${t.id}`, due)) continue;
        if (await insert(`no_${me}_${t.id}_${due}`, me, 'งานเลยกำหนดส่งแล้ว', `งาน "${t.title}"${where} เลยกำหนดส่งแล้ว`, t.project_id)) made++;
        continue;
      }
      const lead = pickLead(daysLeft, leadsFor(chosen.get(`${me}:${t.id}`), start, due));
      if (lead === null) continue;
      const already = remindedLead(ids, me, t.id, due);
      if (already !== null && already <= lead) continue;
      const msg = `งาน "${t.title}"${where} ${daysLeft === 0 ? 'ครบกำหนดวันนี้' : `ครบกำหนดในอีก ${daysLeft} วัน`}`;
      if (await insert(`nd_${me}_${t.id}_${lead}_${due}`, me, 'งานใกล้ครบกำหนด', msg, t.project_id)) made++;
    }
  }
  return made;
}

export function startDeadlineScheduler(): void {
  if (process.env.DEADLINE_SCHEDULER !== 'on') return;
  const tick = () => {
    if (!inOfficeHours()) return;
    runDeadlineScan()
      .then((n) => { if (n) console.log(`deadline scheduler: ${n} reminder(s)`); })
      .catch((err) => console.error('deadline scheduler failed:', (err as Error).message));
  };
  setTimeout(tick, 30_000); // a moment after start-up, then every 10 minutes
  setInterval(tick, EVERY_MS);
  console.log('deadline scheduler: on');
}
