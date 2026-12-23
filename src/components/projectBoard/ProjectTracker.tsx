import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { CalendarDays, Check, ChevronDown, ChevronRight, FileText, RotateCcw } from 'lucide-react';
import { Employee } from '../../types';
import { ProjectTaskItem } from './types';
import { daysUntil, isOverdue, needsRevision } from '../../lib/myWork';
import { useTaskKeys } from '../../lib/useTaskKeys';
import { useAppData } from '../../context/AppDataContext';
import { fetchTimingEvents, TimingEvent } from '../../lib/api';
import { useOffDaysFor } from '../../lib/holidays';
import { buildStints, clockStart, formatSpan, nowClock, Stint, WORK_DAY_MS } from '../../lib/workDuration';
import { isApprovalGated } from '../../lib/projectApproval';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import { TONE } from '../ui/wp';

// ติดตามสถานะ (mockup 2569-11-25): view only — nothing to drag. Each task is a row with a parcel-tracking line
// ยังไม่เริ่ม → กำลังทำ → รอตรวจ → เสร็จ (ต้องแก้ไข sits on กำลังทำ). "ตามคน" = what each person
// is on right now. Status only changes through the buttons inside the task popup.
// ระยะเวลาการทำงาน (mockup v101, ผู้ใช้โอเค 2569-12-03): under each step, how long the task sat there — passed steps just
// the number, the current one "(ยังไม่เริ่ม) / ทำงาน / แก้ / รอ + เวลา" + "ล่าช้า X วัน" when past due (req 2569-12-03: no more "ดอง"), เสร็จ "รวม X". Dots: passed = green ✓ · now = blue ·
// ต้องแก้ไข = light orange · ดอง/รอตรวจ over 5 working days = red (no amber level — it would read as ต้องแก้ไข).

const STEPS = ['ยังไม่เริ่ม', 'กำลังทำ', 'รอตรวจ', 'เสร็จ'] as const;
// A passed (green) step reads in the past tense (ผู้ใช้ 2569-12-08) — "ยังไม่เริ่ม" under a ✓ looked wrong.
const passedLabel = (t: ProjectTaskItem, i: number) =>
  i === 0 ? 'เริ่มงานแล้ว' : i === 1 ? 'ส่งงานแล้ว' : i === 2 ? (t.reviewerEmployeeIds?.length ? 'ตรวจผ่านแล้ว' : 'ไม่ต้องตรวจ') : STEPS[i];
const stepOf = (t: ProjectTaskItem) => (t.status === 'done' ? 3 : t.status === 'review' ? 2 : t.status === 'todo' ? 0 : 1);
const STUCK_MS = 5 * WORK_DAY_MS;

function Avatar({ e, size = 22 }: { e: Employee; size?: number }) {
  return e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />;
}

/** The text under step i — null when there is nothing to say (no history yet, or a step not reached). */
function stepTime(s: Stint | undefined, i: number, at: number, back: boolean): { text: string; now: boolean; stuck: boolean } | null {
  if (!s || i > at) return null;
  // Wording (ผู้ใช้ 2569-12-08): every line reads as a whole phrase — "ใช้เวลาทำ 2 วัน", "ทำมาแล้ว 3 ชม." — never a bare number.
  if (at === 3) {
    if (i === 3) return { text: `ใช้เวลารวม ${formatSpan(s.totalMs)}`, now: false, stuck: false };
  } else if (i === at) {
    const stuck = (i === 0 || i === 2) && s.phaseMs > STUCK_MS;
    const lead = i === 0 ? 'ผ่านมา' : i === 1 ? (back ? 'แก้มาแล้ว' : 'ทำมาแล้ว') : 'รอมาแล้ว';
    return { text: `${lead} ${formatSpan(s.phaseMs)}`, now: true, stuck };
  }
  const v = i === 0 ? s.waitMs : i === 1 ? s.workMs : s.reviewMs;
  if (v <= 0) return null;
  if (i === 0) return null; // nothing under เริ่มงานแล้ว (ผู้ใช้ 2569-12-08)
  return { text: `${i === 1 ? 'ใช้เวลาทำ' : 'ใช้เวลาตรวจ'} ${formatSpan(v)}`, now: false, stuck: false };
}

function Track({ t, s }: { t: ProjectTaskItem; s?: Stint }) {
  const at = stepOf(t);
  const back = needsRevision(t);
  return (
    <ol className="flex items-start w-full" aria-label={`สถานะ: ${back ? 'ต้องแก้ไข' : STEPS[at]}`}>
      {STEPS.map((label, i) => {
        const done = i < at || (i === 3 && at === 3);
        const now = i === at && at !== 3;
        // Past due while working (ผู้ใช้ 2569-12-08): the dot + label go red and the only line is "ล่าช้า X วัน".
        const late = now && i === 1 && isOverdue(t);
        const time = late ? null : stepTime(s, i, at, back);
        const tone = late ? TONE.late : now && back ? TONE.revise : now && time?.stuck ? TONE.late : null;
        const finished = i === 3 && at === 3;
        return (
          <li key={label} className="flex-1 relative flex flex-col items-center min-w-0">
            {i > 0 && <span aria-hidden className="absolute top-[7px] h-0.5 rounded-full" style={{ left: 'calc(-50% + 9px)', right: 'calc(50% + 9px)', backgroundColor: i <= at ? TONE.done.dot : 'var(--color-line)' }} />}
            <span className={`relative z-1 w-4 h-4 rounded-full flex items-center justify-center ${
              done ? 'text-white' : now ? (tone ? '' : 'bg-brand shadow-[0_0_0_3px_var(--color-brand-soft)]') : 'bg-white border-[1.5px] border-line-2'
            }`} style={done ? { backgroundColor: TONE.done.dot } : tone ? { backgroundColor: tone.dot, boxShadow: `0 0 0 3px ${tone.bg}` } : undefined}>
              {done && <Check size={10} strokeWidth={3.5} />}
              {now && back && <RotateCcw size={9} className="text-white" />}
            </span>
            <span className={`mt-1 text-[11px] leading-tight truncate max-w-full ${now || finished ? 'font-semibold' : ''} ${now && !tone ? 'text-ink' : !now && !finished ? 'text-ink-3' : ''}`}
              style={finished ? { color: TONE.done.fg } : tone ? { color: tone.fg } : undefined}>{now && back ? 'ต้องแก้ไข' : done && !finished ? passedLabel(t, i) : label}</span>
            {time && (
              <span className={`mt-0.5 text-[11px] leading-tight tabular-nums truncate max-w-full ${time.now || finished ? 'font-medium' : 'text-ink-3'} ${time.stuck ? 'px-1.5 rounded-md' : ''}`}
                style={time.stuck ? { color: TONE.late.fg, backgroundColor: TONE.late.bg } : back && time.now ? { color: TONE.revise.fg } : finished ? { color: TONE.done.fg } : time.now ? { color: TONE.work.fg } : undefined}>
                {time.text}
              </span>
            )}
            {late && (
              <span className="mt-0.5 px-1.5 rounded-md text-[11px] leading-tight font-medium truncate max-w-full" style={{ color: TONE.late.fg, backgroundColor: TONE.late.bg }}>ล่าช้า {-daysUntil(t.dueDateISO!)} วัน</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

interface Props {
  tasks: ProjectTaskItem[];
  employees: Employee[];
  onOpen: (t: ProjectTaskItem) => void;
}

export default function ProjectTracker({ tasks, employees, onOpen }: Props) {
  const [by, setBy] = useState<'task' | 'person'>('task');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleGroup = (id: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const keys = useTaskKeys();
  const { projects, employees: allEmployees } = useAppData();
  const offFor = useOffDaysFor(allEmployees);
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  // ระยะเวลาการทำงาน: the clock-moving steps of every task, reloaded whenever a task here changes step.
  const [timing, setTiming] = useState<TimingEvent[] | null>(null);
  const stepKey = tasks.map((t) => `${t.id}:${t.status}:${t.reviewStage ?? ''}:${t.assigneeEmployeeIds.join('+')}`).join();
  useEffect(() => {
    let live = true;
    fetchTimingEvents().then((e) => { if (live) setTiming(e); }).catch(() => { /* times are extra — the tracker still works without them */ });
    return () => { live = false; };
  }, [stepKey]);
  // The current doer's stretch of each task (a new doer's clock starts over).
  const stintOf = useMemo(() => {
    const m = new Map<string, Stint>();
    if (!timing) return m;
    const grouped = new Map<string, TimingEvent[]>();
    for (const ev of timing) { const g = grouped.get(ev.taskId); if (g) g.push(ev); else grouped.set(ev.taskId, [ev]); }
    for (const t of tasks) {
      const evs = grouped.get(t.id); if (!evs) continue;
      const p = projects.find((x) => x.id === t.projectId);
      const stints = buildStints(evs, t.assigneeEmployeeIds, t.status === 'done', nowClock(), clockStart(t, p, isApprovalGated(p?.status)), offFor, t.status);
      const last = stints[stints.length - 1];
      if (last && last.doers.length) m.set(t.id, last);
    }
    return m;
  }, [timing, tasks, projects, offFor]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const childrenOf = useMemo(() => {
    const map = new Map<string, ProjectTaskItem[]>();
    tasks.forEach((t) => {
      if (t.parentTaskId && taskById.has(t.parentTaskId)) {
        map.set(t.parentTaskId, [...(map.get(t.parentTaskId) ?? []), t]);
      }
    });
    return map;
  }, [tasks, taskById]);
  const top = tasks.filter((t) => !t.parentTaskId || !taskById.has(t.parentTaskId));
  // Open work first (needs fixing → overdue → nearest due), finished last.
  const sortOrder = (a: ProjectTaskItem, b: ProjectTaskItem) =>
    Number(a.status === 'done') - Number(b.status === 'done')
    || Number(needsRevision(b)) - Number(needsRevision(a))
    || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999');
  const rows = [...top].sort(sortOrder);
  // "ตามคน": show actionable tasks (subtasks + standalone project tasks), not parent containers that wrap subtasks.
  const people = useMemo(() => {
    const m = new Map<string, ProjectTaskItem[]>();
    tasks.filter((t) => t.status !== 'done' && (childrenOf.get(t.id)?.length ?? 0) === 0).forEach((t) => t.assigneeEmployeeIds.forEach((id) => m.set(id, [...(m.get(id) ?? []), t])));
    return [...m.entries()].map(([id, list]) => ({ e: byId.get(id), list })).filter((x): x is { e: Employee; list: ProjectTaskItem[] } => !!x.e)
      .sort((a, b) => b.list.length - a.list.length);
  }, [tasks, byId, childrenOf]);
  const due = (t: ProjectTaskItem) => {
    if (!t.dueDateISO) return null;
    const d = daysUntil(t.dueDateISO);
    const late = t.status !== 'done' && isOverdue(t);
    return (
      <span className={`inline-flex items-center gap-1 ${late ? 'text-[#B42318] font-semibold' : 'text-ink-2'}`}>
        <CalendarDays size={13} className={late ? '' : 'text-ink-3'} />
        {late ? `เลย ${-d} วัน` : t.dueDate}
      </span>
    );
  };

  return (
    <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-line">
        <div className="inline-flex p-1 rounded-[10px] bg-soft-2" role="tablist" aria-label="ติดตามแบบ">
          {([['task', 'ตามงาน'], ['person', 'ตามคน']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={by === k} onClick={() => setBy(k)}
              className={`relative h-7 px-3 rounded-lg text-[12.5px] font-semibold cursor-pointer ${by === k ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
              {by === k && <motion.span layoutId="tracker-by" className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
              <span className="relative">{l}</span>
            </button>
          ))}
        </div>
        <span className="text-[11.5px] text-ink-3">ตัวเลขใต้ขั้น = อยู่ในขั้นนั้นนานเท่าไร (เวลางาน จ.–ศ. 9:00–18:00) · <b className="font-medium" style={{ color: TONE.late.fg }}>แดง</b> = เกิน 5 วัน</span>
      </div>

      {by === 'task' ? (
        rows.length === 0 ? <p className="px-5 py-10 text-center text-[13px] text-ink-3">ยังไม่มีงานในโครงการนี้</p> : (
          <ul className="divide-y divide-line">
            {rows.map((t) => {
              const kids = [...(childrenOf.get(t.id) ?? [])].sort(sortOrder);
              const a = byId.get(t.assigneeEmployeeIds[0] ?? '');
              if (kids.length > 0) {
                const doneKids = kids.filter((k) => k.status === 'done').length;
                const complete = doneKids === kids.length;
                const pct = Math.round((doneKids / kids.length) * 100);
                const isOpen = !collapsed.has(t.id);
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => toggleGroup(t.id)}
                      aria-expanded={isOpen}
                      className="w-full grid grid-cols-1 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_120px_96px] items-center gap-x-4 gap-y-2 px-4 py-3 text-left bg-[#F8FAFD] hover:bg-[#EFF4FB] cursor-pointer transition-colors"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {isOpen ? <ChevronDown size={15} className="text-ink-3 shrink-0" /> : <ChevronRight size={15} className="text-ink-3 shrink-0" />}
                        <FileText size={15} className={complete ? 'text-[#0F9D58] shrink-0' : 'text-brand shrink-0'} />
                        <span className="min-w-0">
                          <b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b>
                          <small className="block text-[11.5px] text-ink-3 tabular-nums">{keys.get(t.id)}</small>
                        </span>
                      </span>
                      <span className="flex items-center gap-3 min-w-0 w-full max-w-sm mx-auto">
                        <span className="flex-1 h-2 rounded-full bg-slate-200/90 overflow-hidden" aria-hidden>
                          <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, backgroundColor: complete ? '#0F9D58' : '#0066FF' }} />
                        </span>
                        <span className={`text-[12.5px] font-semibold tabular-nums shrink-0 ${complete ? 'text-[#0F9D58]' : 'text-ink-2'}`}>
                          {complete ? `✓ เสร็จครบ ${doneKids}/${kids.length}` : `${doneKids} / ${kids.length} เสร็จแล้ว`}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 min-w-0 text-[12.5px]">
                        {a ? <><Avatar e={a} /><span className="truncate text-ink">{displayName(a)}</span></> : null}
                      </span>
                      <span className="text-[12.5px] md:text-right tabular-nums">{due(t)}</span>
                    </button>
                    {isOpen && (
                      <ul className="divide-y divide-line/70 bg-white">
                        {kids.map((child) => {
                          const ca = byId.get(child.assigneeEmployeeIds[0] ?? '');
                          return (
                            <li key={child.id}>
                              <button type="button" onClick={() => onOpen(child)}
                                className="w-full grid grid-cols-1 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_120px_96px] items-center gap-x-4 gap-y-2 pl-9 pr-4 py-3 text-left hover:bg-soft cursor-pointer">
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <span aria-hidden className="w-0.5 h-6 rounded-full bg-slate-200 shrink-0" />
                                  <span className="min-w-0">
                                    <b className="block text-[13px] font-medium text-ink truncate">{child.title}</b>
                                    <small className="block text-[11px] text-ink-3 tabular-nums">{keys.get(child.id)}</small>
                                  </span>
                                </span>
                                <Track t={child} s={stintOf.get(child.id)} />
                                <span className="flex items-center gap-2 min-w-0 text-[12.5px]">{ca ? <><Avatar e={ca} /><span className="truncate text-ink">{displayName(ca)}</span></> : <span className="text-ink-3">ยังไม่มีคนทำ</span>}</span>
                                <span className="text-[12.5px] md:text-right tabular-nums">{due(child)}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              }
              return (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpen(t)} data-task-id={t.id}
                    className="w-full grid grid-cols-1 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_120px_96px] items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-soft cursor-pointer">
                    <span className="min-w-0">
                      <b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b>
                      <small className="block text-[11.5px] text-ink-3 tabular-nums">{keys.get(t.id)}</small>
                    </span>
                    <Track t={t} s={stintOf.get(t.id)} />
                    <span className="flex items-center gap-2 min-w-0 text-[12.5px]">{a ? <><Avatar e={a} /><span className="truncate text-ink">{displayName(a)}</span></> : <span className="text-ink-3">ยังไม่มีคนทำ</span>}</span>
                    <span className="text-[12.5px] md:text-right tabular-nums">{due(t)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        people.length === 0 ? <p className="px-5 py-10 text-center text-[13px] text-ink-3">ไม่มีงานค้างในโครงการนี้</p> : (
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 p-4">
            {people.map(({ e, list }) => {
              const now = list.find((t) => t.status === 'in_progress' && !needsRevision(t)) ?? list[0];
              return (
                <li key={e.id} className="rounded-[14px] border border-line p-3.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar e={e} size={32} />
                    <span className="min-w-0 flex-1"><b className="block text-[13.5px] font-semibold text-ink truncate">{displayName(e)}</b><small className="block text-[11.5px] text-ink-3 truncate">{e.role}</small></span>
                    <span className="text-[12px] text-ink-3 tabular-nums">{list.length} งาน</span>
                  </div>
                  <ul className="mt-2.5 space-y-1">
                    {list.slice(0, 4).map((t) => {
                      const tone = t.status === 'review' ? TONE.review : needsRevision(t) ? TONE.revise : t.status === 'todo' ? TONE.draft : TONE.work;
                      const s = stintOf.get(t.id);
                      const stuck = !!s && (t.status === 'todo' || t.status === 'review') && s.phaseMs > STUCK_MS;
                      return (
                        <li key={t.id}>
                          <button type="button" onClick={() => onOpen(t)} data-task-id={t.id} className="w-full flex items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] hover:bg-soft cursor-pointer">
                            <i className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tone.dot }} />
                            <span className={`min-w-0 flex-1 truncate ${t === now ? 'font-semibold text-ink' : 'text-ink-2'}`}>{t.title}</span>
                            {s && <span className={`shrink-0 text-[11px] tabular-nums ${stuck ? 'font-medium' : 'text-ink-3'}`} style={stuck ? { color: TONE.late.fg } : undefined}>{t.status === 'todo' ? 'ยังไม่เริ่ม ' : t.status === 'in_progress' ? (needsRevision(t) ? 'แก้ ' : 'ทำงาน ') : ''}{formatSpan(s.phaseMs)}{t.status === 'in_progress' && isOverdue(t) ? ` · ล่าช้า ${-daysUntil(t.dueDateISO!)} วัน` : ''}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )
      )}
    </section>
  );
}
