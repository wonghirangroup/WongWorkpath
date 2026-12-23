import { memo } from 'react';

// มุมมองทั้งปี (ผู้ใช้ 23 ธ.ค. 2569, แบบ Google Calendar): 12 small months. A day with something on it gets
// coloured dots (same colours as the month view), a holiday is red, today is the blue circle. Click a day →
// it becomes the picked day (the right column shows its items) · click a month's name → that month's grid.
// Phones: compact like the iOS Calendar year view — 3 columns, no weekday row, small numbers, one dot.

const WD = ['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'];
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function YearView({ year, months, today, selDay, dots, holidayOn, onPickDay, onOpenMonth }: {
  year: number; months: string[]; today: string; selDay: string;
  dots: Map<string, string[]>; holidayOn: Map<string, string>;
  onPickDay: (iso: string) => void; onOpenMonth: (month: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 xl:grid-cols-4 gap-x-2.5 sm:gap-x-5 gap-y-3.5 sm:gap-y-4 px-2 sm:px-4 pb-4 pt-1">
      {months.map((name, m) => {
        const first = new Date(year, m, 1);
        const lead = (first.getDay() + 6) % 7;
        const len = new Date(year, m + 1, 0).getDate();
        const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => isoOf(new Date(year, m, i + 1)))];
        const key = `${year}-${pad(m + 1)}`;
        return (
          <div key={key} className="min-w-0">
            <button type="button" onClick={() => onOpenMonth(key)} className={`mb-1 max-sm:mb-0.5 px-0.5 sm:px-1 text-[14px] sm:text-[13px] font-semibold cursor-pointer hover:text-brand-ink ${today.startsWith(key) ? 'text-brand-ink' : 'text-ink'}`}>{name}</button>
            <div className="grid grid-cols-7 text-center">
              {WD.map((d) => <span key={d} className="max-sm:hidden text-[10.5px] text-ink-3 py-0.5">{d}</span>)}
              {cells.map((iso, i) => {
                if (!iso) return <span key={`b${i}`} />;
                const hol = holidayOn.get(iso);
                const ds = dots.get(iso) ?? [];
                const isToday = iso === today, isSel = iso === selDay;
                return (
                  <button key={iso} type="button" onClick={() => onPickDay(iso)}
                    aria-label={`${Number(iso.slice(8))} ${name} ${year + 543}${hol ? ` วันหยุด ${hol}` : ''}${ds.length ? ` ${ds.length} รายการ` : ''}`}
                    aria-pressed={isSel} title={hol}
                    className="group h-[19px] sm:h-8 flex flex-col items-center justify-start sm:pt-0.5 cursor-pointer">
                    <span className={`w-4 h-4 sm:w-6 sm:h-6 grid place-items-center rounded-full text-[9.5px] sm:text-[11.5px] tabular-nums transition-colors ${isToday ? 'bg-brand-ink text-white font-semibold' : isSel ? 'ring-1 ring-[#A9C4F5] bg-[#EEF4FF] text-ink font-semibold' : hol ? 'bg-[#FEE4E2] text-[#B42318] font-semibold' : 'text-ink-2 group-hover:bg-soft'}`}>{Number(iso.slice(8))}</span>
                    <span className="h-[3px] sm:h-[5px] flex gap-[2px] sm:-mt-px">{ds.slice(0, 3).map((c, j) => <i key={j} className={`w-[3px] h-[3px] sm:w-1 sm:h-1 rounded-full ${j > 0 ? 'max-sm:hidden' : ''}`} style={{ backgroundColor: c }} />)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default memo(YearView);
