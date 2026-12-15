import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from './datetime.ts';
import { sendLineForNotification } from './line.ts';

// แจ้งเตือนล่วงหน้าของนัดประชุม (sql/073, ผู้ใช้ขอ 9 ธ.ค. 2569): the creator picks one or more "ก่อน X" times;
// every attendee and the creator get a web notification + LINE (topic "meeting") at that moment.
// Runs any hour (the creator chose the time) every minute, only where DEADLINE_SCHEDULER=on (the VPS) —
// the dev machine shares the real DB and must not send.
// Ids are mr_<meeting>_<lead>_<person> so each reminder goes out once. When several are already due
// (e.g. a meeting made 30 minutes ahead with "1 วัน" and "1 ชม." picked) only the nearest one is sent.
// A reminder whose moment had already passed when the meeting was made is skipped — "มีนัดประชุมใหม่" just told
// everyone (ผู้ใช้ 15 ธ.ค. 2569: made 22 ชม. ahead → "ใกล้ถึงเวลา" popped 49 วินาที after the invite).

const EVERY_MS = 60 * 1000;
const TITLE = 'ใกล้ถึงเวลานัดประชุม';

const minutesOf = (dt: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(dt);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : NaN;
};

function untilText(min: number): string {
  if (min < 60) return `อีก ${Math.max(1, min)} นาที`;
  if (min < 23 * 60) return `อีก ${Math.round(min / 60)} ชม.`;
  return `อีก ${Math.round(min / 1440)} วัน`;
}

/** `only` limits it to these meetings (tests use it so real staff are never touched). */
export async function runMeetingReminderScan(only?: string[]): Promise<number> {
  const now = nowBangkokDateTime();
  const nowMin = minutesOf(now);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, title, date, start_time, project_id, created_by, attendee_ids, reminders, location, meeting_link,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') made
       FROM meeting
      WHERE status = 'scheduled' AND reminders IS NOT NULL AND date BETWEEN DATE(?) AND DATE_ADD(DATE(?), INTERVAL 31 DAY)`,
    [now, now]);
  let made = 0;
  for (const m of rows) {
    if (only && !only.includes(m.id)) continue;
    let leads: number[] = [];
    try { leads = (JSON.parse(m.reminders) as unknown[]).filter((n): n is number => Number.isInteger(n) && (n as number) > 0); } catch { continue; }
    const startAt = minutesOf(`${String(m.date).slice(0, 10)} ${m.start_time}`);
    const left = startAt - nowMin;
    if (!(left > 0)) continue;
    const madeMin = minutesOf(String(m.made ?? ''));
    const due = leads.filter((l) => left <= l && !(startAt - l <= madeMin)).sort((a, b) => a - b);
    if (!due.length) continue;
    const lead = due[0];
    const people = new Set<string>([m.created_by, ...(m.attendee_ids ? JSON.parse(m.attendee_ids) as string[] : [])].filter(Boolean));
    const where = m.meeting_link ? ' · ออนไลน์' : m.location ? ` · ${m.location}` : '';
    const message = `"${m.title}" เริ่ม${untilText(left)} (${m.start_time} น.)${where}`;
    // Sent already for THIS time? A reminder for lead L is only ever made at or after start−L, so one made before
    // that was for an earlier date/time the meeting has since moved from (ผู้ใช้ 15 ธ.ค.: เลื่อนนัดแล้วต้องเตือนใหม่).
    const startMin = minutesOf(`${String(m.date).slice(0, 10)} ${m.start_time}`);
    const since = new Date((startMin - lead) * 60000).toISOString().slice(0, 19).replace('T', ' ');
    for (const person of people) {
      const base = `mr_${m.id}_${lead}_${person}`.slice(0, 60);
      const [[prev]] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) n, SUM(created_at >= ?) fresh FROM notification WHERE id = ? OR id LIKE ?`,
        [since, base, `${base.replace(/[\\%_]/g, '\\$&')}~%`]);
      if (Number(prev.fresh) > 0) continue;
      const id = Number(prev.n) ? `${base}~${Number(prev.n)}` : base;
      try {
        await pool.query(
          `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
           VALUES (?, ?, ?, ?, 'info', 'meeting', ?, ?, FALSE, ?)`,
          [id, person, TITLE, message, m.project_id ? 'project' : null, m.project_id, now]);
        void sendLineForNotification({ id, targetEmployeeId: person, title: TITLE, message, category: 'meeting' });
        made++;
      } catch (err) {
        if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
      }
    }
  }
  return made;
}

export function startMeetingReminderScheduler(): void {
  if (process.env.DEADLINE_SCHEDULER !== 'on') return;
  const tick = () => {
    runMeetingReminderScan()
      .then((n) => { if (n) console.log(`meeting reminders: ${n} sent`); })
      .catch((err) => console.error('meeting reminder scheduler failed:', (err as Error).message));
  };
  setTimeout(tick, 20_000);
  setInterval(tick, EVERY_MS);
  console.log('meeting reminder scheduler: on');
}
