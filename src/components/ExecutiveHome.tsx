import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { displayName } from '../lib/people';
import { isProjectOverdue } from './projectBoard/ProjectOverview';
import { needsRevision, todayISO, daysUntil } from '../lib/myWork';
import { buildApprovalQueue } from '../lib/approvalQueue';
import ApprovalQueue from './approvals/ApprovalQueue';
import EmployeeAvatar from './EmployeeAvatar';
import { openTaskPopup } from '../lib/taskPopup';
import { CARD, CARD_H, CARD_TITLE, LINK, PILL, TONE } from './ui/wp';
import { CompanyTags } from './ui/CompanyTags';
import { AckInbox, ExecApprovalInbox } from './projectBoard/TaskAck';
import { MoveRequestInbox } from './projectBoard/MoveRequestInbox';
import { HeroBanner, shortDate } from './home/HomeParts';

// "หน้าของฉัน" for ผู้บริหาร (mockup 2569-11-24). Executives don't take tasks — they approve, send back
// and assign. Greeting → display-only counts → the approval queue (first rows; full list on
// /approvals) · right: overdue projects, today's meetings, work they assigned.

export { fullThaiDate, greeting } from './home/HomeParts';

export default function ExecutiveHome() {
  const { currentUser, projects, projectTasks, meetings, employees, setTaskSelectedProjectId, projectRequests } = useAppData();
  const navigate = useNavigate();
  const me = currentUser?.id ?? '';
  const today = todayISO();

  const queue = useMemo(() => buildApprovalQueue(projectTasks, projects, me, employees.filter((e) => e.accountType === 'executive').map((e) => e.id), projectRequests), [projectTasks, projects, me, employees, projectRequests]);
  const taskCount = queue.filter((q) => q.kind === 'task').length;
  const projectCount = queue.length - taskCount;
  const sentBack = projectTasks.filter(needsRevision).length;
  const overdueProjects = useMemo(() => projects.filter(isProjectOverdue).sort((a, b) => (a.daysUntilDue ?? 0) - (b.daysUntilDue ?? 0)), [projects]);
  const activeProjects = projects.filter((p) => p.status === 'in_progress').length;
  const todaysMeetings = useMemo(
    () => meetings.filter((m) => m.date === today && m.status !== 'cancelled' && (m.attendeeIds.includes(me) || m.createdBy === me)).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [meetings, today, me]
  );
  const assignedByMe = useMemo(
    () => projectTasks.filter((t) => t.creatorEmployeeId === me && t.status !== 'done' && !t.assigneeEmployeeIds.includes(me)).sort((a, b) => (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999')),
    [projectTasks, me]
  );
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const backTo = { backTo: { path: '/dashboard', label: 'หน้าของฉัน' } };
  const openProject = (id: string) => { setTaskSelectedProjectId(id); navigate('/tasks', { state: backTo }); };

  const stats = [
    { label: 'งานรออนุมัติ', n: taskCount, unit: 'งาน', dot: TONE.review.dot },
    { label: 'โครงการรออนุมัติ', n: projectCount, unit: 'โครงการ', dot: TONE.draft.dot },
    { label: 'ส่งกลับให้แก้ไข', n: sentBack, unit: 'งาน', dot: TONE.revise.dot },
    { label: 'โครงการเกินกำหนด', n: overdueProjects.length, unit: `จาก ${activeProjects}`, dot: TONE.late.dot },
  ];
  // Upcoming meetings (today first), grouped by day for the agenda card.
  const agenda = useMemo(() => meetings
    .filter((m) => m.date >= today && m.status !== 'cancelled' && (m.attendeeIds.includes(me) || m.createdBy === me))
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)).slice(0, 8), [meetings, today, me]);
  const agendaDays = [...new Set(agenda.map((m) => m.date))];
  const health = useMemo(() => projects.filter((p) => p.status === 'in_progress').sort((a, b) => (a.daysUntilDue ?? 999) - (b.daysUntilDue ?? 999)).slice(0, 5), [projects]);
  const important = useMemo(() => projectTasks.filter((t) => t.priority === 1 && t.status !== 'done').sort((a, b) => (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999')).slice(0, 4), [projectTasks]);

  return (
    <div className="space-y-3.5">
      <HeroBanner
        name={currentUser ? displayName(currentUser) : ''}
        line={<>มี <b className="tabular-nums">{queue.length}</b> รายการรอคุณอนุมัติ</>}
        button={{ label: 'ไปที่รออนุมัติ', onClick: () => navigate('/approvals') }}
      />

      <AckInbox />
      <ExecApprovalInbox />
      <MoveRequestInbox />

      {/* Display-only counts (CLAUDE.md §9.2) */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {stats.map((s) => (
          <div key={s.label} className={`${CARD} px-4 py-3.5`}>
            <span className="flex items-center gap-2 text-[12.5px] text-ink-2"><i className="w-2 h-2 rounded-full" style={{ backgroundColor: s.dot }} />{s.label}</span>
            <span className="mt-1 flex items-baseline gap-1.5"><b className="text-[28px] font-semibold text-ink tabular-nums">{s.n}</b><small className="text-[12.5px] text-ink-3">{s.unit}</small></span>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-3.5 items-stretch">
        <div className="min-w-0 flex flex-col gap-3.5">
          <ApprovalQueue limit={5} />

          {important.length > 0 && (
            <section className={CARD}>
              <div className={CARD_H}><h2 className={CARD_TITLE}>งานสำคัญ</h2><button type="button" onClick={() => navigate('/tasks?tab=my_tasks')} className={LINK}>ทั้งหมด <ChevronRight size={15} /></button></div>
              <ul className="border-t border-line divide-y divide-line">
                {important.map((t) => {
                  const who = byId.get(t.assigneeEmployeeIds[0]);
                  const d = t.dueDateISO ? daysUntil(t.dueDateISO) : null;
                  const tone = needsRevision(t) ? TONE.revise : d !== null && d < 0 ? TONE.late : t.status === 'review' ? TONE.review : TONE.work;
                  const label = needsRevision(t) ? 'ต้องแก้ไข' : d !== null && d < 0 ? 'เลยกำหนด' : t.status === 'review' ? 'รอตรวจ' : 'กำลังทำ';
                  return (
                    <li key={t.id}><button type="button" onClick={() => openTaskPopup(t.id)} className="w-full text-left px-[18px] py-3 flex items-center gap-3 hover:bg-soft cursor-pointer">
                      {who ? (who.avatar ? <img src={who.avatar} alt="" className="w-[30px] h-[30px] rounded-full object-cover" /> : <EmployeeAvatar name={who.name} sizePx={30} />) : null}
                      <span className="min-w-0 flex-1"><b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b><small className="block text-[12px] text-ink-3 truncate">อยู่ที่{who ? displayName(who) : '-'} · {projectById.get(t.projectId)?.title ?? ''}</small></span>
                      <span className={PILL} style={{ backgroundColor: tone.bg, color: tone.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tone.dot }} />{label}</span>
                    </button></li>
                  );
                })}
              </ul>
            </section>
          )}

          <section className={`${CARD} flex-1`}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>งานที่ฉันมอบหมาย</h2>
              <button type="button" onClick={() => navigate('/assign')} className={LINK}>ทั้งหมด <ChevronRight size={15} /></button>
            </div>
            {assignedByMe.length === 0 ? (
              <p className="px-[18px] pb-4 text-sm text-ink-3">ยังไม่มีงานที่คุณมอบหมายค้างอยู่</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {assignedByMe.slice(0, 5).map((t) => {
                  const who = t.assigneeEmployeeIds.map((id) => byId.get(id)).filter(Boolean);
                  const d = t.dueDateISO ? daysUntil(t.dueDateISO) : null;
                  const tone = d !== null && d < 0 ? TONE.late : t.status === 'review' ? TONE.review : TONE.work;
                  return (
                    <li key={t.id}>
                      <button type="button" onClick={() => openTaskPopup(t.id)} className="w-full text-left px-[18px] py-3 flex items-center gap-3 hover:bg-soft cursor-pointer">
                        {who[0] ? (who[0].avatar ? <img src={who[0].avatar} alt="" className="w-[30px] h-[30px] rounded-full object-cover" /> : <EmployeeAvatar name={who[0].name} sizePx={30} />) : null}
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</span>
                          <span className="block text-xs text-ink-3 truncate">อยู่ที่{who.map((e) => displayName(e!)).join(', ')} · ส่งภายใน {t.dueDateISO ? shortDate(t.dueDateISO) : '-'}</span>
                        </span>
                        <span className={PILL} style={{ backgroundColor: tone.bg, color: tone.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tone.dot }} />{d === null ? 'ไม่มีกำหนด' : d < 0 ? `เลย ${-d} วัน` : t.status === 'review' ? 'รอตรวจ' : 'กำลังทำ'}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <div className="min-w-0 flex flex-col gap-3.5">
          <section className={CARD}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>สุขภาพโครงการ</h2>
              <button type="button" onClick={() => navigate('/reports')} className={LINK}>รายงาน <ChevronRight size={15} /></button>
            </div>
            {health.length === 0 ? <p className="px-[18px] pb-4 text-sm text-ink-3">ไม่มีโครงการที่กำลังดำเนินการ</p> : (
              <ul className="px-[18px] pb-4 flex flex-col gap-2">
                {health.map((p) => {
                  const late = (p.daysUntilDue ?? 0) < 0;
                  const pct = Math.round(p.progress ?? 0), C = 2 * Math.PI * 18;
                  return (
                    <li key={p.id}><button type="button" onClick={() => openProject(p.id)} className="w-full text-left flex items-center gap-3 rounded-xl bg-soft px-3 py-2.5 hover:bg-soft-2 cursor-pointer transition-colors">
                      <span className="relative w-[46px] h-[46px] shrink-0"><svg viewBox="0 0 46 46" className="w-full h-full -rotate-90"><circle cx="23" cy="23" r="18" fill="none" stroke="#fff" strokeWidth="5" /><circle cx="23" cy="23" r="18" fill="none" stroke={late ? '#E0566F' : '#0041B8'} strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C - (C * pct) / 100} className="sz-ring" style={{ '--c': C } as React.CSSProperties} /></svg><span className="absolute inset-0 grid place-items-center text-[11px] font-semibold tabular-nums">{pct}%</span></span>
                      <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 min-w-0 text-[13.5px] leading-5"><b className="text-ink truncate">{p.title}</b><CompanyTags ids={p.companyIds} dot className="shrink-0 max-w-[50%] gap-1.5" /></span><small className={`block text-[12px] ${late ? 'text-[#B42318] font-semibold' : 'text-ink-3'}`}>{p.endDateISO ? `สิ้นสุด ${shortDate(p.endDateISO)}` : 'ไม่มีวันสิ้นสุด'}{p.daysUntilDue != null ? (late ? ` · เลย ${-p.daysUntilDue} วัน` : ` · อีก ${p.daysUntilDue} วัน`) : ''}</small></span>
                    </button></li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className={`${CARD} flex-1`}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>ประชุม</h2>
              <button type="button" onClick={() => navigate('/calendar')} className={LINK}>ปฏิทิน <ChevronRight size={15} /></button>
            </div>
            {agenda.length === 0 ? <p className="px-[18px] pb-4 text-sm text-ink-3">ไม่มีประชุมที่กำลังจะมาถึง</p> : (
              <div className="px-[18px] pb-4">
                {agendaDays.map((d, i) => (
                  <div key={d} className={`grid grid-cols-[52px_minmax(0,1fr)] gap-2.5 py-2 ${i ? 'border-t border-line' : ''}`}>
                    <span className={`pt-2 text-[12.5px] font-semibold ${d === today ? 'text-brand-ink' : 'text-ink-2'}`}>{d === today ? 'วันนี้' : shortDate(d)}</span>
                    <div>{agenda.filter((m) => m.date === d).map((m) => (
                      <div key={m.id} className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 py-2 border-t border-dashed border-line first:border-t-0">
                        <span className="tabular-nums text-[12.5px] font-semibold text-ink">{m.startTime}–{m.endTime}</span>
                        <span className="min-w-0"><b className="block text-[13.5px] font-semibold text-ink truncate">{m.title}</b><small className="block text-[12px] text-ink-3 truncate">{m.location || (m.projectId ? projectById.get(m.projectId)?.title : '') || 'หัวข้อใหม่'}</small></span>
                      </div>
                    ))}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
