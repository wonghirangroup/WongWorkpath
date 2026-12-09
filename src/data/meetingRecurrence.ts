// นัดประชุมประจำ (ผู้ใช้ขอ 9 ธ.ค. 2569) — shared by the web form (preview) and the server (creates one meeting row
// per date, all with the same series_id). Lives in src/data because the VPS backend only ships that folder.
// Pure functions on local "YYYY-MM-DD" dates — no time zone maths.
// The rule runs from a start date ("ตั้งแต่") to `until` ("ถึง"); the first meeting is the first date on or after
// the start that fits the rule — the start itself need not be a meeting day.

export type RecurrenceFreq = 'weekdays' | 'weekly' | 'monthly';
export interface MeetingRecurrence {
  freq: RecurrenceFreq; // weekdays = ทุกวัน จันทร์–ศุกร์
  days?: number[]; // weekly: 0 = อาทิตย์ … 6 = เสาร์
  monthly?: 'date' | 'nth'; // monthly: วันที่ monthDay of each month (the form only offers this) / same weekday as the start (older rows)
  monthDay?: number; // 1–31 · a month without that day is skipped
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
  if (r.freq === 'monthly') {
    out.monthly = r.monthly === 'nth' ? 'nth' : 'date';
    if (out.monthly === 'date') {
      const md = Number(r.monthDay);
      out.monthDay = Number.isInteger(md) && md >= 1 && md <= 31 ? md : parse(startISO).getDate();
    }
  }
  return out;
}

/** nth weekday of the month for a date: 1–4, or 5 = "สุดท้าย" (the last one in that month). */
export function nthOf(iso: string): number {
  const d = parse(iso);
  const n = Math.ceil(d.getDate() / 7);
  const next = new Date(d); next.setDate(d.getDate() + 7);
  return next.getMonth() !== d.getMonth() ? 5 : n;
}

/** Every meeting date of the rule between startISO and until (both inclusive) — may be empty. */
export function occurrenceDates(startISO: string, rule: MeetingRecurrence): string[] {
  const start = parse(startISO);
  const lastAllowed = new Date(start); lastAllowed.setDate(start.getDate() + MAX_SPAN_DAYS);
  const until = parse(rule.until) < lastAllowed ? parse(rule.until) : lastAllowed;
  const out: string[] = [];
  if (rule.freq === 'monthly') {
    const wd = start.getDay();
    const nth = nthOf(startISO);
    const day = rule.monthDay ?? start.getDate();
    for (let k = 0; out.length < MAX_OCCURRENCES; k++) {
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
      if (d && d >= start && d <= until) out.push(toISO(d));
    }
    return out;
  }
  const days = rule.freq === 'weekdays' ? [1, 2, 3, 4, 5] : rule.days ?? [start.getDay()];
  for (const d = new Date(start); d <= until && out.length < MAX_OCCURRENCES; d.setDate(d.getDate() + 1)) {
    if (days.includes(d.getDay())) out.push(toISO(d));
  }
  return out;
}

const DAY_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const NTH_TH = ['', 'แรก', 'ที่ 2', 'ที่ 3', 'ที่ 4', 'สุดท้าย'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** "ทุกวันจันทร์และพฤหัสบดี", "ทุกวันที่ 5 ของเดือน", … (without the dates). */
export function describeRecurrence(rule: MeetingRecurrence, startISO: string): string {
  if (rule.freq === 'weekdays') return 'ทุกวัน จันทร์–ศุกร์';
  if (rule.freq === 'weekly') {
    const names = WEEK_ORDER.filter((d) => (rule.days ?? [parse(startISO).getDay()]).includes(d)).map((d) => DAY_TH[d]);
    if (names.length === 7) return 'ทุกวัน';
    if (names.length === 2) return `ทุกวัน${names[0]}และ${names[1]}`;
    return `ทุกวัน${names.length > 2 ? `${names.slice(0, -1).join(' ')} และ${names[names.length - 1]}` : names[0]}`;
  }
  if (rule.monthly === 'nth') return `ทุกวัน${DAY_TH[parse(startISO).getDay()]}${NTH_TH[nthOf(startISO)]}ของเดือน`;
  return `ทุกวันที่ ${rule.monthDay ?? parse(startISO).getDate()} ของเดือน`;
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
