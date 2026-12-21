import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Download, Folder, Info, LayoutGrid, List, ListChecks, Lock, Plus, Repeat, Search, X } from 'lucide-react';
import { RoutineList } from './Routines';
import { BTN_PRI } from '../ui/wp';
import { openStandaloneTask } from './StandaloneTaskHost';
import { useLocation, useSearchParams } from 'react-router-dom';
import type { MyWorkFilter } from '../../lib/myWork';
import { openTaskPopup, requestTaskFocus } from '../../lib/taskPopup';
import { PageEnter } from '../Motion';
import MyWorkPanel, { myAssignedTasks } from './MyWorkPanel';
import { useAppData } from '../../context/AppDataContext';
import { Employee } from '../../types';
import { canDeleteProject, canSeeAllProjects } from '../../lib/permissions';
import { ApiError, fetchProjectDeleteImpact, type ProjectDeleteImpact } from '../../lib/api';
import { isOwner, isResponsibleForProject, resolveValidIds } from '../../lib/ownership';
import { buildCsv, downloadCsv } from '../../lib/csv';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { ProjectRow } from './types';
import { STATUS_LABEL, PROJECT_PRIORITY_META, PROJECT_TYPE_META, TASK_STATUS_LABEL } from './statusMeta';
import { displayName } from '../../lib/people';
import ProjectOverview, { OVERVIEW_ITEMS, OverviewKey, matchesOverview } from './ProjectOverview';
import { OTHER_FILTERS, SORT_OPTIONS, SortBy } from './ProjectFilterMenu';
import Dropdown from '../Dropdown';
import ProjectTable from './ProjectTable';
import ProjectCard from './ProjectCard';
import RedCount from '../ui/RedCount';
import { usePendingTasks } from '../../lib/usePendingWork';
import ProjectDetail from './ProjectDetail';
import NewProjectWizard from './NewProjectWizard';
import Tooltip from '../Tooltip';
import PageFooter from '../PageFooter';
import { isPhoneViewport } from '../../lib/viewport';

// The redesign's tab row — the overview tiles minus "โครงการทั้งหมด", which the "ทั้งหมด" tab covers.
const TAB_KEYS: OverviewKey[] = ['all', 'in_progress', 'pending_review', 'overdue', 'completed', 'draft'];
const TAB_LABEL: Record<OverviewKey, string> = {
  all: 'ทั้งหมด',
  in_progress: STATUS_LABEL.in_progress,
  pending_review: STATUS_LABEL.pending_review,
  overdue: 'เกินกำหนด',
  completed: STATUS_LABEL.completed,
  draft: STATUS_LABEL.draft,
};
const OVERVIEW_KEYS = new Set<string>(OVERVIEW_ITEMS.map((i) => i.key));
// ผู้ใช้ 21 ธ.ค. 2569: the main status tabs are always there, in the same order, whatever ของฉัน/ทั้งหมด or the
// search shows (a tab that pops in and out confuses people) — a 0 is just a quiet count. Only the rare statuses
// (พักไว้/ยกเลิก/ไอเดีย/custom) get a tab, at the end, and only while some project the user can see has one.
const FIXED_TABS: { key: string; label: string; alert?: boolean }[] = TAB_KEYS.map((key) => ({ key, label: TAB_LABEL[key], alert: key === 'overdue' }));
const RARE_TABS: { key: string; label: string }[] = OTHER_FILTERS.filter((o) => o.value !== 'near_deadline').map((o) => ({ key: o.value, label: o.label }));
const MY_TASKS = 'my_tasks';
// งานส่วนตัว (mockup 2569-11-30): a tab, not a sidebar menu. Needs a backend for tasks outside a project
// (docs/handoff/task-lifecycle-backend.md §4) — until then the tab says so.
const PRIVATE_TASKS = 'private_tasks';
const ROUTINES = 'routines'; // งานประจำ (ผู้ใช้ 11 ธ.ค. 2569)

function matchesFilter(p: ProjectRow, filter: string): boolean {
  if (OVERVIEW_KEYS.has(filter)) return matchesOverview(p, filter as OverviewKey);
  // ใกล้ครบกำหนด (โครงการ) = within 3 days of its end date (ผู้ใช้ตัดสิน 2569-12-01 · งานยังใช้ DUE_SOON_DAYS ของตัวเอง).
  if (filter === 'near_deadline') return p.daysUntilDue !== undefined && p.daysUntilDue >= 0 && p.daysUntilDue <= 3;
  return p.status === filter;
}

interface ProjectBoardProps {
  employees: Employee[];
  onCreateFolder: (name: string, parentId: string | null, taskId: string | undefined, projectId: string) => Promise<string>;
  currentUserId: string;
}

const PAGE_SIZE = 4;
// Cards sit 3 to a row on desktop, so a page holds two full rows instead of leaving a gap.
const GRID_PAGE_SIZE = 6;

export default function ProjectBoard({ employees, onCreateFolder, currentUserId }: ProjectBoardProps) {
  const [search, setSearch] = useState('');
  // A 7-column table is still unreadable on a phone, so phones start on the card view.
  const [view, setView] = useState<'list' | 'grid'>(() => (isPhoneViewport() ? 'grid' : 'list'));
  // 'my_tasks' is the "งานของฉัน" tab (a task list, not a project filter) — reachable directly via
  // /tasks?tab=my_tasks, which is also where the old /gantt menu now redirects.
  const [searchParams] = useSearchParams();
  // /tasks?work=<taskId> opens that task's ส่งงาน/ตรวจงาน page (TaskWorkflowView) over the board.
  const workTaskId = searchParams.get('work');
  useEffect(() => { if (workTaskId) { openTaskPopup(workTaskId); setFilter(MY_TASKS); } }, [workTaskId]);
  // /tasks?task=<id> (e.g. from หน้าของฉัน): open that task's project, then the task's own detail page.
  // The param is consumed once so coming back to the list later doesn't reopen it.
  const openTaskParam = searchParams.get('task');
  const openMeetingParam = searchParams.get('meeting');
  const myWorkFilter = searchParams.get('filter') as MyWorkFilter | null;
  const [initialTaskId, setInitialTaskId] = useState<string | null>(null);
  const [initialMeetingId, setInitialMeetingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(() => (searchParams.get('tab') === 'my_tasks' ? MY_TASKS : 'all'));
  const [sortBy, setSortBy] = useState<SortBy>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  useEscapeToClose(Boolean(deleteTarget), () => setDeleteTarget(null));
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteImpact, setDeleteImpact] = useState<ProjectDeleteImpact | null>(null);
  useEffect(() => {
    setDeleteImpact(null);
    if (!deleteTarget) return;
    let live = true;
    fetchProjectDeleteImpact(deleteTarget.id).then((r) => { if (live) setDeleteImpact(r); }).catch(() => { /* the box still works without the counts */ });
    return () => { live = false; };
  }, [deleteTarget?.id]);
  const [deleteReason, setDeleteReason] = useState('');
  // Lives in AppDataContext (not local state) so the Header can render the current project's
  // title as a breadcrumb subtitle — same pattern as the Docs page's docCurrentFolderId.
  const {
    projects,
    projectTasks,
    taskSelectedProjectId,
    setTaskSelectedProjectId,
    taskSelectedTab,
    setTaskSelectedTab,
    meetings,
    handleAddMeeting,
    handleUpdateMeeting,
    handleRefreshMeeting,
    handleUpdateProject,
    handleDeleteProject,
    customProjectStatuses,
    customProjectTypes,
    handleAddProjectTask,
    handleUpdateProjectTask,
    handleDeleteProjectTask,
    changeRequests,
    handleRequestChange,
    handleDecideChangeRequest,
    documents,
    handleAddDocument,
    currentUser,
    orgSections,
  } = useAppData();
  const selectedProject = projects.find((p) => p.id === taskSelectedProjectId) ?? null;
  const [, setSearchParams] = useSearchParams();
  const location = useLocation();
  useEffect(() => {
    if (!openTaskParam) return;
    const task = projectTasks.find((t) => t.id === openTaskParam);
    if (!task) return; // tasks still loading — try again when they arrive
    if (searchParams.get('focus') === 'ack') requestTaskFocus(task.id, 'ack');
    // งานเดี่ยว has no project page — open its popup right here.
    if (!task.projectId) openTaskPopup(task.id);
    else { setInitialTaskId(task.id); setTaskSelectedProjectId(task.projectId); }
    const next = new URLSearchParams(searchParams);
    next.delete('task'); next.delete('focus');
    setSearchParams(next, { replace: true, state: location.state });
  }, [openTaskParam, projectTasks]); // eslint-disable-line react-hooks/exhaustive-deps
  const fetchedMeetingRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openMeetingParam) return;
    const meeting = meetings.find((m) => m.id === openMeetingParam);
    if (!meeting) {
      if (fetchedMeetingRef.current !== openMeetingParam) {
        fetchedMeetingRef.current = openMeetingParam;
        void handleRefreshMeeting(openMeetingParam);
      }
      return;
    }
    if (meeting.projectId) {
      setInitialMeetingId(meeting.id);
      setTaskSelectedTab('meetings');
      setTaskSelectedProjectId(meeting.projectId);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('meeting');
    setSearchParams(next, { replace: true, state: location.state });
  }, [openMeetingParam, meetings]); // eslint-disable-line react-hooks/exhaustive-deps
  // Forget the opened task/meeting once its project is closed (not on first render, which would wipe it before use).
  const prevSelectedProjectId = useRef(taskSelectedProjectId);
  useEffect(() => {
    if (prevSelectedProjectId.current && !taskSelectedProjectId) {
      setInitialTaskId(null);
      setInitialMeetingId(null);
    }
    prevSelectedProjectId.current = taskSelectedProjectId;
  }, [taskSelectedProjectId]);
  const setSelectedProject = (row: ProjectRow | null) => setTaskSelectedProjectId(row?.id ?? null);

  const canDelete = currentUser ? canDeleteProject(currentUser) : false;
  // ผู้บริหาร bypasses every ownership-approval gate on this page (delete, inline priority edit,
  // and — via the isExecutive prop threaded into ProjectDetail/AddTaskModal/EditProjectModal —
  // every edit made from inside a project's own detail page too).
  const isExecutive = currentUser ? canSeeAllProjects(currentUser) : false;
  // ผู้บริหาร sees everything by default; every other role defaults to just their own responsible
  // projects with the option to switch to "ทั้งหมด" — see isResponsibleForProject for the exact
  // owner-or-member definition (matches MyWorkspace.tsx's "งานของฉัน" page).
  const [scope, setScope] = useState<'mine' | 'all'>(() => (isExecutive ? 'all' : 'mine'));

  // canDelete (role-based) decides who even sees the delete icon at all; ownership decides whether
  // that click deletes right away or has to go through the same request/approve flow as everyone
  // else editing an owned project — the two checks are independent (see the plan's design decision 3).
  const deleteTargetProject = deleteTarget ? projects.find((p) => p.id === deleteTarget.id) : undefined;
  const isSuper = useAppData().currentUser?.accountType === 'superadmin';
  // ผู้ใช้ 21 ธ.ค. 2569: whoever created the project deletes it right away (the server tells the executives + team
  // when other people's work goes with it).
  const deleteByCreator = !!deleteTargetProject && deleteTargetProject.createdByEmployeeId === currentUserId && (deleteTargetProject.ownerEmployeeIds.length === 0 || deleteTargetProject.ownerEmployeeIds.includes(currentUserId)) && !canDelete;
  const deleteCanDirectly = !deleteTargetProject || isExecutive || isSuper || deleteByCreator || isOwner(resolveValidIds(deleteTargetProject.ownerEmployeeIds, employees), currentUserId);
  const deletePendingRequest = deleteTarget
    ? changeRequests.find((r) => r.entityType === 'project' && r.entityId === deleteTarget.id && r.status === 'pending')
    : undefined;

  const closeDeleteModal = () => {
    setDeleteTarget(null);
    setDeleteReason('');
    setDeleteError('');
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      if (deleteCanDirectly) {
        await handleDeleteProject(deleteTarget.id);
      } else {
        await handleRequestChange('project', deleteTarget.id, 'delete', undefined, deleteReason.trim());
      }
      closeDeleteModal();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : deleteCanDirectly ? 'ลบโครงการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' : 'ส่งคำขอไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsDeleting(false);
    }
  };

  const showActionToast = (message: string) => {
    setActionToast(message);
    setTimeout(() => setActionToast((current) => (current === message ? null : current)), 3000);
  };

  // Everything below the toolbar (status cards, counts, the table itself) reflects the current
  // "ของฉัน"/"ทั้งหมด" scope — otherwise the summary cards would count projects that then don't
  // appear anywhere in the filtered/paginated list underneath them.
  const scopedProjects = useMemo(
    () => (scope === 'mine' && currentUserId ? projects.filter((p) => isResponsibleForProject(p, currentUserId)) : projects),
    [projects, scope, currentUserId]
  );

  // The overview tiles count the whole scope ("ของฉัน"/"ทั้งหมด"); the tabs and the filter menu's
  // counts follow the search box too, so a tab's number always equals the rows it would show.
  const overviewCounts = useMemo(
    () => Object.fromEntries(OVERVIEW_ITEMS.map(({ key }) => [key, scopedProjects.filter((p) => matchesOverview(p, key)).length])) as Record<OverviewKey, number>,
    [scopedProjects]
  );

  // Search matches the code, the title and the main owners' names — the placeholder promises all three.
  const searchedProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scopedProjects;
    const nameOf = new Map(employees.map((e) => [e.id, `${displayName(e)} ${e.name}`.toLowerCase()]));
    return scopedProjects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.ownerEmployeeIds.some((id) => nameOf.get(id)?.includes(q))
    );
  }, [scopedProjects, search, employees]);

  const tabCounts = useMemo(() => {
    const out: Record<string, number> = {};
    [...TAB_KEYS, ...OTHER_FILTERS.map((f) => f.value), ...customProjectStatuses.map((s) => s.id)].forEach((key) => {
      out[key] = searchedProjects.filter((p) => matchesFilter(p, key)).length;
    });
    return out;
  }, [searchedProjects, customProjectStatuses]);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  // "ขั้นตอน" on each grid card: finished tasks / all tasks of that project.
  const stepsByProject = useMemo(() => {
    const out = new Map<string, { done: number; total: number }>();
    for (const t of projectTasks) {
      const s = out.get(t.projectId) ?? { done: 0, total: 0 };
      s.total += 1;
      if (t.status === 'done') s.done += 1;
      out.set(t.projectId, s);
    }
    return out;
  }, [projectTasks]);
  const myTaskCount = useMemo(
    () => myAssignedTasks(projectTasks, scope === 'all' ? null : currentUserId, search, projectById).length,
    [projectTasks, currentUserId, search, projectById, scope]
  );
  const pending = usePendingTasks(); // red งานค้าง on the view tabs (ผู้ใช้ 2569-12-15)
  const isMyTasks = filter === MY_TASKS;
  const isRoutines = filter === ROUTINES;
  const isPrivate = filter === PRIVATE_TASKS || isRoutines; // both hide the project toolbar
  // งานส่วนตัว: the server only sends a private task to its creator and its doer.
  const privateTasks = useMemo(() => projectTasks.filter((t) => t.visibility === 'private')
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999')), [projectTasks]);

  const changeFilter = (next: string) => {
    setFilter(next);
    setCurrentPage(1);
  };

  const filteredRows = useMemo(() => {
    const rows = searchedProjects.filter((p) => matchesFilter(p, filter));

    // A project's own id is `PROJ_<created-at-epoch-ms>` (server-generated, or client-pre-generated
    // for the "create matching Drive folder" flow — same format either way) — no separate sortable
    // timestamp is exposed to the client, so this doubles as one instead of adding a field just for
    // this. `createdDate` alone can't do it: it's a pre-formatted Thai display string ("18 ก.ย.
    // 2569"), not something that sorts correctly as text.
    const createdAtMs = (p: ProjectRow) => Number(p.id.replace(/^PROJ_/, '')) || 0;

    const sorted = [...rows];
    if (sortBy === 'newest') {
      sorted.sort((a, b) => createdAtMs(b) - createdAtMs(a));
    } else if (sortBy === 'oldest') {
      sorted.sort((a, b) => createdAtMs(a) - createdAtMs(b));
    } else if (sortBy === 'near_deadline') {
      sorted.sort((a, b) => (a.daysUntilDue ?? Infinity) - (b.daysUntilDue ?? Infinity));
    } else if (sortBy === 'progress') {
      sorted.sort((a, b) => (b.progress ?? -1) - (a.progress ?? -1));
    } else if (sortBy === 'name') {
      sorted.sort((a, b) => a.title.localeCompare(b.title, 'th'));
    }
    return sorted;
  }, [searchedProjects, filter, sortBy]);

  const pageSize = view === 'grid' ? GRID_PAGE_SIZE : PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const paginatedRows = filteredRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Snap back to the last page that still has items once a filter/search/sort change (or a
  // deletion) empties out the current page — same pattern as CredentialVault's own pager.
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  // taskSelectedTab is a one-shot deep-link (e.g. clicking a meeting on the Calendar page opens
  // straight to ProjectDetail's "การประชุม" tab) — ProjectDetail's own `useState(initialTab ?? ...)`
  // already latched it as its starting tab by the time this runs, so it's safe to clear here
  // right after, or a later re-entry into a project (without an explicit tab request) would
  // wrongly reopen on whatever tab was last deep-linked to.
  useEffect(() => {
    if (selectedProject && taskSelectedTab) setTaskSelectedTab(null);
  }, [selectedProject, taskSelectedTab, setTaskSelectedTab]);

  // Exports the currently-filtered result set (not just the current page) — a report should
  // reflect what the user searched/filtered for, not an incidental screen-sized slice of it.
  const handleExportCsv = () => {
    if (isMyTasks) {
      const tasks = myAssignedTasks(projectTasks, scope === 'all' ? null : currentUserId, search, projectById);
      const headers = ['โปรเจกต์', 'รหัสโปรเจกต์', 'งาน', 'สถานะ', 'ความคืบหน้า (%)', 'วันที่เริ่ม', 'กำหนดส่ง'];
      const rows = tasks.map((t) => {
        const p = projectById.get(t.projectId);
        return [p?.title ?? '', p?.code ?? '', t.title, TASK_STATUS_LABEL[t.status], t.progress, t.startDate ?? '', t.dueDate ?? ''];
      });
      downloadCsv(`${scope === 'all' ? 'งานทั้งหมด' : 'งานของฉัน'}-${new Date().toISOString().slice(0, 10)}.csv`, buildCsv(headers, rows));
      return;
    }
    const headers = ['รหัส', 'เรื่อง', 'รายละเอียด', 'ประเภทโครงการ', 'ตัวย่อชื่อโครงการ', 'งบประมาณ', 'ระดับความสำคัญ', 'ผู้รับผิดชอบหลัก', 'ความคืบหน้า (%)', 'วันที่เริ่ม', 'วันที่สิ้นสุด', 'สร้างเมื่อ', 'สถานะ'];
    const rows = filteredRows.map((row) => {
      const owners = row.ownerEmployeeIds.map((id) => employees.find((e) => e.id === id)).filter((e): e is Employee => Boolean(e));
      return [
        row.code,
        row.title,
        row.description ?? '',
        row.type ? `${PROJECT_TYPE_META[row.type].label} (${row.type})` : '',
        row.abbreviation ?? '',
        row.budget ?? '',
        row.priority ? PROJECT_PRIORITY_META[row.priority].label : '',
        owners.map((o) => displayName(o)).join(', '),
        row.progress ?? '',
        row.startDate ?? '',
        row.endDate ?? '',
        row.createdDate ?? '',
        STATUS_LABEL[row.status],
      ];
    });
    downloadCsv(`โครงการ-${new Date().toISOString().slice(0, 10)}.csv`, buildCsv(headers, rows));
  };

  // (old /tasks?work=<id> links open the task popup — see the effect above)

  if (selectedProject) {
    return (
      <PageEnter key={selectedProject.id}>
      <ProjectDetail
        row={selectedProject}
        tasks={projectTasks.filter((t) => t.projectId === selectedProject.id)}
        meetings={meetings}
        employees={employees}
        currentUserId={currentUserId}
        initialTab={taskSelectedTab}
        initialTaskId={initialTaskId}
        initialMeetingId={initialMeetingId}
        onConsumedInitialMeeting={() => setInitialMeetingId(null)}
        onAddTask={handleAddProjectTask}
        onUpdateTask={handleUpdateProjectTask}
        onDeleteTask={handleDeleteProjectTask}
        onAddMeeting={handleAddMeeting}
        onUpdateMeeting={handleUpdateMeeting}
        onCreateFolder={onCreateFolder}
        onUpdateProject={(updates) => handleUpdateProject(selectedProject.id, updates)}
        existingProjectTitles={projects.map((p) => p.title)}
        customStatuses={customProjectStatuses}
        customTypes={customProjectTypes}
        projects={projects}
        onSelectProject={setTaskSelectedProjectId}
        changeRequests={changeRequests}
        onRequestChange={handleRequestChange}
        onDecideChangeRequest={handleDecideChangeRequest}
        documents={documents}
        onAddDocument={handleAddDocument}
        orgSections={orgSections}
        isExecutive={isExecutive}
      />
      </PageEnter>
    );
  }

  const statusTabs: { key: string; label: string; alert?: boolean }[] = [
    ...FIXED_TABS,
    ...[...RARE_TABS, ...customProjectStatuses.map((c) => ({ key: c.id, label: c.label }))]
      .filter((t) => projects.some((p) => matchesFilter(p, t.key)) || filter === t.key),
  ];
  // Export CSV is a reporting tool — ผู้บริหาร / แอดมิน only (ผู้ใช้ 21 ธ.ค. 2569).
  const canExport = ['executive', 'admin', 'superadmin'].includes(currentUser?.accountType ?? '');

  return (
    <div className="space-y-4">
      {/* SYNCZAG mockup (2569-11-26): โครงการ | งานทั้งหมด on top; one card holds tabs, toolbar, list and pager. */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="inline-flex p-1 rounded-xl bg-soft-2 w-fit max-sm:grid max-sm:grid-cols-4 max-sm:w-full max-sm:gap-0.5" role="tablist" aria-label="มุมมอง">
          {([['all', 'โครงการ', Folder], [MY_TASKS, 'งานทั้งหมด', ListChecks], [PRIVATE_TASKS, 'งานส่วนตัว', Lock], [ROUTINES, 'งานประจำ', Repeat]] as const).map(([view, label, Icon]) => {
            const on = view === MY_TASKS ? isMyTasks : view === PRIVATE_TASKS ? isPrivate && !isRoutines : view === ROUTINES ? isRoutines : !isMyTasks && !isPrivate;
            const tasksView = view === MY_TASKS;
            const red = view === 'all' ? pending.inProjects : view === MY_TASKS ? pending.loose : view === PRIVATE_TASKS ? pending.priv : 0;
            return (
              <button key={label} type="button" role="tab" aria-selected={on} onClick={() => changeFilter(view)}
                className={`relative inline-flex items-center gap-1.5 h-8 px-3.5 max-sm:flex-col max-sm:justify-center max-sm:h-auto max-sm:py-1.5 max-sm:px-1 max-sm:gap-0.5 whitespace-nowrap rounded-lg text-[13px] max-sm:text-[11.5px] font-semibold cursor-pointer transition-colors ${on ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
                {on && <motion.span layoutId="board-view" className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
                <Icon size={15} className="relative" /><span className="relative">{label}</span>
                {/* One number only (ผู้ใช้ 17 ธ.ค. 2569: เลขเทา + เลขแดงซ้ำกัน) — red งานค้าง wins, otherwise the grey total. */}
                {tasksView && red === 0 && <span className="relative ml-0.5 rounded-full bg-soft px-1.5 text-[11px] tabular-nums max-sm:absolute max-sm:top-1 max-sm:right-1.5 max-sm:ml-0 max-sm:px-1 max-sm:text-[10px] max-sm:leading-4">{myTaskCount}</span>}
                {/* มือถือ: เลขแดงมุมขวาบน (ผู้ใช้ 2569-12-15) — the grey count steps left of it */}
                <RedCount n={red} label={`งานค้างของคุณ ${red} งาน`} className="relative ml-0.5 max-sm:absolute max-sm:top-0.5 max-sm:right-1 max-sm:ml-0 max-sm:min-w-4 max-sm:h-4 max-sm:text-[10px]" />
              </button>
            );
          })}
        </div>
        <div className={`relative w-full sm:ml-auto sm:max-w-80 ${isPrivate ? 'hidden' : ''}`}>
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
            placeholder={isMyTasks ? 'ค้นหาเลขงานหรือชื่องาน' : 'ค้นหาชื่อหรือรหัสโครงการ'}
            aria-label="ค้นหา"
            className="w-full h-9 pl-10 pr-9 bg-white border border-line-2 rounded-[10px] text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-ink-3"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer" aria-label="ล้างคำค้นหา"><X size={15} /></button>
          )}
        </div>
        {/* Only on the โครงการ tab (ผู้ใช้ 2569-12-09: ปุ่มไหนอยู่หัวข้อไหนก็ไว้ที่นั่น) */}
        {!isMyTasks && !isPrivate && <button
          type="button"
          onClick={() => setIsCreateModalOpen(true)}
          className={`lg:hidden inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold cursor-pointer`}
        >
          <Plus size={16} /> สร้างโครงการ
        </button>}
      </div>

      {isRoutines ? (
        <RoutineList />
      ) : isPrivate ? (
        <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-[18px] py-3.5 border-b border-line">
            <h2 className="inline-flex items-center gap-2 whitespace-nowrap text-[15px] font-bold text-ink"><Lock size={16} className="text-ink-3" /> งานส่วนตัว <span className="text-[12.5px] font-normal text-ink-3 tabular-nums">{privateTasks.length}</span></h2>
            <span className="flex items-center gap-2">
              <button type="button" onClick={() => openStandaloneTask({ private: true })} className={`${BTN_PRI} whitespace-nowrap`}><Plus size={15} /> <span className="max-sm:hidden">จดงานส่วนตัว</span><span className="sm:hidden">จดงาน</span></button>
            </span>
          </div>
          {privateTasks.length === 0 ? (
            <p className="px-6 py-12 text-center text-[13px] text-ink-3">ยังไม่มีงานส่วนตัว · เห็นแค่คุณกับคนทำ</p>
          ) : (
            <ul className="divide-y divide-line">
              {privateTasks.map((t) => {
                const done = t.status === 'done';
                return (
                  <li key={t.id}>
                    <button type="button" onClick={() => openTaskPopup(t.id)} className="w-full flex items-center gap-3 px-[18px] py-3 text-left hover:bg-soft cursor-pointer">
                      <span className="min-w-0 flex-1">
                        <span className={`block text-[14px] truncate ${done ? 'line-through text-ink-3' : 'text-ink font-semibold'}`}>{t.title}</span>
                        <small className="block text-[12px] text-ink-3">{t.dueDate ? `ส่งภายใน ${t.dueDate}` : 'ไม่มีกำหนดส่ง'}{t.assigneeEmployeeIds.some((id) => id !== currentUserId) ? ' · มีคนทำร่วม' : ''}</small>
                      </span>
                      {done && <span className="shrink-0 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#ECFDF3] text-[#0F9D58]">เสร็จแล้ว</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : isMyTasks ? (
        <MyWorkPanel search={search} scope={scope} presetFilter={myWorkFilter} onSelectProject={setTaskSelectedProjectId} />
      ) : (
        <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
          {/* Status tabs (underline) */}
          <div role="tablist" aria-label="กรองตามสถานะ" className="hidden sm:flex items-center gap-1 px-3.5 border-b border-line overflow-x-auto scrollbar-none">
            {statusTabs.map(({ key, label, alert }) => {
              const active = filter === key;
              const n = tabCounts[key] ?? 0;
              return (
                <button key={key} type="button" role="tab" aria-selected={active} onClick={() => changeFilter(key)}
                  className={`relative px-3 py-3 text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors ${active ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
                  {label} <span className={`ml-1 rounded-full px-1.5 text-[11px] tabular-nums ${alert && n > 0 ? 'bg-[#FDECEC] text-[#C92A2A]' : 'bg-soft-2'}`}>{n}</span>
                  {active && <motion.span layoutId="board-tab" className="absolute left-2.5 right-2.5 -bottom-px h-0.5 rounded bg-brand" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
                </button>
              );
            })}
          </div>

          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2 px-3.5 py-3">
            <select
              aria-label="กรองตามสถานะ"
              value={filter}
              onChange={(e) => changeFilter(e.target.value)}
              className="sm:hidden min-w-0 flex-1 h-9 pl-2.5 pr-1 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink focus:outline-none"
            >
              {statusTabs.map(({ key, label }) => <option key={key} value={key}>{label} ({tabCounts[key] ?? 0})</option>)}
            </select>
            <div className="w-[150px] max-sm:w-auto max-sm:flex-1 shrink-0 [&_[role=combobox]]:h-9 [&_[role=combobox]]:rounded-[10px] [&_[role=combobox]]:border-line-2">
              <Dropdown<SortBy>
                value={sortBy}
                onChange={(v) => { setSortBy(v); setCurrentPage(1); }}
                size="compact"
                options={SORT_OPTIONS.map((o) => ({ value: o.value, label: `เรียง: ${o.label}` }))}
              />
            </div>
            {canExport && <button type="button" onClick={handleExportCsv} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink hover:bg-soft cursor-pointer">
              <Download size={15} /> Export<span className="hidden sm:inline"> CSV</span>
            </button>}
            <div className="ml-auto flex items-center gap-1.5">
              <div className="inline-flex p-1 rounded-[10px] bg-soft-2">
                {(['all', 'mine'] as const).map((value) => (
                  <button key={value} type="button" onClick={() => { setScope(value); setCurrentPage(1); }} aria-pressed={scope === value}
                    className={`relative h-7 px-3 rounded-md text-[12.5px] font-semibold cursor-pointer ${scope === value ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
                    {scope === value && <motion.span layoutId="board-scope" className="absolute inset-0 rounded-md bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]" />}
                    <span className="relative">{value === 'mine' ? 'ของฉัน' : 'ทั้งหมด'}</span>
                  </button>
                ))}
              </div>
              <div className="inline-flex p-1 rounded-[10px] bg-soft-2">
                {([['list', 'ตาราง', List], ['grid', 'การ์ด', LayoutGrid]] as const).map(([value, label, Icon]) => (
                  <Tooltip key={value} content={`มุมมอง${label}`}>
                    <button type="button" onClick={() => { setView(value); setCurrentPage(1); }} aria-pressed={view === value} aria-label={`มุมมอง${label}`}
                      className={`relative w-8 h-7 rounded-md flex items-center justify-center cursor-pointer ${view === value ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
                      {view === value && <motion.span layoutId="board-viewmode" className="absolute inset-0 rounded-md bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]" />}
                      <Icon size={15} className="relative" />
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>
          </div>

          {filteredRows.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-ink-3 border-t border-line">{projects.length === 0 ? 'ยังไม่มีโครงการในระบบ' : 'ไม่พบโครงการที่ตรงกับการค้นหา/ตัวกรอง'}</p>
          ) : view === 'list' ? (
            <ProjectTable
              rows={paginatedRows}
              employees={employees}
              onViewDetail={setSelectedProject}
              canDelete={canDelete}
              onDelete={(row) => setDeleteTarget({ id: row.id, title: row.title })}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 p-4 border-t border-line">
              {paginatedRows.map((row) => (
                <ProjectCard key={row.id} row={row} employees={employees} steps={stepsByProject.get(row.id) ?? { done: 0, total: 0 }} onViewDetail={() => setSelectedProject(row)} />
              ))}
            </div>
          )}
          {filteredRows.length > 0 && (
            <div className="px-4 py-3 border-t border-line">
              <PageFooter page={currentPage} totalPages={totalPages} onPage={setCurrentPage} totalItems={filteredRows.length} pageSize={pageSize} prefix="แสดง " label="แบ่งหน้าโครงการ" />
            </div>
          )}
        </section>
      )}

      <NewProjectWizard isOpen={isCreateModalOpen} onClose={() => setIsCreateModalOpen(false)} onCreated={showActionToast} />

      {actionToast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-auto sm:top-4 z-50 max-w-[calc(100vw-2rem)]">
          <div className="bg-slate-900 text-white rounded-xl shadow-xl px-5 py-3.5 flex items-center gap-4">
            <span className="text-sm">{actionToast}</span>
            <button
              onClick={() => setActionToast(null)}
              className="text-[#7FB0FF] font-semibold text-sm hover:underline cursor-pointer shrink-0"
            >
              ปิด
            </button>
          </div>
        </div>
      )}

      {/* Delete confirmation — same modal shape as EmployeeManagement's delete confirmation, only
          reachable at all when canDelete is true (ProjectTable never renders the delete icon
          otherwise, so deleteTarget can only be set here by an admin/superadmin/executive). */}
      {createPortal(
        <AnimatePresence>
          {deleteTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/15 backdrop-blur-sm"
                onClick={closeDeleteModal}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                role="dialog" aria-modal="true" aria-label="ลบโครงการ" className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4"
              >
                <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-800">ลบโครงการ</h3>
                  <button type="button" onClick={closeDeleteModal} className="text-slate-500 hover:text-slate-800 cursor-pointer"><X size={18} /></button>
                </div>

                {deletePendingRequest ? (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    มีคำขอลบรออนุมัติอยู่แล้วสำหรับ "{deleteTarget?.title}" — เหตุผล: {deletePendingRequest.reason}
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-slate-600">
                      {deleteCanDirectly
                        ? <>ยืนยันการลบโครงการ <span className="font-bold text-slate-800">"{deleteTarget?.title}"</span> ออกจากระบบถาวร — ไม่สามารถกู้คืนได้</>
                        : <>โครงการ <span className="font-bold text-slate-800">"{deleteTarget?.title}"</span> มีผู้รับผิดชอบหลักแล้ว ต้องขออนุมัติก่อนจึงจะลบได้</>}
                    </p>
                    {deleteCanDirectly && deleteImpact && (deleteImpact.tasks > 0 || deleteImpact.files > 0) && (
                      <p className="text-xs text-slate-600">
                        จะลบไปด้วย: {[deleteImpact.tasks ? `งาน ${deleteImpact.tasks} งาน` : '', deleteImpact.files ? `ไฟล์ ${deleteImpact.files} ไฟล์` : ''].filter(Boolean).join(' และ ')}
                      </p>
                    )}
                    {deleteCanDirectly && deleteImpact && deleteImpact.otherTasks + deleteImpact.otherFiles > 0 && (
                      <p className="text-xs text-[#B42318] bg-[#FEF3F2] border border-[#FECDCA] rounded-lg px-3 py-2">
                        มี{[deleteImpact.otherTasks ? `งาน ${deleteImpact.otherTasks} งาน` : '', deleteImpact.otherFiles ? `ไฟล์ ${deleteImpact.otherFiles} ไฟล์` : ''].filter(Boolean).join(' และ ')}ของคนอื่น ({deleteImpact.otherPeople} คน) จะถูกลบด้วย
                        {deleteByCreator && ' · ผู้บริหารและคนในทีมจะได้รับแจ้งเตือน'}
                      </p>
                    )}

                    {!deleteCanDirectly && (
                      <textarea
                        rows={2}
                        value={deleteReason}
                        onChange={(e) => setDeleteReason(e.target.value)}
                        placeholder="เหตุผลที่ขอลบ..."
                        className="w-full p-2.5 text-xs border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                      />
                    )}
                  </>
                )}

                {deleteError && (
                  <div className="bg-rose-50 border border-rose-100 text-rose-700 text-xs px-3 py-2 rounded-lg">
                    {deleteError}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={closeDeleteModal} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-50">ยกเลิก</button>
                  {!deletePendingRequest && (
                    <button
                      onClick={confirmDelete}
                      disabled={isDeleting || (!deleteCanDirectly && !deleteReason.trim())}
                      className={`px-4 py-2 rounded-lg text-xs font-semibold text-white ${isDeleting || (!deleteCanDirectly && !deleteReason.trim()) ? 'bg-red-300 cursor-not-allowed' : 'bg-red-600 hover:bg-red-700 cursor-pointer'}`}
                    >
                      {deleteCanDirectly
                        ? (isDeleting ? 'กำลังลบ...' : 'ยืนยันลบ')
                        : (isDeleting ? 'กำลังส่งคำขอ...' : 'ส่งคำขอลบ')}
                    </button>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
