import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, RotateCcw } from 'lucide-react';
import { Employee } from '../../types';
import { ProjectTaskItem } from './types';
import { daysUntil, isOverdue, needsRevision } from '../../lib/myWork';
import { useTaskKeys } from '../../lib/useTaskKeys';
import { displayName } from './CreateProjectModal';
import EmployeeAvatar from '../EmployeeAvatar';
import { TONE } from '../ui/wp';

// ติดตามสถานะ (mockup 2569-11-25): view only — nothing to drag. Each task is a row with a parcel-tracking line
// ยังไม่เริ่ม → กำลังทำ → รอตรวจ → เสร็จ (ต้องแก้ไข sits on กำลังทำ, in yellow). "ตามคน" = what each person
// is on right now. Status only changes through the buttons inside the task popup.

const STEPS = ['ยังไม่เริ่ม', 'กำลังทำ', 'รอตรวจ', 'เสร็จ'] as const;
const stepOf = (t: ProjectTaskItem) => (t.status === 'done' ? 3 : t.status === 'review' ? 2 : t.status === 'todo' ? 0 : 1);

function Avatar({ e, size = 22 }: { e: Employee; size?: number }) {
  return e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />;
}

function Track({ t }: { t: ProjectTaskItem }) {
  const at = stepOf(t);
  const back = needsRevision(t);
  return (
    <ol className="flex items-start w-full" aria-label={`สถานะ: ${back ? 'ต้องแก้ไข' : STEPS[at]}`}>
      {STEPS.map((label, i) => {
        const done = i < at || (i === 3 && at === 3);
        const now = i === at && at !== 3;
        const tone = now && back ? TONE.revise : null;
        return (
          <li key={label} className="flex-1 relative flex flex-col items-center min-w-0">
            {i > 0 && <span aria-hidden className={`absolute top-[7px] h-0.5 rounded-full ${i <= at ? 'bg-ink' : 'bg-line'}`} style={{ left: 'calc(-50% + 9px)', right: 'calc(50% + 9px)' }} />}
            <span className={`relative z-1 w-4 h-4 rounded-full flex items-center justify-center ${
              done ? 'bg-ink text-white' : now ? (tone ? '' : 'bg-brand shadow-[0_0_0_3px_var(--color-brand-soft)]') : 'bg-white border-[1.5px] border-line-2'
            }`} style={tone ? { backgroundColor: tone.dot, boxShadow: `0 0 0 3px ${tone.bg}` } : undefined}>
              {done && <Check size={10} strokeWidth={3.5} />}
              {now && back && <RotateCcw size={9} className="text-white" />}
            </span>
            <span className={`mt-1 text-[11px] leading-tight truncate max-w-full ${now ? 'font-semibold text-ink' : 'text-ink-3'}`}>{now && back ? 'ต้องแก้ไข' : label}</span>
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
  const keys = useTaskKeys();
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const top = tasks.filter((t) => !t.parentTaskId);
  // Open work first (needs fixing → overdue → nearest due), finished last.
  const rows = [...top].sort((a, b) =>
    Number(a.status === 'done') - Number(b.status === 'done')
    || Number(needsRevision(b)) - Number(needsRevision(a))
    || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999'));
  const people = useMemo(() => {
    const m = new Map<string, ProjectTaskItem[]>();
    tasks.filter((t) => t.status !== 'done').forEach((t) => t.assigneeEmployeeIds.forEach((id) => m.set(id, [...(m.get(id) ?? []), t])));
    return [...m.entries()].map(([id, list]) => ({ e: byId.get(id), list })).filter((x): x is { e: Employee; list: ProjectTaskItem[] } => !!x.e)
      .sort((a, b) => b.list.length - a.list.length);
  }, [tasks, byId]);
  const due = (t: ProjectTaskItem) => {
    if (!t.dueDateISO) return <span className="text-ink-3">—</span>;
    const d = daysUntil(t.dueDateISO);
    const late = t.status !== 'done' && isOverdue(t);
    return <span className={late ? 'text-[#B42318] font-semibold' : 'text-ink-2'}>{late ? `เลย ${-d} วัน` : t.dueDate}</span>;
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
        <span className="text-[12px] text-ink-3">เปลี่ยนสถานะได้จากปุ่มในงาน</span>
      </div>

      {by === 'task' ? (
        rows.length === 0 ? <p className="px-5 py-10 text-center text-[13px] text-ink-3">ยังไม่มีงานในโครงการนี้</p> : (
          <ul className="divide-y divide-line">
            {rows.map((t) => {
              const a = byId.get(t.assigneeEmployeeIds[0] ?? '');
              return (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpen(t)}
                    className="w-full grid grid-cols-1 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_120px_96px] items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-soft cursor-pointer">
                    <span className="min-w-0">
                      <b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b>
                      <small className="block text-[11.5px] text-ink-3 tabular-nums">{keys.get(t.id)}</small>
                    </span>
                    <Track t={t} />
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
                      return (
                        <li key={t.id}>
                          <button type="button" onClick={() => onOpen(t)} className="w-full flex items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] hover:bg-soft cursor-pointer">
                            <i className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tone.dot }} />
                            <span className={`truncate ${t === now ? 'font-semibold text-ink' : 'text-ink-2'}`}>{t.title}</span>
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
