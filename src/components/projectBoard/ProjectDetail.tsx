import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { consumeAddTask } from '../../lib/createIntent';
import { motion } from 'motion/react';
import { TabFade } from '../Motion';
import { useNavigate } from 'react-router-dom';
import { Settings2, SlidersHorizontal, FolderInput, FolderOpen, CheckCircle2, RotateCcw, Clock, Lock, X, ListChecks, Users2, Plus, Pencil, ArrowRight, BarChart3, Building2, CalendarDays, Flag, Gauge, LayoutGrid, Target, User as UserIcon, UserPlus, Wallet, type LucideIcon } from 'lucide-react';
import { Employee, Meeting, LinkedDoc } from '../../types';
import { ProjectRow, ProjectTaskFolder, ProjectTaskItem, ProjectTaskStatus, CustomProjectStatus, CustomProjectType } from './types';
import { STATUS_DOT, TASK_STATUS_LABEL, TASK_STATUS_COLOR, TASK_SUMMARY_ORDER, TASK_STATUS_ICON, resolveTaskDisplayStatus } from './statusMeta';
import { displayName } from '../../lib/people';
import { isPastMeeting } from '../../lib/datetime';
import { ChangeRequest, createProjectFolder, deleteProjectFolder, fetchProjectFolders, renameProjectFolder } from '../../lib/api';
import { isOwner, resolveValidIds, isProjectDelegate, isResponsibleForProject } from '../../lib/ownership';
import EmployeeAvatar from '../EmployeeAvatar';
import Dropdown from '../Dropdown';
import Tooltip from '../Tooltip';
import AddTaskModal from './AddTaskModal';
import EditProjectModal from './EditProjectModal';
import AddResponsibleModal from './AddResponsibleModal';
import { useAppData } from '../../context/AppDataContext';
import ProjectApprovalBanner from './ProjectApprovalBanner';
import { StatusPill } from './ProjectTable';
import { isProjectOverdue } from './ProjectOverview';
import ProjectTasksPanel from './ProjectTasksPanel';
import ProjectTracker from './ProjectTracker';
import ProjectUpdateSheet from './ProjectUpdateSheet';
import ProjectPhaseTab from './ProjectPhaseTab';
import { NOT_READY } from '../ui/wp';
import { isApprovalGated } from '../../lib/projectApproval';
import ScheduleMeetingModal from './ScheduleMeetingModal';
import CancelMeetingModal from './CancelMeetingModal';
import ProjectTeamTab from './ProjectTeamTab';
import ProjectMeetingsTab from './ProjectMeetingsTab';
import ProjectTimeline from './ProjectTimeline';
import { openTaskPopup, requestTaskFocus, setTaskPopupActions } from '../../lib/taskPopup';
import { useConfirm } from '../../context/ConfirmContext';
import ProjectTimelineMobile from './ProjectTimelineMobile';
import PeopleCell from './PeopleCell';
import PendingRequestCard from './PendingRequestCard';
import DeleteRequestModal, { DeleteRequestTarget } from './DeleteRequestModal';
import { CompanyTags } from '../ui/CompanyTags';
import ProjectSettingsModal from './ProjectSettingsModal';
import MoveTaskDialog from './MoveTaskDialog';
import RedCount from '../ui/RedCount';
import { isPendingMeeting, isPendingTask } from '../../lib/pendingWork';
import { hasNews } from '../../lib/taskNews';
import { PriorityBadge } from './PriorityPicker';

type DetailTab = 'overview' | 'tasks' | 'team' | 'meetings' | 'phase' | 'timeline';
type TaskFilter = 'all' | ProjectTaskStatus;

const TABS: { value: DetailTab; label: string }[] = [
  { value: 'overview', label: 'ภาพรวม' },
  { value: 'tasks', label: 'งาน' },
  { value: 'team', label: 'ทีม' },
  { value: 'meetings', label: 'การประชุม' },
  { value: 'phase', label: 'Phase' },
];

const TAB_ICON: Record<DetailTab, LucideIcon> = {
  overview: LayoutGrid,
  phase: Flag,
  tasks: ListChecks,
  team: Users2,
  meetings: CalendarDays,
  timeline: BarChart3,
};


const THAI_WEEKDAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const THAI_MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const LATEST_TASK_COUNT = 5;
const UPCOMING_MEETING_COUNT = 3;

// Overlapping avatars for the "ทีม" row — first three faces plus "+N", full names on hover.
function AvatarStack({ people }: { people: Employee[] }) {
  const shown = people.slice(0, 3);
  const rest = people.length - shown.length;
  return (
    <Tooltip content={people.map((p) => displayName(p)).join(', ')}>
      <span className="inline-flex items-center">
        {shown.map((p, i) => (
          <span key={p.id} className={`rounded-full ring-2 ring-white ${i > 0 ? '-ml-2' : ''}`}>
            {p.avatar ? (
              <img src={p.avatar} alt="" className="w-7 h-7 rounded-full object-cover" />
            ) : (
              <EmployeeAvatar name={p.name} sizePx={28} />
            )}
          </span>
        ))}
        {rest > 0 && (
          <span className="-ml-2 w-7 h-7 rounded-full ring-2 ring-white bg-slate-100 text-[11px] font-bold text-[#515151] flex items-center justify-center">+{rest}</span>
        )}
      </span>
    </Tooltip>
  );
}

const TASK_FILTER_OPTIONS: { value: TaskFilter; label: string }[] = [
  { value: 'all', label: 'ทุกสถานะ' },
  { value: 'todo', label: TASK_STATUS_LABEL.todo },
  { value: 'in_progress', label: TASK_STATUS_LABEL.in_progress },
  { value: 'review', label: TASK_STATUS_LABEL.review },
  { value: 'blocked', label: TASK_STATUS_LABEL.blocked },
  { value: 'done', label: TASK_STATUS_LABEL.done },
];

function formatBudget(budget: number | null): string {
  if (budget === null) return 'ยังไม่มี';
  return `฿${budget.toLocaleString('th-TH')}`;
}

interface ProjectDetailProps {
  row: ProjectRow;
  tasks: ProjectTaskItem[];
  meetings: Meeting[];
  employees: Employee[];
  currentUserId: string;
  onAddTask: (task: Omit<ProjectTaskItem, 'id'>) => Promise<ProjectTaskItem>;
  onUpdateTask: (id: string, updates: Partial<ProjectTaskItem>) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onAddMeeting: (meeting: Omit<Meeting, 'id'>) => Promise<void>;
  onUpdateMeeting: (id: string, updates: import('../../lib/api').MeetingUpdate, reason?: string) => Promise<void>;
  onCreateFolder: (name: string, parentId: string | null, taskId: string | undefined, projectId: string) => Promise<string>;
  onUpdateProject: (updates: Partial<ProjectRow>) => Promise<void>;
  existingProjectTitles: string[];
  customStatuses: CustomProjectStatus[];
  customTypes: CustomProjectType[];
  changeRequests: ChangeRequest[];
  onRequestChange: (
    entityType: 'project' | 'project_task',
    entityId: string,
    requestType: 'edit' | 'delete',
    proposedChanges: Record<string, unknown> | undefined,
    reason: string
  ) => Promise<void>;
  onDecideChangeRequest: (requestId: string, decision: 'approve' | 'reject', note?: string) => Promise<void>;
  documents: LinkedDoc[];
  onAddDocument: (doc: Omit<LinkedDoc, 'id'>) => Promise<LinkedDoc>;
  orgSections: string[];
  // Every other project — for resolving/showing this one's โครงการหลัก/โครงการย่อย (see
  // parentProject/childProjects below) and for EditProjectModal's own "โครงการหลัก" picker.
  projects: ProjectRow[];
  onSelectProject: (id: string) => void;
  // ผู้บริหาร bypasses the owner-approval gate everywhere in this component — sees an "unowned"
  // experience (direct save/delete) regardless of whether they're actually an owner/assignee.
  isExecutive: boolean;
  // One-shot deep-link (e.g. from the Calendar page's meeting click) — which tab to open on first
  // mount instead of the usual "ภาพรวม" default. Any value outside DetailTab's own set is ignored.
  initialTab?: string | null;
  initialTaskId?: string | null;
  initialMeetingId?: string | null;
  onConsumedInitialMeeting?: () => void;
}

// แผนงาน (Gantt) tab removed (ผู้ใช้ 2569-12-09: ไม่จำเป็น) — its render below is unreachable now.
const DETAIL_TABS: DetailTab[] = ['overview', 'tasks', 'team', 'meetings', 'phase'];

export default function ProjectDetail({ row, tasks, meetings, employees, currentUserId, onAddTask, onUpdateTask, onDeleteTask, onAddMeeting, onUpdateMeeting, onCreateFolder, onUpdateProject, existingProjectTitles, customStatuses, customTypes, projects, onSelectProject, changeRequests, onRequestChange, onDecideChangeRequest, documents, onAddDocument, orgSections, isExecutive, initialTab, initialTaskId, initialMeetingId, onConsumedInitialMeeting }: ProjectDetailProps) {
  // 'add-task' is a deep-link from the Calendar's "+ เพิ่ม → เพิ่มงาน": land on the งาน tab with the
  // add-task form already open.
  const [taskView, setTaskView] = useState<'list' | 'track' | 'updates'>('list');
  // Switching รายการ / ติดตามสถานะ / ตารางอัปเดต used to jump the page up when the new view was shorter (or still
  // loading) — the page got too short for the scroll spot. Keep the area at least down to the bottom of the screen.
  const [taskViewMinH, setTaskViewMinH] = useState(0);
  const keepTaskViewSpace = (el: HTMLElement) => {
    const area = el.closest('[data-task-view]');
    if (area) setTaskViewMinH(Math.max(0, Math.round(window.innerHeight - area.getBoundingClientRect().top)));
  };
  const [tab, setTab] = useState<DetailTab>(() => (
    initialMeetingId ? 'meetings'
      : initialTab === 'add-task' ? 'tasks'
      : initialTab && (DETAIL_TABS as string[]).includes(initialTab) ? (initialTab as DetailTab) : 'overview'
  ));
  useEffect(() => {
    if (initialMeetingId) setTab('meetings');
  }, [initialMeetingId]);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(initialTab === 'add-task');
  const [editingTask, setEditingTask] = useState<ProjectTaskItem | null>(null);
  // งานย่อย — which task (if any) AddTaskModal is currently creating a new subtask under.
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<ProjectTaskItem | null>(null);
  const [isEditProjectOpen, setIsEditProjectOpen] = useState(false);
  // Quick "เพิ่มผู้รับผิดชอบ" shortcut — a small picker for both ผู้รับผิดชอบหลัก and ผู้รับผิดชอบร่วม
  // instead of sending someone through the full "แก้ไขโครงการ" form just to add people. Always shown;
  // the modal itself decides between saving directly and filing a change request.
  const [isAddOwnerOpen, setIsAddOwnerOpen] = useState(false);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const { handleProjectApproval, setDocCurrentFolderId, currentUser, projectTasks: allTasks, handleClearTaskFolder, handleEnsureProjectFolder, reloadDocuments, taskNews } = useAppData();
  // red งานค้าง on the งาน / การประชุม tabs — same rules as the sidebar badge (ผู้ใช้ 2569-12-15)
  const tabPending = useMemo<Partial<Record<DetailTab, number>>>(() => {
    const me = currentUser?.id ?? '';
    if (!me) return {};
    const exec = currentUser?.accountType === 'executive';
    return {
      tasks: tasks.filter((t) => isPendingTask(t, me, exec) || hasNews(taskNews[t.id])).length,
      meetings: meetings.filter((m) => m.projectId === row.id && isPendingMeeting(m, me)).length,
    };
  }, [tasks, meetings, row.id, currentUser, taskNews]);
  const isSuper = currentUser?.accountType === 'superadmin';
  // Short notice above the tabs (project requests, delete-request clash, …).
  const [handoffNotice, setHandoffNotice] = useState('');
  const [makingFolder, setMakingFolder] = useState(false);
  // อนุมัติโครงการ: until ผู้บริหาร approves, tasks can be planned but not started or submitted.
  const projectGated = isApprovalGated(row.status);
  // Planning stays open while the project waits for approval (the server keeps those tasks at ยังไม่เริ่ม).
  const addLocked = false;
  const LOCK_MSG = 'รอผู้บริหารอนุมัติโครงการก่อน จึงจะเพิ่มงานได้';
  // ส่งปิดโครงการ (mockup): offered once every task is done; the executive approves closing.
  const allDone = tasks.length > 0 && tasks.every((t) => t.status === 'done');
  const canAskClose = allDone && (row.status === 'in_progress' || row.status === 'on_hold');
  const isClosed = row.status === 'completed' || row.status === 'cancelled';
  const navigate = useNavigate();
  // Every task opens in the one task popup (lib/taskPopup.ts) — also when arriving via /tasks?task=<id>.
  const openTask = (t: ProjectTaskItem) => openTaskPopup(t.id);
  useEffect(() => { if (initialTaskId) openTaskPopup(initialTaskId); }, [initialTaskId]);
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  const [cancellingMeeting, setCancellingMeeting] = useState<Meeting | null>(null);
  // A gated delete's required reason now comes from a proper modal instead of a cramped inline
  // text input squeezed into the table row — one shared instance for both task tables below.
  const [deleteReasonTarget, setDeleteReasonTarget] = useState<DeleteRequestTarget | null>(null);
  // "ขยาย" maximizes just the workspace (tabs row + the active tab's content) to fill the page's
  // own content area — the Sidebar and Header stay put, only this card grows into the space
  // beneath/beside them, sliding up to fill it and back down to its normal in-flow size. Escape
  // drops back, unless a modal on top is the one open.
  const [isWorkspaceExpanded, setIsWorkspaceExpanded] = useState(false);
  // `layout` only stays on for the brief moment the expand/collapse toggle itself is animating —
  // left on permanently, Framer Motion also spring-animates every ordinary height change this
  // element goes through (e.g. switching to a tab with a shorter/taller task table), which made
  // routine tab switches feel like they were bouncing/resizing instead of changing instantly.
  const [isAnimatingExpandToggle, setIsAnimatingExpandToggle] = useState(false);
  const isAnyModalOpen = isAddTaskOpen || isEditProjectOpen || isAddOwnerOpen || Boolean(editingMeeting || cancellingMeeting || deleteReasonTarget);
  useEffect(() => {
    if (!isWorkspaceExpanded || isAnyModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setIsAnimatingExpandToggle(true); setIsWorkspaceExpanded(false); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isWorkspaceExpanded, isAnyModalOpen]);

  // Measured against <main> itself (the one scrollable content area the Sidebar/Header shell
  // already carves out) rather than the viewport — <main>'s own box already excludes the Sidebar's
  // width (which varies: hidden on mobile, collapsed/expanded on desktop, user-toggled) and the
  // Header's height, so "expand" fills exactly the remaining workspace instead of covering them.
  // Re-measures on any resize of <main> itself (a ResizeObserver, not a window 'resize' listener,
  // since a Sidebar collapse toggle changes <main>'s box via flexbox with no window resize event).
  const [expandedRect, setExpandedRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!isWorkspaceExpanded) {
      setExpandedRect(null);
      return;
    }
    const mainEl = document.querySelector('main');
    if (!mainEl) return;
    const update = () => {
      const rect = mainEl.getBoundingClientRect();
      setExpandedRect({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(mainEl);
    return () => observer.disconnect();
  }, [isWorkspaceExpanded]);

  // "สร้างการประชุม" opens the modal on its meeting tab; ทีม's "มอบหมายงาน" pre-fills the assignee;
  // "+ เพิ่มงาน" inside a task folder pre-fills folderId.
  const [addPreset, setAddPreset] = useState<{ mode?: 'task' | 'meeting'; assignee?: string; folderId?: string }>({});
  const openAddTask = (preset: { mode?: 'task' | 'meeting'; assignee?: string; folderId?: string } = {}) => { setEditingTask(null); setAddingSubtaskFor(null); setAddPreset(preset); setIsAddTaskOpen(true); };
  // โฟลเดอร์งานในโครงการ (sql/076)
  const [taskFolders, setTaskFolders] = useState<ProjectTaskFolder[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchProjectFolders(row.id)
      .then((list) => { if (!cancelled) setTaskFolders(list); })
      .catch(() => { if (!cancelled) setTaskFolders([]); });
    return () => { cancelled = true; };
  }, [row.id]);
  const handleCreateTaskFolder = async (name: string) => {
    const created = await createProjectFolder(row.id, name);
    setTaskFolders((prev) => [...prev, created]);
    reloadDocuments(); // the server made its Drive folder too
    return created;
  };
  const handleRenameTaskFolder = async (folderId: string, name: string) => {
    const updated = await renameProjectFolder(row.id, folderId, name);
    setTaskFolders((prev) => prev.map((f) => (f.id === folderId ? updated : f)));
    reloadDocuments();
  };
  const handleDeleteTaskFolder = async (folderId: string) => {
    await deleteProjectFolder(row.id, folderId);
    setTaskFolders((prev) => prev.filter((f) => f.id !== folderId));
    handleClearTaskFolder(folderId);
    reloadDocuments(); // its files moved out to the project's Drive folder
  };
  // Arrived from "สร้างใหม่ → งาน" (lib/createIntent.ts): open the add-task form once.
  useEffect(() => { if (consumeAddTask(row.id)) openAddTask({ mode: 'task' }); }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const openEditTask = (task: ProjectTaskItem) => { setEditingTask(task); setAddingSubtaskFor(null); setAddPreset({}); setIsAddTaskOpen(true); };
  const openAddSubtask = (parent: ProjectTaskItem) => { setEditingTask(null); setAddingSubtaskFor(parent); setAddPreset({}); setIsAddTaskOpen(true); };
  const confirm = useConfirm();
  // ส่งปิด / เปิดอีกครั้ง (server/routes/project-approvals.ts): an executive does it straight away, anyone else asks.
  const approvalStep = async (step: 'close_request' | 'reopen', title: string) => {
    if (!(await confirm({ title, message: `"${row.title}"`, confirmLabel: 'ยืนยัน' }))) return;
    try { await handleProjectApproval(row.id, step); setHandoffNotice(isExecutive ? 'บันทึกแล้ว' : 'ส่งคำขอให้ผู้บริหารแล้ว'); }
    catch (err) { setHandoffNotice(err instanceof Error ? err.message : 'ทำรายการไม่สำเร็จ'); }
  };
  // Deleting from the popup: someone else's top-level task needs a reason + the owner's approval,
  // otherwise a plain confirm (same rule the old ⋯ menu had).
  const deleteTaskFlow = async (t: ProjectTaskItem) => {
    const pending = !t.parentTaskId && changeRequests.some((r) => r.entityType === 'project_task' && r.entityId === t.id && r.status === 'pending');
    if (pending) { setHandoffNotice('งานนี้มีคำขอลบรออนุมัติอยู่แล้ว'); return; }
    const requiresReason = !isExecutive && !isSuper && !t.parentTaskId && !isOwner(resolveValidIds(t.assigneeEmployeeIds, employees), currentUserId);
    if (requiresReason) {
      setDeleteReasonTarget({ label: 'ลบงาน', itemLabel: t.title, onConfirm: (reason) => onRequestChange('project_task', t.id, 'delete', undefined, reason) });
      return;
    }
    const ok = await confirm({ title: 'ยืนยันการลบงาน?', message: `ลบ "${t.title}" ออกจากโครงการถาวร งานย่อย (ถ้ามี) จะถูกลบไปด้วย`, tone: 'danger' });
    if (ok) onDeleteTask(t.id);
  };
  const popupActions = { edit: openEditTask, del: deleteTaskFlow, sub: openAddSubtask };
  const popupActionsRef = useRef(popupActions);
  popupActionsRef.current = popupActions;
  useEffect(() => {
    setTaskPopupActions({
      projectId: row.id,
      onEdit: (t) => popupActionsRef.current.edit(t),
      onDelete: (t) => { void popupActionsRef.current.del(t); },
      onAddSubtask: (t) => popupActionsRef.current.sub(t),
    });
    return () => setTaskPopupActions(null);
  }, [row.id]);
  const closeTaskModal = () => { setIsAddTaskOpen(false); setEditingTask(null); setAddingSubtaskFor(null); };

  const counts = useMemo(() => {
    const parentIds = new Set(tasks.map((t) => t.parentTaskId).filter((id): id is string => Boolean(id)));
    const leafTasks = tasks.filter((t) => !parentIds.has(t.id));
    const base = { total: leafTasks.length, todo: 0, done: 0, in_progress: 0, review: 0, blocked: 0 };
    leafTasks.forEach((t) => {
      const status = resolveTaskDisplayStatus(t.status, t.startDateISO);
      if (status === 'todo') base.todo += 1;
      else if (status === 'done') base.done += 1;
      else if (status === 'in_progress') base.in_progress += 1;
      else if (status === 'review') base.review += 1;
      else if (status === 'blocked') base.blocked += 1;
    });
    return base;
  }, [tasks]);

  // row.progress is computed once, centrally, in AppDataContext (เสร็จแล้ว ÷ ทั้งหมด across this
  // project's tasks) — the same number ProjectCard/ProjectTable/MyWorkspace all read now too, so
  // this card can't drift out of sync with them the way it used to.
  const overallProgress = row.progress ?? 0;

  const employeeById = useMemo(() => {
    const map = new Map<string, Employee>();
    employees.forEach((e) => map.set(e.id, e));
    return map;
  }, [employees]);

  const projectMeetings = useMemo(
    () => meetings
      .filter((m) => m.projectId === row.id)
      .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`)),
    [meetings, row.id]
  );

  // The status filter next to the tab bar applies to whichever list/chart the current tab shows
  // (overview's table, งาน's "only my tasks", ทีม's per-member task lists, and the Gantt chart) —
  // it does not affect the progress overview card above, which always reflects the whole project.
  const filteredTasks = useMemo(
    () => (taskFilter === 'all' ? tasks : tasks.filter((t) => resolveTaskDisplayStatus(t.status, t.startDateISO) === taskFilter)),
    [tasks, taskFilter]
  );

  // ภาพรวม's "งานล่าสุด": the task array is already newest-first (server ORDER BY created_at DESC,
  // and handleAddProjectTask prepends new tasks — same assumption as the งาน tab's "สร้างล่าสุด" sort).
  // Only real work (ผู้ใช้ 22 ธ.ค. 2569): a parent task that has sub-tasks is just a heading, so it's left out — its sub-tasks show instead.
  useEffect(() => { setTaskViewMinH(0); }, [tab, row.id]);
  const latestTasks = useMemo(() => {
    const parents = new Set(tasks.map((t) => t.parentTaskId).filter(Boolean));
    return filteredTasks.filter((t) => !parents.has(t.id)).slice(0, LATEST_TASK_COUNT);
  }, [filteredTasks, tasks]);

  const upcomingMeetings = useMemo(
    () => projectMeetings.filter((m) => m.status !== 'cancelled' && !isPastMeeting(m)).slice(0, UPCOMING_MEETING_COUNT),
    [projectMeetings]
  );

  const teamMembers = useMemo(() => {
    // "ผู้รับผิดชอบร่วม" (row.memberEmployeeIds) are project-level members declared up front at
    // create/edit time — they belong in this list even with zero tasks assigned yet, not just
    // whoever happens to already have a task (which used to be the only way anyone showed up here).
    const explicitMemberIds = row.memberEmployeeIds ?? [];
    const taskAssigneeIds = filteredTasks.flatMap((t) => t.assigneeEmployeeIds);
    const ids = Array.from(new Set([...explicitMemberIds, ...taskAssigneeIds]));
    return ids
      .map((id) => {
        const member = employeeById.get(id);
        if (!member) return null;
        const memberTasks = filteredTasks.filter((t) => t.assigneeEmployeeIds.includes(id));
        return { member, tasks: memberTasks };
      })
      .filter((entry): entry is { member: Employee; tasks: ProjectTaskItem[] } => Boolean(entry))
      // "เรียงตามตำแหน่งสำคัญของโปรเจกต์" — no explicit seniority field exists per project, so task
      // count (how much of this project someone is actually carrying) stands in as the ranking.
      .sort((a, b) => b.tasks.length - a.tasks.length);
  }, [filteredTasks, employeeById, row.memberEmployeeIds]);

  const owners = row.ownerEmployeeIds.map((id) => employeeById.get(id)).filter((e): e is Employee => Boolean(e));
  const projectMembers = (row.memberEmployeeIds ?? []).map((id) => employeeById.get(id)).filter((e): e is Employee => Boolean(e));
  const parentProject = row.parentProjectId ? projects.find((p) => p.id === row.parentProjectId) : undefined;
  const childProjects = projects.filter((p) => p.parentProjectId === row.id);


  // Pending requests against this project itself or any of its tasks — surfaced here regardless
  // of which owner (project's or a task's) can actually decide each one (see canDecide per row).
  const pendingRequests = changeRequests.filter((r) => r.status === 'pending' && (
    (r.entityType === 'project' && r.entityId === row.id) ||
    (r.entityType === 'project_task' && tasks.some((t) => t.id === r.entityId))
  ));

  // The add/edit-task modal, shared by the project page and the task's own detail page so "แก้ไขงาน"
  // opens on top of the task page and closing it leaves you right there.
  const taskModal = (
    <AddTaskModal
      initialMode={addPreset.mode}
      defaultAssigneeIds={addPreset.assignee ? [addPreset.assignee] : undefined}
      taskFolders={taskFolders}
      defaultFolderId={addPreset.folderId ?? null}
      isOpen={isAddTaskOpen}
      onClose={closeTaskModal}
      onSave={onAddTask}
      onUpdateTask={onUpdateTask}
      onAddMeeting={onAddMeeting}
      onCreateFolder={onCreateFolder}
      documents={documents}
      onAddDocument={onAddDocument}
      currentUserName={employeeById.get(currentUserId) ? displayName(employeeById.get(currentUserId)!) : 'ผู้ใช้งานปัจจุบัน'}
      tasks={tasks}
      projectId={row.id}
      projectDocFolderId={row.docFolderId}
      projectStartDate={row.startDateISO}
      projectEndDate={row.endDateISO}
      projectMemberIds={[...row.ownerEmployeeIds, ...(row.memberEmployeeIds ?? [])]}
      employees={employees}
      currentUserId={currentUserId}
      isExecutive={isExecutive}
      editingTask={editingTask}
      parentTask={addingSubtaskFor}
      changeRequests={changeRequests}
      onRequestChange={onRequestChange}
    />
  );

  const [manageOpen, setManageOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // ย้ายงานเข้ามา (sql/069): my own standalone tasks, into this project — team members and executives, open projects only.
  const [moveInOpen, setMoveInOpen] = useState(false);
  const canMoveIn = !isClosed && (isExecutive || [...row.ownerEmployeeIds, ...(row.memberEmployeeIds ?? [])].includes(currentUserId))
    && allTasks.some((t) => !t.projectId && !t.parentTaskId && t.creatorEmployeeId === currentUserId);
  const manageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!manageOpen) return;
    const close = (e: MouseEvent) => { if (!manageRef.current?.contains(e.target as Node)) setManageOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [manageOpen]);
  const doneCount = counts.done ?? 0;
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const completedFolders = useMemo(() => {
    if (taskFolders.length === 0) return 0;
    const effectiveFolderOf = (t: ProjectTaskItem) =>
      (t.parentTaskId && taskById.has(t.parentTaskId) ? taskById.get(t.parentTaskId)!.folderId : t.folderId);
    return taskFolders.filter((f) => {
      const folderTasks = tasks.filter((t) => effectiveFolderOf(t) === f.id);
      return folderTasks.length > 0 && folderTasks.every((t) => t.status === 'done');
    }).length;
  }, [taskFolders, tasks, taskById]);

  return (
    <div className="space-y-4">
      <ProjectApprovalBanner
        project={row}
        employees={employees}
        currentUserId={currentUserId}
        isExecutive={isExecutive}
        canDecideClose={isExecutive || isProjectDelegate(row, currentUserId, 'close')}
        onAction={(step, text) => handleProjectApproval(row.id, step, text)}
      />

      {/* Project name/status/code live up in the shared Header (AppLayout.tsx's selectedProject
          branch) so they stay visible once this page's tabs turn sticky. The "รายละเอียดโครงการ" card
          that used to sit beside these buttons was removed at the owner's request; the description is
          still edited (and read) in แก้ไขโครงการ. */}
      {/* Project header card (SYNCZAG mockup 2569-11-26): chips · facts in one row · one primary action +
          "จัดการโครงการ" for the rest · progress ring on the right. */}
      <section className="bg-white rounded-2xl border border-line shadow-card px-5 py-5 sm:px-6 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-5 items-center">
        <div className="min-w-0">
          <span className="block text-[12px] text-ink-3 tabular-nums">{row.code}</span>
          {/* จอเล็ก/กลางไม่มีชื่อหน้าบนหัวเว็บ — โชว์ชื่อโครงการในการ์ดแทน */}
          <h1 className="lg:hidden mt-0.5 text-[17px] font-bold text-ink leading-snug break-words">{row.title}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusPill status={row.status} late={isProjectOverdue(row)} />
            {row.department && <span className="inline-flex items-center rounded-lg bg-soft-2 px-2.5 py-0.5 text-[12px] text-ink-2">{row.department}</span>}
            {row.priority && <PriorityBadge value={row.priority} />}
            <CompanyTags ids={row.companyIds} />
          </div>
          <dl className="mt-3.5 flex flex-wrap gap-x-7 gap-y-3 text-[12.5px] text-ink-3">
            <div><dt>ผู้รับผิดชอบหลัก</dt><dd className="mt-0.5 font-semibold text-ink">{owners.length ? owners.map((o) => displayName(o)).join(', ') : '—'}</dd></div>
            <div><dt>ระยะเวลา</dt><dd className="mt-0.5 font-semibold text-ink">{row.startDate ?? '—'} – {row.endDate ?? '—'}</dd></div>
            <div><dt>เหลือเวลา</dt><dd className={`mt-0.5 font-semibold ${(row.daysUntilDue ?? 0) < 0 ? 'text-[#B42318]' : 'text-ink'}`}>{row.status === 'completed' ? 'ปิดโครงการแล้ว' : row.daysUntilDue == null ? '—' : row.daysUntilDue < 0 ? `เลย ${-row.daysUntilDue} วัน` : `อีก ${row.daysUntilDue} วัน`}</dd></div>
            {row.budget !== null && <div><dt>งบประมาณ</dt><dd className="mt-0.5 font-semibold text-ink">{formatBudget(row.budget)}</dd></div>}
            <div className="md:hidden"><dt>งานเสร็จ</dt><dd className="mt-0.5 font-semibold text-ink tabular-nums">{doneCount}/{counts.total}</dd></div>
            <div><dt>ทีม</dt><dd className="mt-1">{projectMembers.length > 0 ? <AvatarStack people={projectMembers} /> : <span className="text-ink-3">ยังไม่มี</span>}</dd></div>
          </dl>
          {handoffNotice && (
            <p role="status" className="mt-3 flex items-center gap-2 rounded-xl bg-[#FFF6E8] border border-[#F5E2BC] px-3.5 py-2 text-[13px] font-medium text-[#86561A] w-fit">
              {handoffNotice}
              <button type="button" onClick={() => setHandoffNotice('')} aria-label="ปิดข้อความ" className="hover:opacity-70 cursor-pointer"><X size={14} /></button>
            </p>
          )}
          {/* มือถือ: ปุ่ม 3 อันเรียงแถวเดียว กว้างเท่ากัน ชื่อสั้นลง (ผู้ใช้ 2569-12-08: ปุ่มสำคัญไม่เกิน 2 แถว) */}
          <div className="mt-4 flex flex-wrap items-center gap-2.5 max-sm:grid max-sm:grid-cols-3 max-sm:gap-2">
            {/* Always เพิ่มงาน (ผู้ใช้ 2569-12-09) — นัดประชุม / เพิ่มสมาชิก moved to the top-left of their own tab. */}
            {addLocked ? (
              <button type="button" disabled title={LOCK_MSG} className="inline-flex items-center justify-center gap-1.5 h-10 px-4 max-sm:px-2 rounded-[10px] border border-line text-ink-3 text-[13.5px] font-semibold cursor-not-allowed"><Lock size={15} /> <span className="max-sm:hidden">เพิ่มงาน (รออนุมัติ)</span><span className="sm:hidden">รออนุมัติ</span></button>
            ) : (
              <button
                type="button"
                onClick={() => openAddTask({ mode: 'task' })}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 max-sm:px-2 rounded-[10px] bg-brand hover:bg-brand-hover active:scale-[.98] text-white text-[13.5px] font-semibold cursor-pointer transition"
              >
                <Plus size={16} />
                เพิ่มงาน
              </button>
            )}
            {/* req 2569-12-03 ข้อ 3: ไป Drive โฟลเดอร์ของโครงการนี้เลย (เฉพาะเมื่อมีโฟลเดอร์และคนนี้เห็นได้) */}
            {/* 2569-12-21: any project member/owner/executive/superadmin opens the project's Drive folder straight away (auto-created on first open, no confirmation popup). */}
            {(() => {
              const folderSeen = !!row.docFolderId && documents.some((d) => d.id === row.docFolderId);
              const canOpen = folderSeen || isExecutive || isSuper || isResponsibleForProject(row, currentUserId);
              const off = !canOpen;
              const hint = off ? 'เฉพาะสมาชิกในโครงการ' : 'เปิดเอกสารของโครงการนี้ใน Drive';
              const open = async () => {
                if (folderSeen) { setDocCurrentFolderId(row.docFolderId!); navigate('/docs', { state: { fromProjectId: row.id } }); return; }
                if (!canOpen || makingFolder) return;
                setMakingFolder(true);
                try {
                  const id = await handleEnsureProjectFolder(row.id);
                  setDocCurrentFolderId(id); navigate('/docs', { state: { fromProjectId: row.id } });
                } catch (err) {
                  setHandoffNotice(err instanceof Error ? err.message : 'เปิดโฟลเดอร์เอกสารไม่สำเร็จ');
                } finally { setMakingFolder(false); }
              };
              return (
                <button type="button" onClick={open} disabled={off || makingFolder} title={hint}
                  className="inline-flex items-center justify-center gap-1.5 h-10 px-4 max-sm:px-2 rounded-[10px] border border-line-2 bg-white text-ink text-[13.5px] font-semibold hover:bg-soft cursor-pointer disabled:cursor-not-allowed disabled:text-ink-3 disabled:hover:bg-white">
                  <FolderOpen size={15} className="shrink-0" /> {makingFolder ? <span>กำลังเปิด…</span> : <><span className="max-sm:hidden">เอกสารโครงการ</span><span className="sm:hidden">เอกสาร</span></>}
                </button>
              );
            })()}
            <div className="relative" ref={manageRef}>
              <button type="button" onClick={() => setManageOpen((v) => !v)} aria-haspopup="menu" aria-expanded={manageOpen}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 max-sm:px-2 max-sm:w-full rounded-[10px] border border-line-2 bg-white text-ink text-[13.5px] font-semibold hover:bg-soft cursor-pointer">
                <Settings2 size={15} className="shrink-0" /> <span className="max-sm:hidden">จัดการโครงการ</span><span className="sm:hidden">จัดการ</span>
              </button>
              {manageOpen && (
                <div role="menu" className="absolute max-sm:right-0 sm:left-0 top-full mt-2 z-40 w-60 rounded-xl border border-line bg-white shadow-[0_16px_40px_-16px_rgba(11,27,54,.35)] p-1.5">
                  {[
                    // ผู้บริหาร (ผู้ใช้ 9 ธ.ค.): ลบ/ตั้งค่าได้ แต่แก้ข้อมูลโครงการ/สมาชิก เฉพาะโครงการที่ตัวเองเป็นผู้รับผิดชอบหลัก
                    ...(isExecutive && !row.ownerEmployeeIds.includes(currentUserId) ? [] : [
                      { icon: Users2, label: 'จัดการสมาชิก', on: () => setIsAddOwnerOpen(true) },
                      { icon: Pencil, label: 'แก้ไขโครงการ', on: () => setIsEditProjectOpen(true) },
                    ]),
                    ...(canMoveIn ? [{ icon: FolderInput, label: 'ย้ายงานเข้ามา', on: () => setMoveInOpen(true) }] : []),
                    ...(isExecutive || isProjectDelegate(row, currentUserId) || row.ownerEmployeeIds.includes(currentUserId) ? [{ icon: SlidersHorizontal, label: 'ตั้งค่าโครงการ', on: () => setSettingsOpen(true) }] : []),
                    ...(canAskClose ? [{ icon: CheckCircle2, label: isExecutive ? 'ปิดโครงการ' : 'ส่งปิดโครงการ', on: () => approvalStep('close_request', isExecutive ? 'ปิดโครงการนี้?' : 'ส่งปิดโครงการให้ผู้บริหารอนุมัติ?') }] : []),
                    ...(isClosed ? [{ icon: RotateCcw, label: isExecutive ? 'เปิดโครงการอีกครั้ง' : 'ขอเปิดโครงการอีกครั้ง', on: () => approvalStep('reopen', isExecutive ? 'เปิดโครงการอีกครั้ง?' : 'ส่งคำขอเปิดโครงการอีกครั้ง?') }] : []),
                  ].map(({ icon: Icon, label, on }) => (
                    <button key={label} type="button" role="menuitem" onClick={() => { setManageOpen(false); on(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[13.5px] text-ink hover:bg-soft cursor-pointer text-left">
                      <Icon size={16} className="text-ink-3" /> {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {(parentProject || childProjects.length > 0) && (
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2 pt-3 mt-4 border-t border-line text-xs">
              {parentProject && (
                <div><p className="text-ink-3 mb-1">โครงการหลัก</p><button type="button" onClick={() => onSelectProject(parentProject.id)} className="font-medium text-brand-ink hover:underline cursor-pointer">{parentProject.title}</button></div>
              )}
              {childProjects.length > 0 && (
                <div><p className="text-ink-3 mb-1">โครงการย่อย ({childProjects.length})</p><div className="flex flex-wrap gap-x-3 gap-y-1">{childProjects.map((cp) => (
                  <button key={cp.id} type="button" onClick={() => onSelectProject(cp.id)} className="font-medium text-brand-ink hover:underline cursor-pointer">{cp.title}</button>
                ))}</div></div>
              )}
            </div>
          )}
        </div>
        <div
          className="hidden md:flex flex-col items-end justify-start md:self-start md:pt-0.5 gap-1.5 min-w-[168px] pr-1"
          role="progressbar"
          aria-valuenow={doneCount}
          aria-valuemin={0}
          aria-valuemax={counts.total}
          aria-label={`งานเสร็จแล้ว ${doneCount} จาก ${counts.total} งาน`}
        >
          <span className="text-[12px] text-ink-3">งานเสร็จแล้ว</span>
          <div className="flex items-baseline gap-1 tabular-nums leading-none">
            <span className="text-[28px] font-bold text-ink">{doneCount}</span>
            <span className="text-[14px] font-medium text-ink-3">/ {counts.total} งาน</span>
          </div>
          <div className="w-full h-2 rounded-full bg-soft-2 overflow-hidden mt-0.5">
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{
                width: `${counts.total > 0 ? Math.round((doneCount / counts.total) * 100) : 0}%`,
                backgroundColor: counts.total > 0 && doneCount === counts.total ? '#0F9D58' : '#0066FF',
              }}
            />
          </div>
          {taskFolders.length > 0 && (
            <span className="text-[11.5px] text-ink-3 tabular-nums">
              โฟลเดอร์ที่เสร็จครบ {completedFolders} / {taskFolders.length}
            </span>
          )}
        </div>
      </section>

      {pendingRequests.length > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-5 space-y-3">
          <h3 className="font-bold text-[#272220]">คำขอที่รอดำเนินการ ({pendingRequests.length})</h3>
          {pendingRequests.map((request) => {
            const task = request.entityType === 'project_task' ? tasks.find((t) => t.id === request.entityId) : undefined;
            const entityTitle = request.entityType === 'project' ? row.title : task?.title ?? 'งาน';
            const ownerIds = resolveValidIds(request.entityType === 'project' ? row.ownerEmployeeIds : task?.assigneeEmployeeIds ?? [], employees);
            const requester = request.requestedBy ? employeeById.get(request.requestedBy) : undefined;
            return (
              <PendingRequestCard
                key={request.id}
                request={request}
                entityTitle={entityTitle}
                requesterLabel={requester ? displayName(requester) : 'ไม่ทราบผู้ใช้งาน'}
                canDecide={isOwner(ownerIds, currentUserId) && ownerIds.length > 0}
                onDecide={(decision, note) => onDecideChangeRequest(request.id, decision, note)}
              />
            );
          })}
        </div>
      )}

      <motion.div
        layout={isAnimatingExpandToggle}
        onLayoutAnimationComplete={() => setIsAnimatingExpandToggle(false)}
        transition={{ type: 'spring', stiffness: 320, damping: 32, mass: 0.9 }}
        style={isWorkspaceExpanded && expandedRect ? {
          position: 'fixed',
          top: expandedRect.top,
          left: expandedRect.left,
          width: expandedRect.width,
          height: expandedRect.height,
          zIndex: 30,
        } : undefined}
        className={isWorkspaceExpanded ? 'bg-[#F6F6F6] overflow-y-auto p-4 sm:p-6 space-y-4' : 'space-y-5'}
      >
      {/* Sticky under the shared Header, same offset trick as every other module's own
          toolbar/filter row — otherwise this tabs+filter row scrolls away with the task list
          underneath it instead of staying put like ProjectBoard/DocVault/etc. already do. */}
      <div className="relative z-30">
      <div className="flex items-center justify-between gap-2 sm:gap-3 max-sm:flex-nowrap flex-wrap">
        {/* Phone: the tabs become a dropdown beside the status filter (no sideways scrolling). */}
        <select
          aria-label="ส่วนของโครงการ"
          value={tab}
          onChange={(e) => setTab(e.target.value as typeof tab)}
          className="sm:hidden min-w-0 flex-1 h-10 pl-3 pr-1 rounded-xl border border-slate-200 bg-white text-[13px] font-semibold text-[#272220] focus:outline-none focus:border-[#0066FF]"
        >
          {TABS.map((t) => <option key={t.value} value={t.value}>{t.label}{tabPending[t.value] ? ` (ค้าง ${tabPending[t.value]})` : ''}</option>)}
        </select>
        <div role="tablist" aria-label="ส่วนของโครงการ" className="hidden sm:flex items-center gap-1 flex-1 min-w-0 border-b border-line overflow-x-auto scrollbar-none">
          {TABS.map((t) => {
            const Icon = TAB_ICON[t.value];
            const active = tab === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.value)}
                className={`relative inline-flex items-center gap-1.5 px-3 py-3 text-[13.5px] font-medium cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none ${
                  active ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'
                }`}
              >
                <Icon size={15} />
                {t.label}
                <RedCount n={tabPending[t.value] ?? 0} label={`ค้างของคุณ ${tabPending[t.value]}`} />
                {active && <motion.span layoutId="detail-tab" className="absolute left-2.5 right-2.5 -bottom-px h-0.5 rounded bg-brand" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0 max-sm:flex-1 max-sm:min-w-0">
          {/* Expanding the workspace covers the page header (and its own "เพิ่มงาน/นัดประชุม"
              button) behind this fixed-position overlay — this is the same action reachable from
              this toolbar instead, so it doesn't just disappear once expanded. */}
          {isWorkspaceExpanded && (
            <button
              type="button"
              onClick={() => openAddTask({ mode: 'task' })}
              className="inline-flex items-center gap-1.5 bg-[#0066FF] hover:bg-[#0052d6] text-white text-xs font-bold px-3 h-10 rounded-xl cursor-pointer transition-colors shrink-0"
            >
              <Plus size={15} />
              เพิ่มงาน
            </button>
          )}
          {/* The ขยายพื้นที่ทำงาน (maximize) button was removed at the user's request (2569-11-16) — the page
              is roomy enough without it. The expanded-layout code above stays dormant. */}
          <div className={`w-36 shrink-0 max-sm:w-auto max-sm:flex-1 max-sm:min-w-0 max-sm:shrink ${tab === 'tasks' || tab === 'phase' || tab === 'meetings' ? 'hidden' : ''}`}>
            <Dropdown<TaskFilter>
              value={taskFilter}
              onChange={setTaskFilter}
              options={TASK_FILTER_OPTIONS}
            />
          </div>
          {/* ถังขยะ moved to its own page in the side menu (/trash, ผู้ใช้ 2569-12-09) */}
        </div>
      </div>
      </div>

      {/* Switching tabs: a short fade (Motion.tsx). */}
      <TabFade swapKey={tab}>
      {tab === 'overview' && (
        <>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* งานล่าสุด — the newest few tasks only; the full table (sub-tasks, ส่งงาน/ตรวจ/แก้/ลบ) now
              lives in the "งาน" tab. "ดูงาน" opens the same task detail modal as everywhere else. */}
          <section className="bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-5">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 className="flex items-center gap-2 font-bold text-[#272220]">
                <ListChecks size={20} className="text-[#0066FF]" />
                งานล่าสุด
              </h3>
              <button type="button" onClick={() => setTab('tasks')} className="inline-flex items-center gap-1 text-sm font-medium text-[#6F6F6F] hover:text-[#272220] hover:underline underline-offset-2 cursor-pointer">
                ดูงานทั้งหมด <ArrowRight size={15} />
              </button>
            </div>
            {latestTasks.length === 0 ? (
              <p className="text-sm text-[#6F6F6F] py-6 text-center">{taskFilter === 'all' ? 'ยังไม่มีงานในโครงการนี้' : 'ไม่มีงานที่ตรงกับตัวกรอง'}</p>
            ) : (
              <ul className="space-y-2">
                {latestTasks.map((t) => {
                  const status = resolveTaskDisplayStatus(t.status, t.startDateISO);
                  const color = TASK_STATUS_COLOR[status];
                  const Icon = TASK_STATUS_ICON[status];
                  const assignees = t.assigneeEmployeeIds.map((id) => employeeById.get(id)).filter((e): e is Employee => Boolean(e));
                  const overdue = status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue < 0;
                  return (
                    <li key={t.id} className="relative flex items-center gap-3 rounded-xl border border-slate-100 pl-4 pr-3 py-2.5 overflow-hidden">
                      <span aria-hidden className="absolute left-0 top-0 bottom-0 w-1" style={{ backgroundColor: color }} />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#272220] truncate">{t.title}</p>
                        <p className={`flex items-center gap-1.5 text-xs ${overdue ? 'text-[#DC2626] font-semibold' : 'text-[#6F6F6F]'}`}>
                          <CalendarDays size={13} />
                          {t.dueDate ?? 'ยังไม่กำหนดวันส่ง'}
                        </p>
                      </div>
                      <span className="hidden sm:inline-flex items-center gap-1.5 shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full" style={{ backgroundColor: `${color}14`, color }}>
                        <Icon size={13} />
                        {TASK_STATUS_LABEL[status]}
                      </span>
                      <span className="hidden md:block w-28 shrink-0"><PeopleCell people={assignees} size={22} /></span>
                      <button
                        type="button"
                        onClick={() => openTask(t)} data-task-id={t.id}
                        className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer transition-colors shrink-0"
                      >
                        ดูงาน <ArrowRight size={13} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-5">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 className="flex items-center gap-2 font-bold text-[#272220]">
                <CalendarDays size={20} className="text-[#0066FF]" />
                นัดประชุมถัดไป
              </h3>
              <button type="button" onClick={() => navigate('/calendar')} className="inline-flex items-center gap-1 text-sm font-medium text-[#6F6F6F] hover:text-[#272220] hover:underline underline-offset-2 cursor-pointer">
                ดูปฏิทิน <ArrowRight size={15} />
              </button>
            </div>
            {upcomingMeetings.length === 0 ? (
              <p className="text-sm text-[#6F6F6F] py-6 text-center">ไม่มีนัดประชุมที่กำลังจะถึง</p>
            ) : (
              <ul className="space-y-2">
                {upcomingMeetings.map((meeting) => {
                  const d = new Date(`${meeting.date}T00:00:00`);
                  const organizer = meeting.createdBy ? employeeById.get(meeting.createdBy) : undefined;
                  return (
                    <li key={meeting.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-2.5">
                      <span className="w-14 shrink-0 rounded-xl bg-[#E8F1FF] text-center py-1.5">
                        <span className="block text-[11px] font-semibold text-[#0041B8]">{THAI_WEEKDAY_SHORT[d.getDay()]}</span>
                        <span className="block text-xl font-bold leading-tight text-[#0041B8] tabular-nums">{d.getDate()}</span>
                        <span className="block text-[11px] font-semibold text-[#0041B8]">{THAI_MONTH_SHORT[d.getMonth()]}</span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#272220] truncate">{meeting.title}</p>
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#6F6F6F]">
                          <span className="inline-flex items-center gap-1"><Clock size={13} />{meeting.startTime} – {meeting.endTime}</span>
                          {organizer && <span className="inline-flex items-center gap-1"><UserIcon size={13} />{displayName(organizer)}</span>}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('meetings')}
                        className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer transition-colors shrink-0"
                      >
                        ดูรายละเอียด <ArrowRight size={13} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* สรุปสถานะงาน was dropped (redesign 2569-11-24): the same counts already sit in the progress card above the tabs. */}
        </>
      )}

      {tab === 'tasks' && (() => {
        const viewToggle = (
          <div className="inline-flex p-1 rounded-[10px] bg-soft-2" role="tablist" aria-label="มุมมองงาน">
            {([['list', 'รายการ'], ['track', 'ติดตามสถานะ'], ['updates', 'ตารางอัปเดต']] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={taskView === k} onClick={(e) => { keepTaskViewSpace(e.currentTarget); setTaskView(k); }}
                className={`relative h-8 px-3.5 rounded-lg text-[13px] font-semibold cursor-pointer ${taskView === k ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
                {taskView === k && <motion.span layoutId="task-view" className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
                <span className="relative inline-flex items-center gap-1.5">{l}{k === 'updates' && <RedCount n={tasks.filter((t) => (taskNews[t.id]?.updates ?? 0) > 0).length} label="งานที่มีอัปเดตใหม่" />}</span>
              </button>
            ))}
          </div>
        );
        if (taskView === 'updates') return (
          <div className="space-y-3" data-task-view style={taskViewMinH ? { minHeight: taskViewMinH } : undefined}>
            {viewToggle}
            <ProjectUpdateSheet projectId={row.id} tasks={tasks} employees={employees} onOpen={openTask} />
          </div>
        );
        return taskView === 'track' ? (
          <div className="space-y-3" data-task-view style={taskViewMinH ? { minHeight: taskViewMinH } : undefined}>
            {viewToggle}
            <ProjectTracker tasks={tasks} employees={employees} onOpen={openTask} />
          </div>
        ) : (
          <div className="space-y-3" data-task-view style={taskViewMinH ? { minHeight: taskViewMinH } : undefined}>
          {viewToggle}
          <ProjectTasksPanel
            key={row.id}
            viewToggle={false}
            tasks={tasks}
            folders={taskFolders}
            employees={employees}
            currentUserId={currentUserId}
            isExecutive={isExecutive}
            projectGated={projectGated}
            changeRequests={changeRequests}
            statusFilter={taskFilter}
            onStatusFilterChange={setTaskFilter}
            onView={openTask}
            onEdit={openEditTask}
            // งานใครงานมัน (ผู้ใช้ 23 ธ.ค. 2569): only the doer (nobody assigned = its creator) or Super Admin edits / moves / deletes.
            canEdit={(t) => isSuper || (t.assigneeEmployeeIds.length > 0 ? t.assigneeEmployeeIds.includes(currentUserId) : t.creatorEmployeeId === currentUserId)}
            canDeleteRow={(t) => {
              // Same as the popup's ลบงาน: creator / project owner / who handed it down / Super Admin · a worked-on task
              // also its reviewer (not an executive reviewer). A worked-on one opens the task on the เหตุผล form.
              return isSuper || (t.assigneeEmployeeIds.length > 0 ? t.assigneeEmployeeIds.includes(currentUserId) : t.creatorEmployeeId === currentUserId);
            }}
            onDeleteRow={(t) => {
              const worked = t.status !== 'todo' || Boolean(t.submissionFileIds?.length);
              if (worked) { requestTaskFocus(t.id, 'delete'); openTask(t); } else void deleteTaskFlow(t);
            }}
            onAddSubtask={openAddSubtask}
            onAddTaskInFolder={(folderId) => openAddTask({ mode: 'task', folderId })}
            onCreateFolder={handleCreateTaskFolder}
            onRenameFolder={handleRenameTaskFolder}
            onDeleteFolder={handleDeleteTaskFolder}
            canManageFolder={(f) => isSuper || f.createdBy === currentUserId || isOwner(resolveValidIds(row.ownerEmployeeIds ?? [], employees), currentUserId)}
            onMoveTaskToFolder={(taskId, folderId) => onUpdateTask(taskId, { folderId })}
            // จัดโฟลเดอร์ (ผู้ใช้ 23 ธ.ค. 2569): the doer, Super Admin, or a ผู้รับผิดชอบหลัก of this project (anyone's task).
            canMoveFolder={(t) => isSuper || (t.assigneeEmployeeIds.length > 0 ? t.assigneeEmployeeIds.includes(currentUserId) : t.creatorEmployeeId === currentUserId) || resolveValidIds(row.ownerEmployeeIds ?? [], employees).includes(currentUserId)}
            onSubmit={openTask}
            onReview={openTask}
            onDelete={onDeleteTask}
            onRequestDelete={setDeleteReasonTarget}
            onRequestChange={onRequestChange}
          />
          </div>
        );
      })()}

      {tab === 'phase' && <ProjectPhaseTab row={row} tasks={tasks} />}

      {tab === 'team' && (
        <>
        <ProjectTeamTab
          action={isExecutive && !row.ownerEmployeeIds.includes(currentUserId) ? undefined : <button type="button" onClick={() => setIsAddOwnerOpen(true)} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-brand hover:bg-brand-hover active:scale-[.98] text-white text-[13px] font-semibold cursor-pointer transition"><Users2 size={15} /> จัดการสมาชิก</button>}
          row={row}
          owners={owners}
          members={teamMembers.map((t) => t.member).filter((m) => !row.ownerEmployeeIds.includes(m.id))}
          tasks={filteredTasks}
          onAssign={(id) => openAddTask({ assignee: id })}
          onOpenTask={openTask}
          onGoToTasks={() => setTab('tasks')}
        />
        </>
      )}

      {tab === 'meetings' && (
        <>
        <ProjectMeetingsTab
          action={addLocked ? <button type="button" disabled title={LOCK_MSG} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-line text-ink-3 text-[13px] font-semibold cursor-not-allowed"><Lock size={15} /> นัดประชุม (รออนุมัติ)</button> : (<button type="button" onClick={() => openAddTask({ mode: 'meeting' })} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-brand hover:bg-brand-hover active:scale-[.98] text-white text-[13px] font-semibold cursor-pointer transition"><Plus size={15} /> นัดประชุม</button>)}
          meetings={projectMeetings}
          employees={employees}
          projectTitle={row.title}
          tasks={tasks}
          initialMeetingId={initialMeetingId}
          onConsumedInitialMeeting={onConsumedInitialMeeting}
          onEdit={setEditingMeeting}
          onCancel={setCancellingMeeting}
          onCreate={() => openAddTask({ mode: 'meeting' })}
        />
        </>
      )}

      {tab === 'timeline' && (
        <>
          <div className="sm:hidden"><ProjectTimelineMobile tasks={filteredTasks} employees={employees} onOpenTask={openTask} /></div>
          <div className="hidden sm:block"><ProjectTimeline tasks={filteredTasks} employees={employees} onOpenTask={openTask} /></div>
        </>
      )}
      </TabFade>
      </motion.div>

      {taskModal}
      <DeleteRequestModal target={deleteReasonTarget} onClose={() => setDeleteReasonTarget(null)} />
      {settingsOpen && <ProjectSettingsModal project={row} onClose={() => setSettingsOpen(false)} />}
      {moveInOpen && <MoveTaskDialog projectId={row.id} onClose={() => setMoveInOpen(false)} />}

      <EditProjectModal
        isOpen={isEditProjectOpen}
        onClose={() => setIsEditProjectOpen(false)}
        row={row}
        employees={employees}
        onSave={onUpdateProject}
        existingTitles={existingProjectTitles}
        customStatuses={customStatuses}
        customTypes={customTypes}
        projects={projects}
        currentUserId={currentUserId}
        isExecutive={isExecutive}
        changeRequests={changeRequests}
        onRequestChange={onRequestChange}
      />

      <AddResponsibleModal
        isOpen={isAddOwnerOpen}
        onClose={() => setIsAddOwnerOpen(false)}
        projectId={row.id}
        projectTitle={row.title}
        currentOwnerIds={row.ownerEmployeeIds}
        currentMemberIds={row.memberEmployeeIds ?? []}
        currentMemberDuties={row.memberDuties ?? {}}
        employees={employees}
        currentUserId={currentUserId}
        isExecutive={isExecutive}
        changeRequests={changeRequests}
        onSave={(updates) => onUpdateProject(updates)}
        onRequestChange={onRequestChange}
      />

      <ScheduleMeetingModal
        isOpen={Boolean(editingMeeting)}
        onClose={() => setEditingMeeting(null)}
        projects={[row]}
        employees={employees}
        currentUserId={currentUserId}
        onAddMeeting={onAddMeeting}
        meetingToEdit={editingMeeting}
        onUpdateMeeting={onUpdateMeeting}
        orgSections={orgSections}
      />

      <CancelMeetingModal
        meeting={cancellingMeeting}
        onClose={() => setCancellingMeeting(null)}
        onConfirm={onUpdateMeeting}
      />
    </div>
  );
}
