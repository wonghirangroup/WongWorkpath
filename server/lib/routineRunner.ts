import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from './ids.ts';
import { nowBangkokDateTime, formatThaiDateShort } from './datetime.ts';
import { sendLineForNotification } from './line.ts';
import { logTaskEvent } from '../routes/project-tasks.ts';
import { dueRound, roundOf, sanitizeRoutineRule, ROUTINE_HOUR } from '../../src/data/routineRecurrence.ts';

// งานประจำ (sql/075, ผู้ใช้ 11 ธ.ค. 2569): makes each round's task — one normal งานเดี่ยว per doer — at 08:00 of the
// round's working day, and tells the doer (web + LINE "งานประจำรอบใหม่"). Runs every 10 minutes where
// DEADLINE_SCHEDULER=on (the VPS), and right away when a routine is saved (so today's round shows up at once).
// A round is made at most once: routine.last_round moves forward + a unique key (routine_id, routine_round, doer).
// A round never waits for the previous one to be finished (ผู้ใช้: งานค้างเห็นเป็นล่าช้าเอง).

const EVERY_MS = 10 * 60_000;
const json = (v: unknown): string[] => { try { const a = JSON.parse(String(v ?? '[]')); return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };

function bangkokNow(): { today: string; hour: number } {
  const s = nowBangkokDateTime(); // "YYYY-MM-DD HH:MM:SS"
  return { today: s.slice(0, 10), hour: Number(s.slice(11, 13)) };
}

/**
 * วันหยุด (sql/074): the company list, and per ฝ่าย the company list + that ฝ่าย's own days.
 * Empty (not an error) while the table doesn't exist yet.
 */
async function loadHolidays(): Promise<{ company: Set<string>; forEmployee: (id: string) => Promise<Set<string>> }> {
  let rows: RowDataPacket[] = [];
  try { [rows] = await pool.query<RowDataPacket[]>("SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') d, division_id FROM company_holiday"); } catch { /* not migrated */ }
  const company = new Set(rows.filter((r) => !r.division_id).map((r) => r.d as string));
  const cache = new Map<string, Set<string>>();
  return {
    company,
    forEmployee: async (id) => {
      const [[e]] = await pool.query<RowDataPacket[]>('SELECT d.id FROM employee e JOIN org_division d ON d.name = e.division WHERE e.id = ?', [id]);
      const div = (e?.id as string) || '';
      if (!div) return company;
      if (!cache.has(div)) cache.set(div, new Set([...company, ...rows.filter((r) => r.division_id === div).map((r) => r.d as string)]));
      return cache.get(div)!;
    },
  };
}

/** Make the due round of one routine (or of every active one). Returns how many tasks were made. */
export async function runRoutines(onlyId?: string): Promise<number> {
  const { today, hour } = bangkokNow();
  if (hour < ROUTINE_HOUR) return 0;
  const holidays = await loadHolidays();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, title, description, assignee_ids, reviewer_ids, priority, template_id, visibility, rule, due_offset_days, due_time,
            DATE_FORMAT(start_date, '%Y-%m-%d') start_d, DATE_FORMAT(end_date, '%Y-%m-%d') end_d, DATE_FORMAT(last_round, '%Y-%m-%d') last_d, created_by
       FROM routine WHERE active = 1 ${onlyId ? 'AND id = ?' : ''}`, onlyId ? [onlyId] : []);
  let made = 0;
  for (const r of rows) {
    const rule = sanitizeRoutineRule(JSON.parse(r.rule ?? 'null'));
    if (!rule) continue;
    // A long hand-out lead can make several rounds due today (e.g. ส่งทุกวันศุกร์, ได้งานก่อน 7 วัน) — make each in turn.
    let last: string | null = r.last_d;
    for (let n = 0; n < 10; n++) {
    const round = dueRound(rule, r.start_d, r.end_d, last, today, Number(r.due_offset_days) || 0, holidays.company);
    if (!round) break;
    last = round.round;
    // Claim the round first — two servers / two ticks can't both make it.
    const [claim] = await pool.query<RowDataPacket[] & { affectedRows?: number }>(
      'UPDATE routine SET last_round = ? WHERE id = ? AND (last_round IS NULL OR last_round < ?)', [round.round, r.id, round.round]);
    if (!(claim as unknown as { affectedRows: number }).affectedRows) break;
    const now = nowBangkokDateTime();
    const reviewers = json(r.reviewer_ids);
    for (const doer of json(r.assignee_ids)) {
      const id = newId('PTASK');
      // The round is picked by the company calendar; each doer's dates also skip their own ฝ่าย's days off.
      const mine = roundOf(round.round, Number(r.due_offset_days) || 0, await holidays.forEmployee(doer));
      try {
        await pool.query(
          `INSERT INTO project_task (id, project_id, title, description, status, priority, assignee_employee_ids, reviewer_employee_ids,
             creator_employee_id, start_date, due_date, due_time, progress, visibility, template_id, routine_id, routine_round, created_at, updated_at)
           VALUES (?, NULL, ?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
          [id, r.title, r.description, r.priority, JSON.stringify([doer]), reviewers.filter((x) => x !== doer).length ? JSON.stringify(reviewers.filter((x) => x !== doer)) : null,
            r.created_by, mine.workDate, mine.dueDate, r.due_time, r.visibility === 'private' ? 'private' : 'public', r.template_id, r.id, round.round, now, now]);
      } catch (err) {
        if ((err as { code?: string }).code === 'ER_DUP_ENTRY') continue; // already made
        throw err;
      }
      made++;
      await logTaskEvent(id, r.created_by, 'created', null, { ids: [doer], routine: r.id });
      const title = 'งานประจำรอบใหม่';
      const message = `งานประจำ "${r.title}" ส่ง ${formatThaiDateShort(mine.dueDate)}${r.due_time ? ` ${String(r.due_time).slice(0, 5)} น.` : ''}`;
      const nid = newId('notif');
      await pool.query(
        `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
         VALUES (?, ?, ?, ?, 'info', 'assignment', NULL, NULL, FALSE, ?)`, [nid, doer, title, message, now]);
      void sendLineForNotification({ id: nid, targetEmployeeId: doer, title, message, category: 'assignment', actorId: doer === r.created_by ? null : r.created_by });
    }
    }
  }
  return made;
}

export function startRoutineScheduler(): void {
  if (process.env.DEADLINE_SCHEDULER !== 'on') return;
  const tick = () => {
    runRoutines()
      .then((n) => { if (n) console.log(`routine scheduler: ${n} task(s)`); })
      .catch((err) => console.error('routine scheduler failed:', (err as Error).message));
  };
  setTimeout(tick, 20_000);
  setInterval(tick, EVERY_MS);
  console.log('routine scheduler: on');
}
