import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { Meeting } from '../../types';
import { ProjectRow, ProjectTaskItem } from '../projectBoard/types';
import { daysUntil, isDueSoon, isOverdue, needsRevision, todayISO } from '../../lib/myWork';
import { BTN_ROW, CARD, CARD_H, CARD_TITLE, LINK, TONE } from '../ui/wp';
import { AckChip } from '../projectBoard/TaskAck';

/* Pieces shared by หน้าของฉัน for every role (SYNCZAG mockup 2569-11-26). */

const THAI_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const WD_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MON_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const fullThaiDate = (d = new Date()) => `วัน${THAI_DAYS[d.getDay()]}ที่ ${d.getDate()} ${THAI_MONTHS[d.getMonth()]} ${d.getFullYear() + 543}`;
export const greeting = (d = new Date()) => { const h = d.getHours(); return h < 12 ? 'สวัสดีตอนเช้า' : h < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น'; };
export const shortDate = (iso: string) => { const d = new Date(`${iso}T00:00:00`); return `${d.getDate()} ${MON_SHORT[d.getMonth()]}`; };
export const dueText = (iso?: string | null) => {
  if (!iso) return 'ไม่มีกำหนดส่ง';
  const n = daysUntil(iso);
  if (n == null) return shortDate(iso);
  return n < 0 ? `เลย ${-n} วัน` : n === 0 ? 'ครบกำหนดวันนี้' : n === 1 ? 'พรุ่งนี้' : `อีก ${n} วัน`;
};
/** Urgency of a task for the left stripe / tinted rows. */
export const toneOf = (t: ProjectTaskItem): 'revise' | 'late' | '' => (needsRevision(t) ? 'revise' : isOverdue(t) || isDueSoon(t) ? 'late' : '');
export const isImportant = (t: ProjectTaskItem) => t.isImportant === true;

/* ── Greeting banner: deep Liquid Glass, drifting light, a little laptop that ticks its own checklist ── */
export function HeroBanner({ name, line, button }: { name: string; line: ReactNode; button?: { label: string; onClick: () => void } }) {
  return (
    <section
      className="sz-hero"
      onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.style.setProperty('--hx', `${e.clientX - r.left}px`); e.currentTarget.style.setProperty('--hy', `${e.clientY - r.top}px`); }}
    >
      <span className="sz-hero-fx" aria-hidden><i /><i /><i /><b /><u /></span>
      <div className="sz-hero-txt">
        <span className="block text-[12.5px] text-white/70">{fullThaiDate()}</span>
        <h1 className="text-[26px] max-sm:text-[22px] font-bold leading-tight text-white mt-0.5 mb-1.5">{greeting()} คุณ{name}</h1>
        <p className="text-[14px] text-white/80 [&_b]:text-white [&_b]:font-bold">{line}</p>
        {button && <button type="button" className="sz-hero-btn" onClick={button.onClick}>{button.label}<ArrowRight size={15} /></button>}
      </div>
      <div className="sz-hero-art" aria-hidden>
        <svg viewBox="0 0 300 170" width="300" height="170">
          <circle className="ha-orb" cx="205" cy="88" r="78" fill="#fff" opacity=".10" />
          <circle cx="268" cy="30" r="20" fill="#fff" opacity=".08" />
          <g className="ha-leaf">
            <path d="M58 168c-7-44 10-78 44-96-4 38-18 70-44 96z" fill="#BFE0FF" opacity=".45" />
            <path d="M70 168c9-34 33-56 64-62-13 29-36 51-64 62z" fill="#DDEEFF" opacity=".4" />
          </g>
          <g className="ha-lap">
            <rect x="120" y="40" width="136" height="90" rx="9" fill="#fff" />
            <rect x="128" y="48" width="120" height="74" rx="5" fill="#EEF6FF" />
            <rect x="137" y="58" width="11" height="11" rx="3" fill="#00B3B3" />
            <path className="ha-tick ha-t1" d="M139.5 63.5l2.4 2.4 4-4.4" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <rect className="ha-bar ha-b1" x="154" y="60.5" width="72" height="6" rx="3" fill="#B5D4FF" />
            <rect x="137" y="78" width="11" height="11" rx="3" fill="#00B3B3" />
            <path className="ha-tick ha-t2" d="M139.5 83.5l2.4 2.4 4-4.4" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <rect className="ha-bar ha-b2" x="154" y="80.5" width="58" height="6" rx="3" fill="#B5D4FF" />
            <rect x="137.5" y="98.5" width="10" height="10" rx="3" fill="#fff" stroke="#7FB2FF" strokeWidth="1.4" />
            <rect className="ha-fill3" x="137" y="98" width="11" height="11" rx="3" fill="#00B3B3" />
            <path className="ha-tick ha-t3" d="M139.5 103.5l2.4 2.4 4-4.4" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <rect className="ha-bar ha-b3" x="154" y="100.5" width="66" height="6" rx="3" fill="#D3E6FF" />
            <path d="M104 130h168l-11 13H115z" fill="#D6E8FF" />
          </g>
          <rect x="264" y="110" width="20" height="24" rx="5" fill="#fff" />
          <path d="M284 116h4a5.5 5.5 0 0 1 0 11h-4" stroke="#fff" strokeWidth="3" fill="none" />
          <path className="ha-steam" d="M271 102c0-4 4-4 4-8" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path className="ha-steam ha-steam2" d="M277 102c0-4 4-4 4-8" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path className="ha-spark" d="M96 40l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#fff" opacity=".85" />
          <path className="ha-spark ha-spark2" d="M284 66l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff" opacity=".7" />
        </svg>
      </div>
    </section>
  );
}

/* ── One task row (list) and the highlighted "start here" row ── */
export function TaskRow({ t, project, action, onOpen, sub }: { t: ProjectTaskItem; project?: ProjectRow; action: string; onOpen: () => void; sub?: ReactNode }) {
  const tone = toneOf(t);
  const late = isOverdue(t) || (t.dueDateISO ? daysUntil(t.dueDateISO) === 0 : false);
  return (
    <li className="relative flex items-center gap-3 pl-9 pr-[18px] py-3 border-b border-line last:border-b-0 hover:bg-soft/70 transition-colors" data-task-id={t.id}>
      <span aria-hidden className="absolute left-[18px] top-3 bottom-3 w-1 rounded" style={{ backgroundColor: tone ? TONE[tone].dot : 'var(--color-line)' }} />
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left cursor-pointer" title={t.title}>
        <b className="block text-[14px] font-semibold text-ink truncate">{t.title}</b>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-ink-3">
          {isImportant(t) && <><span className="font-semibold text-[#B42318]">สำคัญ</span><span aria-hidden>·</span></>}
          <AckChip task={t} />
          {sub ?? <><span className="truncate max-w-56">{project?.title ?? (t.projectId ? 'โครงการ' : 'งานเดี่ยว')}</span><span aria-hidden>·</span><span className={late ? 'text-[#B42318]' : ''}>{dueText(t.dueDateISO)}</span></>}
        </span>
      </button>
      <button type="button" onClick={onOpen} className={BTN_ROW}>{action}</button>
    </li>
  );
}

export function StartRow({ t, project, action, onOpen }: { t: ProjectTaskItem; project?: ProjectRow; action: string; onOpen: () => void }) {
  const tone = toneOf(t);
  const d = t.dueDateISO ? daysUntil(t.dueDateISO) : null;
  const why = [
    needsRevision(t) ? 'ถูกส่งกลับให้แก้ไข' : '',
    d == null ? '' : d < 0 ? `เลยกำหนด ${-d} วัน` : d === 0 ? 'ครบกำหนดวันนี้' : d <= 2 ? `อีก ${d} วันถึงกำหนด` : '',
    isImportant(t) ? 'งานสำคัญ' : '',
  ].filter(Boolean);
  return (
    <div className={`sz-start ${tone}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--sb-k)] mb-0.5"><ArrowRight size={12} />เริ่มจากงานนี้ก่อน</div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <button type="button" onClick={onOpen} className="text-left text-[14px] font-semibold text-ink hover:underline cursor-pointer">{t.title}</button>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-2">
            {(why.length ? why : ['เรียงตามความเร่งด่วน']).map((w, i) => <span key={w}>{i > 0 && <span className="text-ink-3 mr-1.5">·</span>}{w}</span>)}
            <span className="text-ink-3"><span className="mr-1.5">·</span>{project?.title ?? ''}</span>
          </div>
        </div>
        <button type="button" onClick={onOpen} className={`${BTN_ROW} sz-start-btn`}>{action}</button>
      </div>
    </div>
  );
}

/* ── ตารางของฉัน: 7-day strip; pick a day to see its meetings and due work in the same card ── */
export function WeekCard({ tasks, meetings, onOpenTask, onOpenMeeting, onOpenCalendar }: {
  tasks: ProjectTaskItem[]; meetings: Meeting[]; onOpenTask: (t: ProjectTaskItem) => void; onOpenMeeting: (m: Meeting) => void; onOpenCalendar: () => void;
}) {
  const today = todayISO();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => { const d = new Date(`${today}T00:00:00`); d.setDate(d.getDate() + i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }), [today]);
  const [sel, setSel] = useState(today);
  const dm = meetings.filter((m) => m.date === sel).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const dt = tasks.filter((t) => t.dueDateISO === sel);
  return (
    <section className={CARD}>
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>ตารางของฉัน</h2>
        <button type="button" onClick={onOpenCalendar} className={LINK}>ปฏิทิน <ChevronRight size={15} /></button>
      </div>
      <div className="px-[18px] pb-4">
        <div className="grid grid-cols-7 gap-1.5">
          {days.map((d) => {
            const date = new Date(`${d}T00:00:00`);
            const hasT = tasks.some((t) => t.dueDateISO === d), hasM = meetings.some((m) => m.date === d);
            const on = d === sel;
            return (
              <button key={d} type="button" onClick={() => setSel(d)} aria-pressed={on} title={fullThaiDate(date)}
                className={`relative flex flex-col items-center gap-0.5 py-2 rounded-xl border cursor-pointer transition-colors ${on ? 'border-transparent' : 'border-line bg-white hover:border-line-2'}`}>
                {on && <motion.span layoutId="week-pick" className="absolute inset-0 rounded-xl border border-brand-ink bg-[#F3F7FF]" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
                <small className="relative text-[11px] text-ink-3">{WD_SHORT[date.getDay()]}</small>
                <b className={`relative text-[14px] font-semibold tabular-nums ${d === today ? 'text-brand-ink' : 'text-ink'}`}>{date.getDate()}</b>
                <span className="relative flex gap-[3px] h-1.5">{hasT && <i className="w-[5px] h-[5px] rounded-full bg-[#E0566F]" />}{hasM && <i className="w-[5px] h-[5px] rounded-full bg-[#3D74E0]" />}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-3.5 mb-1 text-[12px] font-semibold text-ink-2">{sel === today ? 'วันนี้' : fullThaiDate(new Date(`${sel}T00:00:00`))} · {dm.length + dt.length} รายการ</p>
        {dm.length + dt.length === 0 ? <p className="py-2 text-[13px] text-ink-3">ไม่มีนัดหรืองานส่งในวันนี้</p> : (
          <ul className="divide-y divide-dashed divide-line">
            {dm.map((m) => (
              <li key={m.id}><button type="button" onClick={() => onOpenMeeting(m)} className="w-full grid grid-cols-[96px_minmax(0,1fr)] gap-3 py-2.5 text-left cursor-pointer group">
                <span className="tabular-nums text-[12.5px] font-semibold text-ink">{m.startTime}–{m.endTime}</span>
                <span className="min-w-0"><b className="block text-[13.5px] font-semibold text-ink truncate group-hover:underline">{m.title}</b><small className="block text-[12px] text-ink-3 truncate">{m.location || 'ยังไม่ระบุสถานที่'}</small></span>
              </button></li>
            ))}
            {dt.map((t) => (
              <li key={t.id}><button type="button" onClick={() => onOpenTask(t)} data-task-id={t.id} className="w-full grid grid-cols-[96px_minmax(0,1fr)] gap-3 py-2.5 text-left cursor-pointer group">
                <span className="text-[12.5px] font-semibold text-[#B4364E]">ส่งงาน</span>
                <span className="min-w-0"><b className="block text-[13.5px] font-semibold text-ink truncate group-hover:underline">{t.title}</b></span>
              </button></li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
