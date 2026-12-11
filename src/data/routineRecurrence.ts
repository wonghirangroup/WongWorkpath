// งานประจำ (ผู้ใช้ 11 ธ.ค. 2569) — the repeat rule of a routine task, shared by the server (which makes each round's
// task) and the web (form preview + list). Pure date math on "YYYY-MM-DD" strings, no time zone involved.
//
//   daily   = every working day (จ.–ศ.)
//   weekly  = the chosen weekdays (0 = อา. … 6 = ส.)
//   monthly = day N of every month (1–31 — a short month uses its last day), 0 = the last day of the month
//
// The rule picks each round's DUE day (ผู้ใช้ 11 ธ.ค. 2569: "กำหนดส่ง" ต้องเลือกวันส่งเองได้). A due day on Sat/Sun or a
// วันหยุดบริษัท moves to the next working day (ผู้ใช้เลือก). `due_offset_days` = how many days BEFORE the due day the
// task is handed out (0 = 08:00 of the due day itself) — that hand-out day moves back off weekends/holidays.

export interface RoutineRule { freq: 'daily' | 'weekly' | 'monthly'; days?: number[]; monthDay?: number }

export const ROUTINE_HOUR = 8; // the server makes each round's task at 08:00 of its day
export const MAX_DUE_OFFSET = 30;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeRoutineRule(raw: unknown): RoutineRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.freq === 'daily') return { freq: 'daily' };
  if (r.freq === 'weekly') {
    const days = Array.isArray(r.days) ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
    return days.length ? { freq: 'weekly', days } : null;
  }
  if (r.freq === 'monthly') {
    const d = Number(r.monthDay);
    return Number.isInteger(d) && d >= 0 && d <= 31 ? { freq: 'monthly', monthDay: d } : null;
  }
  return null;
}

const parse = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDaysISO = (iso: string, n: number) => { const d = parse(iso); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
const weekday = (iso: string) => parse(iso).getUTCDay();
const lastDayOfMonth = (iso: string) => { const d = parse(iso); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };

/** Is this date a planned round of the rule (before any holiday move)? */
export function isRoundDate(rule: RoutineRule, iso: string): boolean {
  const wd = weekday(iso);
  if (rule.freq === 'daily') return wd >= 1 && wd <= 5;
  if (rule.freq === 'weekly') return (rule.days ?? []).includes(wd);
  const day = Number(iso.slice(8, 10));
  const last = lastDayOfMonth(iso);
  const want = !rule.monthDay ? last : Math.min(rule.monthDay, last);
  return day === want;
}

/** Sat/Sun or a company holiday → the next day that is neither. */
export function toWorkingDay(iso: string, holidays: ReadonlySet<string>): string {
  let d = iso;
  for (let i = 0; i < 40; i++) {
    const wd = weekday(d);
    if (wd !== 0 && wd !== 6 && !holidays.has(d)) return d;
    d = addDaysISO(d, 1);
  }
  return d;
}

export interface Round { round: string; workDate: string; dueDate: string }

/** Sat/Sun or a company holiday → the previous day that is neither. */
function backToWorkingDay(iso: string, holidays: ReadonlySet<string>): string {
  let d = iso;
  for (let i = 0; i < 40; i++) {
    const wd = weekday(d);
    if (wd !== 0 && wd !== 6 && !holidays.has(d)) return d;
    d = addDaysISO(d, -1);
  }
  return d;
}

/** A round's due date and the day its task is handed out (`leadDays` before, never on a weekend/holiday). */
export function roundOf(round: string, leadDays: number, holidays: ReadonlySet<string>): Round {
  const dueDate = toWorkingDay(round, holidays);
  const workDate = leadDays > 0 ? backToWorkingDay(addDaysISO(dueDate, -leadDays), holidays) : dueDate;
  return { round, workDate, dueDate };
}

/** The next `count` rounds from `fromISO` on (inclusive), stopping at `endISO` — for the form preview and "รอบถัดไป". */
export function upcomingRounds(rule: RoutineRule, fromISO: string, endISO: string | null, count: number, dueOffsetDays: number, holidays: ReadonlySet<string>): Round[] {
  const out: Round[] = [];
  let d = fromISO;
  for (let i = 0; i < 800 && out.length < count; i++, d = addDaysISO(d, 1)) {
    if (endISO && d > endISO) break;
    if (isRoundDate(rule, d)) out.push(roundOf(d, dueOffsetDays, holidays));
  }
  return out;
}

/**
 * The round the server should make now, if any: the latest planned round after `lastRound` (from `startISO`, up to
 * `endISO`) whose working day has come (≤ today). Older missed rounds are skipped, not made in a burst.
 */
export function dueRound(rule: RoutineRule, startISO: string, endISO: string | null, lastRound: string | null, todayISO: string, leadDays: number, holidays: ReadonlySet<string>): Round | null {
  let from = lastRound && addDaysISO(lastRound, 1) > startISO ? addDaysISO(lastRound, 1) : startISO;
  const floor = addDaysISO(todayISO, -40); // rounds this old are long missed — don't scan from years back
  if (from < floor) from = floor;
  const horizon = addDaysISO(todayISO, leadDays + 20); // hand-out day can be before the due day (+ holiday moves)
  // The earliest round already handed out whose due day hasn't passed. Missed rounds are skipped, not made in a burst.
  for (let d = from; d <= horizon && (!endISO || d <= endISO); d = addDaysISO(d, 1)) {
    if (!isRoundDate(rule, d)) continue;
    const r = roundOf(d, leadDays, holidays);
    if (r.workDate > todayISO) break;
    if (r.dueDate >= todayISO) return r;
  }
  return null;
}

const DAY_TH = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
/** "ทุกวันทำงาน (จ.–ศ.)" · "ทุกวัน จ. พ." · "ทุกวันที่ 5 ของเดือน" · "ทุกวันสุดท้ายของเดือน" */
export function describeRoutine(rule: RoutineRule): string {
  if (rule.freq === 'daily') return 'ทุกวันทำงาน (จ.–ศ.)';
  if (rule.freq === 'weekly') {
    const order = [1, 2, 3, 4, 5, 6, 0];
    return `ทุกวัน ${order.filter((d) => rule.days?.includes(d)).map((d) => DAY_TH[d]).join(' ')}`;
  }
  return rule.monthDay ? `ทุกวันที่ ${rule.monthDay} ของเดือน` : 'ทุกวันสุดท้ายของเดือน';
}

/** "ได้งาน 8 โมงเช้าของวันส่ง" · "ได้งานก่อนวันส่ง 2 วัน" */
export function describeLead(leadDays: number): string {
  return leadDays > 0 ? `ได้งานก่อนวันส่ง ${leadDays} วัน (08:00 น.)` : 'ได้งาน 08:00 น. ของวันส่ง';
}

export const isISODate = (v: unknown): v is string => typeof v === 'string' && ISO.test(v);
