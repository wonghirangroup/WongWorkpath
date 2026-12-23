import { useEffect, useMemo, useState } from 'react';
import { Paperclip } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { Employee } from '../../types';
import { ProjectTaskItem } from './types';
import { fetchLatestTaskUpdates, LatestTaskUpdate } from '../../lib/api';
import { formatRelativeTimeTh } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import { TaskStatusPill } from './MyWorkPanel';
import { NewsDot } from '../ui/NewsDot';
import EmployeeAvatar from '../EmployeeAvatar';

// ตารางอัปเดต (ผู้ใช้ 22 ธ.ค. 2569): one row per task that HAS an อัปเดตงาน (tasks nobody has written about aren't listed), with its latest one — read only. Click a row to open the
// task and read them all; writing happens inside the task (only its assignee). Red dot = something new for you.
export default function ProjectUpdateSheet({ projectId, tasks, employees, onOpen }: { projectId: string; tasks: ProjectTaskItem[]; employees: Employee[]; onOpen: (t: ProjectTaskItem) => void }) {
  const { taskNews } = useAppData();
  const [latest, setLatest] = useState<Record<string, LatestTaskUpdate> | null>(null);
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const newUpdates = tasks.reduce((n, t) => n + (taskNews[t.id]?.updates ?? 0), 0);

  useEffect(() => {
    if (!projectId) { setLatest({}); return; }
    let live = true;
    fetchLatestTaskUpdates(projectId).then((r) => { if (live) setLatest(r); }).catch(() => { if (live) setLatest({}); });
    return () => { live = false; };
  }, [projectId, newUpdates]);

  const rows = tasks
    .filter((t) => !!latest?.[t.id])
    .sort((a, b) => (latest?.[b.id]?.createdAt ?? '').localeCompare(latest?.[a.id]?.createdAt ?? ''));

  const person = (t: ProjectTaskItem) => {
    const e = byId.get(t.assigneeEmployeeIds[0] ?? '');
    if (!e) return <span className="text-ink-3">—</span>;
    return (
      <span className="flex items-center gap-2 min-w-0">
        {e.avatar ? <img src={e.avatar} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" /> : <EmployeeAvatar name={e.name} sizePx={24} />}
        <span className="truncate">{displayName(e)}{t.assigneeEmployeeIds.length > 1 ? ` +${t.assigneeEmployeeIds.length - 1}` : ''}</span>
      </span>
    );
  };
  const summary = (t: ProjectTaskItem) => {
    const u = latest?.[t.id];
    const fresh = taskNews[t.id]?.updates ?? 0;
    if (!u) return <span className="text-ink-3">ยังไม่มีอัปเดต</span>;
    return (
      <span className="block min-w-0">
        <span className="flex items-center gap-1.5 min-w-0">
          {fresh > 0 && <span className="shrink-0 px-1.5 rounded-full bg-[#FDECEC] text-[10.5px] font-semibold text-[#C4323A]">ใหม่ {fresh}</span>}
          {u.problem && <span className="shrink-0 px-1.5 rounded-full bg-[#FDECEC] text-[10.5px] font-semibold text-[#B42318]">ติดปัญหา</span>}
          <span className="truncate text-ink-2">{u.body.split('\n')[0] || 'แนบไฟล์/ลิงก์'}</span>
          {u.attachments > 0 && <span className="shrink-0 inline-flex items-center gap-0.5 text-[11.5px] text-ink-3"><Paperclip size={12} />{u.attachments}</span>}
        </span>
        <span className="block text-[11.5px] text-ink-3">อัปเดตทั้งหมด {u.count} ครั้ง</span>
      </span>
    );
  };

  return (
    <section className="rounded-2xl border border-line bg-white shadow-card overflow-hidden">
      {latest === null ? <p className="px-4 py-8 text-center text-[13px] text-ink-3">กำลังโหลด…</p> : rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-[13px] text-ink-3">ยังไม่มีใครเขียนอัปเดต · ผู้รับผิดชอบเขียนได้ในงานของตัวเอง (ปุ่ม เขียนอัปเดต)</p>
      ) : (
        <>
          <ul className="md:hidden divide-y divide-line">
            {rows.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => onOpen(t)} data-task-id={t.id} className="w-full text-left px-4 py-3 space-y-1.5 active:bg-soft cursor-pointer">
                  <span className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 min-w-0 font-semibold text-ink"><NewsDot taskId={t.id} /><span className="truncate">{t.title}</span></span><TaskStatusPill task={t} /></span>
                  <span className="flex items-center gap-2 text-[12.5px] text-ink-2">{person(t)}{latest[t.id] && <span className="ml-auto shrink-0 text-[11.5px] text-ink-3">{formatRelativeTimeTh(latest[t.id].createdAt)}</span>}</span>
                  <span className="block text-[13px]">{summary(t)}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full table-fixed text-[13px] border-collapse min-w-[760px]">
              <colgroup><col className="w-[28%]" /><col className="w-[15%]" /><col className="w-[13%]" /><col className="w-[32%]" /><col className="w-[12%]" /></colgroup>
              <thead>
                <tr className="text-left text-[12px] text-ink-3 bg-soft border-b border-line whitespace-nowrap">
                  <th className="pl-4 pr-3 py-2.5 font-medium">งาน</th>
                  <th className="px-3 py-2.5 font-medium">ผู้รับผิดชอบ</th>
                  <th className="px-3 py-2.5 font-medium text-center">สถานะ</th>
                  <th className="px-3 py-2.5 font-medium">อัปเดตล่าสุด</th>
                  <th className="px-3 py-2.5 font-medium text-center">เมื่อ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} tabIndex={0} onClick={() => onOpen(t)} data-task-id={t.id} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(t); }}
                    className="border-b border-line last:border-b-0 hover:bg-soft cursor-pointer focus-visible:outline-none focus-visible:bg-soft">
                    <td className="pl-4 pr-3 py-3"><span className="flex items-center gap-1.5 min-w-0"><NewsDot taskId={t.id} /><span className={`truncate ${(taskNews[t.id]?.updates ?? 0) > 0 ? 'font-semibold' : 'font-medium'} text-ink`}>{t.title}</span></span></td>
                    <td className="px-3 py-3 text-ink-2">{person(t)}</td>
                    <td className="px-3 py-3 text-center"><TaskStatusPill task={t} /></td>
                    <td className="px-3 py-3">{summary(t)}</td>
                    <td className="px-3 py-3 text-center text-[12px] text-ink-3">{latest[t.id] ? formatRelativeTimeTh(latest[t.id].createdAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
