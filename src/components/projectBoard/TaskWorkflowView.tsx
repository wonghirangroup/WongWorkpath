import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, CheckCircle2, Download, ExternalLink, ListTree, Play, RotateCcw, Send } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { Employee, LinkedDoc } from '../../types';
import { ApiError, fetchTaskEvents, TaskEvent } from '../../lib/api';
import { displayName } from './CreateProjectModal';
import { getItemVisual } from '../DocVault';
import TaskSubmitForm from './TaskSubmitForm';
import { ProjectTaskItem } from './types';
import { WORKFLOW_ACTION_LABEL, WORKFLOW_TEMPLATES, effectiveTemplateId, flowPosition, flowSteps, handoffPhases, workflowStep } from '../../lib/taskWorkflow';
import { taskTemplateFor, useProjectTemplate } from '../../lib/projectTemplates';
import { submitBlockedByApproval } from '../../lib/projectApproval';
import { BTN, BTN_PRI } from '../ui/wp';

// The submission route inside the task popup (mockup 2569-11-30):
//   body   = stepper + whatever the person looking has to fill in (ส่งงาน form / what was sent / why it came back)
//   footer = the one or two buttons for the next step, always pinned to the popup's bottom bar
//            (portaled into `footerEl`) — or "ตอนนี้อยู่ที่ … · ขั้นนี้คุณไม่ต้องทำอะไร".
// Words: ส่งงาน → ตรวจ → อนุมัติ → เสร็จ.

/** Where a task is on its route and who it waits for — shared by the popup header and the body. */
export function useTaskFlow(task: ProjectTaskItem | undefined) {
  const { projects, employees, currentUser } = useAppData();
  const projectTpl = useProjectTemplate(task?.projectId);
  if (!task) return null;
  const me = currentUser?.id ?? '';
  const project = projects.find((p) => p.id === task.projectId);
  const tplId = effectiveTemplateId(task, taskTemplateFor(projectTpl), project?.title);
  const steps = flowSteps(task, tplId);
  const pos = flowPosition(task, tplId);
  const finished = pos >= steps.length;
  const current = finished ? null : steps[pos];
  const { revising } = workflowStep(task);
  const isExecutive = currentUser?.accountType === 'executive';
  const byId = new Map(employees.map((e) => [e.id, e]));
  const names = (ids?: string[]) => (ids ?? []).map((id) => byId.get(id)).filter((e): e is Employee => !!e).map(displayName).join(', ');
  // ขั้นผู้บริหาร (ตกลง 30 พ.ย., แบบ ข): a task an executive assigned is approved by THAT executive only;
  // one with no executive behind it (e.g. a project owner flagged it) can be approved by any executive.
  const assigner = byId.get(task.creatorEmployeeId ?? '');
  const approver = assigner?.accountType === 'executive' ? assigner : undefined;
  const canAct = current ? (current.kind === 'exec' ? isExecutive && (!approver || approver.id === me) : current.people.includes(me)) : false;
  const actor = current ? (current.kind === 'exec' ? (approver ? displayName(approver) : 'ผู้บริหาร') : names(current.people) || (current.kind === 'review' ? 'ผู้ตรวจ' : 'ผู้รับผิดชอบ')) : '';
  const noReviewer = !tplId && (task.reviewerEmployeeIds ?? []).length === 0;
  const verb = current ? (current.kind === 'submit' ? (noReviewer ? 'ทำให้เสร็จ' : revising ? 'แก้ไขและส่งใหม่' : task.status === 'todo' ? 'เริ่มทำ' : 'ส่งงาน') : current.kind === 'review' ? 'ตรวจ' : 'อนุมัติ') : '';
  const waiting = finished ? 'งานเสร็จแล้ว' : canAct ? `รอคุณ${verb}` : `รอ${actor}${verb}`;
  return { project, tplId, tpl: tplId ? WORKFLOW_TEMPLATES[tplId] : null, steps, pos, finished, current, revising, canAct, actor, waiting, names, byId, isExecutive, me };
}

function openDoc(doc: LinkedDoc) {
  if (doc.kind === 'link' && doc.url) { window.open(doc.url, '_blank', 'noopener,noreferrer'); return; }
  if (doc.fileDataUrl) {
    const a = document.createElement('a');
    a.href = doc.fileDataUrl;
    a.download = doc.name;
    a.click();
  }
}

function FileList({ docs }: { docs: LinkedDoc[] }) {
  if (docs.length === 0) return null;
  return (
    <div className="rounded-[10px] border border-line divide-y divide-line">
      {docs.map((doc) => {
        const { Icon, color } = getItemVisual(doc);
        return (
          <button key={doc.id} type="button" onClick={() => openDoc(doc)} className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-soft text-left cursor-pointer first:rounded-t-[10px] last:rounded-b-[10px]">
            <Icon size={16} className={`${color} shrink-0`} />
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{doc.name}</span>
            <span className="text-ink-3 shrink-0">{doc.kind === 'link' ? <ExternalLink size={14} /> : <Download size={14} />}</span>
          </button>
        );
      })}
    </div>
  );
}

/** ประวัติงาน — every round of ส่ง / ตรวจ / อนุมัติ, newest first. */
const EVENT_LABEL: Record<string, string> = {
  created: 'สร้างงาน', start: 'เริ่มทำ', submit: 'ส่งงาน', passed: 'ตรวจผ่าน', passed_to_exec: 'ตรวจผ่าน · ส่งต่อผู้บริหาร',
  approve: 'อนุมัติ', closed_self: 'ปิดงาน', send_back: 'ส่งกลับให้แก้ไข', reopen: 'เปิดงานใหม่', flag: 'ตั้งเป็นงานสำคัญ', unflag: 'เอาออกจากงานสำคัญ',
  cancelled: 'ลบงาน', reassigned: 'เปลี่ยนคนทำ', extension_requested: 'ขอเลื่อนกำหนดส่ง', extension_approved: 'อนุมัติเลื่อนกำหนดส่ง',
  extension_rejected: 'ไม่อนุมัติเลื่อนกำหนดส่ง', give_back_requested: 'ขอคืนงาน', give_back_rejected: 'ไม่อนุมัติคืนงาน',
  made_public: 'เปลี่ยนเป็นสาธารณะ', moved_to_project: 'ย้ายเข้าโครงการ',
  relayed: 'ตรวจผ่าน · ส่งต่อแผนก', relayed_back: 'ส่งกลับแผนกก่อนหน้า', relay_added: 'เพิ่มแผนกถัดไป',
  accepted: 'รับงาน', split: 'แตกงาน',
};
// ส่งต่อแผนก events carry which ฝ่าย — shown after the label.
const eventDetail = (ev: TaskEvent) =>
  ev.data?.to ? ` → ${ev.data.to}` : ev.data?.divisions?.length ? ` ${ev.data.divisions.join(' › ')}` : ev.data?.count ? ` ${ev.data.count} งานย่อย` : '';
export function TaskHistory({ task }: { task: ProjectTaskItem }) {
  const { employees } = useAppData();
  const [events, setEvents] = useState<TaskEvent[] | null>(null);
  // Reload whenever the task changes (a step was just taken).
  useEffect(() => {
    let live = true;
    fetchTaskEvents(task.id).then((e) => { if (live) setEvents(e); }).catch(() => { if (live) setEvents(null); });
    return () => { live = false; };
  }, [task.id, task.status, task.reviewStage, task.isImportant, task.relayLeg, task.relayLegs?.length, task.acceptedAt]);
  if (events && events.length > 0) {
    return (
      <ol className="space-y-2.5">
        {events.map((ev) => {
          const who = employees.find((e) => e.id === ev.actorId);
          const bad = ev.kind === 'send_back' || ev.kind === 'reopen' || ev.kind === 'relayed_back' || ev.kind === 'cancelled';
          const d = new Date(ev.at);
          return (
            <li key={ev.id} className="flex gap-2.5">
              <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${bad ? 'bg-[#E0566F]' : ev.kind === 'submit' ? 'bg-brand' : 'bg-[#00A99D]'}`} />
              <div className="min-w-0">
                <p className="text-[13px] text-ink"><b className="font-semibold">{who ? displayName(who) : 'ระบบ'}</b> {EVENT_LABEL[ev.kind] ?? ev.kind}{eventDetail(ev)}</p>
                <p className="text-[11.5px] text-ink-3 tabular-nums">{isNaN(d.getTime()) ? ev.at : d.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                {ev.note && <p className="text-[12.5px] text-ink-2 mt-0.5 whitespace-pre-wrap">{ev.note}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }
  const history = task.workflowHistory ?? [];
  if (history.length === 0) return <p className="text-[12.5px] text-ink-3">ยังไม่มีประวัติ</p>;
  return (
    <ol className="space-y-2.5">
      {history.map((ev, i) => {
        const who = employees.find((e) => e.id === ev.actorId);
        const bad = ev.action.endsWith('reject');
        return (
          <li key={i} className="flex gap-2.5">
            <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${bad ? 'bg-[#E0566F]' : ev.action === 'submit' ? 'bg-brand' : 'bg-[#00A99D]'}`} />
            <div className="min-w-0">
              <p className="text-[13px] text-ink"><b className="font-semibold">{who ? displayName(who) : 'ไม่ทราบ'}</b> {WORKFLOW_ACTION_LABEL[ev.action]}</p>
              <p className="text-[11.5px] text-ink-3 tabular-nums">{ev.at}</p>
              {ev.note && <p className="text-[12.5px] text-ink-2 mt-0.5 whitespace-pre-wrap">{ev.note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface TaskWorkflowViewProps {
  taskId: string;
  footerEl: HTMLElement | null; // the popup's bottom bar
  onNotice: (message: string) => void; // short confirmation after an action ("ส่งงานแล้ว · รอ ตอง ตรวจ")
  onSplit?: () => void; // opens the popup's แตกงาน form (a topic an executive handed down)
}

export default function TaskWorkflowView({ taskId, footerEl, onNotice, onSplit }: TaskWorkflowViewProps) {
  const { projectTasks, employees, documents, currentUser, handleUpdateProjectTask, handleAddDocument, handleTaskWorkflow, handleTaskAction } = useAppData();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const task = projectTasks.find((t) => t.id === taskId);
  const flow = useTaskFlow(task);
  useEffect(() => { setRejecting(false); setNote(''); setError(''); }, [taskId, task?.status]);
  if (!task || !flow) return null;

  const { project, tpl, tplId, steps, pos, finished, current, revising, canAct, actor, names, isExecutive, me } = flow;
  const isHandoff = tplId === 'handoff';
  const phases = isHandoff ? handoffPhases(task) : [];
  const cp = Math.min(task.currentPhase ?? 0, Math.max(0, phases.length - 1));
  const reviewers = task.reviewerEmployeeIds ?? [];
  const submissionDocs = (task.submissionFileIds ?? []).map((id) => documents.find((d) => d.id === id)).filter((d): d is LinkedDoc => !!d);
  const executives = employees.filter((e) => e.accountType === 'executive');
  const formId = `submit-${task.id}`;

  const run = async (fn: () => Promise<void>, notice: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      setRejecting(false);
      setNote('');
      onNotice(notice);
    } catch (err) {
      setError(err instanceof ApiError && (err.status === 404 || err.status === 503)
        ? 'ขั้นนี้ยังไม่เปิดใช้งาน · รอระบบหลังบ้าน'
        : err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  };
  const nextAfterReview = isHandoff ? names(phases[cp + 1]?.assigneeIds) || 'คนถัดไป' : '';
  // Pass: a plain task ends here; a templated one goes on to the executive (or the next phase).
  // 🚩 (ordinary task): the reviewer's pass goes on to the executive — unless the reviewer is one.
  const toExec = !tpl && task.isImportant && !isExecutive;
  const passLabel = isHandoff ? `ตรวจผ่าน · ส่งต่อ${nextAfterReview}` : tpl || toExec ? 'ตรวจผ่าน · ส่งต่อผู้บริหาร' : 'ตรวจผ่าน · งานเสร็จ';
  const act = (a: 'start' | 'pass' | 'approve' | 'send_back' | 'close_self', n?: string) => handleTaskAction(task.id, a, n ? { note: n } : {}).then(() => undefined);
  const pass = () => run(
    () => (tpl ? handleTaskWorkflow(task.id, 'review_pass', note.trim() || undefined) : act('pass')),
    isHandoff ? `ตรวจผ่าน · ส่งต่อ${nextAfterReview}แล้ว` : tpl || toExec ? 'ตรวจผ่าน · ส่งต่อผู้บริหารแล้ว' : 'ตรวจผ่าน · งานเสร็จแล้ว',
  );
  const sendBack = () => run(
    () => (tpl ? (current?.kind === 'exec' ? handleTaskWorkflow(task.id, 'executive_reject', note.trim()) : handleUpdateProjectTask(task.id, { status: 'in_progress', reviewNote: note.trim() })) : act('send_back', note.trim())),
    'ส่งกลับให้แก้ไขแล้ว',
  );
  const approve = () => run(() => (tpl ? handleTaskWorkflow(task.id, 'executive_approve', note.trim() || undefined) : act('approve')), 'อนุมัติแล้ว · งานเสร็จ');
  const start = () => run(() => act('start'), 'เริ่มทำแล้ว');
  const closeSelf = () => run(() => act('close_self'), 'ปิดงานแล้ว');
  const noReviewer = !tpl && reviewers.length === 0;
  // A topic an executive handed down (not a subtask) — รับงาน / แตกงาน.
  const topicFromExec = Boolean(task.fromExecutiveId) && !task.parentTaskId;

  // ── Stepper ──
  const stepper = (
    <ol className="flex items-start" aria-label="ขั้นตอนของงาน">
      {steps.map((s, i) => {
        const done = i < pos;
        const active = i === pos;
        const back = active && s.kind === 'submit' && revising;
        const who = s.kind === 'exec' ? (names(executives.map((e) => e.id)) || 'ผู้บริหาร') : names(s.people) || 'ยังไม่ได้เลือก';
        return (
          <li key={i} className="flex-1 flex flex-col items-center text-center relative min-w-0" aria-current={active ? 'step' : undefined}>
            {/* The line runs up to the current step (mockup: "เส้นต้องวิ่งถึงขั้นปัจจุบัน"). */}
            {i > 0 && <span aria-hidden className={`absolute top-3.5 h-0.5 -translate-y-1/2 rounded-full ${i <= pos ? 'bg-brand' : 'bg-line'}`} style={{ left: 'calc(-50% + 16px)', right: 'calc(50% + 16px)' }} />}
            <span className={`relative z-1 w-7 h-7 rounded-full flex items-center justify-center text-[12.5px] font-bold ${
              done ? 'bg-ink text-white' : back ? 'bg-[#E59A1A] text-white' : active ? 'bg-brand text-white sz-beat shadow-[0_0_0_4px_var(--color-brand-soft)]' : 'bg-white border-[1.5px] border-line-2 text-ink-3'
            }`}>
              {done ? <Check size={14} strokeWidth={3} /> : back ? <RotateCcw size={13} /> : i + 1}
            </span>
            <span className={`mt-1.5 px-1 text-[12.5px] font-semibold leading-tight ${active || done ? 'text-ink' : 'text-ink-3'}`}>{s.label}{back ? ' (แก้ไข)' : ''}</span>
            <span className="text-[11.5px] text-ink-3 truncate max-w-full px-1">{who}</span>
          </li>
        );
      })}
    </ol>
  );

  const sent = (task.submissionNote || submissionDocs.length > 0) && (
    <div className="space-y-2">
      <p className="text-[12.5px] font-semibold text-ink">สิ่งที่ส่งมา</p>
      {task.submissionNote && <p className="text-[13.5px] text-ink whitespace-pre-wrap rounded-[10px] bg-soft px-3.5 py-2.5">{task.submissionNote}</p>}
      <FileList docs={submissionDocs} />
    </div>
  );
  const sentBackNote = revising && task.reviewNote && (
    <div className="flex items-start gap-2.5 rounded-[10px] bg-[#FEF6EC] px-3.5 py-3">
      <AlertTriangle size={17} className="text-[#B45309] shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-[#92400E]">ต้องแก้ไข</p>
        <p className="text-[13px] text-ink whitespace-pre-wrap">{task.reviewNote}</p>
      </div>
    </div>
  );
  const rejectBox = rejecting && (
    <div>
      <label htmlFor={`wf-note-${task.id}`} className="block text-[12.5px] font-semibold text-ink mb-1.5">สิ่งที่ต้องแก้ไข <span className="text-[#B42318]">*</span></label>
      <textarea id={`wf-note-${task.id}`} rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="บอกจุดที่ต้องแก้"
        className="w-full p-3 text-[13.5px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
    </div>
  );

  // ── Body + footer depend on the step and on who is looking ──
  const gated = submitBlockedByApproval(project?.status);
  let body: ReactNode = null;
  let footLeft: ReactNode = null;
  let footBtns: ReactNode = null;
  const decideBtns = (primary: ReactNode) => rejecting ? (
    <>
      <button type="button" className={BTN} onClick={() => { setRejecting(false); setNote(''); }}>ยกเลิก</button>
      <button type="button" className={BTN_PRI.replace('bg-brand hover:bg-brand-hover', 'bg-[#B42318] hover:bg-[#9B1C14]')} disabled={busy || !note.trim()} onClick={sendBack}><RotateCcw size={15} /> ยืนยันส่งกลับ</button>
    </>
  ) : (
    <>
      <button type="button" className={BTN} onClick={() => setRejecting(true)}><RotateCcw size={15} /> ส่งกลับแก้ไข</button>
      {primary}
    </>
  );

  if (finished || !current) {
    body = sent;
    footLeft = <span className="inline-flex items-center gap-1.5 text-[#15803D] font-semibold"><CheckCircle2 size={16} /> งานเสร็จแล้ว</span>;
  } else if (current.kind === 'submit') {
    if (!canAct) {
      body = sentBackNote;
      footLeft = <>ตอนนี้อยู่ที่ <b className="font-semibold text-ink">{actor}</b> · ขั้นนี้คุณไม่ต้องทำอะไร</>;
    } else if (gated) {
      footLeft = 'โครงการยังไม่ได้รับอนุมัติ · ส่งงานได้หลังผู้บริหารอนุมัติ';
    } else if (noReviewer) {
      // ไม่มีผู้ตรวจ: no form — start it if you like, or just mark it done.
      footBtns = <>{task.status === 'todo' && <button type="button" className={BTN} disabled={busy} onClick={start}><Play size={15} /> เริ่มทำงาน</button>}<button type="button" className={BTN_PRI} disabled={busy} onClick={closeSelf}><Check size={15} /> เสร็จแล้ว</button></>;
      footLeft = 'ไม่มีผู้ตรวจ · ปิดงานเองได้';
    } else if (task.status === 'todo' && !revising && topicFromExec && !task.acceptedAt) {
      // หัวข้อจากผู้บริหาร: the head first says they've got it — then does it or splits it.
      footLeft = 'หัวข้อจากผู้บริหาร · กดรับงานเพื่อแจ้งว่าได้รับแล้ว';
      footBtns = <button type="button" className={BTN_PRI} disabled={busy} onClick={() => run(() => handleTaskAction(task.id, 'accept').then(() => undefined), 'รับงานแล้ว')}><Check size={15} /> รับงาน</button>;
    } else if (task.status === 'todo' && !revising) {
      footBtns = <>
        {topicFromExec && onSplit && <button type="button" className={BTN} disabled={busy} onClick={onSplit}><ListTree size={15} /> แตกงาน</button>}
        <button type="button" className={BTN_PRI} disabled={busy} onClick={start}><Play size={15} /> {topicFromExec ? 'เริ่มทำเอง' : 'เริ่มทำงาน'}</button>
      </>;
    } else {
      const to = names(reviewers);
      body = (
        <div className="space-y-3.5">
          {sentBackNote}
          <TaskSubmitForm
            key={task.id + (task.reviewNote ?? '')}
            formId={formId}
            task={task}
            employees={employees}
            documents={documents}
            projectDocFolderId={project?.docFolderId}
            projectMemberIds={project ? [...project.ownerEmployeeIds, ...(project.memberEmployeeIds ?? [])] : undefined}
            currentUserId={me}
            currentUserName={currentUser ? displayName(currentUser) : 'ผู้ใช้งานปัจจุบัน'}
            onAddDocument={handleAddDocument}
            onSubmit={tpl ? handleUpdateProjectTask : (id, u) => handleTaskAction(id, 'submit', { note: u.submissionNote, fileIds: u.submissionFileIds, reviewerIds: u.reviewerEmployeeIds }).then(() => undefined)}
            onBusyChange={setBusy}
            onDone={() => onNotice(`ส่งงานแล้ว · รอ${to || 'ผู้ตรวจ'}ตรวจ`)}
          />
        </div>
      );
      footLeft = to ? <>ส่งให้ <b className="font-semibold text-ink">{to}</b>{(tpl && !isHandoff) || task.isImportant ? ' → ผู้บริหาร' : ''}</> : null;
      footBtns = <button type="submit" form={formId} className={BTN_PRI} disabled={busy}><Send size={15} /> {busy ? 'กำลังส่ง…' : revising ? 'แก้ไขและส่งใหม่' : 'ส่งงาน'}</button>;
    }
  } else if (current.kind === 'review') {
    body = sent || rejectBox ? <div className="space-y-3.5">{sent}{rejectBox}</div> : null;
    if (canAct) footBtns = decideBtns(<button type="button" className={BTN_PRI} disabled={busy} onClick={pass}><Check size={15} /> {passLabel}</button>);
    else footLeft = <>ตอนนี้อยู่ที่ <b className="font-semibold text-ink">{actor}</b> · ขั้นนี้คุณไม่ต้องทำอะไร</>;
  } else {
    body = sent || rejectBox ? <div className="space-y-3.5">{sent}{rejectBox}</div> : null;
    if (canAct && isExecutive) footBtns = decideBtns(<button type="button" className={BTN_PRI} disabled={busy} onClick={approve}><Check size={15} /> อนุมัติ</button>);
    else footLeft = <>ตอนนี้อยู่ที่ <b className="font-semibold text-ink">{actor}</b> · ขั้นนี้คุณไม่ต้องทำอะไร</>;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border border-line bg-white px-3 py-4">{stepper}</div>
      {(body || error) && (
        <section className="rounded-[14px] border border-line bg-white p-4 space-y-3">
          {body}
          {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-lg px-3 py-2">{error}</p>}
        </section>
      )}
      {footerEl && createPortal(
        <>
          <span className="min-w-0 text-[13px] text-ink-3 truncate">{footLeft}</span>
          {footBtns && <span className="flex items-center gap-2 shrink-0">{footBtns}</span>}
        </>,
        footerEl,
      )}
    </div>
  );
}
