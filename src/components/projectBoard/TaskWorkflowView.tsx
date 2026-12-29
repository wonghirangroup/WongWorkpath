import { isProjectDelegate } from '../../lib/ownership';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Download, ExternalLink, ListTree, Play, RotateCcw, Send, Undo2 } from 'lucide-react';
import { openTaskPopup } from '../../lib/taskPopup';
import { TASK_STATUS_COLOR, TASK_STATUS_LABEL, resolveTaskDisplayStatus } from './statusMeta';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { stepConfirm, ConfirmedStep } from '../../lib/stepConfirm';
import { Employee, LinkedDoc } from '../../types';
import { ApiError, fetchTaskEvents, TaskEvent } from '../../lib/api';
import { justLoaded, rememberTaskEvents, takeTaskEvents } from '../../lib/taskDetailCache';
import { displayName } from '../../lib/people';
import { getItemVisual } from '../../lib/docFiles';
import TaskSubmitForm from './TaskSubmitForm';
import TaskDuration from './TaskDuration';
import { ProjectTaskItem } from './types';
import { flowPosition, flowSteps, workflowStep } from '../../lib/taskWorkflow';
import { submitBlockedByApproval } from '../../lib/projectApproval';
import { BTN, BTN_PRI, TONE } from '../ui/wp';
import { AckNote } from './TaskAck';
import { daysUntil, isOverdue } from '../../lib/myWork';
import LinkText from '../ui/LinkText';
import { LinkPreviewCard, LinkPreviews } from '../ui/LinkPreview';
import { ImageThumbs, isImageDoc } from '../ui/ImageViewer';

// The submission route inside the task popup (mockup 2569-11-30):
//   body   = stepper + whatever the person looking has to fill in (ส่งงาน form / what was sent / why it came back)
//   footer = the one or two buttons for the next step, always pinned to the popup's bottom bar
//            (portaled into `footerEl`) — or "ตอนนี้อยู่ที่ … · ขั้นนี้คุณไม่ต้องทำอะไร".
// Words: ส่งงาน → ตรวจ → อนุมัติ → เสร็จ.

/** Where a task is on its route and who it waits for — shared by the popup header and the body. */
export function useTaskFlow(task: ProjectTaskItem | undefined) {
  const { projects, employees, currentUser } = useAppData();
  if (!task) return null;
  const me = currentUser?.id ?? '';
  const project = projects.find((p) => p.id === task.projectId);
  const steps = flowSteps(task);
  const pos = flowPosition(task);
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
  // ผู้แทนผู้บริหารของโครงการนี้ (ตั้งค่าโครงการ) takes the executive step too — except on a task an executive handed down.
  const delegate = isProjectDelegate(project, me, 'flag') && !approver;
  const canAct = current ? (current.kind === 'exec' ? (isExecutive && (!approver || approver.id === me)) || delegate : current.people.includes(me)) : false;
  const actor = current ? (current.kind === 'exec' ? (approver ? displayName(approver) : 'ผู้บริหาร') : names(current.people) || (current.kind === 'review' ? 'ผู้ตรวจ' : 'ผู้รับผิดชอบ')) : '';
  // Who can take the executive step: the assigning executive only — otherwise every executive + this project's ผู้แทน (with flag right).
  const delegateId = project?.approvalDelegateId && isProjectDelegate(project, project.approvalDelegateId, 'flag') ? project.approvalDelegateId : undefined;
  const execPeople = approver ? displayName(approver) : names([...employees.filter((e) => e.accountType === 'executive').map((e) => e.id), ...(delegateId ? [delegateId] : [])]);
  const noReviewer = (task.reviewerEmployeeIds ?? []).length === 0;
  const verb = current ? (current.kind === 'submit' ? (noReviewer ? 'ทำให้เสร็จ' : revising ? 'แก้ไขและส่งใหม่' : task.status === 'todo' ? 'เริ่มทำ' : 'ส่งงาน') : current.kind === 'review' ? 'ตรวจ' : 'อนุมัติ') : '';
  const waiting = finished ? 'งานเสร็จแล้ว' : canAct ? `รอคุณ${verb}` : `รอ${actor}${verb}`;
  return { project, steps, pos, finished, current, revising, canAct, actor, waiting, names, byId, isExecutive, me, execPeople };
}

// Stepper label once a step is behind the task ('solo' = the one step of a task with no reviewer).
const PASSED: Record<'start' | 'submit' | 'review' | 'exec' | 'solo' | 'end', string> = { end: 'เสร็จ', start: 'เริ่มงานแล้ว', submit: 'ส่งงานแล้ว', review: 'ตรวจผ่านแล้ว', exec: 'อนุมัติแล้ว', solo: 'ทำเสร็จแล้ว' };

function openDoc(doc: LinkedDoc) {
  if (doc.kind === 'link' && doc.url) { window.open(doc.url, '_blank', 'noopener,noreferrer'); return; }
  if (doc.fileDataUrl) {
    const a = document.createElement('a');
    a.href = doc.fileDataUrl;
    a.download = doc.name;
    a.click();
  }
}

function FileList({ docs: all }: { docs: LinkedDoc[] }) {
  if (all.length === 0) return null;
  const linkDocs = all.filter((d) => d.kind === 'link' && d.url);
  const docs = all.filter((d) => !isImageDoc(d) && !(d.kind === 'link' && d.url));
  return (
    <>
    <ImageThumbs docs={all} />
    {linkDocs.length > 0 && <div className="flex flex-col gap-1.5">{linkDocs.map((d) => <LinkPreviewCard key={d.id} url={d.url!} fallback={
      <a href={d.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2.5 px-3 py-2 rounded-[10px] border border-line hover:bg-soft text-[13px] font-semibold text-ink"><ExternalLink size={14} className="text-ink-3 shrink-0" /><span className="min-w-0 flex-1 truncate">{d.name}</span></a>} />)}</div>}
    {docs.length > 0 && <div className="rounded-[10px] border border-line divide-y divide-line">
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
    </div>}
    </>
  );
}

/** ประวัติงาน — every round of ส่ง / ตรวจ / อนุมัติ, newest first. */
const EVENT_LABEL: Record<string, string> = {
  created: 'สร้างงาน', start: 'เริ่มทำ', submit: 'ส่งงาน', withdrawn: 'ดึงงานคืน', passed: 'ตรวจผ่าน', passed_to_exec: 'ตรวจผ่าน · ส่งต่อผู้บริหาร',
  assigned: 'เปลี่ยนคนทำ', approve: 'อนุมัติ', closed_self: 'ปิดงาน', send_back: 'ส่งกลับให้แก้ไข', reopen: 'เปิดงานใหม่', flag: 'ตั้งเป็นงานสำคัญ', unflag: 'เอาออกจากงานสำคัญ',
  cancelled: 'ลบงาน', reassigned: 'เปลี่ยนคนทำ', extension_requested: 'ขอเลื่อนกำหนดส่ง', extension_approved: 'อนุมัติเลื่อนกำหนดส่ง',
  extension_rejected: 'ไม่อนุมัติเลื่อนกำหนดส่ง', give_back_requested: 'ขอคืนงาน', give_back_rejected: 'ไม่อนุมัติคืนงาน',
  made_public: 'เปลี่ยนเป็นสาธารณะ', moved_to_project: 'ย้ายเข้าโครงการ', move_requested: 'ขอย้ายเข้าโครงการ (ชื่อซ้ำ)', restored: 'กู้คืนงาน',
  relayed: 'ตรวจผ่าน · ส่งต่อแผนก', relayed_back: 'ส่งกลับแผนกก่อนหน้า', relay_added: 'เพิ่มแผนกถัดไป',
  accepted: 'รับงาน', split: 'แตกงาน',
  ack_ok: 'รับทราบงาน', ack_rejected: 'ไม่อนุมัติงาน', ack_changed: 'เปลี่ยนเป็นอนุมัติ', ack_rerequested: 'แก้แล้วขอรับทราบใหม่', ack_undone: 'ยกเลิกรับทราบ',
  exec_ok: 'อนุมัติให้เริ่มงาน', exec_rejected: 'ไม่อนุมัติให้เริ่มงาน', exec_rerequested: 'แก้แล้วขออนุมัติใหม่',
};
// ส่งต่อแผนก events carry which ฝ่าย — shown after the label.
const eventDetail = (ev: TaskEvent) =>
  ev.data?.to ? ` → ${ev.data.to}` : ev.data?.divisions?.length ? ` ${ev.data.divisions.join(' › ')}` : ev.data?.count ? ` ${ev.data.count} งานย่อย` : '';
export function TaskHistory({ task }: { task: ProjectTaskItem }) {
  const { employees } = useAppData();
  const [events, setEvents] = useState<TaskEvent[] | null>(() => takeTaskEvents(task.id) ?? null);
  // Reload whenever the task changes (a step was just taken).
  const firstLoad = useRef(true);
  useEffect(() => {
    // Just preloaded for the popup (lib/taskDetailCache) → nothing new to fetch on the first run.
    if (firstLoad.current) { firstLoad.current = false; if (justLoaded(task.id) && takeTaskEvents(task.id)) return; }
    let live = true;
    fetchTaskEvents(task.id).then((e) => { rememberTaskEvents(task.id, e); if (live) setEvents(e); }).catch(() => { if (live) setEvents(null); });
    return () => { live = false; };
  }, [task.id, task.status, task.reviewStage, task.isImportant, task.relayLeg, task.relayLegs?.length, task.acceptedAt, task.ackStatus, task.assigneeEmployeeIds.join()]);
  if (events && events.length > 0) {
    return (
      <>
      <TaskDuration task={task} events={events} />
      <ol className="space-y-2.5">
        {events.map((ev) => {
          const who = employees.find((e) => e.id === ev.actorId);
          const bad = ev.kind === 'send_back' || ev.kind === 'reopen' || ev.kind === 'relayed_back' || ev.kind === 'cancelled' || ev.kind === 'ack_rejected' || ev.kind === 'exec_rejected';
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
      </>
    );
  }
  return <p className="text-[12.5px] text-ink-3">ยังไม่มีประวัติ</p>;
}

interface TaskWorkflowViewProps {
  taskId: string;
  footerEl: HTMLElement | null; // the popup's bottom bar
  onNotice: (message: string) => void; // short confirmation after an action ("ส่งงานแล้ว · รอ ตอง ตรวจ")
  onSplit?: () => void; // opens the popup's แตกงาน form (a topic an executive handed down)
}

export default function TaskWorkflowView({ taskId, footerEl, onNotice, onSplit }: TaskWorkflowViewProps) {
  const { projectTasks, employees, documents, currentUser, handleAddDocument, handleTaskAction } = useAppData();
  const confirm = useConfirm();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const task = projectTasks.find((t) => t.id === taskId);
  const flow = useTaskFlow(task);
  useEffect(() => { setRejecting(false); setNote(''); setError(''); }, [taskId, task?.status]);
  if (!task || !flow) return null;

  const { project, steps, pos, finished, current, revising, canAct, actor, names, isExecutive, me, execPeople } = flow;
  const reviewers = task.reviewerEmployeeIds ?? [];
  const submissionDocs = (task.submissionFileIds ?? []).map((id) => documents.find((d) => d.id === id)).filter((d): d is LinkedDoc => !!d);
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
  // Pass: the task ends here · 🚩 งานสำคัญ goes on to the executive — unless the reviewer is one.
  const toExec = task.isImportant && !isExecutive;
  const passLabel = toExec ? 'ตรวจผ่าน · ส่งต่อผู้บริหาร' : 'ตรวจผ่าน · งานเสร็จ';
  const act = (a: 'start' | 'withdraw' | 'pass' | 'approve' | 'send_back' | 'close_self', n?: string) => handleTaskAction(task.id, a, n ? { note: n } : {}).then(() => undefined);
  // Every step asks once first (ผู้ใช้ 11 ธ.ค.: กดตรวจผ่านเผลอ ๆ ผ่านเลย) — see lib/stepConfirm.ts.
  const asked = async (step: ConfirmedStep, fn: () => Promise<void>, notice: string) => {
    if (busy || !(await confirm(stepConfirm(step, task.title)))) return;
    await run(fn, notice);
  };
  const pass = () => asked(toExec ? 'pass_to_exec' : 'pass', () => act('pass'), toExec ? 'ตรวจผ่าน · ส่งต่อผู้บริหารแล้ว' : 'ตรวจผ่าน · งานเสร็จแล้ว');
  const sendBack = () => run(() => act('send_back', note.trim()), 'ส่งกลับให้แก้ไขแล้ว');
  const approve = () => asked('approve', () => act('approve'), 'อนุมัติแล้ว · งานเสร็จ');
  const start = () => asked('start', () => act('start'), 'เริ่มทำแล้ว');
  const withdraw = () => asked('withdraw', () => act('withdraw'), 'ดึงงานคืนแล้ว · แก้แล้วส่งใหม่ได้');
  const noReviewer = reviewers.length === 0;
  // A topic an executive handed down (not a subtask) — รับงาน / แตกงาน.
  const topicFromExec = Boolean(task.fromExecutiveId) && !task.parentTaskId;

  // ── Stepper ── same words + colours as ติดตามสถานะ (ผู้ใช้ 2569-12-08): the step you're on is named by the task's status
  // (ยังไม่เริ่ม / กำลังทำ / รอตรวจ / รอผู้บริหารอนุมัติ), passed steps are green in the past tense, a closing "เสร็จ" step,
  // ต้องแก้ไข = orange, past due while working = red + "ล่าช้า X วัน".
  const solo = steps.length === 1;
  const NOW_LABEL = { start: 'ยังไม่เริ่ม', submit: 'กำลังทำ', solo: 'กำลังทำ', review: 'รอตรวจ', exec: 'รอผู้บริหารอนุมัติ', end: 'เสร็จ' } as const;
  const viewSteps: { kind: keyof typeof PASSED; people: string[] }[] = [
    { kind: 'start', people: task.assigneeEmployeeIds },
    ...steps.map((s) => ({ people: s.people, kind: (solo && s.kind === 'submit' ? 'solo' : s.kind) as keyof typeof PASSED })),
    { kind: 'end', people: [] },
  ];
  const viewPos = finished ? viewSteps.length : task.status === 'todo' ? 0 : pos + 1;
  const late = !finished && task.status === 'in_progress' && isOverdue(task);
  const stepper = (
    <ol className="flex items-start" aria-label="ขั้นตอนของงาน">
      {viewSteps.map((s, i) => {
        const done = i < viewPos;
        const active = i === viewPos;
        const working = active && (s.kind === 'submit' || s.kind === 'solo');
        const back = working && revising;
        const red = working && late;
        const who = s.kind === 'end' ? '' : s.kind === 'exec' ? (execPeople || 'ผู้บริหาร') : names(s.people) || 'ยังไม่ได้เลือก';
        const label = done ? PASSED[s.kind] : back ? 'ต้องแก้ไข' : NOW_LABEL[s.kind];
        const tone = red ? TONE.late : back ? TONE.revise : null;
        return (
          <li key={i} className="flex-1 flex flex-col items-center text-center relative min-w-0" aria-current={active ? 'step' : undefined}>
            {/* The line runs up to the current step (mockup: "เส้นต้องวิ่งถึงขั้นปัจจุบัน"). */}
            {i > 0 && <span aria-hidden className="absolute top-3.5 h-0.5 -translate-y-1/2 rounded-full" style={{ left: 'calc(-50% + 16px)', right: 'calc(50% + 16px)', backgroundColor: i <= viewPos ? TONE.done.dot : 'var(--color-line)' }} />}
            <span className={`relative z-1 w-7 h-7 rounded-full flex items-center justify-center text-[12.5px] font-bold ${
              done || tone ? 'text-white' : active ? 'bg-brand text-white sz-beat shadow-[0_0_0_4px_var(--color-brand-soft)]' : 'bg-white border-[1.5px] border-line-2 text-ink-3'
            }`} style={done ? { backgroundColor: TONE.done.dot } : tone ? { backgroundColor: tone.dot, boxShadow: `0 0 0 4px ${tone.bg}` } : undefined}>
              {done ? <Check size={14} strokeWidth={3} /> : back ? <RotateCcw size={13} /> : i + 1}
            </span>
            <span className={`mt-1.5 px-1 text-[12.5px] font-semibold leading-tight ${active || done ? 'text-ink' : 'text-ink-3'}`}
              style={tone ? { color: tone.fg } : finished && s.kind === 'end' ? { color: TONE.done.fg } : undefined}>{label}</span>
            {red
              ? <span className="mt-0.5 px-1.5 rounded-md text-[11.5px] font-medium" style={{ color: TONE.late.fg, backgroundColor: TONE.late.bg }}>ล่าช้า {-daysUntil(task.dueDateISO!)} วัน</span>
              : who && <span className="text-[11.5px] text-ink-3 truncate max-w-full px-1">{who}</span>}
          </li>
        );
      })}
    </ol>
  );

  const sent = (task.submissionNote || submissionDocs.length > 0) && (
    <div className="space-y-2">
      <p className="text-[12.5px] font-semibold text-ink">สิ่งที่ส่งมา</p>
      {task.submissionNote && <p className="text-[13.5px] text-ink whitespace-pre-wrap rounded-[10px] bg-soft px-3.5 py-2.5"><LinkText text={task.submissionNote} /></p>}
      {task.submissionNote && <LinkPreviews text={task.submissionNote} />}
      <FileList docs={submissionDocs} />
    </div>
  );
  const sentBackNote = revising && task.reviewNote && (
    <div className="flex items-start gap-2.5 rounded-[10px] bg-[#FEF6EC] px-3.5 py-3">
      <AlertTriangle size={17} className="text-[#B45309] shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-[#92400E]">ต้องแก้ไข</p>
        <p className="text-[13px] text-ink whitespace-pre-wrap break-words"><LinkText text={task.reviewNote} /></p>
        <LinkPreviews text={task.reviewNote} />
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
  // หัวหน้าไม่อนุมัติ: nothing starts, gets sent or passes until the head changes it to อนุมัติ.
  // + ตั้งค่าโครงการ → อนุมัติงานก่อนเริ่ม: waiting for / refused by an executive blocks the same way.
  const execBlocked = task.execOk === 'wait' || task.execOk === 'no';
  const ackBlocked = task.ackStatus === 'no' || execBlocked;
  const ACK_BLOCKED = task.execOk === 'wait' ? 'รอผู้บริหารอนุมัติก่อนเริ่มงาน' : task.execOk === 'no' ? 'ผู้บริหารไม่อนุมัติ · เริ่มหรือส่งงานนี้ไม่ได้' : `${task.ackHeadId ? 'หัวหน้า' : 'ผู้บริหาร'}ไม่อนุมัติ · เริ่มหรือส่งงานนี้ไม่ได้`;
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
    } else if (ackBlocked) {
      body = sentBackNote;
      footLeft = ACK_BLOCKED;
    } else if (gated) {
      footLeft = 'โครงการยังไม่ได้รับอนุมัติ · ส่งงานได้หลังผู้บริหารอนุมัติ';
    } else if (noReviewer) {
      // ไม่มีผู้ตรวจ: allow attaching files/links + optional summary note before marking done.
      body = (
        <div className="space-y-3.5">
          {sentBackNote}
          <TaskSubmitForm
            key={task.id + '-self'}
            formId={formId}
            task={task}
            employees={employees}
            documents={documents}
            projectDocFolderId={project?.docFolderId}
            projectMemberIds={project ? [...project.ownerEmployeeIds, ...(project.memberEmployeeIds ?? [])] : undefined}
            currentUserId={me}
            currentUserName={currentUser ? displayName(currentUser) : 'ผู้ใช้งานปัจจุบัน'}
            onAddDocument={handleAddDocument}
            allowNoReviewer
            onSubmit={(id, u) => handleTaskAction(id, 'close_self', { note: u.submissionNote, fileIds: u.submissionFileIds }).then(() => undefined)}
            onBusyChange={setBusy}
            onDone={() => onNotice(toExec ? 'ส่งให้ผู้บริหารอนุมัติแล้ว' : 'ส่งงานและปิดงานแล้ว')}
          />
        </div>
      );
      footBtns = (
        <>
          {task.status === 'todo' && <button type="button" className={BTN} disabled={busy} onClick={start}><Play size={15} /> เริ่มทำงาน</button>}
          <button type="submit" form={formId} className={BTN_PRI} disabled={busy}>
            {toExec ? <Send size={15} /> : <Check size={15} />} {busy ? 'กำลังบันทึก…' : toExec ? 'ส่งให้ผู้บริหารอนุมัติ' : 'ส่งงาน / เสร็จแล้ว'}
          </button>
        </>
      );
      footLeft = toExec ? 'ไม่มีผู้ตรวจ · ส่งต่อผู้บริหารอนุมัติ' : 'ไม่มีผู้ตรวจ · แนบไฟล์และปิดงานเองได้';
    } else if (task.status === 'todo' && !revising && topicFromExec && !task.acceptedAt) {
      // หัวข้อจากผู้บริหาร: the head first says they've got it — then does it or splits it.
      footLeft = 'หัวข้อจากผู้บริหาร · กดรับงานเพื่อแจ้งว่าได้รับแล้ว';
      footBtns = <button type="button" className={BTN_PRI} disabled={busy} onClick={() => asked('accept', () => handleTaskAction(task.id, 'accept').then(() => undefined), 'รับงานแล้ว')}><Check size={15} /> รับงาน</button>;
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
            onSubmit={(id, u) => handleTaskAction(id, 'submit', { note: u.submissionNote, fileIds: u.submissionFileIds, keepFileIds: u.submissionFileIds, reviewerIds: u.reviewerEmployeeIds }).then(() => undefined)}
            onBusyChange={setBusy}
            onDone={() => onNotice(`ส่งงานแล้ว · รอ${to || 'ผู้ตรวจ'}ตรวจ`)}
          />
        </div>
      );
      footLeft = to ? <>ส่งให้ <b className="font-semibold text-ink">{to}</b>{task.isImportant ? ' → ผู้บริหาร' : ''}</> : null;
      footBtns = (
        <>
          {task.status === 'todo' && !revising && topicFromExec && onSplit && (
            <button type="button" className={BTN} disabled={busy} onClick={onSplit}><ListTree size={15} /> แตกงาน</button>
          )}
          {task.status === 'todo' && !revising && (
            <button type="button" className={BTN} disabled={busy} onClick={start}><Play size={15} /> {topicFromExec ? 'เริ่มทำเอง' : 'เริ่มทำงาน'}</button>
          )}
          <button type="submit" form={formId} className={BTN_PRI} disabled={busy}><Send size={15} /> {busy ? 'กำลังส่ง…' : revising ? 'แก้ไขและส่งใหม่' : 'ส่งงาน'}</button>
        </>
      );
    }
  } else if (current.kind === 'review') {
    body = sent || rejectBox ? <div className="space-y-3.5">{sent}{rejectBox}</div> : null;
    if (canAct && ackBlocked) footLeft = ACK_BLOCKED;
    else if (canAct) footBtns = decideBtns(<button type="button" className={BTN_PRI} disabled={busy} onClick={pass}><Check size={15} /> {passLabel}</button>);
    else if (task.assigneeEmployeeIds.includes(me)) {
      // ดึงงานคืน: the doer takes it back (wrong file etc.) while the reviewer hasn't checked it yet.
      footLeft = <>รอ <b className="font-semibold text-ink">{actor}</b> ตรวจ · ส่งผิด? ดึงคืนไปแก้ได้</>;
      footBtns = <button type="button" className={BTN} disabled={busy} onClick={withdraw}><Undo2 size={15} /> ดึงงานคืน</button>;
    }
    else footLeft = <>ตอนนี้อยู่ที่ <b className="font-semibold text-ink">{actor}</b> · ขั้นนี้คุณไม่ต้องทำอะไร</>;
  } else {
    body = sent || rejectBox ? <div className="space-y-3.5">{sent}{rejectBox}</div> : null;
    if (canAct && ackBlocked) footLeft = ACK_BLOCKED;
    else if (canAct) footBtns = decideBtns(<button type="button" className={BTN_PRI} disabled={busy} onClick={approve}><Check size={15} /> อนุมัติ</button>);
    else footLeft = <>ตอนนี้อยู่ที่ <b className="font-semibold text-ink">{actor}</b> · ขั้นนี้คุณไม่ต้องทำอะไร</>;
  }

  const subtasks = projectTasks.filter((t) => t.parentTaskId === task.id);
  if (subtasks.length > 0) {
    const doneCount = subtasks.filter((s) => s.status === 'done').length;
    const allDone = doneCount === subtasks.length;
    const pct = Math.round((doneCount / subtasks.length) * 100);
    return (
      <div className="space-y-4">
        <AckNote task={task} onNotice={onNotice} />
        <section className="rounded-[14px] border border-line bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-[13.5px] font-bold text-ink">ความคืบหน้างานย่อย</h4>
              <p className="text-[12px] text-ink-3">ติดตามและส่งงานได้จากงานย่อยแต่ละรายการด้านล่าง</p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className={`text-[13px] font-semibold tabular-nums ${allDone ? 'text-[#0F9D58]' : 'text-ink'}`}>
                {doneCount} / {subtasks.length} เสร็จแล้ว
              </span>
              <div className="w-24 h-2 rounded-full bg-soft-2 overflow-hidden" aria-hidden>
                <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, backgroundColor: allDone ? '#0F9D58' : '#0066FF' }} />
              </div>
            </div>
          </div>
          <ul className="divide-y divide-line border-t border-line -mx-4 px-4">
            {subtasks.map((sub) => {
              const st = resolveTaskDisplayStatus(sub.status, sub.startDateISO);
              const color = TASK_STATUS_COLOR[st];
              const subDoer = sub.assigneeEmployeeIds.map((id) => employees.find((e) => e.id === id)).filter((e): e is Employee => !!e);
              return (
                <li key={sub.id}>
                  <button
                    type="button"
                    onClick={() => openTaskPopup(sub.id)} data-task-id={sub.id}
                    className="w-full flex items-center justify-between gap-3 py-2.5 text-left hover:bg-soft/70 -mx-2 px-2 rounded-lg cursor-pointer transition-colors"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-medium text-ink truncate">{sub.title}</span>
                      {subDoer.length > 0 && <span className="block text-[11.5px] text-ink-3 truncate">{subDoer.map(displayName).join(', ')}</span>}
                    </span>
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold shrink-0" style={{ backgroundColor: `${color}14`, color }}>
                      {TASK_STATUS_LABEL[st]}
                    </span>
                    <ChevronRight size={15} className="text-ink-3 shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        {footerEl && createPortal(
          <span className={`min-w-0 text-[13px] ${allDone ? 'text-[#15803D] font-semibold inline-flex items-center gap-1.5' : 'text-ink-3'}`}>
            {allDone ? <><CheckCircle2 size={16} /> งานย่อยเสร็จครบทั้งหมดแล้ว ({doneCount}/{subtasks.length})</> : `ความคืบหน้านับจากงานย่อย (${doneCount}/${subtasks.length} เสร็จแล้ว)`}
          </span>,
          footerEl,
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <AckNote task={task} onNotice={onNotice} />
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
          {footBtns && <span className="flex flex-wrap items-center justify-end gap-2 ml-auto">{footBtns}</span>}
        </>,
        footerEl,
      )}
    </div>
  );
}
