import { useMemo } from 'react';
import { useAppData } from '../../context/AppDataContext';
import type { TaskEvent } from '../../lib/api';
import type { ProjectTaskItem } from './types';
import { buildStints, clockStart, formatSpan, nowClock, Stint } from '../../lib/workDuration';
import { isApprovalGated } from '../../lib/projectApproval';
import { displayName } from '../../lib/people';
import { TONE } from '../ui/wp';

// ระยะเวลาการทำงาน in the task popup (2569-12-03): one bar per doer — รอเริ่ม · ทำงาน · รอตรวจ — working days only.
// A new doer gets a bar of their own (their clock starts when the task reached them).

const PARTS = [
  { key: 'waitMs', label: 'รอเริ่ม', c: TONE.draft.dot },
  { key: 'workMs', label: 'ทำงาน', c: TONE.work.dot },
  { key: 'reviewMs', label: 'รอตรวจ', c: TONE.review.dot },
] as const;
const NOW_LABEL: Record<Stint['phase'], string> = { wait: 'ยังไม่เริ่ม', work: 'กำลังทำ', review: 'รอตรวจ', done: 'เสร็จ', handed: 'ส่งต่อแล้ว' };

export default function TaskDuration({ task, events }: { task: ProjectTaskItem; events: TaskEvent[] }) {
  const { employees, projects } = useAppData();
  const project = projects.find((p) => p.id === task.projectId);
  const stints = useMemo(
    () => buildStints([...events].reverse(), task.assigneeEmployeeIds, task.status === 'done', nowClock(), clockStart(task, project, isApprovalGated(project?.status))).filter((s) => s.doers.length > 0),
    [events, task, project],
  );
  if (stints.length === 0) return null;
  const nameOf = (ids: string[]) => ids.map((id) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : 'ไม่ทราบ'; }).join(', ');

  return (
    <div className="mb-3 pb-3 border-b border-line space-y-3">
      <p className="text-[11.5px] text-ink-3">ระยะเวลา · นับเฉพาะเวลางาน จ.–ศ. 9:00–18:00</p>
      {stints.map((s, i) => {
        const sum = s.waitMs + s.workMs + s.reviewMs || 1;
        const finished = s.done || s.handedOver;
        return (
          <div key={i} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
              <span className="min-w-0 truncate font-semibold text-ink">{nameOf(s.doers)}</span>
              <span className="shrink-0 text-ink-2 tabular-nums">
                {finished ? 'รวม' : 'ผ่านไป'} <b className="font-semibold text-ink">{formatSpan(s.totalMs)}</b>
                {!finished && <span className="text-ink-3"> · {NOW_LABEL[s.phase]}</span>}
                {s.handedOver && <span className="text-ink-3"> · ส่งต่อแล้ว</span>}
              </span>
            </div>
            <div className="flex h-2 rounded-full overflow-hidden bg-soft-2" role="img" aria-label={PARTS.map((p) => `${p.label} ${formatSpan(s[p.key])}`).join(' · ')}>
              {PARTS.map((p) => (s[p.key] > 0 ? <span key={p.key} style={{ width: `${(s[p.key] / sum) * 100}%`, backgroundColor: p.c, minWidth: 3 }} /> : null))}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-ink-2 tabular-nums">
              {PARTS.filter((p) => p.key === 'waitMs' || s[p.key] > 0).map((p) => (
                <span key={p.key} className="inline-flex items-center gap-1"><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: p.c }} />{p.label} {formatSpan(s[p.key])}</span>
              ))}
              {s.revisions > 0 && <span className="text-[#86561A]">แก้ {s.revisions} รอบ</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
