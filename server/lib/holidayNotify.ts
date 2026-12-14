import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from './ids.ts';
import { nowBangkokDateTime } from './datetime.ts';
import { sendLineForNotification } from './line.ts';

// แจ้งเตือนวันหยุด (ผู้ใช้ขอ 14 ธ.ค. 2569 "บางคนอาจจะลืม"):
//   1. ตอนเพิ่มวันหยุด → วันหยุดทั้งบริษัท = ทุกคน · วันหยุดฝ่าย = คนในฝ่ายนั้น (ไม่รวมคนเพิ่ม)
//      นำเข้าหลายวันพร้อมกัน = แจ้งเตือนเดียวสรุปจำนวน · เฉพาะวันที่ยังไม่ผ่าน
//   2. เย็นวันทำงานก่อนวันหยุด (15:00–19:00) → "พรุ่งนี้หยุด …" ทีละคน ตามวันหยุดของบริษัท + ฝ่ายตัวเอง
//      ถ้าติดเสาร์-อาทิตย์ = สรุปช่วงหยุดยาวและวันกลับมาทำงาน · ส่งจากเซิร์ฟเวอร์ (DEADLINE_SCHEDULER=on)
//   3. หยุดยาว ≥4 วัน → เตือนก่อน 7 วันอีกครั้ง (ตรงเสาร์-อาทิตย์/วันหยุด = เลื่อนไปวันทำงานก่อนหน้า ไม่ส่งวันหยุด)
// ทั้งสองแบบขึ้นกระดิ่ง + LINE (หัวข้อ "ประกาศ" ที่ปิดได้ในตั้งค่า).

export const HOLIDAY_ADDED_TITLE = 'ประกาศวันหยุด';
export const HOLIDAY_SOON_TITLE = 'ใกล้ถึงวันหยุด';
const LONG_BREAK = 4; // days off in a row (weekend included) that count as หยุดยาว
const WEEK_AHEAD = 7;

const DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
const isWeekend = (iso: string) => { const w = utc(iso).getUTCDay(); return w === 0 || w === 6; };
/** "พฤ. 1 ม.ค." (+ " 2570" when withYear) */
export function thaiDay(iso: string, withYear = false): string {
  const d = utc(iso);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${withYear ? ` ${d.getUTCFullYear() + 543}` : ''}`;
}

type Person = { id: string; divisionId: string };

async function activePeople(): Promise<Person[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT e.id, COALESCE(d.id, '') AS division_id FROM employee e
       LEFT JOIN login l ON l.employee_id = e.id
       LEFT JOIN org_division d ON d.name = e.division
      WHERE COALESCE(l.is_active, 1) = 1`);
  return rows.map((r) => ({ id: r.id as string, divisionId: r.division_id as string }));
}

async function insertAndSend(id: string, person: string, title: string, message: string, actorId: string | null, now: string): Promise<boolean> {
  try {
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, is_read, created_at) VALUES (?, ?, ?, ?, 'info', NULL, FALSE, ?)`,
      [id, person, title, message, now]);
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return false;
    throw err;
  }
  void sendLineForNotification({ id, targetEmployeeId: person, title, message, category: null, actorId });
  return true;
}

/** Tell the people a newly added holiday (or an imported batch) applies to. Never throws — the holiday is already saved. */
export async function notifyHolidaysAdded(actorId: string | null | undefined, divisionId: string, items: { date: string; name: string }[]): Promise<void> {
  try {
    const today = nowBangkokDateTime().slice(0, 10);
    const upcoming = items.filter((h) => h.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    if (!upcoming.length) return;
    let scope = 'ทั้งบริษัท';
    if (divisionId) {
      const [[d]] = await pool.query<RowDataPacket[]>('SELECT name FROM org_division WHERE id = ?', [divisionId]);
      scope = d ? `ฝ่าย${String(d.name).replace(/^ฝ่าย/, '')}` : 'เฉพาะฝ่าย';
    }
    const message = upcoming.length === 1
      ? `"${upcoming[0].name}" ${thaiDay(upcoming[0].date, true)} · ${scope}`
      : `เพิ่มวันหยุด ${upcoming.length} วัน · ${scope} (${thaiDay(upcoming[0].date, true)} – ${thaiDay(upcoming[upcoming.length - 1].date, true)}) · ดูได้ที่ปฏิทิน`;
    const people = (await activePeople()).filter((p) => p.id !== actorId && (!divisionId || p.divisionId === divisionId));
    const now = nowBangkokDateTime();
    for (const p of people) await insertAndSend(newId('notif'), p.id, HOLIDAY_ADDED_TITLE, message, actorId ?? null, now);
  } catch (err) {
    console.error('holiday notify failed:', (err as Error).message);
  }
}

/**
 * The evening-before reminder. `only` limits it to these employees (tests), `nowOverride` fakes the clock.
 * Returns how many reminders were made.
 */
export async function runHolidayReminderScan(only?: string[], nowOverride?: string): Promise<number> {
  const now = nowOverride ?? nowBangkokDateTime();
  const today = now.slice(0, 10);
  const hour = Number(now.slice(11, 13));
  if (hour < 15 || hour >= 19) return 0;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') d, name, division_id FROM company_holiday
      WHERE holiday_date BETWEEN ? AND DATE_ADD(?, INTERVAL 40 DAY)`, [today, today]);
  if (!rows.length) return 0;
  // date → names, per layer ('' = company)
  const byLayer = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    const layer = (r.division_id as string) || '';
    if (!byLayer.has(layer)) byLayer.set(layer, new Map());
    const m = byLayer.get(layer)!;
    m.set(r.d as string, [...(m.get(r.d as string) ?? []), r.name as string]);
  }
  const holidaysFor = (div: string, iso: string) => [...(byLayer.get('')?.get(iso) ?? []), ...(div ? byLayer.get(div)?.get(iso) ?? [] : [])];
  let made = 0;
  for (const p of await activePeople()) {
    if (only && !only.includes(p.id)) continue;
    const isOff = (iso: string) => isWeekend(iso) || holidaysFor(p.divisionId, iso).length > 0;
    if (isOff(today)) continue; // only on their working day
    // The run of days off that starts on `from` — and the working day they come back.
    const runFrom = (from: string) => {
      const off: string[] = []; let day = from;
      while (isOff(day) && off.length < 40) { off.push(day); day = addDays(day, 1); }
      const names = [...new Set(off.flatMap((d) => holidaysFor(p.divisionId, d)))];
      return { off, back: day, names, label: names.map((n) => `"${n}"`).join(' ') };
    };
    // 1) The evening before.
    const next = runFrom(addDays(today, 1));
    if (next.names.length) {
      const { off, back, label } = next;
      const message = off.length === 1
        ? `พรุ่งนี้ (${thaiDay(off[0])}) หยุด ${label} · กลับมาทำงาน ${thaiDay(back)}`
        : `หยุด ${off.length} วัน ${thaiDay(off[0])} – ${thaiDay(off[off.length - 1])} ${label} · กลับมาทำงาน ${thaiDay(back)}`;
      if (await insertAndSend(`hol_${today}_${p.id}`.slice(0, 64), p.id, HOLIDAY_SOON_TITLE, message, null, now)) made++;
    }
    // 2) A long break (≥ LONG_BREAK days off in a row with a holiday in it) also gets a week-ahead heads-up
    //    (ผู้ใช้ 14 ธ.ค. 2569) — 7 days before it starts, moved back to the last working day if that lands on a day off.
    for (let k = 2; k <= WEEK_AHEAD + 7; k++) {
      const start = addDays(today, k);
      if (!isOff(start) || isOff(addDays(start, -1))) continue; // not the first day of a run
      const run = runFrom(start);
      if (run.off.length < LONG_BREAK || !run.names.length) continue;
      let notifyOn = addDays(start, -WEEK_AHEAD);
      while (isOff(notifyOn)) notifyOn = addDays(notifyOn, -1);
      if (notifyOn !== today) continue;
      const message = `อีก ${k} วันหยุดยาว ${run.off.length} วัน ${thaiDay(run.off[0])} – ${thaiDay(run.off[run.off.length - 1])} ${run.label} · กลับมาทำงาน ${thaiDay(run.back)}`;
      if (await insertAndSend(`holw_${start}_${p.id}`.slice(0, 64), p.id, HOLIDAY_SOON_TITLE, message, null, now)) made++;
    }
  }
  return made;
}

const EVERY_MS = 10 * 60 * 1000;
export function startHolidayReminderScheduler(): void {
  if (process.env.DEADLINE_SCHEDULER !== 'on') return;
  const tick = () => {
    runHolidayReminderScan()
      .then((n) => { if (n) console.log(`holiday reminders: ${n} sent`); })
      .catch((err) => console.error('holiday reminder scheduler failed:', (err as Error).message));
  };
  setTimeout(tick, 40_000);
  setInterval(tick, EVERY_MS);
  console.log('holiday reminder scheduler: on');
}
