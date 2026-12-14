import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Timer } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import type { TaskEvent } from '../../lib/api';
import type { ProjectTaskItem } from './types';
import { useOffDaysFor } from '../../lib/holidays';
import { buildStints, clockStart, formatSpan, nowClock, Stint } from '../../lib/workDuration';
import { isApprovalGated } from '../../lib/projectApproval';
import { displayName } from '../../lib/people';

// ระยะเวลาการทำงาน in the task popup — a stopwatch per doer (ผู้ใช้ 9 ธ.ค.: แถบเทาแบบเดิมดูไม่รู้ว่าคืออะไร):
// name + total on top, then ONE short line of the steps that took time (≥1 นาที) with the running one
// bold + pulsing dot, ticking every minute (ผู้ใช้: เอาที่จำเป็น ไม่เอาทุกแถว). Working hours only. A new doer gets a stopwatch of their own.

const STEPS = [
  { key: 'waitMs', phase: 'wait', label: 'รอเริ่ม' },
  { key: 'workMs', phase: 'work', label: 'ทำงาน' },
  { key: 'reviewMs', phase: 'review', label: 'รอตรวจ' },
] as const;

export default function TaskDuration({ task, events }: { task: ProjectTaskItem; events: TaskEvent[] }) {
  const { employees, projects } = useAppData();
  const offFor = useOffDaysFor(employees);
  const project = projects.find((p) => p.id === task.projectId);
  // Re-read the clock every minute while the popup is open, so a running step keeps counting.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (task.status === 'done') return;
    const id = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, [task.status]);
  const stints = useMemo(
    () => buildStints([...events].reverse(), task.assigneeEmployeeIds, task.status === 'done', nowClock(), clockStart(task, project, isApprovalGated(project?.status)), offFor).filter((s) => s.doers.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, task, project, tick, offFor],
  );
  if (stints.length === 0) return null;
  const nameOf = (ids: string[]) => ids.map((id) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : 'ไม่ทราบ'; }).join(', ');

  return (
    <div className="mb-3 pb-3 border-b border-line space-y-2.5" title="นับเฉพาะเวลางาน จ.–ศ. 9:00–18:00">
      {stints.map((s: Stint, i) => {
        const finished = s.done || s.handedOver;
        // Only what matters (ผู้ใช้: เอาที่จำเป็น): steps that took time, plus the one running now.
        const parts = STEPS.filter(({ key, phase }) => s[key] >= 60_000 || (!finished && s.phase === phase));
        return (
          <div key={i}>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[12.5px] font-semibold text-ink">{nameOf(s.doers)}</span>
              <span className={`shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] font-semibold tabular-nums ${finished ? 'bg-[#E7F6EF] text-[#1F7A55]' : 'bg-brand-soft text-brand-ink'}`}>
                <Timer size={12} /> {finished ? 'รวม' : 'ผ่านไป'} {formatSpan(s.totalMs)}
              </span>
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-ink-3">
              {parts.map(({ key, phase, label }, j) => {
                const running = !finished && s.phase === phase;
                return (
                  <span key={key} className="inline-flex items-center gap-1">
                    {j > 0 && <span aria-hidden>·</span>}
                    {running && <i className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse motion-reduce:animate-none" />}
                    <span className={running ? 'font-semibold text-brand-ink' : ''}>{label} <span className="tabular-nums">{formatSpan(s[key])}</span></span>
                  </span>
                );
              })}
              {s.revisions > 0 && <span className="inline-flex items-center gap-1 text-[#86561A]"><RotateCcw size={12} />แก้ {s.revisions} ครั้ง</span>}
              {s.handedOver && <span>· ส่งต่อแล้ว</span>}
            </p>
          </div>
        );
      })}
    </div>
  );
}
