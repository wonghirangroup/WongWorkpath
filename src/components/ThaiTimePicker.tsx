import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Clock, X } from 'lucide-react';
import { useEscapeToClose } from '../lib/useEscapeToClose';

// Drop-in replacement for `<input type="time">` (ผู้ใช้ขอ 11 ธ.ค. 2569): the native control follows
// each computer's own locale, so some machines showed AM/PM and its little spinner was fiddly to
// click. This one is always Thai 24-hour ("09:30 น.") and picks by scrolling two short lists —
// ชั่วโมง and นาที (every 5 minutes) — built like ThaiDatePicker (portal + fixed position so a
// scrolling modal can't clip it, outside-click/Escape/scroll closes).

const pad2 = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_STEP = 5;
const BASE_MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);
/** Times most meetings/deadlines use — one tap instead of two. */
const QUICK = ['09:00', '10:00', '13:00', '14:00', '16:00', '18:00'];
const PANEL_H = 330;

function parse(v: string): { h: number; m: number } | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h < 24 && min >= 0 && min < 60 ? { h, m: min } : null;
}

/** "09:30" → "09:30 น." — the one way a time is shown in a form. */
export function formatThaiTime(v: string): string {
  const p = parse(v);
  return p ? `${pad2(p.h)}:${pad2(p.m)} น.` : '';
}

/** Adds minutes to "HH:MM", capped at 23:55 (an end time never wraps past midnight). */
export function addMinutesToTime(v: string, minutes: number): string {
  const p = parse(v);
  if (!p) return '';
  const total = Math.min(p.h * 60 + p.m + minutes, 23 * 60 + 55);
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

/** Minutes from "HH:MM" a to b (negative when b is earlier). */
export function minutesBetween(a: string, b: string): number {
  const x = parse(a); const y = parse(b);
  return x && y ? (y.h * 60 + y.m) - (x.h * 60 + x.m) : 0;
}

interface ThaiTimePickerProps {
  value: string; // "HH:MM", or '' for unset
  onChange: (value: string) => void;
  placeholder?: string;
  hasError?: boolean;
  /** Shows × and "ล้างค่า" — for optional fields (e.g. a task's due time). */
  clearable?: boolean;
  ariaLabel?: string;
}

export default function ThaiTimePicker({ value, onChange, placeholder = 'เลือกเวลา', hasError, clearable, ariaLabel }: ThaiTimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; up: boolean }>({ left: 0, up: false });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hourCol = useRef<HTMLDivElement>(null);
  const minCol = useRef<HTMLDivElement>(null);
  const parsed = parse(value);
  // An odd minute already saved (e.g. 10:07) still shows up as a choice.
  const minutes = parsed && !BASE_MINUTES.includes(parsed.m) ? [...BASE_MINUTES, parsed.m].sort((a, b) => a - b) : BASE_MINUTES;

  useEscapeToClose(isOpen, () => setIsOpen(false));

  useLayoutEffect(() => {
    if (!isOpen || !triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const up = below < PANEL_H && r.top > below;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 248));
    setPos(up ? { bottom: window.innerHeight - r.top + 4, left, up } : { top: r.bottom + 4, left, up });
  }, [isOpen]);

  // Bring the chosen hour/minute (or 08:00 when empty — the start of a working day) to the middle.
  useEffect(() => {
    if (!isOpen) return;
    const id = requestAnimationFrame(() => {
      const center = (col: HTMLDivElement | null, key: string) => {
        const el = col?.querySelector<HTMLElement>(`[data-v="${key}"]`);
        if (col && el) col.scrollTop = el.offsetTop - col.clientHeight / 2 + el.offsetHeight / 2;
      };
      center(hourCol.current, String(parsed?.h ?? 8));
      center(minCol.current, String(parsed?.m ?? 0));
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setIsOpen(false);
    };
    // Scrolling the page closes it (the panel is fixed-position), but scrolling its own lists must not.
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return;
      setIsOpen(false);
    };
    const onResize = () => setIsOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [isOpen]);

  const pickHour = (h: number) => onChange(`${pad2(h)}:${pad2(parsed?.m ?? 0)}`);
  // Minute is the second (and last) choice, so picking it finishes.
  const pickMinute = (m: number) => { onChange(`${pad2(parsed?.h ?? 9)}:${pad2(m)}`); setIsOpen(false); };

  const cell = (on: boolean) =>
    `w-full h-9 shrink-0 rounded-lg text-sm tabular-nums transition-colors cursor-pointer ${
      on ? 'bg-[#0066FF] text-white font-semibold' : 'text-[#272220] hover:bg-[#F7FAFF]'
    }`;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((o) => !o)}
        className={`w-full p-2.5 text-sm border rounded-lg focus:outline-none focus:border-[#0066FF] bg-white text-left flex items-center justify-between gap-2 cursor-pointer ${
          hasError ? 'border-red-400' : 'border-[#E5E5E5]'
        }`}
      >
        <span className={`tabular-nums ${value ? 'text-[#272220]' : 'text-[#767676]'}`}>{value ? formatThaiTime(value) : placeholder}</span>
        <span className="flex items-center gap-1 shrink-0">
          {clearable && value && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => { e.stopPropagation(); onChange(''); }}
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
              aria-label="ล้างเวลา"
            >
              <X size={13} />
            </span>
          )}
          <Clock size={14} className="text-[#6F6F6F]" />
        </span>
      </button>

      {createPortal(
        <AnimatePresence>
          {isOpen && (
            <motion.div
              ref={panelRef}
              role="dialog"
              aria-label="เลือกเวลา"
              initial={{ opacity: 0, y: pos.up ? 6 : -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: pos.up ? 6 : -6 }}
              transition={{ duration: 0.15 }}
              style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, left: pos.left }}
              className="z-60 w-60 bg-white border border-slate-200 rounded-2xl shadow-xl p-2.5"
            >
              <div className="flex flex-wrap gap-1 mb-2">
                {QUICK.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => { onChange(q); setIsOpen(false); }}
                    className={`h-7 px-2 rounded-md text-[12px] tabular-nums border cursor-pointer transition-colors ${
                      value === q ? 'bg-brand-soft border-brand text-brand-ink font-semibold' : 'border-line text-ink-2 hover:text-ink'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-center">
                <span className="text-[11px] font-semibold text-[#6F6F6F]">ชั่วโมง</span>
                <span className="text-[11px] font-semibold text-[#6F6F6F]">นาที</span>
                <div ref={hourCol} className="relative h-48 overflow-y-auto overscroll-contain flex flex-col gap-0.5 pr-0.5">
                  {HOURS.map((h) => (
                    <button key={h} type="button" data-v={h} onClick={() => pickHour(h)} className={cell(parsed?.h === h)}>
                      {pad2(h)}
                    </button>
                  ))}
                </div>
                <div ref={minCol} className="relative h-48 overflow-y-auto overscroll-contain flex flex-col gap-0.5 pr-0.5">
                  {minutes.map((m) => (
                    <button key={m} type="button" data-v={m} onClick={() => pickMinute(m)} className={cell(parsed?.m === m && !!parsed)}>
                      {pad2(m)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-between items-center mt-2 pt-2 border-t border-slate-100">
                {clearable ? (
                  <button
                    type="button"
                    onClick={() => { onChange(''); setIsOpen(false); }}
                    className="text-xs font-semibold text-[#6F6F6F] hover:text-[#272220] cursor-pointer"
                  >
                    ล้างค่า
                  </button>
                ) : <span />}
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="text-xs font-semibold text-[#0066FF] hover:underline cursor-pointer"
                >
                  ตกลง
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
