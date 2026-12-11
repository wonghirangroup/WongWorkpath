// นำเข้าวันหยุดจาก Excel (ผู้ใช้ 11 ธ.ค. 2569): .xlsx / .xls / .csv → [{date, name}].
// The reader (SheetJS) is loaded from its CDN only when someone imports — nothing added to the app bundle.
// Each row needs a date cell + a name cell, in any column order. Header / title rows (no date) are skipped.
// Dates understood: real Excel dates, 2027-01-01, 1/1/2570 or 1/1/2027 (day first), "1 มกราคม 2570", "1 ม.ค. 70",
// "วันศุกร์ที่ 1 มกราคม" (no year → the year being viewed). พ.ศ. years are converted.

const SHEETJS = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';

interface SheetJS {
  read(data: ArrayBuffer, opts: { type: 'array'; raw: boolean }): { SheetNames: string[]; Sheets: Record<string, unknown> };
  utils: { sheet_to_json(ws: unknown, opts: { header: 1; raw: true; defval: '' }): unknown[][] };
}
let loader: Promise<SheetJS> | null = null;
function loadSheetJS(): Promise<SheetJS> {
  const w = window as unknown as { XLSX?: SheetJS };
  if (w.XLSX) return Promise.resolve(w.XLSX);
  loader ??= new Promise<SheetJS>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SHEETJS;
    s.async = true;
    s.onload = () => (w.XLSX ? resolve(w.XLSX) : reject(new Error('xlsx')));
    s.onerror = () => { loader = null; reject(new Error('xlsx')); };
    document.head.appendChild(s);
  });
  return loader;
}

const MONTHS: [RegExp, number][] = [
  [/^(มกราคม|ม\.?ค\.?)$/, 1], [/^(กุมภาพันธ์|ก\.?พ\.?)$/, 2], [/^(มีนาคม|มี\.?ค\.?)$/, 3], [/^(เมษายน|เม\.?ย\.?)$/, 4],
  [/^(พฤษภาคม|พ\.?ค\.?)$/, 5], [/^(มิถุนายน|มิ\.?ย\.?)$/, 6], [/^(กรกฎาคม|ก\.?ค\.?)$/, 7], [/^(สิงหาคม|ส\.?ค\.?)$/, 8],
  [/^(กันยายน|ก\.?ย\.?)$/, 9], [/^(ตุลาคม|ต\.?ค\.?)$/, 10], [/^(พฤศจิกายน|พ\.?ย\.?)$/, 11], [/^(ธันวาคม|ธ\.?ค\.?)$/, 12],
  [/^jan(uary)?$/i, 1], [/^feb(ruary)?$/i, 2], [/^mar(ch)?$/i, 3], [/^apr(il)?$/i, 4], [/^may$/i, 5], [/^june?$/i, 6],
  [/^july?$/i, 7], [/^aug(ust)?$/i, 8], [/^sep(t(ember)?)?$/i, 9], [/^oct(ober)?$/i, 10], [/^nov(ember)?$/i, 11], [/^dec(ember)?$/i, 12],
];
const monthOf = (w: string) => MONTHS.find(([re]) => re.test(w))?.[1] ?? 0;
const WEEKDAY_ONLY = /^(วัน)?(อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัส(บดี)?|ศุกร์|เสาร์|อา\.|จ\.|อ\.|พ\.|พฤ\.|ศ\.|ส\.)$/;

/** 2 or 4 digits, พ.ศ. or ค.ศ. → ค.ศ. */
function toCE(y: number): number {
  if (y < 100) y += y >= 40 ? 2500 : 2000; // "70" = 2570 · "27" = 2027
  return y > 2400 ? y - 543 : y;
}
function iso(y: number, m: number, d: number): string | null {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2200)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // 31 เม.ย.
  return dt.toISOString().slice(0, 10);
}

function parseDateCell(v: unknown, fallbackYear: number): string | null {
  if (typeof v === 'number') {
    if (v < 20000 || v > 300000) return null; // a serial day number, not ลำดับ 1, 2, 3…
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000);
    // A date typed with a พ.ศ. year into a ค.ศ. cell (e.g. 1/1/2570) → bring it back 543 years.
    if (dt.getUTCFullYear() > 2400) dt.setUTCFullYear(dt.getUTCFullYear() - 543);
    return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(toCE(+m[1]), +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) return iso(toCE(+m[3]), +m[2], +m[1]);
  // "วันศุกร์ที่ 1 มกราคม 2570" · "1 ม.ค. 70" · "1 January 2027"
  m = s.replace(/^วัน\S*ที่\s*/, '').match(/^(\d{1,2})\s*([^\d\s]+)\s*(\d{2,4})?$/);
  if (m) {
    const month = monthOf(m[2].replace(/,$/, ''));
    if (month) return iso(m[3] ? toCE(+m[3]) : fallbackYear, month, +m[1]);
  }
  return null;
}

export interface ImportRow { date: string; name: string }

/** Rows of cells → holidays (one per date, first name wins). */
export function rowsToHolidays(rows: unknown[][], fallbackYear: number): ImportRow[] {
  const out = new Map<string, string>();
  for (const row of rows) {
    let date: string | null = null;
    let dateAt = -1;
    row.forEach((c, i) => { if (!date) { const d = parseDateCell(c, fallbackYear); if (d) { date = d; dateAt = i; } } });
    if (!date) continue;
    // The name = the longest text cell that isn't the date, a weekday, or a number.
    const name = row
      .filter((c, i) => i !== dateAt && typeof c === 'string')
      .map((c) => (c as string).trim().replace(/\s+/g, ' '))
      .filter((c) => c && !WEEKDAY_ONLY.test(c) && !/^\d+$/.test(c) && !parseDateCell(c, fallbackYear))
      .sort((a, b) => b.length - a.length)[0];
    if (name && !out.has(date)) out.set(date, name.slice(0, 160));
  }
  return [...out].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
}

export async function readHolidayFile(file: File, fallbackYear: number): Promise<ImportRow[]> {
  const XLSX = await loadSheetJS();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', raw: true }) // raw: CSV text stays text (no US m/d guessing);
  const rows = wb.SheetNames.flatMap((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }));
  return rowsToHolidays(rows, fallbackYear);
}

/** A sample file people can fill in (CSV opens in Excel; BOM so Thai shows correctly). */
export function downloadHolidayTemplate(year: number): void {
  const be = year + 543;
  const csv = `﻿วันที่,ชื่อวันหยุด\n1/1/${be},วันขึ้นปีใหม่\n13/4/${be},วันสงกรานต์\n14/4/${be},วันสงกรานต์\n15/4/${be},วันสงกรานต์\n`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `วันหยุด-${be}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
