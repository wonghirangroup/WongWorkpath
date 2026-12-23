import { useState } from 'react';
import { BarChart3, ChevronRight } from 'lucide-react';
import { Employee } from '../../types';
import { ProjectTaskItem } from './types';
import { displayName } from '../../lib/people';
import { COMPANY_STATUS_META, CompanyStatus, taskStatus } from '../CompanyTimeline';

// แผนงาน (Gantt) on a phone (user request 2569-11-19), same idea as ภาพรวมทั้งบริษัท there: a bar
// chart of the tasks by status, a dropdown to look at one task at a time, and the list. The wide
// day grid (ProjectTimeline) stays for larger screens.

const ORDER: CompanyStatus[] = ['overdue', 'due_soon', 'review', 'in_progress', 'not_started', 'done'];
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const fmt = (iso?: string | null) => { if (!iso) return 'ไม่ระบุ'; const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y + 543}`; };

export default function ProjectTimelineMobile({ tasks, employees, onOpenTask }: { tasks: ProjectTaskItem[]; employees: Employee[]; onOpenTask: (t: ProjectTaskItem) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [pick, setPick] = useState('all');
  const byId = new Map(employees.map((e) => [e.id, e]));
  const names = (ids: string[]) => ids.map((id) => byId.get(id)).filter((e): e is Employee => !!e).map(displayName).join(', ') || '—';
  const sorted = [...tasks].sort((a, b) => (a.startDateISO ?? a.dueDateISO ?? '9999').localeCompare(b.startDateISO ?? b.dueDateISO ?? '9999'));
  const counts = ORDER.map((s) => ({ s, n: tasks.filter((t) => taskStatus(t, today) === s).length }));
  const max = Math.max(1, ...counts.map((c) => c.n));
  const shown = pick === 'all' ? sorted : sorted.filter((t) => t.id === pick);

  return (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-4 space-y-3">
      <h3 className="flex items-center gap-2 font-bold text-[#272220]"><BarChart3 size={19} className="text-[#0066FF]" /> แผนงาน ({tasks.length} งาน)</h3>

      {tasks.length === 0 ? <p className="text-sm text-[#6F6F6F] py-4 text-center">ยังไม่มีงานในโครงการนี้</p> : (
        <>
          <ul className="space-y-1.5 rounded-xl border border-slate-100 p-3">
            {counts.map(({ s, n }) => (
              <li key={s} className="grid grid-cols-[6.5rem_1fr_1.5rem] items-center gap-2 text-xs">
                <span className="text-[#515151] truncate">{COMPANY_STATUS_META[s].label}</span>
                <span className="h-2.5 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${(n / max) * 100}%`, backgroundColor: COMPANY_STATUS_META[s].color }} /></span>
                <span className="text-right font-bold text-[#272220] tabular-nums">{n}</span>
              </li>
            ))}
          </ul>

          <label className="block">
            <span className="block text-[11px] font-semibold text-[#515151] mb-0.5">เลือกงาน</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} className="w-full h-10 pl-2.5 pr-1 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#272220] focus:outline-none focus:border-[#0066FF]">
              <option value="all">ทุกงาน ({tasks.length})</option>
              {sorted.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </label>

          <ul className="rounded-xl border border-slate-100 divide-y divide-slate-100">
            {shown.map((t) => {
              const st = COMPANY_STATUS_META[taskStatus(t, today)];
              return (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpenTask(t)} data-task-id={t.id} className="w-full px-3 py-2.5 text-left cursor-pointer">
                    <span className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.color }} />
                      <span className="min-w-0 flex-1 text-[13px] font-semibold text-[#272220] truncate">{t.title}</span>
                      <ChevronRight size={15} className="shrink-0 text-slate-500" />
                    </span>
                    <span className="block pl-4 text-[11px] text-[#515151]">{fmt(t.startDateISO)} – {fmt(t.dueDateISO)} · {st.label}</span>
                    <span className="flex items-center gap-2 pl-4 mt-1">
                      <span className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${t.progress ?? 0}%`, backgroundColor: st.color }} /></span>
                      <span className="text-[11px] font-bold text-[#272220] tabular-nums">{t.progress ?? 0}%</span>
                    </span>
                    <span className="block pl-4 mt-0.5 text-[11px] text-[#6F6F6F] truncate">{names(t.assigneeEmployeeIds)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
