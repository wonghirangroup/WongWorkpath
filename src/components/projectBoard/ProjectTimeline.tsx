import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, Calendar as CalendarIcon, ChevronLeft, ChevronRight, CircleDashed, CheckCircle2, Loader2 } from 'lucide-react';
import { Employee } from '../../types';
import { ProjectTaskItem } from './types';
import { TASK_STATUS_LABEL, resolveTaskDisplayStatus } from './statusMeta';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';

// โครงการ → แท็บ "Gantt": the project's tasks on a timeline, same look as the calendar's
// "ภาพรวมทั้งบริษัท" — one orange vertical line marks today, bars show progress, hovering a bar
// shows a preview card. วัน = one month by day, สัปดาห์ = 12 weeks, เดือน = a whole year.
// A task without its own start date (or starting and ending the same day) is a ไมล์สโตน (◆).

type Zoom = 'day' | 'week' | 'month';
const MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const LEFT = 340; // task + progress columns, px
const card = 'bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.08)]';

const pad = (n: number) => String(n).padStart(2, '0');
const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromISO = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayDiff = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86400000);
const fmt = (d: Date) => `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear() + 543}`;

// Display colour per status (bar fill / dot / progress pill).
const STATUS_TONE = {
  done: { color: '#16A34A', label: 'เสร็จแล้ว' },
  active: { color: '#2563EB', label: 'กำลังทำ' },
  blocked: { color: '#DC2626', label: 'ติดปัญหา' },
  todo: { color: '#94A3B8', label: 'ยังไม่เริ่ม' },
};
const toneOf = (t: ProjectTaskItem) => {
  const s = resolveTaskDisplayStatus(t.status, t.startDateISO);
  return s === 'done' ? STATUS_TONE.done : s === 'blocked' ? STATUS_TONE.blocked : s === 'todo' ? STATUS_TONE.todo : STATUS_TONE.active;
};

interface Column { start: Date; days: number; top: string; bottom: string; isToday?: boolean }

function ProgressPill({ task }: { task: ProjectTaskItem }) {
  const tone = toneOf(task);
  const p = Math.max(0, Math.min(100, Math.round(task.progress)));
  const Icon = p >= 100 ? CheckCircle2 : p > 0 ? Loader2 : CircleDashed;
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold tabular-nums" style={{ backgroundColor: `${tone.color}14`, color: p > 0 ? tone.color : '#5B6B82' }}>
      <Icon size={14} /> {p}%
    </span>
  );
}

interface ProjectTimelineProps {
  tasks: ProjectTaskItem[];
  employees: Employee[];
  onOpenTask: (task: ProjectTaskItem) => void;
}

export default function ProjectTimeline({ tasks, employees, onOpenTask }: ProjectTimelineProps) {
  const [zoom, setZoom] = useState<Zoom>('day');
  const [anchor, setAnchor] = useState(() => new Date());
  const today = new Date();
  const todayISO = toISO(today);
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  // Visible range + header columns for the current zoom.
  const { start, totalDays, columns, title } = useMemo(() => {
    if (zoom === 'day') {
      const s = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const n = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
      const cols: Column[] = Array.from({ length: n }, (_, i) => {
        const d = addDays(s, i);
        return { start: d, days: 1, top: WEEKDAYS[d.getDay()], bottom: String(d.getDate()), isToday: toISO(d) === todayISO };
      });
      return { start: s, totalDays: n, columns: cols, title: `${MONTHS_TH[s.getMonth()]} ${s.getFullYear() + 543}` };
    }
    if (zoom === 'week') {
      const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const s = addDays(first, -((first.getDay() + 6) % 7)); // Monday on/before the 1st
      const cols: Column[] = Array.from({ length: 12 }, (_, i) => {
        const d = addDays(s, i * 7);
        const has = dayDiff(d, fromISO(todayISO)) >= 0 && dayDiff(d, fromISO(todayISO)) < 7;
        return { start: d, days: 7, top: `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`, bottom: `สัปดาห์ ${i + 1}`, isToday: has };
      });
      const e = addDays(s, 83);
      return { start: s, totalDays: 84, columns: cols, title: `${fmt(s)} – ${fmt(e)}` };
    }
    const s = new Date(anchor.getFullYear(), 0, 1);
    const cols: Column[] = Array.from({ length: 12 }, (_, m) => {
      const d = new Date(anchor.getFullYear(), m, 1);
      const days = new Date(anchor.getFullYear(), m + 1, 0).getDate();
      return { start: d, days, top: MONTHS_SHORT[m], bottom: '', isToday: today.getFullYear() === d.getFullYear() && today.getMonth() === m };
    });
    return { start: s, totalDays: cols.reduce((a, c) => a + c.days, 0), columns: cols, title: `ปี ${anchor.getFullYear() + 543}` };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, anchor, todayISO]);

  const step = (dir: -1 | 1) => setAnchor((a) => (
    zoom === 'day' ? new Date(a.getFullYear(), a.getMonth() + dir, 1)
      : zoom === 'week' ? new Date(a.getFullYear(), a.getMonth() + dir * 3, 1)
      : new Date(a.getFullYear() + dir, a.getMonth(), 1)
  ));

  const rows = useMemo(() => [...tasks].sort((a, b) => (a.startDateISO || a.dueDateISO || '9999').localeCompare(b.startDateISO || b.dueDateISO || '9999')), [tasks]);
  const frac = (d: Date) => dayDiff(start, d) / totalDays;
  // Date-only "today" — using the live clock would round a few hours past noon into the next day.
  const todayFrac = (dayDiff(start, fromISO(todayISO)) + 0.5) / totalDays;
  const showToday = todayFrac >= 0 && todayFrac <= 1;

  // Hover preview, same style as the calendar's.
  const [tip, setTip] = useState<{ top: number; left: number; task: ProjectTaskItem } | null>(null);
  const timer = useRef<number | null>(null);
  const showTip = (el: HTMLElement, task: ProjectTaskItem) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      const left = Math.min(Math.max(8, r.left), window.innerWidth - 280);
      const top = r.bottom + 136 > window.innerHeight ? r.top - 130 : r.bottom + 6;
      setTip({ top, left, task });
    }, 250);
  };
  const hideTip = () => { if (timer.current) window.clearTimeout(timer.current); setTip(null); };
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  // Next deadline that hasn't been met yet.
  const nextDue = useMemo(() => rows
    .filter((t) => t.status !== 'done' && t.dueDateISO && t.dueDateISO >= todayISO)
    .sort((a, b) => a.dueDateISO!.localeCompare(b.dueDateISO!))[0], [rows, todayISO]);
  const daysLeft = nextDue ? dayDiff(fromISO(todayISO), fromISO(nextDue.dueDateISO!)) : 0;

  const gridBg = useMemo(() => {
    // Vertical column lines at each column boundary.
    const stops: string[] = [];
    let acc = 0;
    columns.forEach((c) => { acc += c.days; const p = (acc / totalDays) * 100; stops.push(`transparent calc(${p}% - 1px), #EEF0F3 calc(${p}% - 1px), #EEF0F3 ${p}%, transparent ${p}%`); });
    return { backgroundImage: `linear-gradient(to right, ${stops.join(', ')})` };
  }, [columns, totalDays]);

  return (
    <div className="space-y-4">
      <section className={`${card} p-5`}>
        <h3 className="flex items-center gap-2 text-lg font-bold text-[#272220] mb-3"><BarChart3 size={22} className="text-[#0066FF]" /> แผนงาน (Gantt)</h3>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="flex items-center h-10 px-1 rounded-xl border border-slate-200">
            <button type="button" onClick={() => step(-1)} aria-label="ก่อนหน้า" className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-100 cursor-pointer"><ChevronLeft size={17} /></button>
            <button type="button" onClick={() => setAnchor(new Date())} title="กลับไปวันนี้" className="h-8 px-2 inline-flex items-center gap-2 text-sm font-bold text-[#272220] hover:text-[#0041B8] cursor-pointer whitespace-nowrap">
              <CalendarIcon size={16} className="text-[#515151]" /> {title}
            </button>
            <button type="button" onClick={() => step(1)} aria-label="ถัดไป" className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-100 cursor-pointer"><ChevronRight size={17} /></button>
          </div>
          <div role="tablist" aria-label="ช่วงเวลา" className="flex items-center gap-0.5 p-1 rounded-xl border border-slate-200">
            {([['day', 'วัน'], ['week', 'สัปดาห์'], ['month', 'เดือน']] as const).map(([v, l]) => (
              <button key={v} type="button" role="tab" aria-selected={zoom === v} onClick={() => setZoom(v)} className={`px-4 h-8 rounded-lg text-sm font-semibold cursor-pointer transition-colors ${zoom === v ? 'bg-[#0066FF] text-white' : 'text-[#272220] hover:bg-slate-50'}`}>{l}</button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200" onScroll={hideTip}>
          <div className="relative" style={{ minWidth: LEFT + columns.length * (zoom === 'day' ? 22 : 56) }}>
            {showToday && (
              <span aria-hidden className="absolute bottom-0 w-0.5 -translate-x-1/2 bg-[#0066FF] z-[5] pointer-events-none" style={{ top: 44, left: `calc(${LEFT}px + (100% - ${LEFT}px) * ${todayFrac})` }} />
            )}
            {/* Header */}
            <div className="flex bg-white border-b border-slate-200">
              <div className="sticky left-0 z-10 bg-white flex shrink-0" style={{ width: LEFT }}>
                <div className="flex-1 px-4 flex items-center text-sm font-bold text-[#272220]">งาน ({rows.length})</div>
                <div className="w-28 px-2 flex items-center justify-center text-sm font-bold text-[#272220] border-r border-slate-200">ความคืบหน้า</div>
              </div>
              <div className="flex-1 flex">
                {columns.map((c, i) => (
                  <div key={i} className="flex flex-col items-center justify-center py-2 leading-tight" style={{ width: `${(c.days / totalDays) * 100}%` }}>
                    <span className={`text-[11px] ${c.isToday ? 'text-[#0041B8] font-semibold' : 'text-[#6F6F6F]'}`}>{c.top}</span>
                    {c.bottom && (
                      <span className={`text-[13px] font-semibold tabular-nums ${c.isToday && zoom === 'day' ? 'mt-0.5 w-6 h-6 rounded-full bg-[#0066FF] text-white flex items-center justify-center' : c.isToday ? 'text-[#0041B8]' : 'text-[#272220]'}`}>{c.bottom}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {rows.length === 0 && <p className="py-12 text-center text-sm text-[#6F6F6F]">ยังไม่มีงานที่ตรงกับตัวกรอง</p>}

            {rows.map((t) => {
              const tone = toneOf(t);
              const assignee = byId.get(t.assigneeEmployeeIds[0] ?? '');
              const sISO = t.startDateISO || t.dueDateISO;
              const eISO = t.dueDateISO || t.startDateISO;
              const milestone = !!t.dueDateISO && (!t.startDateISO || t.startDateISO === t.dueDateISO);
              const s = sISO ? fromISO(sISO) : null;
              const e = eISO ? fromISO(eISO) : null;
              const a = s ? Math.max(0, frac(s)) : 0;
              const b = e ? Math.min(1, frac(addDays(e, 1))) : 0;
              const visible = s && e && b > 0 && a < 1;
              const p = Math.max(0, Math.min(100, Math.round(t.progress)));
              return (
                <div key={t.id} className="flex border-b border-slate-100 last:border-b-0 bg-white">
                  <button
                    type="button"
                    onClick={() => onOpenTask(t)} data-task-id={t.id}
                    className="sticky left-0 z-10 bg-white flex shrink-0 text-left cursor-pointer hover:bg-[#FAFAFA]"
                    style={{ width: LEFT }}
                  >
                    <span className="flex-1 min-w-0 flex items-center gap-3 px-4 py-2.5">
                      <span className="w-1 self-stretch rounded-full shrink-0" style={{ backgroundColor: tone.color }} />
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-[#272220] truncate">{t.title}</span>
                        <span className="flex items-center gap-1.5 text-xs text-[#515151] min-w-0">
                          {assignee ? <><EmployeeAvatar name={assignee.name} sizePx={18} /><span className="truncate">{displayName(assignee)}{t.assigneeEmployeeIds.length > 1 ? ` +${t.assigneeEmployeeIds.length - 1}` : ''}</span></> : 'ยังไม่มีผู้รับผิดชอบ'}
                        </span>
                      </span>
                    </span>
                    <span className="w-28 flex items-center justify-center border-r border-slate-100"><ProgressPill task={t} /></span>
                  </button>
                  <div className="relative flex-1 h-14" style={gridBg}>
                    {!s && <span className="absolute inset-0 flex items-center px-3 text-xs text-[#6F6F6F]">ยังไม่กำหนดวันที่</span>}
                    {visible && (milestone ? (
                      <button
                        type="button"
                        onClick={() => { hideTip(); onOpenTask(t); }}
                        onMouseEnter={(ev) => showTip(ev.currentTarget, t)}
                        onMouseLeave={hideTip}
                        aria-label={`ไมล์สโตน: ${t.title}`}
                        className="absolute top-1/2 w-4 h-4 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-[#F97316] ring-2 ring-white shadow cursor-pointer"
                        style={{ left: `${((a + b) / 2) * 100}%` }}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => { hideTip(); onOpenTask(t); }}
                        onMouseEnter={(ev) => showTip(ev.currentTarget, t)}
                        onMouseLeave={hideTip}
                        aria-label={`${t.title} · ${p}%`}
                        className="absolute top-1/2 -translate-y-1/2 h-7 rounded-lg overflow-hidden cursor-pointer hover:brightness-95 transition-[filter]"
                        style={{ left: `calc(${a * 100}% + 2px)`, width: `calc(${(b - a) * 100}% - 4px)`, backgroundColor: p > 0 ? `${tone.color}33` : '#E2E8F0' }}
                      >
                        <span className="absolute inset-y-0 left-0 rounded-lg" style={{ width: `${p}%`, backgroundColor: tone.color }} />
                        {p > 0 && <span className="relative z-1 h-full flex items-center justify-center text-xs font-bold text-white mix-blend-normal" style={{ width: `${Math.max(p, 30)}%` }}>{p}%</span>}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className={`${card} px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[#272220]`}>
          <span className="font-bold">สถานะงาน</span>
          {[STATUS_TONE.done, STATUS_TONE.active, STATUS_TONE.todo, STATUS_TONE.blocked].map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-full" style={{ backgroundColor: s.color }} />{s.label}</span>
          ))}
          <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rotate-45 rounded-[2px] bg-[#F97316]" />ไมล์สโตน</span>
        </section>
        {nextDue ? (
          <button type="button" onClick={() => onOpenTask(nextDue)} className="rounded-2xl border border-[#D6E6FF] bg-[#F1F6FF] px-5 py-4 flex items-center gap-4 text-left cursor-pointer hover:bg-[#E8F1FF] transition-colors">
            <span className="flex items-center gap-2 text-sm font-bold text-[#0041B8] shrink-0"><CalendarIcon size={20} /> กำหนดส่งใกล้ถึง</span>
            <span className="w-px self-stretch bg-[#CFE0FF]" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block font-bold text-[#272220] truncate">{nextDue.title}</span>
              <span className="text-sm text-[#515151]">ครบกำหนด {nextDue.dueDate ?? fmt(fromISO(nextDue.dueDateISO!))} <span className="ml-1 px-2 py-0.5 rounded-full bg-white text-[#0041B8] text-xs font-bold">{daysLeft === 0 ? 'วันนี้' : `อีก ${daysLeft} วัน`}</span></span>
            </span>
            <ChevronRight size={18} className="text-[#0041B8] shrink-0" />
          </button>
        ) : (
          <section className={`${card} px-5 py-4 flex items-center text-sm text-[#6F6F6F]`}>ไม่มีงานที่ใกล้ครบกำหนด</section>
        )}
      </div>

      {tip && createPortal(
        <div role="tooltip" style={{ top: tip.top, left: tip.left }} className="fixed z-60 w-68 bg-white border border-slate-200 rounded-2xl shadow-xl p-3.5 pointer-events-none">
          {(() => {
            const t = tip.task;
            const tone = toneOf(t);
            const people = t.assigneeEmployeeIds.map((id) => byId.get(id)).filter((x): x is Employee => !!x);
            const range = t.startDateISO && t.dueDateISO && t.startDateISO !== t.dueDateISO
              ? `${fmt(fromISO(t.startDateISO))} – ${fmt(fromISO(t.dueDateISO))}`
              : t.dueDateISO ? `ครบกำหนด ${fmt(fromISO(t.dueDateISO))}` : '';
            return (
              <div className="flex items-start gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full mt-1.5 shrink-0" style={{ backgroundColor: tone.color }} />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#272220] wrap-break-word">{t.title}</p>
                  <p className="text-xs text-[#515151] mt-0.5">งาน · <span className="font-semibold" style={{ color: tone.color }}>{TASK_STATUS_LABEL[resolveTaskDisplayStatus(t.status, t.startDateISO)]}</span> · {Math.round(t.progress)}%</p>
                  {range && <p className="text-xs text-[#6F6F6F]">{range}</p>}
                  {people.length > 0 && <p className="text-xs text-[#6F6F6F] truncate">ผู้รับผิดชอบ: {people.map(displayName).join(', ')}</p>}
                  <p className="text-[11px] text-[#0041B8] font-semibold mt-1">กดเพื่อดูรายละเอียด</p>
                </div>
              </div>
            );
          })()}
        </div>,
        document.body
      )}
    </div>
  );
}
