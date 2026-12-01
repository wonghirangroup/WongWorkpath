import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, ChevronRight, FileText, FolderOpen, ListChecks, RotateCcw } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { ApiError } from '../../lib/api';
import { Employee } from '../../types';
import { displayName } from '../projectBoard/CreateProjectModal';
import { currentPhaseIndex, currentSubmitters, phasesOf, templateOf } from '../../lib/taskWorkflow';
import { ApprovalItem, buildApprovalQueue, recordDecision } from '../../lib/approvalQueue';
import EmployeeAvatar from '../EmployeeAvatar';
import { openTaskPopup } from '../../lib/taskPopup';
import { BTN, BTN_PRI, CARD, CARD_H, CARD_SUB, CARD_TITLE, LINK, PILL, TONE } from '../ui/wp';

// "รายการรอคุณพิจารณา" — the executive's queue (tasks at the final step, tasks they review, projects
// waiting for approval), each actionable in place. Shared by หน้าของฉัน (first few rows) and the
// full "รออนุมัติ" page. Until the backend endpoints exist (docs/handoff/*), actions answer
// 404/503 → shown as "ยังไม่เปิดใช้งาน".

const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const shortDateTime = (at?: string) => {
  if (!at) return null;
  const [d, time] = at.split(' ');
  const [y, m, day] = d.split('-').map(Number);
  if (!y || !m || !day) return at;
  return `${day} ${MONTH[m - 1]} ${y + 543}${time ? ` ${time}` : ''}`;
};
const notReadyMsg = (err: unknown, what: string) =>
  err instanceof ApiError && (err.status === 404 || err.status === 503)
    ? `ระบบ${what}ฝั่งหลังบ้านยังไม่เปิดใช้งาน (รอทีม backend)`
    : err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';

function People({ people }: { people: Employee[] }) {
  if (people.length === 0) return <span className="text-xs text-ink-3">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span className="flex -space-x-1.5 shrink-0">
        {people.slice(0, 2).map((e) => (
          <span key={e.id} className="rounded-full ring-2 ring-white">
            {e.avatar ? <img src={e.avatar} alt="" className="w-6 h-6 rounded-full object-cover" /> : <EmployeeAvatar name={e.name} sizePx={24} />}
          </span>
        ))}
      </span>
      <span className="text-xs text-ink truncate">{people.map(displayName).join(', ')}</span>
    </span>
  );
}

interface Props {
  /** Show only the first N rows plus a "ดูทั้งหมด" link to /approvals (home page). */
  limit?: number;
  title?: string;
}

export default function ApprovalQueue({ limit, title = 'รายการรอคุณพิจารณา' }: Props) {
  const { currentUser, projects, projectTasks, employees, setTaskSelectedProjectId, handleProjectApproval, handleTaskWorkflow, handleUpdateProjectTask, handleTaskAction, projectRequests } = useAppData();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const me = currentUser?.id ?? '';
  const [tab, setTab] = useState<'all' | 'task' | 'project'>('all');
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const pick = (ids?: string[]) => (ids ?? []).map((id) => byId.get(id)).filter((e): e is Employee => Boolean(e));
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const queue = useMemo(() => buildApprovalQueue(projectTasks, projects, me, employees.filter((e) => e.accountType === 'executive').map((e) => e.id), projectRequests), [projectTasks, projects, me, employees, projectRequests]);

  const taskCount = queue.filter((q) => q.kind === 'task').length;
  const projectCount = queue.length - taskCount;
  const filtered = tab === 'all' ? queue : queue.filter((q) => q.kind === tab);
  const shown = limit ? filtered.slice(0, limit) : filtered;

  const backTo = { backTo: { path: limit ? '/dashboard' : '/approvals', label: limit ? 'หน้าของฉัน' : 'รออนุมัติ' } };
  const openItem = (q: ApprovalItem) => {
    if (q.kind === 'task') openTaskPopup(q.task.id);
    else { setTaskSelectedProjectId(q.id); navigate('/tasks', { state: backTo }); }
  };

  const run = async (id: string, fn: () => Promise<void>, what: string, after: { tone: 'ok' | 'warn'; text: string }) => {
    if (busyId) return;
    setBusyId(id);
    setErrors((e) => ({ ...e, [id]: '' }));
    try {
      await fn();
      setRejecting(null);
      setReason('');
      setDone(after);
      recordDecision({ title: after.text.match(/"([^"]+)"/)?.[1] ?? after.text, ok: after.tone === 'ok', reason: after.tone === 'warn' ? reason.trim() : undefined });
    } catch (err) {
      setErrors((e) => ({ ...e, [id]: notReadyMsg(err, what) }));
    } finally {
      setBusyId(null);
    }
  };

  const nameOf = (q: ApprovalItem) => (q.kind === 'task' ? q.task.title : q.project.title);

  const approve = async (q: ApprovalItem) => {
    const ok = await confirm({
      title: q.kind === 'project' ? (q.request === 'close' ? 'อนุมัติปิดโครงการนี้?' : q.request === 'reopen' ? 'อนุมัติเปิดโครงการอีกครั้ง?' : 'อนุมัติโครงการนี้?') : q.stage === 'review' ? 'ตรวจผ่านงานนี้?' : 'อนุมัติงานนี้?',
      message: `"${nameOf(q)}"${q.kind === 'project' ? (q.request === 'close' ? ' จะเปลี่ยนเป็น "เสร็จสิ้น"' : ' จะเปลี่ยนเป็น "กำลังดำเนินการ" และทีมเริ่มทำงานได้ทันที') : ''}`,
      confirmLabel: q.kind === 'task' && q.stage === 'review' ? 'ตรวจผ่าน' : 'อนุมัติ',
    });
    if (!ok) return;
    if (q.kind === 'project') {
      const step = q.request === 'close' ? 'close_approve' : q.request === 'reopen' ? 'reopen_approve' : 'approve';
      const what = q.request === 'close' ? 'ปิดโครงการ' : q.request === 'reopen' ? 'เปิดโครงการอีกครั้ง' : 'โครงการ';
      return run(q.id, () => handleProjectApproval(q.id, step), 'อนุมัติโครงการ', { tone: 'ok', text: `อนุมัติ${what} "${q.project.title}" แล้ว ระบบแจ้งเจ้าของโครงการให้ทราบ` });
    }
    const t = q.task;
    if (q.stage === 'final') {
      return run(q.id, () => (templateOf(t) ? handleTaskWorkflow(t.id, 'executive_approve') : handleTaskAction(t.id, 'approve').then(() => undefined)), 'อนุมัติงาน', { tone: 'ok', text: `อนุมัติงาน "${t.title}" แล้ว` });
    }
    return run(
      q.id,
      () => (templateOf(t) ? handleTaskWorkflow(t.id, 'review_pass') : handleTaskAction(t.id, 'pass').then(() => undefined)),
      'ตรวจงาน',
      { tone: 'ok', text: `ตรวจผ่านงาน "${t.title}" แล้ว` }
    );
  };

  const sendBack = (q: ApprovalItem) => {
    const why = reason.trim();
    if (!why) return;
    if (q.kind === 'project') {
      const step = q.request === 'close' ? 'close_reject' : q.request === 'reopen' ? 'reopen_reject' : 'reject';
      return run(q.id, () => handleProjectApproval(q.id, step, why), 'อนุมัติโครงการ', { tone: 'warn', text: q.request === 'open' ? `ส่งโครงการ "${q.project.title}" กลับไปแก้ไขแล้ว` : `ไม่อนุมัติคำขอของโครงการ "${q.project.title}" แจ้งเหตุผลให้เจ้าของแล้ว` });
    }
    const t = q.task;
    return run(
      q.id,
      () => (templateOf(t) ? (q.stage === 'final' ? handleTaskWorkflow(t.id, 'executive_reject', why) : handleUpdateProjectTask(t.id, { status: 'in_progress', reviewNote: why })) : handleTaskAction(t.id, 'send_back', { note: why }).then(() => undefined)),
      'อนุมัติงาน',
      { tone: 'warn', text: `ส่งงาน "${t.title}" กลับไปแก้ไขแล้ว ระบบแจ้งผู้ส่งงานพร้อมเหตุผล` }
    );
  };

  return (
    <section className={CARD}>
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>{title}</h2>
        {limit && filtered.length > limit && (
          <button type="button" onClick={() => navigate('/approvals')} className={LINK}>ดูทั้งหมด <ChevronRight size={15} /></button>
        )}
      </div>
      <div role="tablist" aria-label="ประเภทรายการ" className="flex gap-1 px-2 border-b border-line">
        {([['all', 'ทั้งหมด', queue.length], ['task', 'งาน', taskCount], ['project', 'โครงการ', projectCount]] as const).map(([v, label, n]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[13.5px] font-semibold cursor-pointer border-b-2 -mb-px transition-colors ${tab === v ? 'border-brand text-brand-ink' : 'border-transparent text-ink-3 hover:text-ink'}`}>
            {label} <span className="tabular-nums rounded-full bg-soft-2 px-1.5 text-[11.5px] text-ink-2">{n}</span>
          </button>
        ))}
      </div>

      <div className="px-[18px] pb-4 pt-3">
        <AnimatePresence>
          {done && (
            <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
              className={`mb-3 flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-medium ${done.tone === 'ok' ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-[#FEF6EC] text-[#92400E]'}`} role="status">
              {done.tone === 'ok' ? <CheckCircle2 size={16} /> : <RotateCcw size={16} />}
              <span className="flex-1">{done.text}</span>
              <button type="button" onClick={() => setDone(null)} className="text-xs font-semibold underline underline-offset-2 cursor-pointer">ปิด</button>
            </motion.div>
          )}
        </AnimatePresence>

        {shown.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-2 py-10 text-center">
            <CheckCircle2 size={28} className="mx-auto text-[#15803D]" />
            <p className="mt-2 text-sm font-semibold text-ink">ไม่มีรายการรอพิจารณา</p>
          </div>
        ) : (
          <ul className="divide-y divide-line -mx-[18px] -mt-3">
            <AnimatePresence initial={false}>
              {shown.map((q) => {
                const isTask = q.kind === 'task';
                const project = isTask ? projectById.get(q.task.projectId) : q.project;
                const phases = isTask ? phasesOf(q.task) : [];
                const phase = isTask && phases.length ? `Phase ${currentPhaseIndex(q.task) + 1}: ${phases[currentPhaseIndex(q.task)]?.name ?? ''}` : null;
                const who = isTask ? pick(currentSubmitters(q.task)) : pick(q.project.ownerEmployeeIds);
                const tone = isTask ? (q.stage === 'final' ? TONE.review : TONE.work) : TONE.draft;
                const badge = isTask ? (q.stage === 'final' ? 'รออนุมัติขั้นสุดท้าย' : 'รอคุณตรวจ') : q.request === 'close' ? 'ขอปิดโครงการ' : q.request === 'reopen' ? 'ขอเปิดอีกครั้ง' : 'ขออนุมัติโครงการ';
                const isRejecting = rejecting === q.id;
                const busy = busyId === q.id;
                return (
                  <motion.li key={`${q.kind}-${q.id}`} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.25 }} className="px-[18px] py-3.5">
                    <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                      <span className="hidden sm:flex w-9 h-9 rounded-[10px] bg-soft-2 text-ink-2 items-center justify-center shrink-0">{isTask ? <ListChecks size={17} /> : <FolderOpen size={17} />}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className={PILL} style={{ backgroundColor: tone.bg, color: tone.fg }}>{badge}</span>
                          {project && <span className="text-[12px] text-ink-3 truncate max-w-72">{project.code} · {isTask ? project.title : (project.department || 'โครงการ')}</span>}
                        </div>
                        <button type="button" onClick={() => openItem(q)} className="text-left text-[14px] font-semibold text-ink hover:underline underline-offset-2 cursor-pointer">
                          {nameOf(q)}{phase && <span className="ml-1.5 text-xs font-medium text-ink-3">({phase})</span>}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="inline-flex items-center gap-1 text-xs text-ink-3 min-w-0">{isTask ? 'ส่งโดย' : 'ผู้รับผิดชอบ'} <People people={who} /></span>
                          {isTask && q.at && <span className="text-xs text-ink-3">ส่งเมื่อ {shortDateTime(q.at)}</span>}
                          {!isTask && q.project.endDate && <span className="text-xs text-ink-3">สิ้นสุด {q.project.endDate}</span>}
                        </div>
                        {isTask && q.task.submissionNote && (
                          <p className="mt-1.5 text-xs text-ink-2 line-clamp-2"><FileText size={12} className="inline -mt-0.5 mr-1 text-ink-3" />{q.task.submissionNote}</p>
                        )}
                      </div>
                      {!isRejecting && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button type="button" disabled={busy} onClick={() => { setRejecting(q.id); setReason(''); setErrors((e) => ({ ...e, [q.id]: '' })); }} className={BTN}>
                            <RotateCcw size={14} /> ส่งกลับแก้ไข
                          </button>
                          <button type="button" disabled={busy} onClick={() => approve(q)} className={BTN}>
                            <CheckCircle2 size={15} /> {isTask && q.stage === 'review' ? 'ตรวจผ่าน' : 'อนุมัติ'}
                          </button>
                        </div>
                      )}
                    </div>

                    {isRejecting && (
                      <div className="mt-3 rounded-xl bg-[#FEF6EC] border border-[#FBE6C9] p-3">
                        <label htmlFor={`why-${q.id}`} className="block text-[13px] font-bold text-[#92400E] mb-1.5">สิ่งที่ต้องแก้ไข <span className="font-medium">(จำเป็น)</span></label>
                        <textarea
                          id={`why-${q.id}`}
                          autoFocus
                          value={reason}
                          onChange={(e) => setReason(e.target.value.slice(0, 500))}
                          rows={3}
                          placeholder="บอกให้ชัดว่าต้องแก้อะไร เช่น ปุ่มยืนยันเล็กไป ขอให้ปรับตามแบบ"
                          className="w-full rounded-lg border border-[#FBE6C9] bg-white px-3 py-2 text-sm placeholder:text-[#767676] focus:outline-none focus:border-[#B54708] resize-y"
                        />
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[#92400E]">{reason.length}/500 · ผู้ส่งจะเห็นข้อความนี้</span>
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => setRejecting(null)} className={BTN}>ยกเลิก</button>
                            <button type="button" disabled={!reason.trim() || busy} onClick={() => sendBack(q)} className={BTN_PRI}>ยืนยันส่งกลับ</button>
                          </div>
                        </div>
                      </div>
                    )}
                    {errors[q.id] && <p className="mt-2 text-xs font-medium text-[#B42318]">{errors[q.id]}</p>}
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </div>
    </section>
  );
}
