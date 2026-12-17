import { useState, useEffect, useMemo, useRef, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X, Folder, FolderKanban, HardDrive, ListChecks, Users2, Paperclip, Link2, Trash2, Flag, ChevronRight, ChevronLeft, Tag, Send, SquareCheck } from 'lucide-react';
import { Employee, LinkedDoc, Meeting } from '../../types';
import ThaiTimePicker, { addMinutesToTime, minutesBetween } from '../ThaiTimePicker';
import { RepeatPicker, ReminderPicker, OnceOrRepeat, RepeatState, NO_REPEAT, ruleOf } from './MeetingRepeat';
import { occurrenceDates } from '../../data/meetingRecurrence';
import { ProjectRow, ProjectTaskFolder, ProjectTaskItem, ProjectTaskStatus } from './types';
import { displayName } from '../../lib/people';
import { EmployeeMultiSelect, Priority, formatThaiDateShort } from './CreateProjectModal';
import { TASK_STATUS_LABEL, TASK_STATUS_COLOR } from './statusMeta';
import PriorityPicker from './PriorityPicker';
import { ApiError, ChangeRequest } from '../../lib/api';
import { isOwner, resolveValidIds } from '../../lib/ownership';
import { readFileAsDataUrl, MAX_FILE_BYTES, formatFileSize, getItemVisual, suggestLinkName } from '../../lib/docFiles';
import { nowTimestamp } from '../../lib/datetime';
import Dropdown from '../Dropdown';
import EmployeeAvatar from '../EmployeeAvatar';
import PeoplePicker from '../ui/PeoplePicker';
import ThaiDatePicker from '../ThaiDatePicker';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { useConfirm } from '../../context/ConfirmContext';
import { useAppData } from '../../context/AppDataContext';
import { useReviewTemplates } from '../../lib/reviewTemplates';
import { defaultReviewersFor, useReviewerSettings } from '../../lib/reviewerSettings';
import DeadlineReminderField, { useSavedReminder } from '../DeadlineReminderField';
import {
  DEFAULT_DEADLINE_REMINDER_DAYS,
  DEFAULT_DEADLINE_REMINDER_MINUTES,
  encodeMinuteLeads,
  isSameDayDeadline,
  minuteReminderLimit,
  reminderLimit,
} from '../../lib/deadlineReminders';

type ModalMode = 'task' | 'meeting';

// A task's status now follows the actual work process instead of being freely pickable: no
// assignee yet -> ยังไม่เริ่ม, an assignee set -> กำลังทำ (unless its start date hasn't arrived yet —
// resolveTaskDisplayStatus holds it at ยังไม่เริ่ม until then), and รอตรวจ/เสร็จแล้ว only ever happen
// through the real "ส่งงาน"/"ตรวจงาน" flows (SubmitTaskModal/ReviewTaskModal) — editing here never
// regresses either of those back to todo/in_progress. ติดปัญหา is the one manual override left,
// via the checkbox below, and wins over everything else while it's checked.
// วงจรงาน (14 ธ.ค. 2569 — found while testing as a real user): a new task is always ยังไม่เริ่ม until its doer presses
// "เริ่มทำงาน" (the start action logs when work began — ระยะเวลาการทำงาน counts from it). Editing never moves the
// status along either: only ติดปัญหา on/off changes it here.
function computeTaskStatus(currentStatus: ProjectTaskStatus | undefined, _assigneeIds: string[], blocked: boolean, _startDate: string): ProjectTaskStatus {
  if (blocked) return 'blocked';
  if (!currentStatus) return 'todo';
  if (currentStatus === 'blocked') return 'in_progress';
  return currentStatus;
}

interface AddTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (task: Omit<ProjectTaskItem, 'id'>) => Promise<ProjectTaskItem>;
  onAddMeeting: (meeting: Omit<Meeting, 'id'>) => Promise<void>;
  onUpdateTask?: (id: string, updates: Partial<ProjectTaskItem>) => Promise<void>;
  onCreateFolder: (name: string, parentId: string | null, taskId: string | undefined, projectId: string) => Promise<string>;
  // Needed to find a parent task's own folder (for the folder-nesting rule below) and to render
  // "already attached" state consistently with the rest of the app — same documents array every
  // other modal that touches Doc Vault already receives.
  documents: LinkedDoc[];
  onAddDocument: (doc: Omit<LinkedDoc, 'id'>) => Promise<LinkedDoc>;
  currentUserName: string;
  // The current project's own tasks (unfiltered) — powers the "ผูกกับงาน" picker shown in
  // meeting mode, scoped to just this project like every other picker in this modal.
  tasks?: ProjectTaskItem[];
  // '' means there's no fixed project context (e.g. opened from the Dashboard's quick-add, not
  // from inside a project) — the modal then shows its own required project picker and resolves
  // projectDocFolderId/projectStartDate/projectEndDate from whichever project gets picked, using
  // `projects` below, instead of trusting the fixed props (which are meaningless without a project).
  projectId: string;
  projectDocFolderId?: string | null;
  // A task's dates and a meeting's date must fall within the project's own timeframe, when the
  // project has one set — null/undefined on either end means that side is open-ended.
  projectStartDate?: string | null;
  projectEndDate?: string | null;
  // Only needed when projectId === '' — powers the project picker.
  projects?: ProjectRow[];
  // Restricts the assignee/reviewer/attendee pickers to people already on this project (its
  // owners + members) instead of every employee in the company. Only meaningful when projectId
  // is fixed — when there's no fixed project yet, the equivalent list is derived from whichever
  // project the picker above resolves to instead. An empty list (no owners/members set yet)
  // leaves the picker open to everyone, same "unowned = open" convention used elsewhere.
  projectMemberIds?: string[];
  employees: Employee[];
  currentUserId: string;
  // ผู้บริหาร bypasses the owner-approval gate below regardless of whether they're actually an
  // assignee of the task being edited.
  isExecutive?: boolean;
  // When set, the modal opens straight into "แก้ไขงาน" for this task instead of a blank "เพิ่มงาน
  // ใหม่" form — locked to task mode (editing an existing task into a meeting doesn't make sense).
  editingTask?: ProjectTaskItem | null;
  // When set (create mode only — editingTask already carries its own parentTaskId), this modal
  // creates a งานย่อย under this task instead of a top-level task: locked to task mode (no
  // "subtask meeting"), and the new row's parentTaskId is set to parentTask.id on save.
  parentTask?: ProjectTaskItem | null;
  // Open straight on the นัดประชุม tab (ProjectDetail's "สร้างการประชุม") — create mode only.
  initialMode?: 'task' | 'meeting';
  // Pre-fill ผู้รับผิดชอบ for a new task (ProjectDetail's ทีม tab "มอบหมายงาน").
  defaultAssigneeIds?: string[];
  // โฟลเดอร์งานในโครงการ (sql/076): optional list of folders and pre-selected folder when opened from "+ เพิ่มงาน" inside a folder.
  taskFolders?: ProjectTaskFolder[];
  defaultFolderId?: string | null;
  // The project's own template (สร้างโครงการใหม่ → เทมเพลต) — new tasks start on the matching submission type.
  // งานเดี่ยว (2569-11-30): a task outside any project — no project picker, สาธารณะ/ส่วนตัว, reviewer optional.
  standalone?: boolean;
  delegateMode?: boolean;
  defaultPrivate?: boolean;
  // Only meaningful in edit mode — an unowned task (or one the current user is an assignee of)
  // still saves directly; anyone else's edit files a change_request instead. Optional since the
  // create-only instance in AppLayout.tsx (the Dashboard's quick-add) never sets editingTask.
  changeRequests?: ChangeRequest[];
  onRequestChange?: (
    entityType: 'project' | 'project_task',
    entityId: string,
    requestType: 'edit' | 'delete',
    proposedChanges: Record<string, unknown> | undefined,
    reason: string
  ) => Promise<void>;
}

// Both tasks and meetings are real, network-persisted data now (see AppDataContext's
// handleAddProjectTask/handleAddMeeting) — creating or editing either can genuinely fail, so both
// branches of handleSubmit await the call and show an inline error instead of closing blind. The
// "create a folder" option also writes to the shared document store via onCreateFolder, same as
// CreateProjectModal's own folder step.
export default function AddTaskModal({ isOpen, onClose, onSave, onAddMeeting, onUpdateTask, onCreateFolder, documents, onAddDocument, currentUserName, tasks, projectId, projectDocFolderId, projectStartDate, projectEndDate, projects, projectMemberIds, employees, currentUserId, isExecutive, editingTask, parentTask, changeRequests, onRequestChange, initialMode, defaultAssigneeIds, taskFolders, defaultFolderId, standalone = false, delegateMode = false, defaultPrivate = false }: AddTaskModalProps) {
  const needsProjectPicker = !projectId && !standalone;
  const [isPrivate, setIsPrivate] = useState(defaultPrivate);
  const [mode, setMode] = useState<ModalMode>('task');
  const [pickedProjectId, setPickedProjectId] = useState('');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('');
  const [blocked, setBlocked] = useState(false);
  const [blockedReason, setBlockedReason] = useState('');
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [reviewerIds, setReviewerIds] = useState<string[]>([]);
  // ผู้ตรวจ is never picked for you (2569-11-30) — saving a new task without one opens this list instead.
  const [reviewerOpen, setReviewerOpen] = useState(false);
  const [important, setImportant] = useState(false); // 🚩 ผู้บริหารตรวจด้วย (new tasks)
  // รูปแบบการส่งงาน (sql/070, ผู้ใช้ 2569-12-09): picked per new task — fills in the reviewers (and 🚩) the admin set; '' = ทั่วไป.
  const [templateId, setTemplateId] = useState('');
  // ผู้ตรวจ is pre-filled from ตั้งค่าโครงการ → ผู้ตรวจงาน until the person changes it themselves.
  const [reviewerTouched, setReviewerTouched] = useState(false);
  const [catStep, setCatStep] = useState(true); // ขั้นแรก = เลือกหมวดงาน (new main task only)
  // งานเดี่ยว (ผู้ใช้ 2569-12-15): first pick ต้องส่งงาน (doer/reviewer/due date) or จดไว้ทำเอง (a to-do for myself —
  // no reviewer, no submit, date optional). null = not picked yet. จดไว้ทำเอง = the existing "งานของฉัน" kind of task.
  const [taskKind, setTaskKind] = useState<'submit' | 'plain' | null>(null);
  const reviewerSettings = useReviewerSettings();
  const { templates: allTemplates } = useReviewTemplates();
  const [relayNext, setRelayNext] = useState<string[]>([]); // ส่งต่อแผนก: ฝ่าย names after the doer's own
  const [reviewerMissing, setReviewerMissing] = useState(false);
  // Submission workflow (lib/taskWorkflow.ts) — '' = the normal ส่งงาน → ผู้ตรวจ loop.
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  // Time of day the task is due — "HH:MM", only collected (and only shown) when the task starts and
  // is due the same day, the one case a day-based reminder can't express (see
  // lib/deadlineReminders.ts's isSameDayDeadline). Cleared automatically the moment the task stops
  // being same-day, so a stale time can never resurface if the dates are later moved apart.
  const [dueTime, setDueTime] = useState('');
  const isSameDayTask = isSameDayDeadline(startDate || null, dueDate || null);
  useEffect(() => {
    if (!isSameDayTask) setDueTime('');
    // A reminder chosen under one mode is meaningless re-interpreted under the other (day-leads are
    // positive, minute-leads negative — see deadlineReminders.ts) — reset to "use the default" for
    // whichever mode applies now, rather than leaving a stale choice invisible.
    setPendingReminder(null);
  }, [isSameDayTask]);
  // My own "เตือนก่อนกำหนดส่ง" choice for this task. While CREATING it is held here (null = default) and
  // saved once the task exists; while EDITING it is saved straight away (see useSavedReminder) since
  // it's a personal preference that never goes through the approval flow.
  const [pendingReminder, setPendingReminder] = useState<number[] | null>(null);
  const savedReminder = useSavedReminder('task', editingTask?.id, isSameDayTask);
  const { handleSetDeadlineReminder, reportAppError, projects: allProjects, orgDivisions } = useAppData();
  const [createFolder, setCreateFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  // Tracks whether the user has typed into the folder-name field themselves — while untouched, it
  // keeps mirroring the task title as it's typed; once touched, it stops so a manual edit doesn't
  // get clobbered by the next keystroke in the title field above it.
  const [folderNameTouched, setFolderNameTouched] = useState(false);

  const [meetingDate, setMeetingDate] = useState('');
  const [meetingStartTime, setMeetingStartTime] = useState('');
  const [meetingEndTime, setMeetingEndTime] = useState('');
  const [meetingTaskId, setMeetingTaskId] = useState('');
  const [attendeeIds, setAttendeeIds] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [locationLink, setLocationLink] = useState('');
  const [meetingLink, setMeetingLink] = useState('');
  // นัดประชุมประจำ + แจ้งเตือนล่วงหน้า (sql/073) — same pieces as ScheduleMeetingModal.
  const [meetingRepeat, setMeetingRepeat] = useState<RepeatState>(NO_REPEAT);
  const [meetingReminders, setMeetingReminders] = useState<number[]>([1440]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [reason, setReason] = useState('');

  // Files/links to attach at creation time (a description's supporting material) — same shape and
  // upload flow as SubmitTaskModal's own attachment picker, just running at creation instead of at
  // submission. Create-only, same as "สร้างโฟลเดอร์" above: re-offering this on every edit-save
  // would re-attach the same picks with no way to tell they were already saved.
  const [pickedFiles, setPickedFiles] = useState<globalThis.File[]>([]);
  const [pickedLinks, setPickedLinks] = useState<{ name: string; url: string }[]>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const [fileError, setFileError] = useState('');

  const isEditing = Boolean(editingTask);
  // Only relevant in edit mode — an unowned task (or one the current user is already an assignee
  // of) still saves directly; anyone else's edit files a change_request instead (see
  // ProjectDetail's "คำขอที่รอดำเนินการ" panel for the owner-facing approve/reject side). งานย่อย
  // is exempt from this gate entirely — only the main task needs approval, per the product decision.
  const isSuper = useAppData().currentUser?.accountType === 'superadmin';
  const canEditDirectly = Boolean(isExecutive) || isSuper || !editingTask || Boolean(editingTask.parentTaskId) || isOwner(resolveValidIds(editingTask.assigneeEmployeeIds, employees), currentUserId);
  // A "หัวข้อ" (or any task with 1+ subtasks) has its status fully derived server-side — see
  // project-tasks.ts's recomputeAncestorStatuses — manual status/ติดปัญหา controls are hidden
  // here rather than left to silently no-op against the server's own override.
  const hasSubtasks = Boolean(editingTask && tasks?.some((t) => t.parentTaskId === editingTask.id));
  const pendingRequest = editingTask && !editingTask.parentTaskId
    ? changeRequests?.find((r) => r.entityType === 'project_task' && r.entityId === editingTask.id && r.status === 'pending')
    : undefined;

  const defaultAssigneeKey = (defaultAssigneeIds ?? []).join(',');
  // The component instance stays mounted between opens, so without this a second "แก้ไข" click on
  // a different task would still show whatever the previous open left behind.
  useEffect(() => {
    if (!isOpen) return;
    const sanitizeFolder = (id?: string | null) => (id && taskFolders?.some((f) => f.id === id) ? id : '');
    setCatStep(true);
    setTaskKind(delegateMode ? 'submit' : null);
    setMode(initialMode === 'meeting' && !editingTask && !parentTask ? 'meeting' : 'task');
    setPickedProjectId('');
    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description ?? '');
      setPriority(editingTask.priority ?? null);
      setBlocked(editingTask.status === 'blocked');
      setBlockedReason(editingTask.blockedReason ?? '');
      setAssigneeIds(editingTask.assigneeEmployeeIds);
      setReviewerIds(editingTask.reviewerEmployeeIds ?? []);
      setStartDate(editingTask.startDateISO ?? '');
      setDueDate(editingTask.dueDateISO ?? '');
      setDueTime(editingTask.dueTime?.slice(0, 5) ?? '');
      setSelectedFolderId(sanitizeFolder(editingTask.folderId));
    } else {
      setTitle('');
      setDescription('');
      setPriority(null);
      setBlocked(false);
      setBlockedReason('');
      setAssigneeIds(defaultAssigneeIds ?? []);
      setReviewerIds(delegateMode ? [currentUserId] : []);
      setStartDate('');
      setDueDate('');
      setDueTime('');
      setSelectedFolderId(sanitizeFolder(parentTask?.folderId ?? defaultFolderId));
    }
    setPendingReminder(null);
    // ผู้ใช้ 14 ธ.ค. 2569: start unticked — a folder for every task cluttered Drive. Tick to make one.
    setCreateFolder(false);
    setFolderName('');
    setFolderNameTouched(false);
    setMeetingDate('');
    setMeetingStartTime('09:00');
    setMeetingEndTime('10:00');
    setMeetingTaskId('');
    setAttendeeIds([]);
    setLocation('');
    setLocationLink('');
    setMeetingLink('');
    setMeetingRepeat(NO_REPEAT);
    setMeetingReminders([1440]);
    setPickedFiles([]);
    setPickedLinks([]);
    setLinkUrl('');
    setFileError('');
    setFormError('');
    setReason('');
    setReviewerOpen(false);
    setReviewerMissing(false);
    setImportant(false);
    setTemplateId('');
    setReviewerTouched(false);
    setRelayNext([]);
    setIsPrivate(defaultPrivate);
    if (standalone) setCreateFolder(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingTask, defaultFolderId, parentTask, initialMode, defaultAssigneeKey, defaultPrivate, delegateMode, currentUserId]);

  // "สร้างโฟลเดอร์เอกสาร" defaults to checked (see the reset effect above) — this keeps the folder
  // name synced to the task title as it's typed, the same "only if not already set" rule the
  // checkbox's own onChange used before it defaulted to checked at all.
  useEffect(() => {
    if (!isEditing && createFolder && !folderNameTouched) setFolderName(title.trim());
  }, [title]);

  const creator = employees.find((e) => e.id === currentUserId);
  const titleValid = title.trim() !== '';
  const taskDateOrderValid = !(startDate && dueDate && dueDate < startDate);
  const meetingTimeOrderValid = !(meetingStartTime && meetingEndTime && meetingEndTime < meetingStartTime);

  // When there's no fixed project (opened from the Dashboard's quick-add), everything that would
  // normally come from a fixed prop instead comes from whichever project gets picked below.
  const pickedProject = useMemo(() => projects?.find((p) => p.id === pickedProjectId), [projects, pickedProjectId]);
  const effectiveProjectId = projectId || pickedProjectId;
  const projectName = projectId ? allProjects.find((p) => p.id === projectId)?.title ?? '' : '';

  // Restricts the assignee/reviewer/attendee pickers below to people already on this project —
  // an empty roster (no owners/members set yet, or no project picked yet) leaves it open to
  // everyone, the same "unowned = open" convention the change-request ownership gate already uses.
  const projectMemberIdSet = useMemo(() => {
    const ids = needsProjectPicker
      ? [...(pickedProject?.ownerEmployeeIds ?? []), ...(pickedProject?.memberEmployeeIds ?? [])]
      : (projectMemberIds ?? []);
    return new Set(ids);
  }, [needsProjectPicker, pickedProject, projectMemberIds]);
  const selectableEmployees = (currentIds: string[]) =>
    projectMemberIdSet.size === 0 ? employees : employees.filter((e) => projectMemberIdSet.has(e.id) || currentIds.includes(e.id));

  // ผู้รับผิดชอบ: a new task with nobody picked is yours ("ฉัน" shown grey) — when you could do it at all
  // (on the team, or the project has no roster yet; executives don't take tasks). Several people = one task each.
  const meCanDo = !isExecutive && (projectMemberIdSet.size === 0 || projectMemberIdSet.has(currentUserId));
  const doerIds = assigneeIds.length > 0 ? assigneeIds : !isEditing && meCanDo ? [currentUserId] : [];
  const pickedTemplate = templateId ? (allTemplates ?? []).find((t) => t.id === templateId) : undefined;
  // หมวดงาน (2569-12-09): just what the task is about — the only thing it still does is 🚩 when the admin set that.
  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const t = id ? (allTemplates ?? []).find((x) => x.id === id) : undefined;
    setImportant(!!t?.autoFlag);
  };
  // หมวดงานใช้ได้ทุกฝ่าย (ผู้ใช้ 9 ธ.ค.)
  const tplChoices = allTemplates ?? [];
  const kindChoice = standalone && !isEditing && mode === 'task' && !parentTask && !delegateMode;
  const plainTodo = kindChoice && taskKind === 'plain';
  const onKindStep = kindChoice && taskKind === null;
  const pickKind = (k: 'submit' | 'plain') => {
    setTaskKind(k);
    if (k === 'plain') { setAssigneeIds([currentUserId]); setReviewerIds([]); setImportant(false); setStartDate(''); setTemplateId(''); }
    else if (taskKind === 'plain') setAssigneeIds([]);
  };
  const showCategories = !isEditing && mode === 'task' && !parentTask && !isPrivate && !plainTodo && tplChoices.length > 0;
  // ผู้ใช้ 2569-12-09: pick the หมวด first, then the form (← ย้อน returns here, keeping what was typed).
  const onCatStep = showCategories && catStep && !onKindStep;
  const pickCategory = (id: string) => { applyTemplate(id); setCatStep(false); };
  // ผู้ตรวจตั้งต้น: the project's ผู้ตรวจงาน (ตั้งค่าโครงการ) → its ผู้รับผิดชอบหลัก → nobody.
  // งานย่อย (ผู้ใช้ 16 ธ.ค. 2569): the parent's ผู้ตรวจ first, so a subtask gets a ส่งงาน button
  // instead of silently becoming self-close. No usable parent reviewer → the project default.
  const projectDefaultReviewers = !isEditing && !standalone && mode === 'task' && parentTask?.visibility !== 'private'
    ? defaultReviewersFor(allProjects.find((p) => p.id === effectiveProjectId), reviewerSettings, employees) : [];
  const parentReviewers = parentTask ? (parentTask.reviewerEmployeeIds ?? []).filter((id) => !doerIds.includes(id)) : [];
  const defaultReviewers = parentReviewers.length ? parentReviewers : projectDefaultReviewers;
  useEffect(() => {
    if (!isOpen || reviewerTouched || isEditing || standalone) return;
    setReviewerIds(defaultReviewers.filter((id) => !doerIds.includes(id)));
  }, [isOpen, reviewerTouched, effectiveProjectId, defaultReviewers.join(','), doerIds.join(',')]);
  // Nobody reviews their own work: whoever does the task is dimmed in the ผู้ตรวจ list.
  const doerTags = Object.fromEntries(doerIds.map((id) => [id, 'คนทำ']));
  // ผู้ใช้ 14 ธ.ค. 2569: the doer's หัวหน้าฝ่าย / ผู้แทน can review even when they aren't on the project team.
  const headTags: Record<string, string> = {};
  for (const did of doerIds) {
    const div = employees.find((e) => e.id === did)?.division;
    const d = div ? orgDivisions.find((x) => x.name === div) : undefined;
    if (d?.deputyEmployeeId && !headTags[d.deputyEmployeeId]) headTags[d.deputyEmployeeId] = 'ผู้แทนหัวหน้าฝ่าย';
    if (d?.headEmployeeId) headTags[d.headEmployeeId] = 'หัวหน้าฝ่าย';
  }
  const reviewerPeople = (() => {
    const base = selectableEmployees(reviewerIds);
    const extra = employees.filter((e) => headTags[e.id] && e.isActive !== false && !base.some((b) => b.id === e.id));
    return [...base, ...extra];
  })();
  // 🚩 ผู้บริหารตรวจด้วย: executives and the project's owners, never on their own task (backend: §6).
  const projectOwnerIds = allProjects.find((p) => p.id === effectiveProjectId)?.ownerEmployeeIds ?? [];
  const canFlag = !isEditing && !(standalone && isPrivate) && (Boolean(isExecutive) || (!standalone && projectOwnerIds.includes(currentUserId))) && !doerIds.includes(currentUserId);
  useEffect(() => {
    if (reviewerIds.some((id) => doerIds.includes(id))) setReviewerIds((ids) => ids.filter((id) => !doerIds.includes(id)));
  }, [doerIds.join(','), reviewerIds.join(',')]);

  const projectRootDocFolderId = needsProjectPicker ? pickedProject?.docFolderId : projectDocFolderId;
  // A subtask's own new folder (and any file/link attached without checking "สร้างโฟลเดอร์") nests
  // inside its PARENT TASK's own folder, not the project root — whatever context a task was
  // created from is where its stuff lives, same rule at every level of nesting. Falls back to the
  // project root when the parent task happens to have no folder of its own yet.
  const parentTaskFolder = parentTask ? documents.find((d) => d.kind === 'folder' && d.taskId === parentTask.id) : undefined;
  const effectiveProjectDocFolderId = parentTask ? (parentTaskFolder?.id ?? projectRootDocFolderId) : projectRootDocFolderId;
  const effectiveProjectStartDate = needsProjectPicker ? pickedProject?.startDateISO : projectStartDate;
  const effectiveProjectEndDate = needsProjectPicker ? pickedProject?.endDateISO : projectEndDate;
  // งาน/หัวข้อ within the current project, pickable as what a new meeting is about — excludes the
  // meeting's own project-level option (projectId with no taskId is already the default/unset state).
  const tasksForMeetingPicker = (tasks ?? []).filter((t) => t.projectId === effectiveProjectId);

  // A task's dates / a meeting's date must fall inside the project's own timeframe, when the
  // project has one set at all — an open-ended project (no start/end) imposes no constraint.
  const isWithinProjectRange = (dateStr: string) => {
    if (!dateStr) return true;
    if (effectiveProjectStartDate && dateStr < effectiveProjectStartDate) return false;
    if (effectiveProjectEndDate && dateStr > effectiveProjectEndDate) return false;
    return true;
  };
  const taskStartInRange = isWithinProjectRange(startDate);
  const taskDueInRange = isWithinProjectRange(dueDate);
  const meetingDateInRange = isWithinProjectRange(meetingDate);
  const meetingRule = ruleOf(meetingRepeat, meetingDate);
  const meetingRepeating = meetingRepeat.freq !== 'none';
  const meetingRepeatValid = !meetingRepeating || (!!meetingRule && occurrenceDates(meetingDate, meetingRule).length > 0);
  // Moving the start keeps the meeting the same length (1 hour when there is no valid end yet).
  const changeMeetingStart = (t: string) => {
    const length = meetingStartTime && meetingEndTime > meetingStartTime ? minutesBetween(meetingStartTime, meetingEndTime) : 60;
    setMeetingStartTime(t);
    if (t) setMeetingEndTime(addMinutesToTime(t, length));
  };
  const setMeetingRepeating = (on: boolean) => {
    if (!on) { setMeetingRepeat(NO_REPEAT); return; }
    const d = meetingDate ? new Date(`${meetingDate}T00:00:00`) : null;
    setMeetingRepeat({ freq: 'weekly', days: d ? [d.getDay()] : [], monthDay: d ? d.getDate() : 1, until: '' });
  };
  const projectRangeLabel = effectiveProjectStartDate && effectiveProjectEndDate
    ? `ต้องอยู่ระหว่าง ${formatThaiDateShort(effectiveProjectStartDate)} ถึง ${formatThaiDateShort(effectiveProjectEndDate)} (ช่วงเวลาของโครงการ)`
    : effectiveProjectStartDate
    ? `ต้องไม่ก่อน ${formatThaiDateShort(effectiveProjectStartDate)} (วันที่เริ่มโครงการ)`
    : effectiveProjectEndDate
    ? `ต้องไม่หลัง ${formatThaiDateShort(effectiveProjectEndDate)} (วันที่สิ้นสุดโครงการ)`
    : '';

  const reasonValid = canEditDirectly || reason.trim() !== '';
  const blockedReasonValid = !blocked || blockedReason.trim() !== '';

  const delegateAssigneeValid = !delegateMode || isEditing || assigneeIds.length > 0;
  const isFormValid = (standalone || effectiveProjectId !== '') && !pendingRequest && reasonValid && blockedReasonValid && delegateAssigneeValid && (mode !== 'meeting'
    ? titleValid && taskDateOrderValid && taskStartInRange && taskDueInRange
    : titleValid && meetingDate.trim() !== '' && meetingStartTime.trim() !== '' && meetingTimeOrderValid && meetingDateInRange && meetingRepeatValid);

  const resetAndClose = () => {
    setFormError('');
    onClose();
  };

  const confirm = useConfirm();
  // ผู้ใช้ 14 ธ.ค. 2569: Esc / × / ยกเลิก / clicking outside used to throw away what was typed — ask first when there is any.
  const dirty = editingTask
    ? title.trim() !== (editingTask.title ?? '').trim() || description.trim() !== (editingTask.description ?? '').trim()
    : title.trim() !== '' || description.trim() !== '';
  const asking = useRef(false);
  const askClose = async () => {
    if (isSubmitting || asking.current) return;
    if (!dirty) { resetAndClose(); return; }
    asking.current = true;
    try {
      const ok = await confirm({ title: 'ปิดโดยไม่บันทึก?', message: 'ข้อมูลที่กรอกไว้จะหายไป', confirmLabel: 'ปิดเลย', tone: 'danger' });
      if (ok) resetAndClose();
    } finally { asking.current = false; }
  };
  useEscapeToClose(isOpen, askClose);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isFormValid || isSubmitting) return;
    // Only an edit of an existing task asks first — creating a new task/meeting isn't an edit or delete.
    if (mode !== 'meeting' && editingTask && onUpdateTask) {
      const confirmed = await confirm({
        title: canEditDirectly ? 'ยืนยันการบันทึกการแก้ไขงาน?' : 'ยืนยันการส่งคำขอแก้ไขงาน?',
        message: canEditDirectly ? `บันทึกการแก้ไขงาน "${title.trim()}"` : `ส่งคำขอแก้ไขงาน "${title.trim()}" ให้ผู้รับผิดชอบพิจารณา`,
        confirmLabel: canEditDirectly ? 'บันทึก' : 'ส่งคำขอ',
      });
      if (!confirmed) return;
    }

    setFormError('');
    setIsSubmitting(true);
    try {
      if (mode === 'meeting') {
        await onAddMeeting({
          projectId: standalone ? '' : effectiveProjectId,
          taskId: meetingTaskId || undefined,
          title: title.trim(),
          description: description.trim() || undefined,
          date: meetingDate,
          startTime: meetingStartTime,
          endTime: meetingEndTime || undefined,
          attendeeIds,
          location: location.trim() || undefined,
          locationLink: locationLink.trim() || undefined,
          meetingLink: meetingLink.trim() || undefined,
          reminders: meetingReminders,
          ...(meetingRule ? { recurrence: meetingRule } : {}),
          createdBy: currentUserId,
          status: 'scheduled',
        });
      } else {
        // Raw ISO dates, not Thai-formatted text — the server owns formatting (and daysUntilDue)
        // now, same as CreateProjectModal already sends raw dates for projects. Sending
        // Thai-formatted text into a DATE column previously caused a 500 on every task save.
        const taskFields = {
          title: title.trim(),
          description: description.trim() || undefined,
          priority: priority ?? undefined,
          assigneeEmployeeIds: assigneeIds,
          reviewerEmployeeIds: reviewerIds,
          startDate: startDate || null,
          dueDate: dueDate || null,
          dueTime: isSameDayTask ? (dueTime || null) : null,
          // Derived from the process, not freely picked — see computeTaskStatus above.
          status: computeTaskStatus(editingTask?.status, assigneeIds, blocked, startDate),
          blockedReason: blocked ? blockedReason.trim() : undefined,
          ...(!standalone && !parentTask && !editingTask?.parentTaskId ? { folderId: selectedFolderId || null } : {}),
        };

        if (editingTask && onUpdateTask) {
          if (canEditDirectly) {
            await onUpdateTask(editingTask.id, taskFields);
          } else if (onRequestChange) {
            await onRequestChange('project_task', editingTask.id, 'edit', taskFields, reason.trim());
          }
        } else {
          // Several people picked = one task each, so each person submits and is reviewed on their own
          // (same as มอบหมายงาน). Nobody picked = the creator's own task. handoff keeps its one shared task.
          const perPerson: string[][] = doerIds.length <= 1 ? [taskFields.assigneeEmployeeIds.length ? taskFields.assigneeEmployeeIds : doerIds] : doerIds.map((id) => [id]);
          const many = perPerson.length > 1;
          let createdCount = 0;
          const failedPeople: string[] = [];
          for (const ids of perPerson) {
          // Created first (not the folder) so the real new task id exists to tag the folder with —
          // DocVault uses that tag to show "this belongs to task X" (see LinkedDoc.taskId).
          const personName = many ? (employees.find((e) => e.id === ids[0]) ? displayName(employees.find((e) => e.id === ids[0])!) : '') : '';
          let createdTask: ProjectTaskItem;
          try {
            createdTask = await onSave({
              projectId: standalone ? '' : effectiveProjectId,
              creatorEmployeeId: currentUserId,
              progress: 0,
              checklist: [],
              parentTaskId: parentTask?.id ?? null,
              folderId: standalone ? null : (parentTask?.folderId ?? (selectedFolderId || null)),
              ...taskFields,
              isImportant: (canFlag && important && !isPrivate) || !!pickedTemplate?.autoFlag,
              ...(templateId ? { templateId } : {}),
              ...(relayNext.length > 0 && !standalone && !parentTask ? { relayDivisions: relayNext } : {}),
              ...(standalone ? { visibility: isPrivate ? 'private' as const : 'public' as const } : {}),
              assigneeEmployeeIds: ids,
              status: computeTaskStatus(undefined, ids, blocked, startDate),
            });
          } catch (err) {
            // Nothing saved yet → the form stays open with the error. Some already saved → close and say
            // who is missing, so pressing the button again can't create the saved ones twice.
            if (createdCount === 0) throw err;
            failedPeople.push(personName);
            continue;
          }
          createdCount++;
          // Only a choice the person actually made is saved — untouched means "use the default" — and
          // only what fits the task's own time frame (the dates may have changed since it was picked).
          const savedLimit = reminderLimit(startDate, dueDate);
          if (pendingReminder !== null && savedLimit) {
            handleSetDeadlineReminder('task', createdTask.id, pendingReminder.filter((d) => d <= savedLimit.maxDays));
          }
          // From here on the task already EXISTS, so nothing below may be reported as "เพิ่มงานไม่สำเร็จ"
          // with the form left open — pressing the button again would create the task a second time.
          // Each step is tried on its own, and whatever fails is reported once the form has closed.
          const notDone: string[] = [];

          // Folder creation is create-only — re-offering it on every edit-save would spawn a fresh
          // duplicate folder each time, since there's no "already created" flag to check against.
          let newFolderId: string | undefined;
          let folderFailed = false;
          if (createFolder && folderName.trim()) {
            try {
              newFolderId = await onCreateFolder(personName ? `${folderName.trim()} — ${personName}` : folderName.trim(), effectiveProjectDocFolderId ?? null, createdTask.id, createdTask.projectId);
            } catch {
              folderFailed = true;
              notDone.push('สร้างโฟลเดอร์ไม่สำเร็จ');
            }
          }
          // Any file/link attached here goes inside this task's own brand-new folder when one was
          // just created (it's specifically this task's own space); otherwise it falls back to
          // whatever folder-nesting rule effectiveProjectDocFolderId already resolved above — the
          // project's root, or the parent task's own folder when this is a subtask.
          if (pickedFiles.length > 0 || pickedLinks.length > 0) {
            if (folderFailed) {
              // The task's own folder — where these were meant to go — doesn't exist, so none were uploaded.
              notDone.push('ไฟล์/ลิงก์ที่แนบจึงยังไม่ถูกอัปโหลด');
            } else {
              const attachParentId = newFolderId ?? effectiveProjectDocFolderId ?? null;
              const date = nowTimestamp();
              const failedFiles: string[] = [];
              for (const file of pickedFiles) {
                try {
                  const dataUrl = await readFileAsDataUrl(file);
                  await onAddDocument({
                    name: file.name,
                    kind: 'file',
                    parentId: attachParentId,
                    taskId: createdTask.id,
                    fileDataUrl: dataUrl,
                    fileMimeType: file.type || 'application/octet-stream',
                    fileSize: file.size,
                    scope: 'โครงการ',
                    projectId: createdTask.projectId,
                    creatorEmployeeId: currentUserId,
                    version: 1,
                    lastUpdated: date,
                    updatedBy: currentUserName,
                    history: [{ version: 1, updatedBy: currentUserName, date, note: 'แนบไฟล์ตอนสร้างงาน' }],
                  });
                } catch {
                  failedFiles.push(file.name);
                }
              }
              const failedLinks: string[] = [];
              for (const link of pickedLinks) {
                try {
                  await onAddDocument({
                    name: link.name,
                    kind: 'link',
                    parentId: attachParentId,
                    taskId: createdTask.id,
                    url: link.url,
                    scope: 'โครงการ',
                    projectId: createdTask.projectId,
                    creatorEmployeeId: currentUserId,
                    version: 1,
                    lastUpdated: date,
                    updatedBy: currentUserName,
                    history: [{ version: 1, updatedBy: currentUserName, date, note: 'แนบลิงก์ตอนสร้างงาน' }],
                  });
                } catch {
                  failedLinks.push(link.name);
                }
              }
              if (failedFiles.length > 0) notDone.push(`แนบไฟล์ไม่สำเร็จ: ${failedFiles.join(', ')}`);
              if (failedLinks.length > 0) notDone.push(`แนบลิงก์ไม่สำเร็จ: ${failedLinks.join(', ')}`);
            }
          }
          if (notDone.length > 0) {
            reportAppError(`สร้างงาน "${createdTask.title}"${personName ? ` ของ ${personName}` : ''} สำเร็จแล้ว แต่${notDone.join(' · ')} — เพิ่มเองได้ที่หน้า เอกสาร Drive`);
          }
          }
          if (failedPeople.length > 0) reportAppError(`สร้างงาน "${title.trim()}" ให้ ${failedPeople.join(', ')} ไม่สำเร็จ — ลองเพิ่มงานให้คนนั้นอีกครั้ง`);
        }
      }
      resetAndClose();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : mode === 'meeting' ? 'นัดประชุมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' : isEditing ? 'บันทึกการแก้ไขไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' : 'เพิ่มงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Shared between the task and meeting branches below, each pairing it with a different field
  // to fill out a balanced 2-column row instead of leaving it stranded alone in a wider modal.
  const creatorField = (
    <div>
      <label className="block text-[#272220] font-bold text-[11px] mb-1">ผู้สร้าง</label>
      {/* Fixed to the same 42px as every text input beside it (the 28px avatar plus padding made this
          one 4px taller, which pushed the whole row below it out of line with the other column). */}
      <div className="flex items-center gap-2.5 h-10.5 px-2.5 text-sm border border-[#E5E5E5] rounded-lg bg-slate-50">
        {creator?.avatar ? (
          <img src={creator.avatar} alt="" className="w-7 h-7 rounded-full object-cover shrink-0" />
        ) : (
          <EmployeeAvatar name={creator ? creator.name : '?'} sizePx={28} />
        )}
        <span className="text-slate-700">{creator ? displayName(creator) : 'ไม่ทราบผู้ใช้งาน'}</span>
      </div>
    </div>
  );

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div key="add-task-modal" className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div
            className="absolute inset-0 bg-black/15 backdrop-blur-sm"
            onClick={askClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24, mass: 0.9 }}
            role="dialog" aria-modal="true" aria-label="เพิ่มงานใหม่" className="relative bg-white rounded-2xl shadow-[0px_12px_36px_-8px_rgba(0,0,0,0.12)] w-full max-w-2xl lg:max-w-6xl mx-4 max-h-[94vh] overflow-hidden flex flex-col"
          >
            <div className="flex justify-between items-center px-6 pt-5 pb-2 shrink-0">
              <div className="flex items-center gap-2">
                {kindChoice && !onKindStep && (onCatStep || !showCategories) && (
                  <button type="button" onClick={() => setTaskKind(null)} aria-label="ย้อนไปเลือกประเภทงาน" className="w-8 h-8 -ml-2 rounded-lg grid place-items-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><ChevronLeft size={18} /></button>
                )}
                {showCategories && !onCatStep && !onKindStep && (
                  <button type="button" onClick={() => setCatStep(true)} aria-label="ย้อนไปเลือกหมวดงาน" className="w-8 h-8 -ml-2 rounded-lg grid place-items-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><ChevronLeft size={18} /></button>
                )}
                <div>
                <h3 className="text-[19px] font-bold text-ink">
                  {isEditing
                    ? (editingTask?.parentTaskId ? 'แก้ไขงานย่อย' : 'แก้ไขงาน')
                    : parentTask
                    ? 'เพิ่มงานย่อย'
                    : standalone
                    ? (delegateMode ? 'มอบหมายงานใหม่' : isPrivate ? 'จดงานส่วนตัว' : 'สร้างงาน')
                    : mode === 'task'
                    ? 'เพิ่มงานใหม่'
                    : 'นัดประชุมใหม่'}
                </h3>
                {/* Mockup: title only — except a subtask, which names its parent. */}
                {!isEditing && parentTask && <p className="text-[12.5px] text-ink-3 mt-0.5">งานย่อยของ “{parentTask.title}”</p>}
                {/* In a project, say which one (ผู้ใช้ 2569-12-09) — งานเดี่ยว from สร้างใหม่ has none. */}
                {!isEditing && !parentTask && mode === 'task' && (() => {
                  const targetFolder = selectedFolderId ? taskFolders?.find((f) => f.id === selectedFolderId) : undefined;
                  const subText = [projectName, delegateMode ? 'มอบงานให้เพื่อนร่วมทีมหรือแผนกอื่น' : onKindStep ? 'เลือกประเภทงาน' : onCatStep && 'เลือกหมวดงาน'].filter(Boolean).join(' · ');
                  if (!subText && !targetFolder) return null;
                  return (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 min-w-0">
                      {subText && <p className="text-[12.5px] text-ink-3 truncate">{subText}</p>}
                      {targetFolder && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#E8F1FF] text-[#0041B8] px-2 py-0.5 text-[11.5px] font-semibold max-w-full">
                          <Folder size={11} className="shrink-0" />
                          <span className="truncate">{targetFolder.name}</span>
                        </span>
                      )}
                    </div>
                  );
                })()}
                </div>
              </div>
              <button onClick={askClose} aria-label="ปิด" className="text-slate-500 hover:text-slate-800 cursor-pointer" type="button">
                <X size={18} />
              </button>
            </div>

            {/* Opened with an explicit intent (เพิ่มงาน / นัดประชุม buttons) → no task/meeting switch. */}
            {!isEditing && !needsProjectPicker && !parentTask && !initialMode && (
            <div className="flex items-center gap-1 px-6 pb-3 shrink-0">
              <button
                type="button"
                onClick={() => setMode('task')}
                className={`flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  mode === 'task' ? 'bg-[#E8F1FF] text-[#0066FF]' : 'text-[#6F6F6F] hover:bg-slate-50'
                }`}
              >
                <ListChecks size={13} /> งาน
              </button>
              <button
                type="button"
                onClick={() => setMode('meeting')}
                className={`flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  mode === 'meeting' ? 'bg-[#E8F1FF] text-[#0066FF]' : 'text-[#6F6F6F] hover:bg-slate-50'
                }`}
              >
                <Users2 size={13} /> การประชุม
              </button>
            </div>
            )}

            {onKindStep ? (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full" role="radiogroup" aria-label="ประเภทงาน">
                    {([
                      ['submit', Send, 'ต้องส่งงาน', 'มีคนทำ ผู้ตรวจ และกำหนดส่ง · ทำเสร็จแล้วกดส่งให้ตรวจ'],
                      ['plain', SquareCheck, 'จดไว้ทำเอง', 'งานของฉันเอง ไม่ต้องส่ง ไม่มีผู้ตรวจ · วันที่ไม่บังคับ · เสร็จแล้วติ๊กเสร็จได้เลย'],
                    ] as const).map(([k, Icon, name, sub]) => (
                      <button key={k} type="button" role="radio" aria-checked={false} onClick={() => pickKind(k)}
                        className="group flex items-start gap-3 rounded-xl border border-line px-4 py-4 text-left cursor-pointer transition-colors hover:border-brand hover:bg-brand-soft">
                        <span className="mt-0.5 w-9 h-9 shrink-0 rounded-lg bg-soft-2 text-ink-3 group-hover:bg-white group-hover:text-brand flex items-center justify-center"><Icon size={18} /></span>
                        <span className="min-w-0 flex-1">
                          <b className="block text-[14px] font-semibold text-ink">{name}</b>
                          <span className="block mt-0.5 text-[12.5px] text-ink-2">{sub}</span>
                        </span>
                        <ChevronRight size={16} className="mt-2.5 shrink-0 text-ink-3 group-hover:text-brand" />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2 px-6 py-3.5 border-t border-line shrink-0">
                  <button type="button" onClick={askClose} className="h-10 px-5 rounded-xl border border-line-2 text-[13.5px] font-semibold text-ink hover:bg-soft cursor-pointer">ยกเลิก</button>
                </div>
              </div>
            ) : onCatStep ? (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 min-h-0 overflow-y-auto px-6 pt-3 pb-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5" role="radiogroup" aria-label="หมวดงาน">
                    {[{ id: '', name: 'ไม่ระบุหมวด', flag: false, dept: null as string | null }, ...tplChoices.map((t) => ({ id: t.id, name: t.name, flag: !!t.autoFlag, dept: t.department }))].map((c) => (
                      <button key={c.id || 'general'} type="button" role="radio" aria-checked={templateId === c.id} onClick={() => pickCategory(c.id)}
                        className={`group flex items-start gap-3 rounded-xl border px-4 py-3.5 text-left cursor-pointer transition-colors hover:border-brand hover:bg-brand-soft ${templateId === c.id ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                        <span className="mt-0.5 w-8 h-8 shrink-0 rounded-lg bg-soft-2 text-ink-3 group-hover:bg-white group-hover:text-brand flex items-center justify-center"><Tag size={16} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 min-w-0"><b className="truncate text-[13.5px] font-semibold text-ink">{c.name}</b></span>
                          {c.flag
                            ? <span className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] text-[#9E3A4B]"><Flag size={11} className="fill-current" />งานสำคัญ · ส่งต่อผู้บริหารตรวจด้วย</span>
                            : <span className="block mt-0.5 text-[12.5px] text-ink-2">{c.id ? 'งานปกติ' : 'ไม่ระบุหมวด'}</span>}
                        </span>
                        <ChevronRight size={16} className="mt-2 shrink-0 text-ink-3 group-hover:text-brand" />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2 px-6 py-3.5 border-t border-line shrink-0">
                  <button type="button" onClick={askClose} className="h-10 px-5 rounded-xl border border-line-2 text-[13.5px] font-semibold text-ink hover:bg-soft cursor-pointer">ยกเลิก</button>
                </div>
              </div>
            ) : (
            <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto px-6 pt-4 pb-1">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-3 items-stretch">
                {/* Left column: what the thing is (title/description) plus the status/folder bits tied to it.
                    Right column: who and when. Stacks into one column below lg, where the body scrolls instead.
                    The left column is a flex column whose รายละเอียด box absorbs any height the right column
                    has extra (the meeting form's right side is a good deal taller), so both columns end
                    together in every mode instead of the left trailing off into empty space. */}
                <div className="flex flex-col gap-3 min-w-0">
                  <div className="sm:col-span-2">
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">
                      {mode === 'task' ? 'ชื่องาน' : 'ชื่อการประชุม'} <span className="text-[#0066FF]">*</span>
                    </label>
                    <input
                      type="text"
                      autoFocus
                      placeholder={mode === 'task' ? 'เช่น ออกแบบหน้าร้านใหม่' : 'เช่น ประชุมทบทวนความคืบหน้าโครงการ'}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                    />
                  </div>

                  {needsProjectPicker && (
                    <div className="sm:col-span-2">
                      <label className="block text-[#272220] font-bold text-[11px] mb-1">
                        โครงการ <span className="text-[#0066FF]">*</span>
                      </label>
                      <Dropdown
                        value={pickedProjectId}
                        onChange={(value) => { setPickedProjectId(value); setStartDate(''); setDueDate(''); }}
                        placeholder="เลือกโครงการ..."
                        options={(projects ?? []).map((p) => ({ value: p.id, label: p.title }))}
                      />
                    </div>
                  )}

                  <div className="flex flex-col flex-1 min-h-0">
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">รายละเอียด (ไม่บังคับ)</label>
                    <textarea
                      rows={2}
                      placeholder="อธิบายรายละเอียดของงานนี้..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full flex-1 min-h-20 lg:min-h-16 resize-none p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                    />
                  </div>
                  {mode !== 'meeting' ? (
                    <>
                        {isEditing && editingTask && (
                          <div className="sm:col-span-2 flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
                            <div>
                              <p className="text-[#272220] font-bold text-[11px] mb-1">สถานะงาน</p>
                              <p className="text-[11px] text-[#6F6F6F]">
                                {hasSubtasks
                                  ? 'งานนี้มีงานย่อยแล้ว — สถานะคำนวณอัตโนมัติจากงานย่อยทั้งหมด (ดำเนินการอยู่จนกว่างานย่อยทุกงานจะเสร็จ) ไม่สามารถแก้ไขเองได้'
                                  : 'เปลี่ยนตามขั้นตอนอัตโนมัติ — ยังไม่เริ่ม/กำลังทำตามผู้รับผิดชอบ, รอตรวจ/เสร็จแล้วผ่านการ "ส่งงาน"/"ตรวจงาน"'}
                              </p>
                            </div>
                            {(() => {
                              const previewStatus = hasSubtasks ? editingTask.status : computeTaskStatus(editingTask.status, assigneeIds, blocked, startDate);
                              const color = TASK_STATUS_COLOR[previewStatus];
                              return (
                                <span
                                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap shrink-0"
                                  style={{ backgroundColor: `${color}1A`, color }}
                                >
                                  {TASK_STATUS_LABEL[previewStatus]}
                                </span>
                              );
                            })()}
                          </div>
                        )}

                        {isEditing && !hasSubtasks && editingTask?.status !== 'done' && (
                          <div className="sm:col-span-2">
                            <label className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={blocked}
                                onChange={(e) => setBlocked(e.target.checked)}
                                className="rounded border-[#E5E5E5] text-[#0066FF] focus:ring-[#0066FF] cursor-pointer"
                              />
                              <span className="text-[#272220] font-bold text-[11px]">ติดปัญหา</span>
                              <span className="text-[11px] text-[#6F6F6F]">— ทุกคนที่เกี่ยวข้องกับโปรเจคนี้จะได้รับแจ้งเตือน</span>
                            </label>
                            {blocked && (
                              <textarea
                                rows={2}
                                autoFocus
                                value={blockedReason}
                                onChange={(e) => setBlockedReason(e.target.value)}
                                placeholder="ติดปัญหาอะไร? (บังคับกรอก — จะโชว์ให้คนอื่นเห็นด้วย)"
                                className="w-full mt-2 p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                              />
                            )}
                          </div>
                        )}

                        {isEditing && pendingRequest && (
                          <p className="sm:col-span-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                            มีคำขอแก้ไขรออนุมัติอยู่แล้ว โดย {(() => {
                              const requester = employees.find((e) => e.id === pendingRequest.requestedBy);
                              return requester ? displayName(requester) : 'ไม่ทราบผู้ใช้งาน';
                            })()}
                            {' — เหตุผล: '}{pendingRequest.reason}
                          </p>
                        )}

                        {isEditing && !pendingRequest && !canEditDirectly && (
                          <div className="sm:col-span-2">
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">
                              เหตุผลที่ขอแก้ไข <span className="text-[#0066FF]">*</span>
                            </label>
                            <textarea
                              rows={2}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                              placeholder="งานนี้มีผู้รับผิดชอบแล้ว ระบุเหตุผลเพื่อขออนุมัติแก้ไข..."
                              className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                            />
                          </div>
                        )}

                        {!standalone && !parentTask && !editingTask?.parentTaskId && (taskFolders?.length ?? 0) > 0 && (
                          <div>
                            <label className="flex items-center gap-1.5 text-[#272220] font-bold text-[11px] mb-1">
                              <FolderKanban size={13} className="text-[#0066FF]" />
                              จัดกลุ่มในโฟลเดอร์งาน (ไม่บังคับ)
                            </label>
                            <Dropdown<string>
                              value={selectedFolderId}
                              onChange={setSelectedFolderId}
                              options={[
                                { value: '', label: 'ไม่อยู่ในโฟลเดอร์' },
                                ...(taskFolders ?? []).map((f) => ({ value: f.id, label: f.name })),
                              ]}
                            />
                          </div>
                        )}

                        {!isEditing && !standalone && (
                        <div>
                          <label className="flex items-center gap-2 cursor-pointer mb-1">
                            <input
                              type="checkbox"
                              checked={createFolder}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setCreateFolder(checked);
                                if (checked && !folderNameTouched) setFolderName(title.trim());
                              }}
                              className="rounded border-[#E5E5E5] text-[#0066FF] focus:ring-[#0066FF] cursor-pointer"
                            />
                            <HardDrive size={14} className="text-[#6F6F6F]" />
                            <span className="text-[#272220] font-bold text-[11px]">
                              {effectiveProjectDocFolderId ? 'สร้างโฟลเดอร์เก็บไฟล์ใน Drive ของโครงการ (ไม่บังคับ)' : 'สร้างโฟลเดอร์เก็บไฟล์ใน "เอกสาร Drive" (ไม่บังคับ)'}
                            </span>
                          </label>
                          {createFolder && (
                            <input
                              type="text"
                              placeholder="ชื่อโฟลเดอร์"
                              value={folderName}
                              onChange={(e) => { setFolderName(e.target.value); setFolderNameTouched(true); }}
                              className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                            />
                          )}
                        </div>
                        )}
                    </>
                  ) : (
                    <>
                        {tasksForMeetingPicker.length > 0 && (
                          <div className="sm:col-span-2">
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">ผูกกับงาน (ไม่บังคับ)</label>
                            <Dropdown
                              value={meetingTaskId}
                              onChange={setMeetingTaskId}
                              placeholder="ไม่ผูกกับงานใดเป็นการเฉพาะ — ประชุมของทั้งโครงการ"
                              options={tasksForMeetingPicker.map((t) => ({ value: t.id, label: t.title }))}
                            />
                          </div>
                        )}
                    </>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 content-start gap-x-4 gap-y-3 min-w-0">
                  {mode !== 'meeting' ? (
                    <>
                        {kindChoice && taskKind && (
                          <div className="sm:col-span-2">
                            <span className="block mb-1 text-[12.5px] font-semibold text-ink">ประเภทงาน</span>
                            <div className="flex items-center gap-2 min-h-9">
                              {plainTodo ? <SquareCheck size={15} className="shrink-0 text-ink-3" /> : <Send size={15} className="shrink-0 text-ink-3" />}
                              <span className="text-[13.5px] font-semibold text-ink">{plainTodo ? 'จดไว้ทำเอง' : 'ต้องส่งงาน'}</span>
                              <span className="text-[12.5px] text-ink-3">{plainTodo ? '· ไม่ต้องส่ง' : ''}</span>
                              <button type="button" onClick={() => pickKind(plainTodo ? 'submit' : 'plain')} className="text-[12.5px] font-semibold text-ink-3 hover:text-ink underline-offset-2 hover:underline cursor-pointer">เปลี่ยนเป็น{plainTodo ? 'ต้องส่งงาน' : 'จดไว้ทำเอง'}</button>
                            </div>
                          </div>
                        )}
                        {standalone && !isEditing && (
                          <div className="sm:col-span-2">
                            <span className="block text-[12.5px] font-semibold text-ink mb-1">ใครเห็นงานนี้</span>
                            <div role="radiogroup" aria-label="ใครเห็นงานนี้" className="grid grid-cols-2 gap-1 p-1 rounded-[11px] bg-soft border border-line max-w-sm">
                              {([[false, 'สาธารณะ'], [true, 'ส่วนตัว']] as const).map(([v, l]) => (
                                <button key={l} type="button" role="radio" aria-checked={isPrivate === v} onClick={() => setIsPrivate(v)}
                                  className={`h-8 rounded-lg text-[13px] font-semibold cursor-pointer transition-colors ${isPrivate === v ? 'bg-white text-brand-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]' : 'text-ink-2 hover:text-ink'}`}>{l}</button>
                              ))}
                            </div>
                            {isPrivate && <p className="mt-1 text-[12px] text-ink-3">เห็นแค่คุณกับคนทำ</p>}
                          </div>
                        )}

                        {/* หมวดงาน — picked on the first step, shown here as set (ผู้ใช้ 2569-12-09: chips here were confusing).
                            เปลี่ยน / ‹ goes back to the step. */}
                        {showCategories && (
                          <div className="sm:col-span-2">
                            <span className="block mb-1 text-[12.5px] font-semibold text-ink">หมวดงาน</span>
                            <div className="flex items-center gap-2 min-h-9">
                              <Tag size={15} className="shrink-0 text-ink-3" />
                              <span className="text-[13.5px] font-semibold text-ink">{pickedTemplate?.name ?? 'ไม่ระบุหมวด'}</span>
                              <button type="button" onClick={() => setCatStep(true)} className="text-[12.5px] font-semibold text-ink-3 hover:text-ink underline-offset-2 hover:underline cursor-pointer">เปลี่ยน</button>
                            </div>
                            {pickedTemplate?.autoFlag && <p className="mt-1 inline-flex items-center gap-1 text-[12px] text-[#9E3A4B]"><Flag size={12} className="fill-current" />ผู้ตรวจผ่านแล้วส่งต่อผู้บริหารตรวจด้วย (ตามหมวดนี้)</p>}
                          </div>
                        )}

                        {/* ผู้รับผิดชอบ | ผู้ตรวจ — two short boxes side by side; each opens its list over the form.
                            จดไว้ทำเอง: neither (it's mine, nobody reviews). */}
                        {!plainTodo && <>
                        <PeoplePicker
                          id="at-assignees"
                          label={<>{delegateMode ? <>ผู้รับมอบหมาย <span className="text-[#0066FF]">*</span></> : 'ผู้รับผิดชอบ'}{!isEditing && assigneeIds.length > 1 && <span className="font-normal text-ink-3"> · คนละ 1 งาน</span>}</>}
                          people={[...selectableEmployees(assigneeIds)].filter((e) => !delegateMode || e.id !== currentUserId).sort((a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId))}
                          value={assigneeIds}
                          onChange={setAssigneeIds}
                          multiple
                          meId={currentUserId}
                          emptyChip={!isEditing && meCanDo && !delegateMode ? creator : undefined}
                          placeholder={delegateMode ? 'เลือกผู้รับมอบหมาย' : 'เลือกคนทำ'}
                        />
                        <PeoplePicker
                          id="at-reviewer"
                          label={<>ผู้ตรวจ<span className="font-normal text-ink-3"> · ไม่บังคับ</span></>}
                          people={[...reviewerPeople].sort((a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId) || Number(!!headTags[b.id]) - Number(!!headTags[a.id]))}
                          tags={headTags}
                          value={reviewerIds}
                          onChange={(ids) => { setReviewerIds(ids); setReviewerTouched(true); if (ids.length) setReviewerMissing(false); }}
                          multiple={reviewerIds.length > 1}
                          meId={currentUserId}
                          disabled={doerTags}
                          placeholder="ไม่มีผู้ตรวจ"
                          open={reviewerOpen}
                          onOpenChange={setReviewerOpen}
                          invalid={reviewerMissing}
                          headerExtra={canFlag && !pickedTemplate?.autoFlag ? (
                            <button type="button" aria-pressed={important} onClick={() => setImportant((v) => !v)}
                              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border text-[12px] font-semibold cursor-pointer transition-colors ${important ? 'border-[#E0566F] bg-[#FBEFF1] text-[#9E3A4B]' : 'border-line-2 text-ink-2 hover:bg-soft'}`}>
                              <Flag size={12} className={important ? 'fill-current' : ''} /> ผู้บริหารตรวจด้วย
                            </button>
                          ) : undefined}
                        />
                        {reviewerMissing && <p role="alert" className="sm:col-start-2 -mt-1.5 text-[12px] font-medium text-[#B42318]">กรุณาเลือกผู้ตรวจ</p>}
                        {defaultReviewers.length > 0 && !reviewerTouched && reviewerIds.length > 0 && <p className="sm:col-start-2 -mt-1.5 text-[12px] text-ink-3">{parentReviewers.length ? 'ผู้ตรวจของงานหลัก' : (reviewerSettings?.projects?.[effectiveProjectId ?? ''] ?? []).length ? 'ตามที่ตั้งไว้ในตั้งค่าโครงการ' : 'เจ้าของโครงการ'} · เปลี่ยนได้</p>}
                        {!standalone && !isEditing && reviewerIds.length === 0 && <p className="sm:col-start-2 -mt-1.5 text-[12px] text-ink-3">ไม่มีผู้ตรวจ = คนทำปิดงานเองได้</p>}
                        </>}

                        {/* ส่งต่อแผนก (server migration 058): the doer's ฝ่าย first, then the next ones. Once a ฝ่าย's reviewer
                            passes it, it goes to the next ฝ่าย's head (or deputy) — only ฝ่าย with one can be picked. */}
                        {!isEditing && !parentTask && !standalone && (() => {
                          const doerOwnDivision = employees.find((x) => x.id === doerIds[0])?.division || '';
                          const last = relayNext[relayNext.length - 1] ?? doerOwnDivision;
                          const choices = orgDivisions.filter((d) => (d.headEmployeeId || d.deputyEmployeeId) && d.name !== last);
                          return (
                            <div className="sm:col-span-2">
                              <span className="block text-[12.5px] font-semibold text-ink mb-1">ส่งต่อแผนก <span className="font-normal text-ink-3">· ไม่บังคับ</span></span>
                              {doerIds.length === 0 || !doerOwnDivision ? (
                                <p className="text-[12px] text-ink-3">{doerIds.length === 0 ? 'เลือกผู้รับผิดชอบก่อน' : 'ผู้รับผิดชอบยังไม่ได้อยู่ในฝ่ายใด'}</p>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center h-7 px-2.5 rounded-full bg-soft text-[12.5px] text-ink-2">{doerOwnDivision}</span>
                                  {relayNext.map((name, i) => (
                                    <span key={`${name}-${i}`} className="inline-flex items-center gap-1.5">
                                      <ChevronRight size={14} className="text-ink-3" />
                                      <span className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full bg-brand-soft text-[12.5px] text-brand-ink">
                                        {name}
                                        <button type="button" aria-label={`เอา ${name} ออก`} onClick={() => setRelayNext((list) => list.slice(0, i))}
                                          className="grid place-items-center size-5 rounded-full hover:bg-white/70 cursor-pointer"><X size={12} /></button>
                                      </span>
                                    </span>
                                  ))}
                                  {relayNext.length < 10 && choices.length > 0 && (
                                    <>
                                      <ChevronRight size={14} className="text-ink-3" />
                                      <div className="w-44">
                                        <Dropdown value="" onChange={(v: string) => v && setRelayNext((list) => [...list, v])} placeholder="+ แผนกถัดไป"
                                          options={choices.map((d) => ({ value: d.name, label: d.name }))} />
                                      </div>
                                    </>
                                  )}
                                </div>
                              )}
                              {relayNext.length > 0 && <p className="mt-1 text-[12px] text-ink-3">ตรวจผ่านแล้วงานไปที่หัวหน้าฝ่ายถัดไป (ไม่มีหัวหน้า = ผู้แทน)</p>}
                            </div>
                          );
                        })()}

                        <div className="sm:col-span-2"><PriorityPicker value={priority} onChange={setPriority} hint="กำหนดความเร่งด่วนของงาน" optional /></div>


                        {!plainTodo && <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">วันที่เริ่ม</label>
                          <ThaiDatePicker
                            value={startDate}
                            onChange={setStartDate}
                            min={effectiveProjectStartDate || undefined}
                            max={effectiveProjectEndDate || undefined}
                            hasError={!taskStartInRange}
                          />
                        </div>}
                        <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">{plainTodo ? <>ทำให้เสร็จภายใน<span className="font-normal text-ink-3"> · ไม่บังคับ</span></> : 'กำหนดส่ง'}</label>
                          <ThaiDatePicker
                            value={dueDate}
                            onChange={setDueDate}
                            min={startDate || effectiveProjectStartDate || undefined}
                            max={effectiveProjectEndDate || undefined}
                            hasError={!taskDateOrderValid || !taskDueInRange}
                          />
                        </div>
                        {!taskDateOrderValid && (
                          <p className="sm:col-span-2 -mt-1.5 text-xs text-red-600">กำหนดส่งต้องไม่อยู่ก่อนวันที่เริ่ม</p>
                        )}
                        {taskDateOrderValid && (!taskStartInRange || !taskDueInRange) && projectRangeLabel && (
                          <p className="sm:col-span-2 -mt-1.5 text-xs text-red-600">วันที่ของงาน{projectRangeLabel}</p>
                        )}

                        {/* Only shown for a same-day task (start = due): that's the one case a
                            day-based reminder can't express, so it needs an actual time of day to
                            count hours/minutes against instead — see isSameDayDeadline. */}
                        {isSameDayTask && (
                          <div className="sm:col-span-2">
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">เวลาที่ต้องเสร็จ</label>
                            <ThaiTimePicker value={dueTime} onChange={setDueTime} clearable placeholder="ไม่ระบุเวลา" ariaLabel="เวลาที่ต้องเสร็จ" />
                            <p className="mt-1 text-[11px] text-[#6F6F6F]">งานเริ่มและกำหนดส่งวันเดียวกัน — ใส่เวลาเพื่อตั้งเตือนล่วงหน้าเป็นชั่วโมง/นาทีได้</p>
                          </div>
                        )}

                        {(!plainTodo || dueDate) && <div className="sm:col-span-2">
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">เตือนฉันก่อนกำหนดส่ง</label>
                          {isEditing ? (
                            <DeadlineReminderField
                              {...savedReminder}
                              limit={reminderLimit(startDate, dueDate)}
                              minuteMode={isSameDayTask}
                              minuteLimit={isSameDayTask ? minuteReminderLimit(dueDate, dueTime) : null}
                              deadlineWord="กำหนดส่ง"
                              note="บันทึกทันที ไม่ต้องรออนุมัติ"
                              warning={doerIds.includes(currentUserId) ? undefined : 'คุณไม่ได้เป็นผู้รับผิดชอบงานนี้ จึงจะไม่ได้รับการเตือน'}
                            />
                          ) : (
                            <DeadlineReminderField
                              days={pendingReminder ?? (isSameDayTask ? encodeMinuteLeads(DEFAULT_DEADLINE_REMINDER_MINUTES) : DEFAULT_DEADLINE_REMINDER_DAYS)}
                              isDefault={pendingReminder === null}
                              onChange={setPendingReminder}
                              limit={reminderLimit(startDate, dueDate)}
                              minuteMode={isSameDayTask}
                              minuteLimit={isSameDayTask ? minuteReminderLimit(dueDate, dueTime) : null}
                              deadlineWord="กำหนดส่ง"
                              note="จะบันทึกพร้อมกับงานนี้"
                              warning={doerIds.includes(currentUserId) ? undefined : 'เตือนเฉพาะผู้รับผิดชอบงาน — คุณยังไม่ได้อยู่ในรายชื่อผู้รับผิดชอบ'}
                            />
                          )}
                        </div>}
                    </>
                  ) : (
                    <>
                        <div className="sm:col-span-2">
                          <span className="block text-[#272220] font-bold text-[11px] mb-1">วัน-เวลานัดประชุม <span className="text-[#0066FF]">*</span></span>
                          <OnceOrRepeat repeating={meetingRepeating} onChange={setMeetingRepeating} />
                        </div>
                        {meetingRepeating ? (
                          <div className="sm:col-span-2">
                            <RepeatPicker
                              value={meetingRepeat} onChange={setMeetingRepeat}
                              startISO={meetingDate} onStartChange={setMeetingDate}
                              startTime={meetingStartTime} endTime={meetingEndTime} onStartTime={changeMeetingStart} onEndTime={setMeetingEndTime}
                              timeError={!meetingTimeOrderValid} minISO={effectiveProjectStartDate} maxISO={effectiveProjectEndDate}
                            />
                          </div>
                        ) : (
                        <div className="sm:col-span-2 grid grid-cols-3 gap-3">
                          <div>
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">วันที่ <span className="text-[#0066FF]">*</span></label>
                            <ThaiDatePicker
                              value={meetingDate}
                              onChange={setMeetingDate}
                              min={effectiveProjectStartDate || undefined}
                              max={effectiveProjectEndDate || undefined}
                              hasError={!meetingDateInRange}
                            />
                          </div>
                          <div>
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">เวลาเริ่ม <span className="text-[#0066FF]">*</span></label>
                            <ThaiTimePicker value={meetingStartTime} onChange={changeMeetingStart} ariaLabel="เวลาเริ่ม" />
                          </div>
                          <div>
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">เวลาสิ้นสุด</label>
                            <ThaiTimePicker value={meetingEndTime} onChange={setMeetingEndTime} hasError={!meetingTimeOrderValid} ariaLabel="เวลาสิ้นสุด" />
                          </div>
                        </div>
                        )}
                        {!meetingTimeOrderValid && (
                          <p className="sm:col-span-2 -mt-1.5 text-xs text-red-600">เวลาสิ้นสุดต้องไม่อยู่ก่อนเวลาเริ่ม</p>
                        )}
                        {meetingTimeOrderValid && !meetingDateInRange && projectRangeLabel && (
                          <p className="sm:col-span-2 -mt-1.5 text-xs text-red-600">วันที่ประชุม{projectRangeLabel}</p>
                        )}

                        <div className="sm:col-span-2">
                          <ReminderPicker value={meetingReminders} onChange={setMeetingReminders} />
                        </div>

                        {creatorField}

                        <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">ผู้เข้าร่วมประชุม (ไม่บังคับ)</label>
                          <EmployeeMultiSelect
                            employees={selectableEmployees(attendeeIds)}
                            valueIds={attendeeIds}
                            onChange={setAttendeeIds}
                            selectAll
                            placeholder="ค้นหาหรือเลือกพนักงาน..."
                          />
                        </div>

                        <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">สถานที่ (ไม่บังคับ)</label>
                          <input
                            type="text"
                            placeholder="เช่น ห้องประชุมชั้น 3"
                            value={location}
                            onChange={(e) => setLocation(e.target.value)}
                            className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                          />
                        </div>

                        <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">ลิงก์แผนที่ (ไม่บังคับ)</label>
                          <input
                            type="text"
                            placeholder="เช่น https://maps.google.com/..."
                            value={locationLink}
                            onChange={(e) => setLocationLink(e.target.value)}
                            className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">ลิงก์ประชุมออนไลน์ (ไม่บังคับ)</label>
                          <input
                            type="text"
                            placeholder="เช่น https://meet.google.com/..."
                            value={meetingLink}
                            onChange={(e) => setMeetingLink(e.target.value)}
                            className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                          />
                        </div>
                    </>
                  )}
                </div>

                {mode !== 'meeting' && (
                  <>
                    {!isEditing && !standalone && (
                    <div className="lg:col-span-2 border-t border-slate-100 pt-3">
                      <label className="block text-[#272220] font-bold text-[11px] mb-1">
                        ไฟล์แนบ/ลิงก์ประกอบ (ไม่บังคับ) <span className="font-normal text-[#6F6F6F]">— ไม่เกิน {formatFileSize(MAX_FILE_BYTES)} ต่อไฟล์</span>
                      </label>
                      {/* File picker and link field sit side by side (stacked below sm) so this
                          row costs one line of height instead of two. */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 lg:gap-x-6">
                      <div className="flex gap-2">
                        <label className="flex-1 flex items-center gap-2 justify-center h-10 px-3 border border-dashed border-[#E5E5E5] rounded-lg cursor-pointer hover:bg-slate-50 text-xs text-[#6F6F6F]">
                          <Paperclip size={14} />
                          แนบไฟล์
                          <input
                            type="file"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              setFileError('');
                              // Copy into a plain array BEFORE resetting the input — e.target.files is a
                              // live FileList, so clearing value first empties it and nothing gets attached.
                              const pickedNow = e.target.files ? Array.from(e.target.files) : [];
                              e.target.value = '';
                              if (pickedNow.length === 0) return;
                              const oversized: string[] = [];
                              const accepted: globalThis.File[] = [];
                              pickedNow.forEach((f) => {
                                if (f.size > MAX_FILE_BYTES) oversized.push(f.name);
                                else accepted.push(f);
                              });
                              if (oversized.length > 0) setFileError(`ไฟล์ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)} ถูกข้าม: ${oversized.join(', ')}`);
                              setPickedFiles((prev) => [...prev, ...accepted]);
                            }}
                          />
                        </label>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="url"
                          value={linkUrl}
                          onChange={(e) => setLinkUrl(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter') return;
                            e.preventDefault();
                            const url = linkUrl.trim();
                            if (!url) return;
                            setPickedLinks((prev) => [...prev, { name: suggestLinkName(url) || url, url }]);
                            setLinkUrl('');
                          }}
                          placeholder="แปะลิงก์ที่นี่แล้วกด + เพื่อแนบ..."
                          className="flex-1 min-w-0 p-2.5 text-xs border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const url = linkUrl.trim();
                            if (!url) return;
                            setPickedLinks((prev) => [...prev, { name: suggestLinkName(url) || url, url }]);
                            setLinkUrl('');
                          }}
                          disabled={!linkUrl.trim()}
                          className="w-10 h-10 shrink-0 rounded-lg border border-[#E5E5E5] text-[#6F6F6F] hover:bg-slate-50 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          <Link2 size={15} />
                        </button>
                      </div>
                      </div>
                      {fileError && <p className="text-xs text-red-600 mt-1.5">{fileError}</p>}

                      {(pickedFiles.length > 0 || pickedLinks.length > 0) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 lg:gap-x-6 mt-2">
                          {pickedFiles.map((f, idx) => {
                            const { Icon, color } = getItemVisual({ kind: 'file', name: f.name, fileMimeType: f.type });
                            return (
                              <div key={`file-${idx}`} className="flex items-center gap-2 px-2 py-1.5 border border-[#CFE0FF] rounded-xl bg-[#E8F1FF]">
                                <div className="w-7 h-7 rounded-lg bg-white flex items-center justify-center shrink-0">
                                  <Icon size={15} className={color} />
                                </div>
                                {/* Name and size share one line — a second line per chip is what pushed
                                    a handful of attachments past the modal's no-scroll height. */}
                                <p className="min-w-0 flex-1 truncate text-xs font-medium text-[#272220]">
                                  {f.name} <span className="font-normal text-[11px] text-[#6F6F6F]">{formatFileSize(f.size)}</span>
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setPickedFiles((prev) => prev.filter((_, i) => i !== idx))}
                                  className="text-slate-500 hover:text-red-600 cursor-pointer shrink-0"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            );
                          })}
                          {pickedLinks.map((link, idx) => {
                            const { Icon, color } = getItemVisual({ kind: 'link', name: link.name });
                            return (
                              <div key={`link-${idx}`} className="flex items-center gap-2 px-2 py-1.5 border border-[#CFE0FF] rounded-xl bg-[#E8F1FF]">
                                <div className="w-7 h-7 rounded-lg bg-white flex items-center justify-center shrink-0">
                                  <Icon size={15} className={color} />
                                </div>
                                <p className="min-w-0 flex-1 truncate text-xs font-medium text-[#272220]" title={link.url}>
                                  {link.name} <span className="font-normal text-[11px] text-[#6F6F6F]">{link.url}</span>
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setPickedLinks((prev) => prev.filter((_, i) => i !== idx))}
                                  className="text-slate-500 hover:text-red-600 cursor-pointer shrink-0"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    )}
                  </>
                )}

                {formError && (
                  <p className="lg:col-span-2 text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>
                )}
              </div>
              </div>

              <div className="shrink-0 px-6 py-3 border-t border-line flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={askClose}
                  className="px-4 h-10 text-[13.5px] font-semibold text-ink bg-white hover:bg-soft rounded-[10px] border border-line-2 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={!isFormValid || isSubmitting}
                  className={`min-w-[132px] px-5 h-10 text-white font-semibold text-[13.5px] rounded-[10px] transition-colors ${
                    isFormValid && !isSubmitting ? 'bg-brand hover:bg-brand-hover cursor-pointer' : 'bg-brand/50 cursor-not-allowed'
                  }`}
                >
                  {isEditing && !canEditDirectly
                    ? (isSubmitting ? 'กำลังส่งคำขอ...' : 'ส่งคำขอแก้ไข')
                    : isSubmitting
                    ? 'กำลังบันทึก...'
                    : isEditing
                    ? 'บันทึกการแก้ไข'
                    : mode === 'task'
                    ? (delegateMode ? 'มอบหมายงาน' : 'เพิ่มงาน')
                    : 'นัดประชุม'}
                </button>
              </div>
            </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
