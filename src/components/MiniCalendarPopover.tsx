import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// Small date picker that drops down under a "พฤศจิกายน 2569 📅" button — used by the calendar
// toolbar and the company timeline header. Click a day to jump there; click the month name to
// switch to a 12-month grid for jumping further; "วันนี้" goes back to today.
const MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTHS_TH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const WEEKDAYS = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'];
const pad = (n: number) => String(n).padStart(2, '0');
const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

interface MiniCalendarPopoverProps {
  value: Date; // the date currently shown — its day is highlighted
  onPick: (d: Date) => void;
  onClose: () => void;
  align?: 'left' | 'center';
  // Optional coloured dots under days that have something on them.
  dotsFor?: (iso: string) => string[];
  // When the trigger sits inside a scrolling/clipping box, pass it here: the popover is then
  // portalled to <body> and fixed just under it so nothing can clip it.
  triggerEl?: HTMLElement | null;
}

export default function MiniCalendarPopover({ value, onPick, onClose, align = 'left', dotsFor, triggerEl }: MiniCalendarPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [month, setMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  const [mode, setMode] = useState<'days' | 'months'>('days');
  const todayISO = toISO(new Date());
  const valueISO = toISO(value);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      // The trigger button toggles the popover itself, so clicks on it don't count as "outside".
      const t = e.target as Node;
      if (!ref.current || ref.current.contains(t)) return;
      if (triggerEl ? triggerEl.contains(t) : ref.current.parentElement?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose, triggerEl]);
  const rect = triggerEl?.getBoundingClientRect();

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7; // Monday-first
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ];
  const pick = (d: Date) => { onPick(d); onClose(); };
  const navBtn = 'w-8 h-8 rounded-lg flex items-center justify-center text-[#272220] hover:bg-slate-100 cursor-pointer';

  const panel = (
    <div
      ref={ref}
      role="dialog"
      aria-label="เลือกวันที่"
      style={rect ? { top: rect.bottom + 8, left: Math.max(8, Math.min(window.innerWidth - 296, rect.left + rect.width / 2 - 144)) } : undefined}
      className={`${rect ? 'fixed z-60' : `absolute top-full mt-2 z-40 ${align === 'center' ? 'left-1/2 -translate-x-1/2' : 'left-0'}`} w-72 bg-white border border-slate-200 rounded-2xl shadow-xl p-3`}
    >
      <div className="flex items-center justify-between mb-2">
        <button
          type="button"
          onClick={() => setMonth((m) => (mode === 'days' ? new Date(m.getFullYear(), m.getMonth() - 1, 1) : new Date(m.getFullYear() - 1, m.getMonth(), 1)))}
          aria-label={mode === 'days' ? 'เดือนก่อนหน้า' : 'ปีก่อนหน้า'}
          className={navBtn}
        >
          <ChevronLeft size={17} />
        </button>
        <button
          type="button"
          onClick={() => setMode((v) => (v === 'days' ? 'months' : 'days'))}
          title={mode === 'days' ? 'เลือกเดือน' : 'กลับไปเลือกวัน'}
          className="h-8 px-2.5 rounded-lg text-[15px] font-bold text-[#272220] hover:bg-slate-100 cursor-pointer tabular-nums"
        >
          {mode === 'days' ? `${MONTHS_TH[month.getMonth()]} ${month.getFullYear() + 543}` : `ปี ${month.getFullYear() + 543}`}
        </button>
        <button
          type="button"
          onClick={() => setMonth((m) => (mode === 'days' ? new Date(m.getFullYear(), m.getMonth() + 1, 1) : new Date(m.getFullYear() + 1, m.getMonth(), 1)))}
          aria-label={mode === 'days' ? 'เดือนถัดไป' : 'ปีถัดไป'}
          className={navBtn}
        >
          <ChevronRight size={17} />
        </button>
      </div>

      {mode === 'days' ? (
        <>
          <div className="grid grid-cols-7 text-center text-xs font-semibold text-[#515151] mb-1">
            {WEEKDAYS.map((d) => <span key={d} className="py-1">{d}</span>)}
          </div>
          <div className="grid grid-cols-7 text-center">
            {cells.map((d, i) => {
              if (!d) return <span key={`e${i}`} aria-hidden className="h-9" />;
              const iso = toISO(d);
              const isToday = iso === todayISO;
              const isValue = iso === valueISO && !isToday;
              const dots = dotsFor ? Array.from(new Set(dotsFor(iso))).slice(0, 3) : [];
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => pick(d)}
                  aria-label={`${d.getDate()} ${MONTHS_TH_SHORT[d.getMonth()]} ${d.getFullYear() + 543}`}
                  className="relative h-9 flex items-start justify-center cursor-pointer group"
                >
                  <span className={`w-8 h-8 flex items-center justify-center rounded-full text-sm tabular-nums transition-colors ${
                    isToday ? 'bg-[#0066FF] text-white font-bold'
                      : isValue ? 'bg-[#E8F1FF] text-[#0041B8] font-bold ring-1 ring-[#0066FF]/40'
                      : 'text-[#272220] font-semibold group-hover:bg-slate-100'
                  }`}>
                    {d.getDate()}
                  </span>
                  {dots.length > 0 && !isToday && (
                    <span className="absolute bottom-0 flex gap-0.5">
                      {dots.map((c) => <span key={c} className="w-1 h-1 rounded-full" style={{ backgroundColor: c }} />)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-3 gap-1.5 py-1">
          {MONTHS_TH_SHORT.map((label, m) => {
            const isCurrent = m === value.getMonth() && month.getFullYear() === value.getFullYear();
            return (
              <button
                key={label}
                type="button"
                onClick={() => { setMonth(new Date(month.getFullYear(), m, 1)); setMode('days'); }}
                className={`h-10 rounded-xl text-sm font-semibold cursor-pointer transition-colors ${
                  isCurrent ? 'bg-[#E8F1FF] text-[#0041B8]' : 'text-[#272220] hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex justify-between items-center mt-2 pt-2 border-t border-slate-100">
        <span className="text-xs text-[#6F6F6F]">{mode === 'days' ? 'กดที่วันที่เพื่อไปวันนั้น' : 'เลือกเดือน'}</span>
        <button
          type="button"
          onClick={() => pick(new Date())}
          className="h-8 px-3 rounded-lg text-sm font-bold text-[#0041B8] hover:bg-[#E8F1FF] cursor-pointer"
        >
          วันนี้
        </button>
      </div>
    </div>
  );
  return rect ? createPortal(panel, document.body) : panel;
}
