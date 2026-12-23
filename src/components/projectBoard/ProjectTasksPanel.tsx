import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown, CalendarDays, Check, ChevronDown, ChevronRight, Eye, FileText,
  Folder, FolderInput, FolderOpen, FolderPlus, ListChecks, MessageSquare, MoreHorizontal, Pencil, Plus, Search, SlidersHorizontal, Trash2,
  User as UserIcon, X,
} from 'lucide-react';
import { Employee } from '../../types';
import { ProjectTaskFolder, ProjectTaskItem, ProjectTaskStatus } from './types';
import { TASK_STATUS_COLOR, TASK_STATUS_ICON, TASK_STATUS_LABEL, TASK_SUMMARY_ORDER, resolveTaskDisplayStatus } from './statusMeta';
import { displayName } from '../../lib/people';
import { ChangeRequest } from '../../lib/api';
import { DeleteRequestTarget } from './DeleteRequestModal';
import { useConfirm } from '../../context/ConfirmContext';
import Dropdown from '../Dropdown';
import Tooltip from '../Tooltip';
import PeopleCell from './PeopleCell';
import CommentCountBadge from '../CommentCountBadge';
import { AckChip } from './TaskAck';
import { NewsDot, NewsWhy } from '../ui/NewsDot';
import GlassSegment from '../ui/GlassSegment';

export type TaskStatusFilter = 'all' | ProjectTaskStatus;
type AssigneeFilter = string; // 'all' | 'me' | 'none' | employee id
type DueFilter = 'all' | 'overdue' | 'week' | 'nodate';
type SortKey = 'due' | 'created' | 'title' | 'progress' | 'priority';

const DUE_OPTIONS: { value: DueFilter; label: string }[] = [
  { value: 'all', label: 'กำหนดส่ง: ทั้งหมด' },
  { value: 'overdue', label: 'เลยกำหนดแล้ว' },
  { value: 'week', label: 'ภายใน 7 วัน' },
  { value: 'nodate', label: 'ยังไม่กำหนดวันส่ง' },
];
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'due', label: 'เรียงตาม: กำหนดส่งใกล้สุด' },
  { value: 'created', label: 'เรียงตาม: สร้างล่าสุด' },
  { value: 'title', label: 'เรียงตาม: ชื่องาน (ก-ฮ)' },
  { value: 'progress', label: 'เรียงตาม: ความคืบหน้า' },
  { value: 'priority', label: 'เรียงตาม: ความสำคัญ' },
];

function sortTasks(list: ProjectTaskItem[], key: SortKey): ProjectTaskItem[] {
  if (key === 'created') return list; // newest-first from server
  return [...list].sort((a, b) => {
    switch (key) {
      case 'due': return (a.dueDateISO ?? '9999-99-99').localeCompare(b.dueDateISO ?? '9999-99-99');
      case 'title': return a.title.localeCompare(b.title, 'th');
      case 'progress': return b.progress - a.progress;
      case 'priority': return (a.priority ?? 99) - (b.priority ?? 99);
      default: return 0;
    }
  });
}

interface ProjectTasksPanelProps {
  viewToggle?: ReactNode;
  tasks: ProjectTaskItem[]; // every task of this project (unfiltered)
  folders?: ProjectTaskFolder[];
  employees: Employee[];
  currentUserId: string;
  isExecutive: boolean;
  projectGated: boolean; // อนุมัติโครงการ: not approved yet → no ส่งงาน
  changeRequests: ChangeRequest[];
  statusFilter: TaskStatusFilter;
  onStatusFilterChange: (v: TaskStatusFilter) => void;
  onView: (t: ProjectTaskItem) => void;
  onEdit: (t: ProjectTaskItem) => void;
  // Who sees แก้ไข on a row (ผู้ใช้ 9 ธ.ค.: ไม่ควรเห็นปุ่มแก้ไขงานของคนอื่น) — default: everyone.
  canEdit?: (t: ProjectTaskItem) => boolean;
  /** Move in / out of a folder — wider than canEdit: the project's ผู้รับผิดชอบหลัก may move anyone's task. */
  canMoveFolder?: (t: ProjectTaskItem) => boolean;
  // ลบ on each row (ผู้ใช้ 2569-12-21: ต้องเข้าไปหา ⋯ ในงาน บางคนไม่รู้) — same rules as the popup's ลบงาน.
  canDeleteRow?: (t: ProjectTaskItem) => boolean;
  onDeleteRow?: (t: ProjectTaskItem) => void;
  onAddSubtask: (t: ProjectTaskItem) => void;
  onAddTaskInFolder?: (folderId: string) => void;
  onCreateFolder?: (name: string) => Promise<ProjectTaskFolder>;
  onRenameFolder?: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder?: (folderId: string) => Promise<void>;
  canManageFolder?: (folder: ProjectTaskFolder) => boolean;
  onMoveTaskToFolder?: (taskId: string, folderId: string | null) => Promise<void>;
  onSubmit: (t: ProjectTaskItem) => void;
  onReview: (t: ProjectTaskItem) => void;
  onDelete: (id: string) => void;
  onRequestDelete: (target: DeleteRequestTarget) => void;
  onRequestChange: (entityType: 'project_task', entityId: string, requestType: 'delete', proposed: undefined, reason: string) => Promise<void>;
}

// Redesigned "งาน" tab with collapsible folders (โครงการ → โฟลเดอร์ → งานหลัก [📄] → งานย่อย [↳]):
//  · Each folder shows done/total + progress bar + "✓ เสร็จครบแล้ว" when complete + "+ เพิ่มงาน".
//  · Parent tasks show a document icon (FileText) next to the expand chevron; subtasks nest 1 level deep.
//  · Tasks without a folder sit under "งานที่ไม่อยู่ในโฟลเดอร์" when folders exist.
export default function ProjectTasksPanel(props: ProjectTasksPanelProps) {
  const {
    viewToggle, tasks, folders = [], employees, currentUserId, statusFilter, onStatusFilterChange,
    onView, onEdit, canEdit, canDeleteRow, onDeleteRow, onAddSubtask, onAddTaskInFolder, onCreateFolder, onRenameFolder, onDeleteFolder, canManageFolder, onMoveTaskToFolder, canMoveFolder,
  } = props;
  const confirm = useConfirm();
  const [search, setSearch] = useState('');
  const [assignee, setAssignee] = useState<AssigneeFilter>('all');
  const [due, setDue] = useState<DueFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('due');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Folders default to open; track collapsed folder IDs so newly loaded/created folders open automatically.
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());

  // Inline "สร้างโฟลเดอร์" form state
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState('');

  // Inline folder rename state
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  // Folders created during this session stay visible even when "ของฉัน" hides empty folders.
  const [recentlyCreatedFolderIds, setRecentlyCreatedFolderIds] = useState<Set<string>>(new Set());
  // Mobile folder ⋯ menu & quick "ย้ายโฟลเดอร์" popover on top-level tasks.
  const [openFolderMenuId, setOpenFolderMenuId] = useState<string | null>(null);
  const [movingTaskId, setMovingTaskId] = useState<string | null>(null);
  const [moveBusyId, setMoveBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!openFolderMenuId && !movingTaskId) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-folder-popover]')) return;
      setOpenFolderMenuId(null);
      setMovingTaskId(null);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [openFolderMenuId, movingTaskId]);

  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  // Always derive a subtask's effective folder from its parent so subtasks are never double-counted.
  const effectiveFolderOf = (t: ProjectTaskItem): string | null =>
    (t.parentTaskId && taskById.has(t.parentTaskId) ? (taskById.get(t.parentTaskId)!.folderId ?? null) : (t.folderId ?? null));

  const childrenOf = useMemo(() => {
    const map = new Map<string, ProjectTaskItem[]>();
    tasks.forEach((t) => {
      if (t.parentTaskId && taskById.has(t.parentTaskId)) {
        map.set(t.parentTaskId, [...(map.get(t.parentTaskId) ?? []), t]);
      }
    });
    return map;
  }, [tasks, taskById]);

  const statusOf = (t: ProjectTaskItem) => resolveTaskDisplayStatus(t.status, t.startDateISO);

  const myTaskCount = useMemo(() => tasks.filter((t) => t.assigneeEmployeeIds.includes(currentUserId)).length, [tasks, currentUserId]);
  const assigneeOptions = useMemo(() => {
    const ids = Array.from(new Set(tasks.flatMap((t) => t.assigneeEmployeeIds))).filter((id) => id !== currentUserId && employeeById.has(id));
    return [
      { value: 'all', label: 'ผู้รับผิดชอบ: ทั้งหมด' },
      { value: 'me', label: 'งานของฉัน' },
      ...ids.map((id) => ({ value: id, label: displayName(employeeById.get(id)!) })),
      { value: 'none', label: 'ยังไม่มีผู้รับผิดชอบ' },
    ];
  }, [tasks, employeeById, currentUserId]);

  const q = search.trim().toLowerCase();
  // Keep folder grouping visible when only "ของฉัน" is selected; flatten only for search/status/due/other-assignee filters.
  const isHardFiltering = statusFilter !== 'all' || due !== 'all' || q !== '' || (assignee !== 'all' && assignee !== 'me');
  const isFiltering = isHardFiltering || assignee === 'me';
  const matches = (t: ProjectTaskItem) => {
    if (statusFilter !== 'all' && statusOf(t) !== statusFilter) return false;
    if (assignee === 'me' && !t.assigneeEmployeeIds.includes(currentUserId)) return false;
    if (assignee === 'none' && t.assigneeEmployeeIds.length > 0) return false;
    if (assignee !== 'all' && assignee !== 'me' && assignee !== 'none' && !t.assigneeEmployeeIds.includes(assignee)) return false;
    if (due === 'nodate' && t.dueDate) return false;
    if (due === 'overdue' && !(t.status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue < 0)) return false;
    if (due === 'week' && !(t.status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue >= 0 && t.daysUntilDue <= 7)) return false;
    if (q && !t.title.toLowerCase().includes(q) && !(t.description ?? '').toLowerCase().includes(q)) return false;
    return true;
  };

  // Expand top-level tasks into flat display rows with depth 0 (main task) and depth 1 (subtask).
  const expandTaskTree = (roots: ProjectTaskItem[], childFilter?: (c: ProjectTaskItem) => boolean): { task: ProjectTaskItem; depth: number; orphanSubtask?: boolean }[] => {
    const out: { task: ProjectTaskItem; depth: number; orphanSubtask?: boolean }[] = [];
    const seen = new Set<string>();
    const walk = (t: ProjectTaskItem, depth: number, orphanSubtask?: boolean) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      out.push({ task: t, depth, orphanSubtask });
      if (depth < 1 && expanded.has(t.id)) {
        const kids = childrenOf.get(t.id) ?? [];
        sortTasks(childFilter ? kids.filter(childFilter) : kids, sortKey).forEach((c) => walk(c, depth + 1));
      }
    };
    sortTasks(roots, sortKey).forEach((t) => walk(t, 0));
    return out;
  };

  // Flat rows when hard-filtering (search / status / due / other assignee)
  const filteredRows = useMemo(() => {
    if (!isHardFiltering) return [];
    return sortTasks(tasks.filter(matches), sortKey).map((task) => ({ task, depth: 0, orphanSubtask: false }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, isHardFiltering, statusFilter, assignee, due, q, sortKey, currentUserId]);

  // Grouped view (folders + ungrouped) — also used for "ของฉัน" (hiding empty folders unless newly created).
  const grouped = useMemo(() => {
    const myOnly = assignee === 'me' && !isHardFiltering;
    const isMine = (t: ProjectTaskItem) => t.assigneeEmployeeIds.includes(currentUserId);
    const buildRowsForBucket = (bucketTasks: ProjectTaskItem[]) => {
      if (!myOnly) {
        const roots = bucketTasks.filter((t) => !t.parentTaskId || !taskById.has(t.parentTaskId));
        return expandTaskTree(roots);
      }
      const myBucket = bucketTasks.filter(isMine);
      const myIds = new Set(myBucket.map((t) => t.id));
      const roots = myBucket.filter((t) => !t.parentTaskId || !taskById.has(t.parentTaskId));
      const orphanSubs = sortTasks(
        myBucket.filter((t) => t.parentTaskId && taskById.has(t.parentTaskId) && !myIds.has(t.parentTaskId)),
        sortKey,
      ).map((task) => ({ task, depth: 0, orphanSubtask: true }));
      return [...expandTaskTree(roots, isMine), ...orphanSubs];
    };

    const folderGroups = folders
      .map((folder) => {
        const allInFolder = tasks.filter((t) => effectiveFolderOf(t) === folder.id);
        const leafInFolder = allInFolder.filter((t) => (childrenOf.get(t.id)?.length ?? 0) === 0);
        const visibleLeaf = myOnly ? leafInFolder.filter(isMine) : leafInFolder;
        const done = visibleLeaf.filter((t) => t.status === 'done').length;
        return {
          folder,
          total: visibleLeaf.length,
          done,
          rows: buildRowsForBucket(allInFolder),
        };
      })
      .filter((g) => !myOnly || g.total > 0 || recentlyCreatedFolderIds.has(g.folder.id));

    const ungroupedAll = tasks.filter((t) => {
      const fId = effectiveFolderOf(t);
      return !fId || !folderById.has(fId);
    });
    return {
      folderGroups,
      ungroupedRows: buildRowsForBucket(ungroupedAll),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, folders, folderById, taskById, childrenOf, expanded, sortKey, assignee, isHardFiltering, currentUserId, recentlyCreatedFolderIds]);

  const toggleTask = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleFolder = (id: string) => setCollapsedFolders((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const clearFilters = () => { onStatusFilterChange('all'); setAssignee('all'); setDue('all'); setSearch(''); };

  const submitCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name || !onCreateFolder || folderBusy) return;
    setFolderBusy(true);
    setFolderError('');
    try {
      const created = await onCreateFolder(name);
      setRecentlyCreatedFolderIds((prev) => new Set(prev).add(created.id));
      if (isHardFiltering) clearFilters();
      setNewFolderName('');
      setCreatingFolder(false);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'สร้างโฟลเดอร์ไม่สำเร็จ');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleMoveTask = async (taskId: string, folderId: string | null) => {
    if (!onMoveTaskToFolder || moveBusyId) return;
    setMoveBusyId(taskId);
    setFolderError('');
    setMovingTaskId(null);
    try {
      await onMoveTaskToFolder(taskId, folderId);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'ย้ายโฟลเดอร์ไม่สำเร็จ');
    } finally {
      setMoveBusyId(null);
    }
  };

  const submitRenameFolder = async (folderId: string) => {
    const name = renameValue.trim();
    if (!name || !onRenameFolder || folderBusy) { setRenamingFolderId(null); return; }
    setFolderBusy(true);
    setFolderError('');
    try {
      await onRenameFolder(folderId, name);
      setRenamingFolderId(null);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'เปลี่ยนชื่อโฟลเดอร์ไม่สำเร็จ');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleDeleteFolder = async (folder: ProjectTaskFolder) => {
    if (!onDeleteFolder || folderBusy) return;
    const ok = await confirm({
      title: `ลบโฟลเดอร์ "${folder.name}"?`,
      message: 'งานทั้งหมดในโฟลเดอร์นี้จะไม่ถูกลบ แต่จะถูกย้ายไปอยู่ที่ "งานที่ไม่อยู่ในโฟลเดอร์"',
      confirmLabel: 'ลบโฟลเดอร์',
      tone: 'danger',
    });
    if (!ok) return;
    setFolderBusy(true);
    setFolderError('');
    try {
      await onDeleteFolder(folder.id);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'ลบโฟลเดอร์ไม่สำเร็จ');
    } finally {
      setFolderBusy(false);
    }
  };

  const renderMoveFolderPopover = (t: ProjectTaskItem) => {
    if (movingTaskId !== t.id) return null;
    const currentFolderId = t.folderId && folderById.has(t.folderId) ? t.folderId : null;
    return (
      <div
        data-folder-popover
        role="menu"
        aria-label="ย้ายโฟลเดอร์"
        className="absolute right-0 top-full mt-1 z-40 w-52 max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-[0_12px_32px_-10px_rgba(11,27,54,.28)] p-1 text-left"
      >
        <p className="px-2.5 py-1 text-[11px] font-semibold text-[#6F6F6F]">ย้ายไปโฟลเดอร์</p>
        <button
          type="button"
          role="menuitem"
          onClick={() => void handleMoveTask(t.id, null)}
          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
            currentFolderId === null ? 'bg-[#EFF4FB] text-[#0041B8] font-semibold' : 'text-[#272220] hover:bg-slate-50'
          }`}
        >
          <span className="truncate">ไม่อยู่ในโฟลเดอร์</span>
          {currentFolderId === null && <Check size={13} className="shrink-0" />}
        </button>
        {folders.map((f) => {
          const active = currentFolderId === f.id;
          return (
            <button
              key={f.id}
              type="button"
              role="menuitem"
              onClick={() => void handleMoveTask(t.id, f.id)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                active ? 'bg-[#EFF4FB] text-[#0041B8] font-semibold' : 'text-[#272220] hover:bg-slate-50'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <Folder size={13} className="text-[#0066FF] shrink-0" />
                <span className="truncate">{f.name}</span>
              </span>
              {active && <Check size={13} className="shrink-0" />}
            </button>
          );
        })}
      </div>
    );
  };

  const renderDesktopTaskRow = (t: ProjectTaskItem, depth: number, indentedUnderFolder: boolean, orphanSubtask = false) => {
    const status = statusOf(t);
    const color = TASK_STATUS_COLOR[status];
    const Icon = TASK_STATUS_ICON[status];
    const kids = childrenOf.get(t.id) ?? [];
    const doneKids = kids.filter((k) => k.status === 'done').length;
    const kidsComplete = kids.length > 0 && doneKids === kids.length;
    const kidsPct = kids.length > 0 ? Math.round((doneKids / kids.length) * 100) : 0;
    const isOpen = expanded.has(t.id);
    const parentTitle = (isHardFiltering || orphanSubtask) && t.parentTaskId ? taskById.get(t.parentTaskId)?.title : undefined;
    const effFolderId = effectiveFolderOf(t);
    const folderName = isHardFiltering && effFolderId ? folderById.get(effFolderId)?.name : undefined;
    const assignees = t.assigneeEmployeeIds.map((id) => employeeById.get(id)).filter((e): e is Employee => Boolean(e));
    const overdue = t.status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue < 0;
    const baseIndent = (indentedUnderFolder ? 18 : 0) + depth * 24;
    const canMove = depth === 0 && !t.parentTaskId && folders.length > 0 && Boolean(onMoveTaskToFolder) && (canMoveFolder ? canMoveFolder(t) : !canEdit || canEdit(t));

    return (
      <Fragment key={t.id}>
        <tr onDoubleClick={() => onView(t)} data-task-id={t.id} className="group">
          <td className="px-3.5 py-2.5 border-y border-l border-slate-100 rounded-l-xl group-hover:bg-[#F7FAFF]">
            <div className="flex items-center gap-2 min-w-0" style={{ paddingLeft: baseIndent }}>
              {depth > 0 ? (
                <span aria-hidden className="w-0.5 h-5 rounded-full bg-slate-200 shrink-0 ml-1" />
              ) : !isHardFiltering && kids.length > 0 ? (
                <button
                  type="button"
                  onClick={() => toggleTask(t.id)}
                  aria-label={isOpen ? 'ย่องานย่อย' : 'ขยายงานย่อย'}
                  aria-expanded={isOpen}
                  className="inline-flex items-center gap-1 text-[#6F6F6F] hover:text-[#0041B8] cursor-pointer shrink-0"
                >
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <FileText size={15} className="text-[#0066FF]" aria-hidden />
                </button>
              ) : (
                <FileText size={15} className="text-slate-400 shrink-0" aria-hidden />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <NewsDot taskId={t.id} />
                  <Tooltip content={t.description || undefined}>
                    <button type="button" onClick={() => onView(t)} data-task-id={t.id} className={`${depth > 0 ? 'font-medium text-[#3F3A37]' : 'font-bold text-[#272220]'} truncate max-w-80 text-left hover:text-[#0041B8] cursor-pointer`}>
                      {t.title}
                    </button>
                  </Tooltip>
                  <AckChip task={t} />
                  {!!t.commentCount && (
                    <span className="relative inline-flex text-[#6F6F6F] shrink-0 w-4 h-4" aria-label={`ความคิดเห็นใหม่ ${t.commentCount}`}>
                      <MessageSquare size={14} />
                      <CommentCountBadge count={t.commentCount} />
                    </span>
                  )}
                </div>
                {t.isImportant && <p className="text-[11.5px] font-semibold text-[#DC2626] leading-tight mt-0.5">สำคัญ</p>}
                <NewsWhy taskId={t.id} className="block leading-tight mt-0.5" />
                {(folderName || parentTitle) && (
                  <p className="text-xs text-[#6F6F6F] truncate mt-0.5">
                    {folderName && <span className="inline-flex items-center gap-1 mr-2"><Folder size={11} className="text-[#0066FF]" /> {folderName}</span>}
                    {parentTitle && <span>งานย่อยของ: {parentTitle}</span>}
                  </p>
                )}
              </div>
            </div>
          </td>
          <td className="px-3 py-2.5 border-y border-slate-100 whitespace-nowrap group-hover:bg-[#F7FAFF]">
            <PeopleCell people={assignees} size={24} />
          </td>
          <td className="px-3 py-2.5 border-y border-slate-100 whitespace-nowrap group-hover:bg-[#F7FAFF]">
            {t.dueDate ? (
              <span className={`inline-flex items-center gap-1.5 ${overdue ? 'text-[#DC2626] font-semibold' : 'text-[#272220]'}`}>
                <CalendarDays size={15} className={overdue ? '' : 'text-[#6F6F6F]'} />
                {t.dueDate}
              </span>
            ) : (
              <span className="text-xs text-[#6F6F6F]">ยังไม่กำหนด</span>
            )}
          </td>
          <td className="px-3 py-2.5 border-y border-slate-100 whitespace-nowrap text-center group-hover:bg-[#F7FAFF]">
            {depth === 0 && kids.length > 0 ? (
              kidsComplete ? (
                <span className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#ECFDF3] text-[#0F9D58] tabular-nums">
                  <Check size={13} /> เสร็จครบ {doneKids}/{kids.length}
                </span>
              ) : (
                <div className="inline-flex items-center justify-center gap-2" title={`งานย่อยเสร็จแล้ว ${doneKids} จาก ${kids.length} งาน`}>
                  <div className="w-16 h-1.5 rounded-full bg-slate-200/90 overflow-hidden" aria-hidden>
                    <div
                      className="h-full rounded-full transition-[width] duration-500"
                      style={{ width: `${kidsPct}%`, backgroundColor: '#0066FF' }}
                    />
                  </div>
                  <span className="text-xs font-semibold text-[#515151] tabular-nums">
                    {doneKids}/{kids.length} งาน
                  </span>
                </div>
              )
            ) : (
              <Tooltip content={status === 'blocked' ? t.blockedReason : undefined}>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold" style={{ backgroundColor: `${color}14`, color }}>
                  <Icon size={13} />
                  {TASK_STATUS_LABEL[status]}
                </span>
              </Tooltip>
            )}
          </td>
          <td className="pl-3 pr-2 py-2.5 border-y border-r border-slate-100 rounded-r-xl whitespace-nowrap group-hover:bg-[#F7FAFF]">
            <div className="flex items-center justify-end gap-1.5">
              {depth === 0 && kids.length > 0 ? (
                <button type="button" onClick={() => onAddSubtask(t)} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#515151] hover:text-[#0041B8] hover:border-[#0066FF]/40 hover:bg-[#F7FAFF] cursor-pointer transition-colors">
                  <Plus size={14} /> งานย่อย
                </button>
              ) : (
                <button type="button" onClick={() => onView(t)} data-task-id={t.id} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer transition-colors">
                  <Eye size={14} /> ดูงาน
                </button>
              )}
              {canMove && (
                <div className="relative" data-folder-popover>
                  <button
                    type="button"
                    disabled={moveBusyId === t.id}
                    onClick={() => setMovingTaskId((prev) => (prev === t.id ? null : t.id))}
                    title="ย้ายโฟลเดอร์"
                    aria-label="ย้ายโฟลเดอร์"
                    aria-haspopup="menu"
                    aria-expanded={movingTaskId === t.id}
                    className={`inline-flex items-center justify-center h-8 w-8 rounded-lg border bg-white text-[#6F6F6F] hover:text-[#0041B8] hover:border-[#0066FF]/40 hover:bg-[#F7FAFF] cursor-pointer transition-colors disabled:opacity-50 ${
                      movingTaskId === t.id ? 'border-[#0066FF] text-[#0041B8] bg-[#F7FAFF]' : 'border-slate-200'
                    }`}
                  >
                    <FolderInput size={14} />
                  </button>
                  {renderMoveFolderPopover(t)}
                </div>
              )}
              {(!canEdit || canEdit(t)) && (
                <button type="button" onClick={() => onEdit(t)} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer transition-colors">
                  <Pencil size={13} /> แก้ไข
                </button>
              )}
              {onDeleteRow && canDeleteRow?.(t) && (
                <button type="button" onClick={() => onDeleteRow(t)} title="ลบงาน" aria-label={`ลบงาน ${t.title}`}
                  className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 bg-white text-[#6F6F6F] hover:text-[#B42318] hover:border-[#F3C5C5] hover:bg-[#FDF2F3] cursor-pointer transition-colors">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </td>
        </tr>
      </Fragment>
    );
  };

  const renderMobileTaskCard = (t: ProjectTaskItem, depth: number, orphanSubtask = false) => {
    const status = statusOf(t);
    const color = TASK_STATUS_COLOR[status];
    const Icon = TASK_STATUS_ICON[status];
    const kids = childrenOf.get(t.id) ?? [];
    const doneKids = kids.filter((k) => k.status === 'done').length;
    const isOpen = expanded.has(t.id);
    const overdue = t.status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue < 0;
    const parentTitle = (isHardFiltering || orphanSubtask) && t.parentTaskId ? taskById.get(t.parentTaskId)?.title : undefined;
    const effFolderId = effectiveFolderOf(t);
    const folderName = isHardFiltering && effFolderId ? folderById.get(effFolderId)?.name : undefined;
    const canMove = depth === 0 && !t.parentTaskId && folders.length > 0 && Boolean(onMoveTaskToFolder) && (canMoveFolder ? canMoveFolder(t) : !canEdit || canEdit(t));
    return (
      <li key={t.id} className={`rounded-xl border bg-white px-3.5 py-3 ${depth > 0 ? 'border-slate-100 border-l-2 border-l-slate-200' : 'border-slate-100'}`} style={{ marginLeft: depth * 14 }}>
        <div className="flex items-start gap-2">
          {depth > 0 ? null : !isHardFiltering && kids.length > 0 ? (
            <button type="button" onClick={() => toggleTask(t.id)} aria-label={isOpen ? 'ย่องานย่อย' : 'ขยายงานย่อย'} aria-expanded={isOpen} className="mt-0.5 inline-flex items-center gap-1 text-[#6F6F6F] cursor-pointer shrink-0">
              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <FileText size={14} className="text-[#0066FF]" aria-hidden />
            </button>
          ) : (
            <FileText size={14} className="mt-0.5 text-slate-400 shrink-0" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <button type="button" onClick={() => onView(t)} data-task-id={t.id} className={`text-sm ${depth > 0 ? 'font-medium text-[#3F3A37]' : 'font-bold text-[#272220]'} line-clamp-2 text-left hover:text-[#0041B8] cursor-pointer`}>
              <NewsDot taskId={t.id} className="mr-1.5 align-middle" />{t.title}
            </button>
            {t.isImportant && <p className="text-[11px] font-semibold text-[#DC2626] mt-0.5">สำคัญ</p>}
            <NewsWhy taskId={t.id} className="block mt-0.5" />
            {(folderName || parentTitle) && (
              <p className="text-[11.5px] text-[#6F6F6F] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {folderName && <span className="inline-flex items-center gap-1"><Folder size={11} className="text-[#0066FF] shrink-0" /> {folderName}</span>}
                {parentTitle && <span className="truncate">งานย่อยของ: {parentTitle}</span>}
              </p>
            )}
          </div>
          <AckChip task={t} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold" style={{ backgroundColor: `${color}14`, color }}>
            <Icon size={12} /> {TASK_STATUS_LABEL[status]}
          </span>
          <span className={`inline-flex items-center gap-1 text-xs ${overdue ? 'text-[#DC2626] font-semibold' : 'text-[#515151]'}`}>
            <CalendarDays size={13} /> {t.dueDate ?? 'ยังไม่กำหนด'}
          </span>
          {kids.length > 0 && (
            <span className={`text-[11px] font-semibold tabular-nums rounded-full px-2 py-0.5 ${doneKids === kids.length ? 'bg-[#ECFDF3] text-[#0F9D58]' : 'bg-slate-100 text-[#515151]'}`}>
              เสร็จ {doneKids}/{kids.length}
            </span>
          )}
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <button type="button" onClick={() => onView(t)} data-task-id={t.id} className="flex-1 h-9 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] inline-flex items-center justify-center gap-1 cursor-pointer">
            <Eye size={14} /> ดูงาน
          </button>
          {canMove && (
            <div className="relative" data-folder-popover>
              <button
                type="button"
                disabled={moveBusyId === t.id}
                onClick={() => setMovingTaskId((prev) => (prev === t.id ? null : t.id))}
                aria-label="ย้ายโฟลเดอร์"
                aria-haspopup="menu"
                aria-expanded={movingTaskId === t.id}
                className={`h-9 px-2.5 rounded-lg border bg-white text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                  movingTaskId === t.id ? 'border-[#0066FF] text-[#0041B8] bg-[#F7FAFF]' : 'border-slate-200 text-[#6F6F6F]'
                }`}
              >
                <FolderInput size={14} /> ย้าย
              </button>
              {renderMoveFolderPopover(t)}
            </div>
          )}
          {(!canEdit || canEdit(t)) && (
            <button type="button" onClick={() => onEdit(t)} className="flex-1 h-9 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] inline-flex items-center justify-center gap-1 cursor-pointer">
              <Pencil size={14} /> แก้ไข
            </button>
          )}
          {onDeleteRow && canDeleteRow?.(t) && (
            <button type="button" onClick={() => onDeleteRow(t)} aria-label={`ลบงาน ${t.title}`}
              className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white text-[#6F6F6F] inline-flex items-center justify-center cursor-pointer hover:text-[#B42318]">
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </li>
    );
  };

  const hasAnyContent = isHardFiltering
    ? filteredRows.length > 0
    : grouped.folderGroups.length > 0 || grouped.ungroupedRows.length > 0;

  const extraFilterCount = (assignee !== 'all' && assignee !== 'me' ? 1 : 0) + (due !== 'all' ? 1 : 0);

  return (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-5 space-y-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        {viewToggle ?? (
          <h3 className="flex items-center gap-2 text-lg font-bold text-[#272220]">
            <ListChecks size={22} className="text-[#0066FF]" />
            {assignee === 'me' ? 'งานของฉันในโปรเจกต์นี้' : 'งานทั้งหมด'}
          </h3>
        )}
        <div className="contents">
          <GlassSegment role="tablist" aria-label="ขอบเขตงาน" className="inline-flex items-center gap-0.5 bg-soft-2 rounded-[10px] p-1">
            {([['all', 'ทั้งหมด', tasks.length], ['me', 'ของฉัน', myTaskCount]] as const).map(([value, label, count]) => {
              const active = value === 'me' ? assignee === 'me' : assignee !== 'me';
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setAssignee(value)}
                  className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-lg text-[12.5px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    active ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'
                  }`}
                >
                  {value === 'me' && <UserIcon size={13} />} {label} ({count})
                </button>
              );
            })}
          </GlassSegment>
          {onCreateFolder && (
            <button
              type="button"
              onClick={() => { setCreatingFolder(true); setFolderError(''); }}
              className="ml-auto inline-flex items-center gap-1.5 h-10 px-3.5 rounded-[10px] border border-slate-200 bg-white hover:bg-slate-50 text-[#272220] text-[13px] font-semibold cursor-pointer transition-colors"
            >
              <FolderPlus size={15} className="text-[#0066FF]" />
              สร้างโฟลเดอร์
            </button>
          )}
        </div>
      </div>

      {creatingFolder && (
        <div className="rounded-xl border border-[#0066FF]/30 bg-[#F7FAFF] p-3 flex flex-wrap items-center gap-2">
          <FolderPlus size={16} className="text-[#0066FF] shrink-0" />
          <input
            type="text"
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitCreateFolder();
              if (e.key === 'Escape') { setCreatingFolder(false); setNewFolderName(''); setFolderError(''); }
            }}
            placeholder="ชื่อโฟลเดอร์งาน เช่น ออกแบบหน้าจอ, ระบบหลังบ้าน..."
            className="flex-1 min-w-48 h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-[#0066FF]"
          />
          <button
            type="button"
            disabled={folderBusy || !newFolderName.trim()}
            onClick={() => void submitCreateFolder()}
            className="h-9 px-4 rounded-lg bg-[#0066FF] hover:bg-[#0052d6] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
          >
            {folderBusy ? 'กำลังสร้าง...' : 'สร้างโฟลเดอร์'}
          </button>
          <button
            type="button"
            onClick={() => { setCreatingFolder(false); setNewFolderName(''); setFolderError(''); }}
            className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm font-medium text-[#6F6F6F] hover:text-[#272220] cursor-pointer"
          >
            ยกเลิก
          </button>
        </div>
      )}

      {folderError && (
        <p role="alert" className="text-xs font-medium text-[#B42318] bg-[#FEF3F2] border border-[#FECDCA] rounded-lg px-3 py-2 flex items-center justify-between">
          <span>{folderError}</span>
          <button type="button" onClick={() => setFolderError('')} aria-label="ปิดข้อความ" className="cursor-pointer"><X size={14} /></button>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-48 sm:max-w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6F6F6F] pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหางาน..."
            aria-label="ค้นหางาน"
            className="w-full h-10 pl-9 pr-8 bg-white border border-slate-200 rounded-xl text-sm placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} aria-label="ล้างคำค้นหา" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer">
              <X size={14} />
            </button>
          )}
        </div>
        <div className="max-sm:w-[calc(50%-4px)] sm:w-44">
          <Dropdown<TaskStatusFilter>
            value={statusFilter}
            onChange={onStatusFilterChange}
            options={[{ value: 'all', label: 'สถานะ: ทั้งหมด' }, ...TASK_SUMMARY_ORDER.map((s) => ({ value: s as TaskStatusFilter, label: TASK_STATUS_LABEL[s] }))]}
          />
        </div>
        <button
          type="button"
          onClick={() => setShowMoreFilters((v) => !v)}
          aria-expanded={showMoreFilters}
          className={`inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl border text-[13px] font-semibold cursor-pointer transition-colors ${
            showMoreFilters || extraFilterCount > 0
              ? 'border-[#0066FF]/40 bg-[#F7FAFF] text-[#0041B8]'
              : 'border-slate-200 bg-white text-[#515151] hover:text-[#272220] hover:bg-slate-50'
          }`}
        >
          <SlidersHorizontal size={14} />
          ตัวกรอง
          {extraFilterCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#0066FF] text-white text-[11px] tabular-nums">
              {extraFilterCount}
            </span>
          )}
        </button>
        {isFiltering && (
          <button type="button" onClick={clearFilters} className="h-10 px-2.5 text-sm font-semibold text-[#0041B8] hover:underline cursor-pointer">
            ล้างตัวกรอง
          </button>
        )}
        <div className="max-sm:w-full sm:w-56 sm:ml-auto flex items-center gap-1.5">
          <ArrowUpDown size={15} className="text-[#6F6F6F] shrink-0 max-sm:hidden" aria-hidden />
          <div className="flex-1 min-w-0"><Dropdown<SortKey> value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} /></div>
        </div>
      </div>

      {showMoreFilters && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F8FAFC] border border-slate-200/70 p-2.5">
          <div className="max-sm:w-full sm:w-52">
            <Dropdown<string> value={assignee} onChange={setAssignee} options={assigneeOptions} />
          </div>
          <div className="max-sm:w-full sm:w-48">
            <Dropdown<DueFilter> value={due} onChange={setDue} options={DUE_OPTIONS} />
          </div>
        </div>
      )}

      {!hasAnyContent ? (
        <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-[#6F6F6F]">
          {tasks.length === 0 ? 'ยังไม่มีงานในโครงการนี้ — กด "เพิ่มงาน" หรือ "สร้างโฟลเดอร์" เพื่อเริ่มวางแผน' : 'ไม่มีงานที่ตรงกับตัวกรอง'}
        </div>
      ) : (
        <>
          {/* Mobile View */}
          <div className="md:hidden space-y-3">
            {isHardFiltering ? (
              <ul className="space-y-2">{filteredRows.map(({ task, depth, orphanSubtask }) => renderMobileTaskCard(task, depth, orphanSubtask))}</ul>
            ) : (
              <>
                {grouped.folderGroups.map(({ folder, total, done, rows }) => {
                  const isOpen = !collapsedFolders.has(folder.id);
                  const complete = total > 0 && done === total;
                  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                  const isRenaming = renamingFolderId === folder.id;
                  return (
                    <div key={folder.id} className="rounded-xl border border-slate-200/80 bg-[#F8FAFD]">
                      <div className="flex items-center gap-1.5 px-3 py-2">
                        {isRenaming ? (
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <input
                              type="text"
                              autoFocus
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void submitRenameFolder(folder.id);
                                if (e.key === 'Escape') setRenamingFolderId(null);
                              }}
                              className="h-9 px-2.5 bg-white border border-[#0066FF] rounded-lg text-sm font-semibold text-[#272220] flex-1 min-w-0 focus:outline-none"
                            />
                            <button type="button" onClick={() => void submitRenameFolder(folder.id)} className="h-9 w-9 inline-flex items-center justify-center text-[#0F9D58] hover:bg-white rounded-lg cursor-pointer shrink-0" aria-label="บันทึกชื่อ"><Check size={16} /></button>
                            <button type="button" onClick={() => setRenamingFolderId(null)} className="h-9 w-9 inline-flex items-center justify-center text-[#6F6F6F] hover:bg-white rounded-lg cursor-pointer shrink-0" aria-label="ยกเลิก"><X size={16} /></button>
                          </div>
                        ) : (
                          <>
                            <button type="button" onClick={() => toggleFolder(folder.id)} className="flex items-center gap-1.5 min-w-0 flex-1 min-h-9 text-left cursor-pointer">
                              {isOpen ? <ChevronDown size={15} className="text-[#6F6F6F] shrink-0" /> : <ChevronRight size={15} className="text-[#6F6F6F] shrink-0" />}
                              {isOpen ? <FolderOpen size={16} className={complete ? 'text-[#0F9D58] shrink-0' : 'text-[#0066FF] shrink-0'} /> : <Folder size={16} className={complete ? 'text-[#0F9D58] shrink-0' : 'text-[#0066FF] shrink-0'} />}
                              <span className="font-bold text-sm text-[#272220] truncate">{folder.name}</span>
                            </button>
                            <span className="text-xs font-semibold tabular-nums text-[#515151] shrink-0">{done} / {total}</span>
                            <div className="w-10 h-1.5 rounded-full bg-slate-200 overflow-hidden shrink-0">
                              <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: complete ? '#0F9D58' : '#0066FF' }} />
                            </div>
                            {onAddTaskInFolder && (
                              <button type="button" onClick={() => onAddTaskInFolder(folder.id)} aria-label={`เพิ่มงานใน ${folder.name}`} className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#0066FF] hover:bg-white cursor-pointer shrink-0">
                                <Plus size={17} />
                              </button>
                            )}
                            {(onRenameFolder || onDeleteFolder) && (!canManageFolder || canManageFolder(folder)) && (
                              <div className="relative shrink-0" data-folder-popover>
                                <button
                                  type="button"
                                  onClick={() => setOpenFolderMenuId((prev) => (prev === folder.id ? null : folder.id))}
                                  aria-label={`จัดการโฟลเดอร์ ${folder.name}`}
                                  aria-haspopup="menu"
                                  aria-expanded={openFolderMenuId === folder.id}
                                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[#6F6F6F] hover:text-[#272220] hover:bg-white cursor-pointer"
                                >
                                  <MoreHorizontal size={17} />
                                </button>
                                {openFolderMenuId === folder.id && (
                                  <div role="menu" className="absolute right-0 top-full mt-1 z-40 w-44 rounded-xl border border-slate-200 bg-white shadow-[0_12px_32px_-10px_rgba(11,27,54,.28)] p-1">
                                    {onRenameFolder && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => { setOpenFolderMenuId(null); setRenamingFolderId(folder.id); setRenameValue(folder.name); }}
                                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#272220] hover:bg-slate-50 cursor-pointer text-left"
                                      >
                                        <Pencil size={14} className="text-[#6F6F6F]" /> เปลี่ยนชื่อโฟลเดอร์
                                      </button>
                                    )}
                                    {onDeleteFolder && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => { setOpenFolderMenuId(null); void handleDeleteFolder(folder); }}
                                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#DC2626] hover:bg-[#FEF3F2] cursor-pointer text-left"
                                      >
                                        <Trash2 size={14} /> ลบโฟลเดอร์
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                      {isOpen && (
                        <div className="px-2 pb-2.5 pt-0.5">
                          {rows.length === 0 ? (
                            <p className="text-xs text-[#6F6F6F] text-center py-3 bg-white rounded-lg border border-dashed border-slate-200">ยังไม่มีงานในโฟลเดอร์นี้</p>
                          ) : (
                            <ul className="space-y-2">{rows.map(({ task, depth, orphanSubtask }) => renderMobileTaskCard(task, depth, orphanSubtask))}</ul>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {grouped.ungroupedRows.length > 0 && (
                  <div className="space-y-2">
                    {grouped.folderGroups.length > 0 && (
                      <p className="text-xs font-semibold text-[#6F6F6F] px-1 pt-1">งานที่ไม่อยู่ในโฟลเดอร์</p>
                    )}
                    <ul className="space-y-2">{grouped.ungroupedRows.map(({ task, depth, orphanSubtask }) => renderMobileTaskCard(task, depth, orphanSubtask))}</ul>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto -mx-1 px-1">
            <table className="w-full text-sm border-separate border-spacing-y-1 min-w-200">
              <thead>
                <tr className="text-left text-[13px] font-semibold text-[#272220]">
                  <th className="px-3 py-2 bg-[#F9F9F9] rounded-l-xl">ชื่องาน</th>
                  <th className="px-3 py-2 bg-[#F9F9F9]">ผู้รับผิดชอบ</th>
                  <th className="px-3 py-2 bg-[#F9F9F9]">กำหนดส่ง</th>
                  <th className="px-3 py-2 bg-[#F9F9F9] text-center">สถานะ</th>
                  <th className="px-3 py-2 bg-[#F9F9F9] rounded-r-xl w-1" aria-label="การจัดการ" />
                </tr>
              </thead>
              <tbody>
                {isHardFiltering ? (
                  filteredRows.map(({ task, depth, orphanSubtask }) => renderDesktopTaskRow(task, depth, false, orphanSubtask))
                ) : (
                  <>
                    {grouped.folderGroups.map(({ folder, total, done, rows }) => {
                      const isOpen = !collapsedFolders.has(folder.id);
                      const complete = total > 0 && done === total;
                      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                      const isRenaming = renamingFolderId === folder.id;
                      return (
                        <Fragment key={folder.id}>
                          <tr className="group/folder">
                            {/* แบ่งช่องให้ตรงคอลัมน์ (ผู้ใช้ 23 ธ.ค. 2569): ความคืบหน้าอยู่กลางคอลัมน์ สถานะ · เพิ่มงาน อยู่คอลัมน์ปุ่ม */}
                            <td colSpan={3} className="px-3 py-2.5 bg-[#F7F9FC] group-hover/folder:bg-[#EFF4FB] border-y border-l border-slate-200/80 rounded-l-xl transition-colors">
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <button
                                    type="button"
                                    onClick={() => toggleFolder(folder.id)}
                                    aria-expanded={isOpen}
                                    aria-label={isOpen ? `พับโฟลเดอร์ ${folder.name}` : `เปิดโฟลเดอร์ ${folder.name}`}
                                    className="inline-flex items-center gap-1.5 text-[#515151] hover:text-[#0041B8] cursor-pointer shrink-0"
                                  >
                                    {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                    {isOpen ? (
                                      <FolderOpen size={17} className={complete ? 'text-[#0F9D58]' : 'text-[#0066FF]'} />
                                    ) : (
                                      <Folder size={17} className={complete ? 'text-[#0F9D58]' : 'text-[#0066FF]'} />
                                    )}
                                  </button>
                                  {isRenaming ? (
                                    <div className="flex items-center gap-1.5 flex-1 max-w-sm">
                                      <input
                                        type="text"
                                        autoFocus
                                        value={renameValue}
                                        onChange={(e) => setRenameValue(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') void submitRenameFolder(folder.id);
                                          if (e.key === 'Escape') setRenamingFolderId(null);
                                        }}
                                        className="h-7 px-2 bg-white border border-[#0066FF] rounded-md text-sm font-semibold text-[#272220] flex-1 focus:outline-none"
                                      />
                                      <button type="button" onClick={() => void submitRenameFolder(folder.id)} className="p-1 text-[#0F9D58] hover:bg-white rounded cursor-pointer" aria-label="บันทึกชื่อ"><Check size={15} /></button>
                                      <button type="button" onClick={() => setRenamingFolderId(null)} className="p-1 text-[#6F6F6F] hover:bg-white rounded cursor-pointer" aria-label="ยกเลิก"><X size={15} /></button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => toggleFolder(folder.id)}
                                      className="font-bold text-[14px] text-[#272220] truncate text-left cursor-pointer hover:text-[#0041B8]"
                                    >
                                      {folder.name}
                                    </button>
                                  )}
                                  {!isRenaming && (onRenameFolder || onDeleteFolder) && (!canManageFolder || canManageFolder(folder)) && (
                                    <div className="flex items-center gap-0.5 opacity-100 lg:opacity-0 lg:group-hover/folder:opacity-100 lg:focus-within:opacity-100 transition-opacity shrink-0">
                                      {onRenameFolder && (
                                        <button
                                          type="button"
                                          onClick={() => { setRenamingFolderId(folder.id); setRenameValue(folder.name); }}
                                          title="เปลี่ยนชื่อโฟลเดอร์"
                                          aria-label="เปลี่ยนชื่อโฟลเดอร์"
                                          className="p-1.5 rounded-md text-[#6F6F6F] hover:text-[#272220] hover:bg-white cursor-pointer"
                                        >
                                          <Pencil size={13} />
                                        </button>
                                      )}
                                      {onDeleteFolder && (
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteFolder(folder)}
                                          title="ลบโฟลเดอร์"
                                          aria-label="ลบโฟลเดอร์"
                                          className="p-1.5 rounded-md text-[#6F6F6F] hover:text-[#DC2626] hover:bg-white cursor-pointer"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                              </div>
                            </td>
                            <td className="px-3 py-2.5 bg-[#F7F9FC] group-hover/folder:bg-[#EFF4FB] border-y border-slate-200/80 whitespace-nowrap transition-colors">
                                <div className="flex items-center justify-center gap-3">
                                  {complete && (
                                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F9D58]">
                                      <Check size={14} /> เสร็จครบแล้ว
                                    </span>
                                  )}
                                  <span className="text-[13px] font-semibold tabular-nums text-[#515151]">
                                    {done} / {total}
                                  </span>
                                  <div className="w-24 h-2 rounded-full bg-slate-200/90 overflow-hidden" aria-hidden>
                                    <div
                                      className="h-full rounded-full transition-[width] duration-500"
                                      style={{ width: `${pct}%`, backgroundColor: complete ? '#0F9D58' : '#0066FF' }}
                                    />
                                  </div>
                                </div>
                            </td>
                            <td className="pl-3 pr-2 py-2.5 bg-[#F7F9FC] group-hover/folder:bg-[#EFF4FB] border-y border-r border-slate-200/80 rounded-r-xl whitespace-nowrap transition-colors">
                                <div className="flex items-center justify-end">
                                  {onAddTaskInFolder && (
                                    <button
                                      type="button"
                                      onClick={() => onAddTaskInFolder(folder.id)}
                                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-xs font-semibold text-[#515151] hover:text-[#0041B8] hover:bg-white cursor-pointer transition-colors"
                                    >
                                      <Plus size={14} /> เพิ่มงาน
                                    </button>
                                  )}
                                </div>
                            </td>
                          </tr>
                          {isOpen && (
                            rows.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="pl-11 pr-3 py-3 text-xs text-[#6F6F6F] border border-dashed border-slate-200/80 rounded-xl">
                                  ยังไม่มีงานในโฟลเดอร์นี้ — กด &quot;+ เพิ่มงาน&quot; ที่มุมขวาของโฟลเดอร์เพื่อเพิ่มงาน
                                </td>
                              </tr>
                            ) : (
                              rows.map(({ task, depth, orphanSubtask }) => renderDesktopTaskRow(task, depth, true, orphanSubtask))
                            )
                          )}
                        </Fragment>
                      );
                    })}

                    {grouped.ungroupedRows.length > 0 && (
                      <>
                        {grouped.folderGroups.length > 0 && (
                          <tr>
                            <td colSpan={5} className="px-3 pt-3 pb-1 text-xs font-semibold text-[#6F6F6F]">
                              งานที่ไม่อยู่ในโฟลเดอร์
                            </td>
                          </tr>
                        )}
                        {grouped.ungroupedRows.map(({ task, depth, orphanSubtask }) => renderDesktopTaskRow(task, depth, false, orphanSubtask))}
                      </>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {assignee === 'me' && (
        <p className="flex items-center gap-1.5 text-xs text-[#6F6F6F]"><UserIcon size={13} /> แสดงเฉพาะงานที่คุณเป็นผู้รับผิดชอบ</p>
      )}
    </section>
  );
}
