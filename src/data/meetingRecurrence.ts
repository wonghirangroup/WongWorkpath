// นัดประชุมประจำ (ผู้ใช้ขอ 9 ธ.ค.) — shared by the web form (preview) and the server (creates one meeting row
// per date, all with the same series_id). Lives in src/data because the VPS backend only ships that folder.
// Pure functions on local "YYYY-MM-DD" dates — no time zone maths.

export type RecurrenceFreq = 'weekdays' | 'weekly' | 'monthly';
export interface MeetingRecurrence {
  freq: RecurrenceFreq;
  days?: number[]; // weekly: 0 = อาทิตย์ … 6 = เสาร์
  monthly?: 'date' | 'nth'; // monthly: same date (วันที่ 5) / same weekday (จันทร์แรก, … จันทร์สุดท้าย)
  until: string; // YYYY-MM-DD, inclusive
}

export const MAX_OCCURRENCES = 260; // ~1 year of every weekday
export const MAX_SPAN_DAYS = 366;

const pad = (n: number) => String(n).padStart(2, '0');
const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const isISO = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Cleans a rule from the client; null when it isn't a usable one. */
export function sanitizeRecurrence(raw: unknown, startISO: string): MeetingRecurrence | null {
  if (!raw || typeof raw !== 'object' || !isISO(startISO)) return null;
  const r = raw as Record<string, unknown>;
  if (r.freq !== 'weekdays' && r.freq !== 'weekly' && r.freq !== 'monthly') return null;
  if (!isISO(r.until) || r.until <= startISO) return null;
  const out: MeetingRecurrence = { freq: r.freq, until: r.until };
  if (r.freq === 'weekly') {
    const days = Array.isArray(r.days) ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
    out.days = days.length ? days : [parse(startISO).getDay()];
  }
  if (r.freq === 'monthly') out.monthly = r.monthly === 'nth' ? 'nth' : 'date';
  return out;
}

/** nth weekday of the month for a date: 1–4, or 5 = "สุดท้าย" (the last one in that month). */
export function nthOf(iso: string): number {
  const d = parse(iso);
  const n = Math.ceil(d.getDate() / 7);
  const next = new Date(d); next.setDate(d.getDate() + 7);
  return next.getMonth() !== d.getMonth() ? 5 : n;
}

/** Every date of the series, starting with startISO itself. */
export function occurrenceDates(startISO: string, rule: MeetingRecurrence): string[] {
  const start = parse(startISO);
  const lastAllowed = new Date(start); lastAllowed.setDate(start.getDate() + MAX_SPAN_DAYS);
  const until = parse(rule.until) < lastAllowed ? parse(rule.until) : lastAllowed;
  const out: string[] = [startISO];
  if (rule.freq === 'monthly') {
    const day = start.getDate();
    const wd = start.getDay();
    const nth = nthOf(startISO);
    for (let k = 1; out.length < MAX_OCCURRENCES; k++) {
      const first = new Date(start.getFullYear(), start.getMonth() + k, 1);
      if (first > until) break;
      let d: Date | null;
      if (rule.monthly === 'nth') {
        if (nth === 5) { // สุดท้ายของเดือน
          const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
          d = new Date(last); d.setDate(last.getDate() - ((last.getDay() - wd + 7) % 7));
        } else { // 1st–4th always fits (≤ day 28)
          d = new Date(first); d.setDate(1 + ((wd - first.getDay() + 7) % 7) + 7 * (nth - 1));
        }
      } else {
        d = new Date(first.getFullYear(), first.getMonth(), day);
        if (d.getMonth() !== first.getMonth()) d = null; // วันที่ 31 in a 30-day month → skipped
      }
      if (d && d <= until) out.push(toISO(d));
    }
    return out;
  }
  const days = rule.freq === 'weekdays' ? [1, 2, 3, 4, 5] : rule.days ?? [start.getDay()];
  const d = new Date(start);
  while (out.length < MAX_OCCURRENCES) {
    d.setDate(d.getDate() + 1);
    if (d > until) break;
    if (days.includes(d.getDay())) out.push(toISO(d));
  }
  return out;
}

const DAY_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const NTH_TH = ['', 'แรก', 'ที่ 2', 'ที่ 3', 'ที่ 4', 'สุดท้าย'];

/** "ทุกวันจันทร์และพฤหัสบดี", "ทุกวันที่ 5 ของเดือน", … (without the end date). */
export function describeRecurrence(rule: MeetingRecurrence, startISO: string): string {
  if (rule.freq === 'weekdays') return 'ทุกวันทำงาน (จ.–ศ.)';
  if (rule.freq === 'weekly') {
    const names = (rule.days ?? [parse(startISO).getDay()]).map((d) => DAY_TH[d]);
    return `ทุกวัน${names.length > 1 ? `${names.slice(0, -1).join(' ')} และ${names[names.length - 1]}` : names[0]}`;
  }
  if (rule.monthly === 'nth') return `ทุกวัน${DAY_TH[parse(startISO).getDay()]}${NTH_TH[nthOf(startISO)]}ของเดือน`;
  return `ทุกวันที่ ${parse(startISO).getDate()} ของเดือน`;
}

// ── แจ้งเตือนล่วงหน้า: minutes before the start, several allowed ──
export const MAX_REMINDERS = 5;
export const MAX_REMINDER_MIN = 30 * 24 * 60;
export function sanitizeReminders(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((m): m is number => Number.isInteger(m) && m > 0 && m <= MAX_REMINDER_MIN))]
    .sort((a, b) => b - a).slice(0, MAX_REMINDERS);
}
/** 1440 → "1 วัน", 90 → "1 ชม. 30 นาที", 2880+120 → "2 วัน 2 ชม." */
export function reminderLabel(min: number): string {
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return [d && `${d} วัน`, h && `${h} ชม.`, m && `${m} นาที`].filter(Boolean).join(' ') || '0 นาที';
}
