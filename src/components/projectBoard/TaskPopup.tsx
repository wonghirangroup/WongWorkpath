import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarClock, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, FolderInput, Flag, Globe, ListTree, MoreHorizontal, Pencil, Play, Plus, RotateCcw, Share2, Trash2, Undo2, UserRoundCog, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { LinkedDoc, Employee } from '../../types';
import { attachedFilesOf } from '../../lib/docFiles';
import { ProjectTaskItem } from './types';
import { backTaskPopup, closeTaskPopup, openTaskPopup, takeTaskFocus, useTaskPopupActions, useTaskPopupBackId, useTaskPopupId } from '../../lib/taskPopup';
import { useTaskKeys } from '../../lib/useTaskKeys';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { useConfirm } from '../../context/ConfirmContext';
import { openStandaloneTask } from './StandaloneTaskHost';
import { isOwner, resolveValidIds } from '../../lib/ownership';
import { displayName } from '../../lib/people';
import { TASK_STATUS_COLOR, resolveTaskDisplayStatus } from './statusMeta';
import TaskWorkflowView, { TaskHistory, useTaskFlow } from './TaskWorkflowView';
import TaskComments, { mentionableFor } from './TaskComments';
import { DocRow } from './DocRow';
import { ImageThumbs, isImageDoc } from '../ui/ImageViewer';
import EmployeeAvatar from '../EmployeeAvatar';
import Tooltip from '../Tooltip';
import DeadlineReminderField, { useSavedReminder } from '../DeadlineReminderField';
import { isSameDayDeadline, minuteReminderLimit, reminderLimit } from '../../lib/deadlineReminders';
import { isImportant } from '../home/HomeParts';
import { BTN, BTN_PRI, NOT_READY, TONE } from '../ui/wp';
import { ApiError, TaskRequest, fetchTaskRequests } from '../../lib/api';
import PeoplePicker from '../ui/PeoplePicker';
import { formatThaiDateShort } from '../../lib/datetime';
import { AckChip } from './TaskAck';
import { CompanyTags } from '../ui/CompanyTags';
import MoveTaskDialog from './MoveTaskDialog';
import TaskAttachments from './TaskAttachments';
import TaskUpdates, { ProblemChip } from './TaskUpdates';
import { hasNews } from '../../lib/taskNews';
import { useReviewTemplates } from '../../lib/reviewTemplates';
import { justLoaded, preloadTaskDetail, rememberTaskRequests, takeTaskRequests } from '../../lib/taskDetailCache';
import LinkText from '../ui/LinkText';
import { LinkPreviews } from '../ui/LinkPreview';
import { stepConfirm } from '../../lib/stepConfirm';

// The one task popup (mockup 2569-11-30). Header: เลขงาน · โปรเจกต์ · small tags, the title, then the status
// and who it waits for on one line; ✎ edit, ⋯ (everything else), ×. Body: left = route + what to fill in +
// comments; right = details, checklist, files, subtasks, history. Footer: the next step's button, always
// pinned (TaskWorkflowView portals into it). Open it with openTaskPopup(id) from anywhere.


// My own reminder for this task — personal, saved on the spot, no approval (CLAUDE.md §8.4).
function TaskReminder({ task, isAssignee }: { task: ProjectTaskItem; isAssignee: boolean }) {
  const sameDay = isSameDayDeadline(task.startDateISO, task.dueDateISO);
  const saved = useSavedReminder('task', task.id, sameDay);
  if (!task.dueDateISO || task.status === 'done' || !isAssignee) return null;
  return (
    <div className="mt-3 pt-3 border-t border-line">
      <p className="text-ink-3 text-[12px] mb-1">เตือนฉันก่อนกำหนดส่ง</p>
      <DeadlineReminderField
        {...saved}
        limit={reminderLimit(task.startDateISO, task.dueDateISO)}
        minuteMode={sameDay}
        minuteLimit={sameDay && task.dueTime ? minuteReminderLimit(task.dueDateISO, task.dueTime) : null}
        deadlineWord="กำหนดส่ง"
        note="บันทึกทันที"
      />
    </div>
  );
}

const box = 'rounded-[14px] border border-line bg-white p-4';
const h4 = 'text-[13px] font-bold text-ink mb-2.5';
const iconBtn = 'w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer';
// งานของฉัน's bottom bar: เริ่มงาน (start, ผู้ใช้ 23 ธ.ค.: ต้องกดเริ่มก่อนเหมือนงานอื่น) → เสร็จแล้ว (close_self) ↔ ทำต่อ (reopen — the doer may, no reason needed when nobody reviews).
// Someone else's งานของฉัน (ผู้ใช้ 23 ธ.ค. 2569: งานใครงานมัน) — read only, just ปิด. The server refuses
// close_self / reopen from anyone but the doer anyway.
function SelfWorkBar({ task, onNotice, ownerName }: { task: ProjectTaskItem; onNotice: (msg: string) => void; ownerName?: string }) {
  const { handleTaskAction } = useAppData();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = task.status === 'done';
  const notStarted = task.status === 'todo';
  if (ownerName !== undefined) return (
    <>
      <span className="text-[12.5px] text-ink-3">งานของ {ownerName} · ดูได้อย่างเดียว</span>
      <button type="button" className={BTN} onClick={closeTaskPopup}>ปิด</button>
    </>
  );
  const step = done ? 'reopen_self' : notStarted ? 'start' : 'close_self';
  const go = async () => {
    if (!(await confirm(stepConfirm(step, task.title)))) return;
    setBusy(true); setError('');
    try {
      await handleTaskAction(task.id, done ? 'reopen' : notStarted ? 'start' : 'close_self', done ? {} : undefined);
      onNotice(done ? 'กลับมาทำต่อแล้ว' : notStarted ? 'เริ่มงานแล้ว' : 'เสร็จแล้ว');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };
  return (
    <>
      <span className={`text-[12.5px] ${error ? 'text-[#B42318]' : 'text-ink-3'}`} role={error ? 'alert' : undefined}>{error || 'งานของคุณเอง · ย้ายเข้าโครงการได้ที่ ⋯'}</span>
      {done
        ? <button type="button" className={BTN} disabled={busy} onClick={go}><RotateCcw size={15} /> ทำต่อ</button>
        : notStarted
          ? <button type="button" className={BTN_PRI} disabled={busy} onClick={go}><Play size={15} /> เริ่มงาน</button>
          : <button type="button" className={BTN_PRI} disabled={busy} onClick={go}><Check size={15} /> เสร็จแล้ว</button>}
    </>
  );
}

const urgencyWord = (p?: number | null) => (p == null ? '—' : p <= 2 ? 'สูง' : p >= 4 ? 'ต่ำ' : 'กลาง');

type MenuItem = { key: string; label: string; Icon: typeof Flag; onClick?: () => void; notReady?: boolean; danger?: boolean };

export default function TaskPopup() {
  const taskId = useTaskPopupId();
  const backId = useTaskPopupBackId();
  const actions = useTaskPopupActions();
  const { projectTasks, projects, employees, documents, currentUser, handleUpdateProjectTask, handleTaskAction, handleDeleteProjectTask, setTaskSelectedProjectId, orgDivisions, taskNews, markTaskSeen } = useAppData();
  // One small form at a time above the body: เปิดงานใหม่ · ขอเลื่อน · ขอคืนงาน · เปลี่ยนคนทำ · ลบ (เหตุผล) · ย้ายเข้าโครงการ · ไม่อนุมัติคำขอ.
  type Form = 'reopen' | 'ext' | 'give' | 'reassign' | 'cancel' | 'move' | 'decline_ext' | 'decline_give' | 'relay' | 'relay_back' | 'split';
  const [form, setForm] = useState<Form | null>(null);
  // Comments + history load BEFORE the card shows, so it opens complete (cap 0.6 s so a slow network never stalls it · usually already loaded on hover).
  const [readyId, setReadyId] = useState<string | null>(null);
  useEffect(() => {
    if (!taskId) { setReadyId(null); return; }
    let live = true;
    Promise.race([preloadTaskDetail(taskId), new Promise((r) => setTimeout(r, 600))]).then(() => { if (live) setReadyId(taskId); });
    return () => { live = false; };
  }, [taskId]);
  // จุดแดง: opening the task clears its dot (and its notifications count as read) — again if something new lands while open.
  const openNews = taskId ? hasNews(taskNews[taskId]) : false;
  useEffect(() => { if (taskId && readyId === taskId) markTaskSeen(taskId); }, [taskId, readyId, openNews]); // eslint-disable-line react-hooks/exhaustive-deps
  // แตกงาน rows: title + doer + 🚩 each.
  type SplitRow = { title: string; ids: string[]; important: boolean };
  const [splitRows, setSplitRows] = useState<SplitRow[]>([]);
  const [date, setDate] = useState('');
  const [pickId, setPickId] = useState<string[]>([]);
  const [moveTo, setMoveTo] = useState('');
  const [moveOpen, setMoveOpen] = useState(false);
  const { templates: reviewTemplates } = useReviewTemplates();
  const [requests, setRequests] = useState<TaskRequest[]>([]);
  const confirm = useConfirm();
  const keys = useTaskKeys();
  const navigate = useNavigate();
  useEscapeToClose(Boolean(taskId), closeTaskPopup);
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);
  const [notice, setNotice] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setMenuOpen(false); setReopening(false); setReason(''); setNotice(''); setFormError(''); setForm(null); setDate(''); setPickId([]); setMoveTo(''); }, [taskId]);
  // ลบ from a project table row on a task that was worked on → open straight on the ลบงาน (เหตุผล) form.
  useEffect(() => {
    if (taskId && readyId === taskId && takeTaskFocus(taskId, 'delete')) { setForm('cancel'); setReason(''); setFormError(''); }
  }, [readyId, taskId]);
  const taskVersion = taskId ? projectTasks.find((t) => t.id === taskId)?.dueDateISO + '|' + projectTasks.find((t) => t.id === taskId)?.assigneeEmployeeIds.join() : '';
  useEffect(() => {
    if (!taskId) return;
    const ready = takeTaskRequests(taskId);
    setRequests(ready ?? []);
    if (ready && justLoaded(taskId)) return;
    let live = true;
    fetchTaskRequests(taskId).then((r) => { rememberTaskRequests(taskId, r); if (live) setRequests(r); }).catch(() => {});
    return () => { live = false; };
  }, [taskId, taskVersion]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(t); }, [notice]);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const task = taskId ? projectTasks.find((t) => t.id === taskId) : undefined;
  const project = task ? projects.find((p) => p.id === task.projectId) : undefined;
  const flow = useTaskFlow(task);
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const pick = (ids?: string[]) => (ids ?? []).map((id) => byId.get(id)).filter((e): e is Employee => !!e);
  const me = currentUser?.id ?? '';
  const isExec = currentUser?.accountType === 'executive';

  const content = (() => {
    if (!task || !flow) return null;
    const status = resolveTaskDisplayStatus(task.status, task.startDateISO);
    // Status in the shared soft colours (mockup): ต้องแก้ไข when it came back.
    // งานของฉัน (ผู้ใช้ 2569-12-09): a งานเดี่ยว I made for myself with nobody checking it — a place to work, not a
    // workflow. No steps / requests / timing; just details, files, checklist and เสร็จแล้ว ↔ ทำต่อ. Moving it into a
    // project turns it into a normal in-progress task there (server moveFields).
    const selfWork = !task.projectId && !task.parentTaskId && !task.isImportant && (task.reviewerEmployeeIds ?? []).length === 0
      && task.assigneeEmployeeIds.every((id) => id === task.creatorEmployeeId);
    // Only the doer works it — anyone else sees it as someone else's task (ผู้ใช้ 23 ธ.ค. 2569).
    const selfMine = selfWork && task.assigneeEmployeeIds.includes(currentUser?.id ?? '');
    const selfOwner = byId.get(task.creatorEmployeeId ?? '');
    const pill = selfWork ? (status === 'done' ? { l: 'เสร็จแล้ว', ...TONE.done } : status === 'todo' ? { l: 'ยังไม่เริ่ม', ...TONE.draft } : { l: 'กำลังทำ', ...TONE.work }) : flow.revising ? { l: 'ต้องแก้ไข', ...TONE.revise } : status === 'done' ? { l: 'เสร็จแล้ว', ...TONE.done } : status === 'review' ? { l: 'รอตรวจ', ...TONE.review } : status === 'blocked' ? { l: 'ติดปัญหา', ...TONE.late } : status === 'todo' ? { l: task.acceptedAt ? 'รับงานแล้ว' : 'ยังไม่เริ่ม', ...TONE.draft } : { l: 'กำลังทำ', ...TONE.work };
    const subtasks = projectTasks.filter((t) => t.parentTaskId === task.id);
    const parent = task.parentTaskId ? projectTasks.find((t) => t.id === task.parentTaskId) : undefined;
    const backTask = backId ? projectTasks.find((t) => t.id === backId) : undefined;
    const files = attachedFilesOf(task, documents);
    const chk = task.checklist ?? [];
    const owners = project ? resolveValidIds(project.ownerEmployeeIds, employees) : [];
    const isAssignee = task.assigneeEmployeeIds.includes(me);
    const isReviewer = (task.reviewerEmployeeIds ?? []).includes(me);
    const isProjectOwner = project ? isOwner(owners, me) : false;
    // งานเดี่ยว: its creator edits / deletes it (there's no project page to register those actions).
    const standalone = !task.projectId;
    const isCreator = task.creatorEmployeeId === me;
    // งานใครงานมัน (ผู้ใช้ 23 ธ.ค. 2569): only the doer edits / deletes / moves / ticks it (nobody assigned yet = whoever made it) ·
    // Super Admin still may. Project owners, creators who handed it out and executives just follow it.
    const isDoer = task.assigneeEmployeeIds.length > 0 ? isAssignee : isCreator;
    const canTick = isDoer;
    // Who answers requests / reassigns / deletes with history — mirrors managesTask() on the server.
    // ผู้บริหาร (ผู้ใช้ 9 ธ.ค.): no blanket rights on tasks any more — they follow work, and edit / reassign / delete
    // only tasks they're part of (made it, handed it down, own the project). Being the reviewer still lets them
    // review/answer requests, not delete.
    const manages = isCreator || isReviewer || isProjectOwner || task.fromExecutiveId === me;
    const managesEdit = isCreator || (isReviewer && !isExec) || isProjectOwner || task.fromExecutiveId === me;
    // superadmin: edit / reassign / delete any task it can see (private ones never reach it) — not workflow steps.
    const isSuper = currentUser?.accountType === 'superadmin';
    // Started, sent or reviewed already → deleting keeps its history (a reason is required).
    const worked = task.status !== 'todo' || Boolean(task.submissionFileIds?.length);
    const soleMine = (task.reviewerEmployeeIds ?? []).length === 0 && task.assigneeEmployeeIds.every((a) => a === me) && (task.assigneeEmployeeIds.length > 0 || task.creatorEmployeeId === me);
    const openForm = (f: Form) => {
      setForm(f); setReason(''); setFormError(''); setDate(task.dueDateISO ?? ''); setPickId([]); setMoveTo('');
      if (f === 'split') setSplitRows([{ title: '', ids: [], important: false }, { title: '', ids: [], important: false }]);
    };
    // หัวข้อจากผู้บริหาร: its doer (the head) may split it into subtasks for anyone in the company.
    const topicFromExec = Boolean(task.fromExecutiveId) && !task.parentTaskId;
    const canSplit = topicFromExec && isAssignee && ['todo', 'in_progress', 'blocked'].includes(task.status);
    const splitPeople = employees.filter((e) => e.accountType !== 'executive' && e.isActive !== false);
    const splitOk = splitRows.length > 0 && splitRows.every((r) => r.title.trim() && r.ids.length === 1);
    const run = async (action: Parameters<typeof handleTaskAction>[1], body: Parameters<typeof handleTaskAction>[2], ok: string) => {
      if (busy) return;
      setBusy(true); setFormError('');
      try {
        await handleTaskAction(task.id, action, body);
        if (action === 'cancel') { closeTaskPopup(); return; }
        setForm(null); setReason(''); setNotice(ok);
        setRequests(await fetchTaskRequests(task.id));
      } catch (err) {
        setFormError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      } finally { setBusy(false); }
    };
    // Requests left open on a task that's already finished (closed before this fix) aren't shown.
    const closed = task.status === 'done';
    const pendingExt = closed ? undefined : requests.find((r) => r.kind === 'extension' && r.status === 'pending');
    const pendingGive = closed ? undefined : requests.find((r) => r.kind === 'give_back' && r.status === 'pending');
    const team = project ? Array.from(new Set([...project.ownerEmployeeIds, ...project.memberEmployeeIds])) : employees.map((e) => e.id);
    // ส่งต่อแผนก: the leg's head hands it to someone in their own ฝ่าย — who joins the project by themselves.
    const relayLegs = task.relayLeg !== undefined ? task.relayLegs ?? [] : [];
    const legDivision = relayLegs[task.relayLeg ?? 0]?.division;
    const teamPeople = legDivision
      ? pick(Array.from(new Set([...team, ...employees.filter((e) => e.division === legDivision).map((e) => e.id)]))).filter((e) => e.accountType !== 'executive')
      : pick(team).filter((e) => e.accountType !== 'executive' || !project);
    const lastDivision = relayLegs.length ? relayLegs[relayLegs.length - 1].division : byId.get(task.assigneeEmployeeIds[0] ?? '')?.division ?? '';
    const relayChoices = orgDivisions.filter((d) => (d.headEmployeeId || d.deputyEmployeeId) && d.name !== lastDivision);
    const done = task.status === 'done';
    // แก้ไขงาน / ลบงาน (ผู้ใช้ 9 ธ.ค.: คนอื่นไม่ควรเห็นปุ่มแก้ไขงานที่ไม่ใช่ของตัวเอง): whoever made it, does it, owns the
    // project or handed it down, and Super Admin (executives only when they're one of those). Everyone else just reads (and comments).
    const canEditTask = isDoer || isSuper;
    const canDeleteTask = isDoer || isSuper;
    const projectActions = actions && actions.projectId === task.projectId ? actions : null;
    const fromExec = byId.get(task.creatorEmployeeId ?? '')?.accountType === 'executive';
    const templateName = task.templateId ? reviewTemplates?.find((x) => x.id === task.templateId)?.name : undefined;
    const toggle = (i: number) => {
      const next = chk.map((c, j) => (j === i ? { ...c, done: !c.done } : c));
      void handleUpdateProjectTask(task.id, { checklist: next });
    };
    const goProject = () => { closeTaskPopup(); setTaskSelectedProjectId(task.projectId); navigate('/tasks'); };

    // ⋯ — only what this person may do. Items the server can't do yet stay visible but disabled (NOT_READY).
    const menu: MenuItem[] = [
      ...(canSplit ? [{ key: 'split', label: 'แตกงานให้ทีม', Icon: ListTree, onClick: () => openForm('split') }] : []),
      ...(projectActions && !done && canEditTask ? [{ key: 'sub', label: 'เพิ่มงานย่อย', Icon: Plus, onClick: () => projectActions.onAddSubtask(task) }] : []),
      // 🚩 executives and project owners, never on their own task. Taking it off at the executive step = executives only.
      ...(task.visibility !== 'private' && (isExec || isProjectOwner) && !isAssignee && !(task.isImportant && task.reviewStage === 2 && !isExec) && (!done || !task.isImportant)
        ? [{ key: 'flag', label: task.isImportant ? 'ไม่ต้องให้ผู้บริหารตรวจ' : 'ให้ผู้บริหารตรวจด้วย', Icon: Flag, onClick: () => { void flagToggle(); } }] : []),
      // (ขอคืนงาน removed 2569-12-09 — confusing; say it in a comment and the assigner uses เปลี่ยนคนทำ.)
      ...(!done && isAssignee && !selfWork ? [{ key: 'ext', label: 'ขอเลื่อนกำหนดส่ง', Icon: CalendarClock, onClick: () => openForm('ext') }] : []),
      ...(!done && (managesEdit || isSuper) ? [{ key: 'reassign', label: 'เปลี่ยนคนทำ', Icon: UserRoundCog, onClick: () => openForm('reassign') }] : []),
      ...(standalone && isCreator && task.visibility === 'private' ? [{ key: 'public', label: 'เปลี่ยนเป็นสาธารณะ', Icon: Globe, onClick: () => { void run('make_public', {}, 'เปลี่ยนเป็นสาธารณะแล้ว'); } }] : []),
      ...(standalone && isCreator && !task.parentTaskId ? [{ key: 'move', label: 'ย้ายเข้าโครงการ', Icon: FolderInput, onClick: () => setMoveOpen(true) }] : []),
      ...(!done && !standalone && !task.parentTaskId && (isAssignee || (isReviewer && !isExec) || managesEdit) ? [{ key: 'relay', label: 'ส่งต่อให้แผนกอื่น', Icon: Share2, onClick: () => openForm('relay') }] : []),
      ...(!done && (task.relayLeg ?? 0) > 0 && (isAssignee || (isReviewer && !isExec)) ? [{ key: 'relay_back', label: 'ส่งกลับแผนกก่อนหน้า', Icon: Undo2, onClick: () => openForm('relay_back') }] : []),
      // เปิดงานใหม่ = a finished task turns out wrong → back to กำลังทำ (reason required). Only whoever checked it or
      // handed it down — not every executive (ผู้ใช้ 9 ธ.ค.).
      ...(done && (isReviewer || task.fromExecutiveId === me) ? [{ key: 'reopen', label: 'เปิดงานใหม่', Icon: RotateCcw, onClick: () => setReopening(true) }] : []),
      ...(worked && canDeleteTask ? [{ key: 'del', label: 'ลบงาน', Icon: Trash2, danger: true, onClick: () => openForm('cancel') }] : []),
      ...(!worked && projectActions && canDeleteTask ? [{ key: 'del', label: 'ลบงาน', Icon: Trash2, onClick: () => projectActions.onDelete(task), danger: true }] : []),
      ...(!worked && standalone && canDeleteTask ? [{ key: 'del', label: 'ลบงาน', Icon: Trash2, danger: true, onClick: () => { void (async () => {
        if (!(await confirm({ title: 'ลบงานนี้?', message: `"${task.title}" จะถูกลบถาวร`, confirmLabel: 'ลบงาน', tone: 'danger' }))) return;
        try { await handleDeleteProjectTask(task.id); closeTaskPopup(); } catch (err) { if (err instanceof ApiError && err.status === 409) openForm('cancel'); else setFormError(err instanceof ApiError ? err.message : 'ลบไม่สำเร็จ'); }
      })(); } }] : []),
    ];
    const flagToggle = async () => {
      if (!(await confirm(stepConfirm(task.isImportant ? 'unflag' : 'flag', task.title)))) return;
      try {
        await handleTaskAction(task.id, task.isImportant ? 'unflag' : 'flag');
        setNotice(task.isImportant ? 'เอาออกจากงานสำคัญแล้ว' : 'ตั้งเป็นงานสำคัญแล้ว · ผู้บริหารตรวจหลังผู้ตรวจ');
      } catch (err) {
        setNotice('');
        setFormError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ');
      }
    };
    const reopen = async () => {
      if (!reason.trim() || busy) return;
      setBusy(true); setFormError('');
      try {
        await handleTaskAction(task.id, 'reopen', { note: reason.trim() });
        setReopening(false); setReason(''); setNotice('เปิดงานใหม่แล้ว · ส่งกลับให้คนทำแก้ไข');
      } catch (err) {
        setFormError(err instanceof ApiError ? err.message : 'เปิดงานใหม่ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      } finally { setBusy(false); }
    };

    return (
      <>
        <header className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-4 pb-3.5 border-b border-line shrink-0">
          <div className="min-w-0">
            {backTask && (
              <button type="button" onClick={backTaskPopup} className="mb-1.5 -ml-1.5 inline-flex max-w-full items-center gap-0.5 h-7 pl-1 pr-2.5 rounded-lg text-[12.5px] font-semibold text-ink-3 hover:text-ink hover:bg-soft cursor-pointer">
                <ChevronLeft size={16} className="shrink-0" /> <span className="truncate">ย้อนกลับ · {backTask.title}</span>
              </button>
            )}
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] text-ink-3">
              <span className="tabular-nums">{keys.get(task.id)}</span>
              <span aria-hidden>·</span>
              {standalone ? <span>{selfMine ? 'งานของฉัน' : selfWork && selfOwner ? `งานของ ${displayName(selfOwner)}` : 'งานเดี่ยว'}</span> : projectActions ? <span className="truncate">{project?.title}</span> : (
                <button type="button" onClick={goProject} className="inline-flex items-center gap-0.5 hover:text-ink cursor-pointer truncate">{project?.title ?? 'โครงการ'} <ChevronRight size={13} /></button>
              )}
              {project && <CompanyTags ids={project.companyIds} />}
              {parent && <><span aria-hidden>·</span><button type="button" onClick={() => openTaskPopup(parent.id)} data-task-id={parent.id} className="hover:text-ink cursor-pointer truncate">งานหลัก: {parent.title}</button></>}
              {task.visibility === 'private' && <span className="ml-1 px-1.5 rounded-md bg-soft-2 text-ink-2 text-[11.5px] font-semibold">ส่วนตัว</span>}
              {task.routineId && <span className="ml-1 px-1.5 rounded-md bg-brand-soft text-brand-ink text-[11.5px] font-semibold" title="สร้างจากงานประจำ">งานประจำ</span>}
              {templateName && <span className="ml-1 px-1.5 rounded-md bg-soft-2 text-ink-2 text-[11.5px] font-semibold" title="หมวดงาน">{templateName}</span>}
              {fromExec && <span className="ml-1 px-1.5 rounded-md bg-brand-soft text-brand-ink text-[11.5px] font-semibold">จากผู้บริหาร</span>}
              {isImportant(task) && <span className="px-1.5 rounded-md border border-[#F3C1C8] bg-[#FDF2F3] text-[#B42318] text-[11.5px] font-semibold">สำคัญ</span>}
              <AckChip task={task} />
            </p>
            <h2 className="mt-0.5 text-[19px] font-bold text-ink leading-snug break-words">{task.title} <ProblemChip task={task} /></h2>
            <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px]">
              {subtasks.length > 0 ? (() => {
                const subDone = subtasks.filter((s) => s.status === 'done').length;
                const allSubDone = subDone === subtasks.length;
                const subTone = allSubDone ? TONE.done : TONE.work;
                return (
                  <>
                    <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[12px] font-semibold" style={{ backgroundColor: subTone.bg, color: subTone.fg }}>
                      <i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: subTone.dot }} />
                      {allSubDone ? 'เสร็จครบแล้ว' : 'เอกสารหลัก'}
                    </span>
                    <span className="text-ink-3 tabular-nums">งานย่อยเสร็จแล้ว {subDone}/{subtasks.length} งาน</span>
                  </>
                );
              })() : (
                <>
                  <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full text-[12px] font-semibold" style={{ backgroundColor: pill.bg, color: pill.fg }}>
                    <i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: pill.dot }} />{pill.l}
                  </span>
                  {task.ackStatus === 'no' ? <span className="text-ink-3">รอหัวหน้าเปลี่ยนเป็นอนุมัติ</span> : !flow.finished && !selfWork && <span className={flow.canAct ? 'font-semibold text-brand-ink' : 'text-ink-3'}>{flow.waiting}</span>}
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {((projectActions && canEditTask) || (standalone && (isCreator || isAssignee || isSuper))) && !done && (
              <Tooltip content="แก้ไขงาน"><button type="button" onClick={() => (projectActions ? projectActions.onEdit(task) : openStandaloneTask({ editTaskId: task.id }))} className={iconBtn} aria-label="แก้ไขงาน"><Pencil size={16} /></button></Tooltip>
            )}
            {menu.length > 0 && (
              <div ref={menuRef} className="relative">
                <button type="button" onClick={() => setMenuOpen((v) => !v)} className={`${iconBtn} ${menuOpen ? 'bg-soft' : ''}`} aria-label="คำสั่งเพิ่มเติม" aria-haspopup="menu" aria-expanded={menuOpen}><MoreHorizontal size={18} /></button>
                {menuOpen && (
                  <div role="menu" className="absolute right-0 top-full mt-1.5 z-40 w-60 rounded-xl border border-line bg-white p-1.5 shadow-[0_12px_32px_rgba(11,27,54,.16)]">
                    {menu.map((m, i) => (
                      <div key={m.key}>
                        {m.danger && i > 0 && <div className="my-1 border-t border-line" />}
                        <button type="button" role="menuitem" disabled={m.notReady} title={m.notReady ? NOT_READY : undefined}
                          onClick={() => { setMenuOpen(false); m.onClick?.(); }}
                          className={`w-full flex items-center gap-2.5 h-9 px-2.5 rounded-lg text-left text-[13px] ${m.notReady ? 'text-ink-3 cursor-not-allowed' : m.danger ? 'text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer' : 'text-ink hover:bg-soft cursor-pointer'}`}>
                          <m.Icon size={15} className="shrink-0" />
                          <span className="flex-1">{m.label}</span>
                          {m.notReady && <small className="text-[11px] text-ink-3">ยังไม่เปิด</small>}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button type="button" onClick={closeTaskPopup} className={iconBtn} aria-label="ปิด"><X size={19} /></button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5 bg-soft">
          <AnimatePresence>
            {notice && (
              <motion.p role="status" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="mb-4 flex items-center gap-2 rounded-[10px] bg-[#E7F6EC] text-[#15803D] px-3.5 py-2.5 text-[13px] font-semibold">
                <CheckCircle2 size={16} /> {notice}
              </motion.p>
            )}
          </AnimatePresence>
          {relayLegs.length > 1 && (
            <section className={`${box} mb-4 flex flex-wrap items-center gap-1.5`} aria-label="เส้นทางส่งต่อแผนก">
              <Share2 size={15} className="text-ink-3 mr-0.5" />
              {relayLegs.map((l, i) => (
                <span key={i} className="inline-flex items-center gap-1.5">
                  {i > 0 && <ChevronRight size={14} className="text-ink-3" />}
                  <span className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[12.5px] ${i === task.relayLeg && !done ? 'bg-brand-soft text-brand-ink font-semibold' : l.passedAt || done ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-soft text-ink-3'}`}>
                    {(l.passedAt || done) && i !== task.relayLeg && <Check size={12} />}{l.division}
                  </span>
                </span>
              ))}
            </section>
          )}
          {(pendingExt || pendingGive) && (
            <section className={`${box} mb-4 space-y-2`}>
              {[pendingExt, pendingGive].filter((r): r is TaskRequest => !!r).map((r) => {
                const who = byId.get(r.requesterId);
                const mine = r.requesterId === me;
                return (
                  <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2.5 rounded-[10px] bg-[#FEF6EC] px-3.5 py-2.5">
                    <Clock size={16} className="shrink-0 text-[#B45309]" />
                    <p className="min-w-0 flex-1 text-[13px] text-ink">
                      <b className="font-semibold">{r.kind === 'extension' ? `ขอเลื่อนกำหนดส่งเป็น ${formatThaiDateShort(r.newDueDate ?? '')}` : 'ขอคืนงาน'}</b>
                      <span className="text-ink-3"> · {mine ? 'รอคำตอบ' : who ? displayName(who) : ''} · {r.reason}</span>
                    </p>
                    {manages && !mine && (
                      <span className="flex gap-2 shrink-0">
                        <button type="button" className={BTN} disabled={busy} onClick={() => openForm(r.kind === 'extension' ? 'decline_ext' : 'decline_give')}>ไม่อนุมัติ</button>
                        {r.kind === 'extension'
                          ? <button type="button" className={BTN_PRI} disabled={busy} onClick={() => { void run('decide_extension', { approve: true }, 'อนุมัติเลื่อนกำหนดส่งแล้ว'); }}>อนุมัติ</button>
                          : <button type="button" className={BTN_PRI} disabled={busy} onClick={() => openForm('reassign')}>เปลี่ยนคนทำ</button>}
                      </span>
                    )}
                  </div>
                );
              })}
            </section>
          )}
          {moveOpen && <MoveTaskDialog taskId={task.id} onClose={() => setMoveOpen(false)} onDone={setNotice} />}
          {form && form !== 'reopen' && (() => {
            const cfg = {
              ext: { title: 'ขอเลื่อนกำหนดส่ง', need: 'เหตุผล', ok: !!date && !!reason.trim(), btn: 'ส่งคำขอ', go: () => run('request_extension', { date, note: reason.trim() }, 'ส่งคำขอเลื่อนแล้ว') },
              give: { title: 'ขอคืนงาน', need: 'เหตุผล', ok: !!reason.trim(), btn: 'ส่งคำขอ', go: () => run('request_give_back', { note: reason.trim() }, 'ส่งคำขอคืนงานแล้ว') },
              reassign: { title: 'เปลี่ยนคนทำ', need: '', ok: pickId.length === 1, btn: 'เปลี่ยนคนทำ', go: () => run('reassign', { to: pickId[0] }, 'เปลี่ยนคนทำแล้ว') },
              // Your own work (only you do it, nobody reviews) → reason optional, same as the server (ผู้ใช้ 2569-12-21).
              cancel: soleMine
                ? { title: 'ลบงาน · ย้ายไปถังขยะ กู้คืนได้', need: 'เหตุผล · ไม่บังคับ', ok: true, btn: 'ลบงาน', go: () => run('cancel', { note: reason.trim() || undefined }, 'ลบงานแล้ว') }
                : { title: 'ลบงาน · เก็บประวัติไว้', need: 'เหตุผล', ok: !!reason.trim(), btn: 'ลบงาน', go: () => run('cancel', { note: reason.trim() }, 'ลบงานแล้ว') },
              decline_ext: { title: 'ไม่อนุมัติเลื่อนกำหนดส่ง', need: 'เหตุผล', ok: !!reason.trim(), btn: 'ยืนยัน', go: () => run('decide_extension', { approve: false, note: reason.trim() }, 'แจ้งผลแล้ว') },
              split: { title: 'แตกงานให้ทีม', need: '', ok: splitOk, btn: `สร้าง ${splitRows.length} งานย่อย`,
                go: () => run('split', { items: splitRows.map((r) => ({ title: r.title.trim(), assigneeId: r.ids[0], important: r.important })) }, `สร้าง ${splitRows.length} งานย่อยแล้ว · คุณเป็นผู้ตรวจ`) },
              relay: { title: 'ส่งต่อให้แผนกอื่น', need: '', ok: !!moveTo, btn: 'เพิ่มแผนก', go: () => run('add_relay', { divisions: [moveTo] }, 'เพิ่มแผนกถัดไปแล้ว · ตรวจผ่านแล้วงานจะไปที่ฝ่ายนั้น') },
              relay_back: { title: `ส่งกลับ ${relayLegs[(task.relayLeg ?? 1) - 1]?.division ?? 'แผนกก่อนหน้า'}`, need: 'สิ่งที่ต้องแก้ไข', ok: !!reason.trim(), btn: 'ส่งกลับ', go: () => run('relay_back', { note: reason.trim() }, 'ส่งกลับแผนกก่อนหน้าแล้ว') },
              decline_give: { title: 'ไม่อนุมัติคืนงาน', need: 'เหตุผล', ok: !!reason.trim(), btn: 'ยืนยัน', go: () => run('decide_give_back', { approve: false, note: reason.trim() }, 'แจ้งผลแล้ว') },
            }[form];
            return (
              <section className={`${box} mb-4 space-y-2.5`}>
                <h4 className="text-[13px] font-bold text-ink">{cfg.title}</h4>
                {form === 'ext' && (
                  <label className="block"><span className="block mb-1 text-[12.5px] text-ink-3">กำหนดส่งใหม่</span>
                    <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-10 w-full sm:w-56 rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink focus:outline-none focus:border-brand" /></label>
                )}
                {form === 'reassign' && <PeoplePicker id="reassign-to" label="คนทำคนใหม่" people={teamPeople} value={pickId} onChange={setPickId} placeholder="เลือกคน" meId={me}
                  disabled={Object.fromEntries([...task.assigneeEmployeeIds.map((id) => [id, 'คนทำอยู่']), ...((task.reviewerEmployeeIds ?? []).length === 1 ? [[task.reviewerEmployeeIds![0], 'ผู้ตรวจ']] : [])])} />}
                {form === 'split' && (
                  <div className="space-y-2">
                    {splitRows.map((r, i) => {
                      const setRow = (patch: Partial<SplitRow>) => setSplitRows((rows) => rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <div key={i} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_220px_auto_auto] gap-2 items-start">
                          <input value={r.title} onChange={(e) => setRow({ title: e.target.value })} placeholder={`งานย่อย ${i + 1}`} aria-label={`ชื่องานย่อย ${i + 1}`}
                            className="h-10 w-full rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand" />
                          <PeoplePicker id={`split-${i}`} label="" people={splitPeople} value={r.ids} onChange={(ids) => setRow({ ids: ids.slice(-1) })} placeholder="คนทำ" meId={me} />
                          <button type="button" aria-pressed={r.important} onClick={() => setRow({ important: !r.important })} title="ด่วน · หัวหน้าตรวจแล้วผู้บริหารตรวจต่อ"
                            className={`inline-flex items-center gap-1 h-10 px-3 rounded-[10px] border text-[12.5px] font-semibold cursor-pointer transition-colors ${r.important ? 'border-[#E0566F] bg-[#FBEFF1] text-[#9E3A4B]' : 'border-line-2 text-ink-2 hover:bg-soft'}`}>
                            <Flag size={13} className={r.important ? 'fill-current' : ''} /> สำคัญ
                          </button>
                          <button type="button" aria-label={`ลบงานย่อย ${i + 1}`} disabled={splitRows.length === 1} onClick={() => setSplitRows((rows) => rows.filter((_, j) => j !== i))}
                            className="grid place-items-center h-10 w-10 rounded-[10px] text-ink-3 hover:bg-soft hover:text-ink cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"><X size={16} /></button>
                        </div>
                      );
                    })}
                    <button type="button" onClick={() => setSplitRows((rows) => [...rows, { title: '', ids: [], important: false }])} disabled={splitRows.length >= 30}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-dashed border-line-2 text-[12.5px] text-ink-2 hover:bg-soft cursor-pointer"><Plus size={14} /> เพิ่มงานย่อย</button>
                    <p className="text-[12px] text-ink-3">คุณเป็นผู้ตรวจทุกงานย่อย · สำคัญ = คุณตรวจแล้วผู้บริหารตรวจต่อ · งานย่อยครบแล้วจึงส่งหัวข้อได้</p>
                  </div>
                )}
                {form === 'relay' && (relayChoices.length === 0
                  ? <p className="text-[12.5px] text-ink-3">ยังไม่มีฝ่ายอื่นที่ตั้งหัวหน้าหรือผู้แทนไว้</p>
                  : <>
                      <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="แผนกถัดไป" className="h-10 w-full sm:w-64 rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink focus:outline-none focus:border-brand">
                        <option value="">เลือกแผนกถัดไป…</option>
                        {relayChoices.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
                      </select>
                      <p className="text-[12px] text-ink-3">ตรวจผ่านแล้วงานไปที่หัวหน้าฝ่ายนั้น (ไม่มีหัวหน้า = ผู้แทน)</p>
                    </>)}
                {cfg.need && (
                  <textarea rows={2} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={cfg.need} aria-label={cfg.need}
                    className="w-full p-3 text-[13.5px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
                )}
                {formError && <p role="alert" className="text-[12.5px] text-[#B42318]">{formError}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" className={BTN} onClick={() => setForm(null)}>ยกเลิก</button>
                  <button type="button" disabled={!cfg.ok || busy} onClick={() => { void cfg.go(); }}
                    className={form === 'cancel' ? 'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[#D92D20] hover:bg-[#B42318] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-50' : BTN_PRI}>{busy ? 'กำลังบันทึก…' : cfg.btn}</button>
                </div>
              </section>
            );
          })()}
          {reopening && (
            <section className={`${box} mb-4 space-y-2.5`}>
              <label htmlFor="reopen-reason" className="block text-[13px] font-bold text-ink">เปิดงานใหม่ · เหตุผล <span className="text-[#B42318]">*</span></label>
              <textarea id="reopen-reason" rows={2} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ต้องแก้อะไรเพิ่ม"
                className="w-full p-3 text-[13.5px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
              {formError && <p role="alert" className="text-[12.5px] text-[#B42318]">{formError}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" className={BTN} onClick={() => { setReopening(false); setReason(''); }}>ยกเลิก</button>
                <button type="button" className={BTN_PRI} disabled={!reason.trim() || busy} onClick={reopen}><RotateCcw size={15} /> เปิดงานใหม่</button>
              </div>
            </section>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
            <div className="min-w-0 space-y-4">
              {selfWork ? (
                <>
                  <TaskAttachments task={task} files={files} className={box} canEdit={isAssignee || task.creatorEmployeeId === currentUser?.id} />
                  {footerEl && createPortal(<SelfWorkBar task={task} onNotice={setNotice} ownerName={selfMine ? undefined : selfOwner ? displayName(selfOwner) : 'คนอื่น'} />, footerEl)}
                </>
              ) : (
                <TaskWorkflowView taskId={task.id} footerEl={footerEl} onNotice={setNotice} onSplit={canSplit ? () => openForm('split') : undefined} />
              )}
              {/* งานของฉัน too (ผู้ใช้ 22 ธ.ค. 2569) — public = everyone sees, private = only the task's people */}
              <TaskUpdates key={task.id} task={task} className={box} />
              <section className={box}>
                <h4 className={h4}>ความคิดเห็น</h4>
                <TaskComments taskId={task.id} employees={employees} maxHeightClass="max-h-80" mentionable={mentionableFor(task, project, employees, currentUser?.id)} />
              </section>
            </div>

            <aside className="min-w-0 space-y-3">
              <section className={box}>
                <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                  <dt className="text-ink-3">ผู้รับผิดชอบ</dt>
                  <dd className="flex flex-wrap gap-1.5">{pick(task.assigneeEmployeeIds).map((e) => (
                    <span key={e.id} className="inline-flex items-center gap-1.5">{e.avatar ? <img src={e.avatar} alt="" className="w-5 h-5 rounded-full object-cover" /> : <EmployeeAvatar name={e.name} sizePx={20} />}<span className="text-ink">{displayName(e)}</span></span>
                  ))}{task.assigneeEmployeeIds.length === 0 && <span className="text-ink-3">ยังไม่มี</span>}</dd>
                  {!selfWork && <>
                    <dt className="text-ink-3">ผู้ตรวจ</dt>
                    <dd className="text-ink">{pick(task.reviewerEmployeeIds).map(displayName).join(', ') || <span className="text-ink-3">ยังไม่มี</span>}</dd>
                  </>}
                  <dt className="text-ink-3">กำหนดส่ง</dt>
                  <dd className="text-ink">{task.dueDate || '—'}{task.dueTime ? ` ${task.dueTime}` : ''}</dd>
                  <dt className="text-ink-3">ความเร่งด่วน</dt>
                  <dd className="text-ink">{urgencyWord(task.priority)}</dd>
                </dl>
                {task.description && !selfWork && <p className="mt-3 pt-3 border-t border-line text-[13px] text-ink-2 whitespace-pre-line break-words"><LinkText text={task.description} /></p>}
                {task.description && !selfWork && <LinkPreviews text={task.description} />}
                <TaskReminder key={task.id} task={task} isAssignee={isAssignee} />
              </section>

              {(chk.length > 0 || canTick) && (
                <section className={box}>
                  <h4 className={`${h4} flex items-center justify-between`}>เช็คลิสต์ <span className="tabular-nums font-normal text-ink-3">{chk.filter((c) => c.done).length}/{chk.length}</span></h4>
                  {chk.length === 0 ? <p className="text-[12.5px] text-ink-3">ยังไม่มีเช็คลิสต์</p> : (
                    <>
                      <div className="h-1.5 rounded-full bg-soft-2 overflow-hidden mb-2.5"><i className="block h-full rounded-full bg-[#00A99D]" style={{ width: `${Math.round((chk.filter((c) => c.done).length / chk.length) * 100)}%` }} /></div>
                      <ul className="space-y-1">
                        {chk.map((c, i) => (
                          <li key={i}>
                            <button type="button" disabled={!canTick} onClick={() => toggle(i)} className="w-full flex items-center gap-2.5 rounded-lg px-1.5 py-1 text-left text-[13px] hover:bg-soft cursor-pointer disabled:cursor-default disabled:hover:bg-transparent">
                              <span className={`w-4.5 h-4.5 rounded-md flex items-center justify-center shrink-0 ${c.done ? 'bg-[#00A99D] text-white' : 'border-2 border-line-2'}`}>{c.done && <Check size={12} strokeWidth={3} />}</span>
                              <span className={c.done ? 'text-ink-3 line-through' : 'text-ink'}>{c.label}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
              )}

              {files.length > 0 && !selfWork && (
                <section className={box}>
                  <h4 className={h4}>ไฟล์แนบ</h4>
                  <ImageThumbs docs={files} className="mb-2" />
                  <div className="space-y-1.5">{files.filter((d) => !isImageDoc(d)).map((d) => <DocRow key={d.id} doc={d} />)}</div>
                </section>
              )}

              {!selfWork && (
                <section className={box}>
                  <h4 className={h4}>ประวัติงาน</h4>
                  <TaskHistory task={task} />
                </section>
              )}
            </aside>
          </div>
        </div>

        {/* Always-visible bottom bar — the next step's button(s) land here (TaskWorkflowView). */}
        <div ref={setFooterEl} className="shrink-0 flex flex-wrap items-center justify-between gap-2 sm:gap-3 min-h-[60px] px-5 sm:px-6 py-3 border-t border-line bg-white" />
      </>
    );
  })();

  return createPortal(
    <AnimatePresence>
      {taskId && (
        <motion.div key="task-popup" className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-0 sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={closeTaskPopup} />
          {readyId === taskId && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={task?.title ?? 'งาน'}
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-6xl h-dvh sm:h-auto sm:max-h-[92vh] flex flex-col bg-white sm:rounded-[18px] shadow-2xl overflow-hidden"
          >
            {content ?? (
              <div className="p-10 text-center">
                <p className="text-sm text-ink-3">ไม่พบงานนี้ อาจถูกลบไปแล้ว หรือคุณไม่มีสิทธิ์เห็น</p>
                <button type="button" onClick={closeTaskPopup} className="mt-4 h-9 px-4 rounded-[10px] border border-line-2 text-[13px] font-semibold cursor-pointer hover:bg-soft">ปิด</button>
              </div>
            )}
          </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
