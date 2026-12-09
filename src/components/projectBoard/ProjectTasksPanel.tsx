import { Fragment, useMemo, useState } from 'react';
import {
  ArrowUpDown, CalendarDays, ChevronDown, ChevronRight, CornerDownRight, Eye, Layers, ListChecks,
  MessageSquare, Pencil, Search, User as UserIcon, X,
} from 'lucide-react';
import { Employee } from '../../types';
import { ProjectTaskItem, ProjectTaskStatus } from './types';
import { TASK_STATUS_COLOR, TASK_STATUS_ICON, TASK_STATUS_LABEL, TASK_SUMMARY_ORDER, resolveTaskDisplayStatus } from './statusMeta';
import { displayName } from '../../lib/people';
import { ChangeRequest } from '../../lib/api';
import { DeleteRequestTarget } from './DeleteRequestModal';
import Dropdown from '../Dropdown';
import Tooltip from '../Tooltip';
import PeopleCell from './PeopleCell';
import ProgressBar from '../dashboard/ProgressBar';
import CommentCountBadge from '../CommentCountBadge';
import { AckChip } from './TaskAck';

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
  if (key === 'created') return list; // the array is already newest-first (server ORDER BY created_at DESC)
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
  tasks: ProjectTaskItem[]; // every task of this project (unfiltered)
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
  onAddSubtask: (t: ProjectTaskItem) => void;
  onSubmit: (t: ProjectTaskItem) => void;
  onReview: (t: ProjectTaskItem) => void;
  onDelete: (id: string) => void;
  onRequestDelete: (target: DeleteRequestTarget) => void;
  onRequestChange: (entityType: 'project_task', entityId: string, requestType: 'delete', proposed: undefined, reason: string) => Promise<void>;
}

// Redesigned "งาน" tab (แบบที่ 1): stat tiles that double as status filters, a filter row, and one
// table of every task in the project. งานย่อย nest under their parent (expand/collapse) while no
// filter is active; with a filter on, matching tasks list flat with "งานย่อยของ: …" under the title.
// ส่งงาน/ตรวจงาน/เพิ่มงานย่อย/ความคิดเห็น/ลบ live in the task popup (TaskPopup.tsx).
export default function ProjectTasksPanel(props: ProjectTasksPanelProps) {
  const {
    tasks, employees, currentUserId, statusFilter, onStatusFilterChange,
    onView, onEdit, canEdit, 
  } = props;
  const [search, setSearch] = useState('');
  const [assignee, setAssignee] = useState<AssigneeFilter>('all');
  const [due, setDue] = useState<DueFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('due');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const childrenOf = useMemo(() => {
    const map = new Map<string, ProjectTaskItem[]>();
    tasks.forEach((t) => {
      if (t.parentTaskId && taskById.has(t.parentTaskId)) map.set(t.parentTaskId, [...(map.get(t.parentTaskId) ?? []), t]);
    });
    return map;
  }, [tasks, taskById]);
  const statusOf = (t: ProjectTaskItem) => resolveTaskDisplayStatus(t.status, t.startDateISO);

  // The summary tiles follow the งานทั้งหมด / งานของฉัน switch, so "ทั้งหมด N งาน" matches the switch's own count.
  const counts = useMemo(() => {
    const scoped = assignee === 'me' ? tasks.filter((t) => t.assigneeEmployeeIds.includes(currentUserId)) : tasks;
    const c: Record<TaskStatusFilter, number> = { all: scoped.length, todo: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
    scoped.forEach((t) => { c[statusOf(t)] += 1; });
    return c;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, assignee, currentUserId]);

  // Everyone who appears on a task here, for the ผู้รับผิดชอบ filter — "ฉัน" always sits first.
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
  const isFiltering = statusFilter !== 'all' || assignee !== 'all' || due !== 'all' || q !== '';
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

  const rows = useMemo(() => {
    const out: { task: ProjectTaskItem; depth: number }[] = [];
    if (isFiltering) {
      sortTasks(tasks.filter(matches), sortKey).forEach((task) => out.push({ task, depth: 0 }));
      return out;
    }
    const seen = new Set<string>();
    const walk = (t: ProjectTaskItem, depth: number) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      out.push({ task: t, depth });
      if (expanded.has(t.id)) sortTasks(childrenOf.get(t.id) ?? [], sortKey).forEach((c) => walk(c, depth + 1));
    };
    sortTasks(tasks.filter((t) => !t.parentTaskId || !taskById.has(t.parentTaskId)), sortKey).forEach((t) => walk(t, 0));
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, isFiltering, statusFilter, assignee, due, q, sortKey, expanded, childrenOf, taskById, currentUserId]);

  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const clearFilters = () => { onStatusFilterChange('all'); setAssignee('all'); setDue('all'); setSearch(''); };


  const tiles: { key: TaskStatusFilter; label: string; icon: typeof Layers; color: string }[] = [
    { key: 'all', label: 'ทั้งหมด', icon: Layers, color: '#515151' },
    ...TASK_SUMMARY_ORDER.map((s) => ({ key: s as TaskStatusFilter, label: TASK_STATUS_LABEL[s], icon: TASK_STATUS_ICON[s], color: TASK_STATUS_COLOR[s] })),
  ];

  return (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-5 space-y-4">
      {/* "งานของฉัน" for just this project — same filter as the ผู้รับผิดชอบ dropdown's "งานของฉัน",
          surfaced as a switch since it's the view most people want. (The cross-project list is the
          "งานของฉัน" tab on the project list page.) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold text-[#272220]">
          <ListChecks size={22} className="text-[#0066FF]" />
          {assignee === 'me' ? 'งานของฉันในโปรเจกต์นี้' : 'งานทั้งหมด'}
        </h3>
        <div role="tablist" aria-label="ขอบเขตงาน" className="flex items-center gap-0.5 bg-white border border-slate-200 rounded-xl p-1">
          {([['all', 'งานทั้งหมด', tasks.length], ['me', 'งานของฉัน', myTaskCount]] as const).map(([value, label, count]) => {
            const active = value === 'me' ? assignee === 'me' : assignee !== 'me';
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setAssignee(value)}
                className={`inline-flex items-center gap-1.5 px-4 h-9 rounded-lg text-sm font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active ? 'bg-[#0066FF] text-white' : 'text-[#515151] hover:text-[#272220]'
                }`}
              >
                {value === 'me' && <UserIcon size={15} />} {label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="max-sm:hidden grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {/* Hidden on phones (user: too cluttered). Count summary only — not clickable. Filtering lives in the "สถานะ" dropdown below, so
            there's exactly one place that changes what the table shows. */}
        {tiles.map(({ key, label, icon: Icon, color }) => (
          <div
            key={key}
            className="rounded-2xl p-3.5"
            style={{ backgroundColor: key === 'all' ? '#F4F1EE' : `${color}12` }}
          >
            <p className="flex items-center gap-1.5 text-sm font-bold text-[#272220]">
              <Icon size={17} style={{ color }} aria-hidden />
              {label}
            </p>
            <p className="mt-1 text-[#272220]"><span className="text-xl font-bold tabular-nums">{counts[key]}</span> งาน</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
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
        <div className="max-sm:w-[calc(50%-5px)] sm:w-44">
          <Dropdown<TaskStatusFilter>
            value={statusFilter}
            onChange={onStatusFilterChange}
            options={[{ value: 'all', label: 'สถานะ: ทั้งหมด' }, ...TASK_SUMMARY_ORDER.map((s) => ({ value: s as TaskStatusFilter, label: TASK_STATUS_LABEL[s] }))]}
          />
        </div>
        <div className="max-sm:w-[calc(50%-5px)] sm:w-48">
          <Dropdown<string> value={assignee} onChange={setAssignee} options={assigneeOptions} />
        </div>
        <div className="max-sm:w-[calc(50%-5px)] sm:w-44">
          <Dropdown<DueFilter> value={due} onChange={setDue} options={DUE_OPTIONS} />
        </div>
        {isFiltering && (
          <button type="button" onClick={clearFilters} className="max-sm:hidden h-10 px-3 text-sm font-semibold text-[#0041B8] hover:underline cursor-pointer">
            ล้างตัวกรอง
          </button>
        )}
        <div className="max-sm:w-[calc(50%-5px)] sm:w-60 sm:ml-auto flex items-center gap-1.5">
          <ArrowUpDown size={15} className="text-[#6F6F6F] shrink-0 max-sm:hidden" aria-hidden />
          <div className="flex-1 min-w-0"><Dropdown<SortKey> value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} /></div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-[#6F6F6F]">
          {tasks.length === 0 ? 'ยังไม่มีงานในโครงการนี้ — กด "เพิ่มงาน" เพื่อเริ่มวางแผน' : 'ไม่มีงานที่ตรงกับตัวกรอง'}
        </div>
      ) : (
        <>
        {/* Phone: one short card per task — title, status, due date, and ดูงาน / แก้ไข. Subtasks are
            indented under their parent the same way the table does it. */}
        <ul className="md:hidden space-y-2">
          {rows.map(({ task: t, depth }) => {
            const status = statusOf(t);
            const color = TASK_STATUS_COLOR[status];
            const Icon = TASK_STATUS_ICON[status];
            const kids = childrenOf.get(t.id) ?? [];
            const isOpen = expanded.has(t.id);
            const overdue = t.status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue < 0;
            return (
              <li key={t.id} className="relative rounded-xl border border-slate-100 bg-white pl-4 pr-3 py-3" style={{ marginLeft: depth * 14 }}>
                <span aria-hidden className="absolute left-0 top-2 bottom-2 w-1 rounded-full" style={{ backgroundColor: color }} />
                <div className="flex items-start gap-1.5">
                  {!isFiltering && kids.length > 0 && (
                    <button type="button" onClick={() => toggle(t.id)} aria-label={isOpen ? 'ย่องานย่อย' : 'ขยายงานย่อย'} aria-expanded={isOpen} className="mt-0.5 text-[#6F6F6F] cursor-pointer shrink-0">
                      {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                  )}
                  <p className="min-w-0 flex-1 text-sm font-bold text-[#272220] line-clamp-2">{t.title}</p>
                  <AckChip task={t} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold" style={{ backgroundColor: `${color}14`, color }}>
                    <Icon size={12} /> {TASK_STATUS_LABEL[status]}
                  </span>
                  <span className={`inline-flex items-center gap-1 text-xs ${overdue ? 'text-[#DC2626] font-semibold' : 'text-[#515151]'}`}>
                    <CalendarDays size={13} /> {t.dueDate ?? 'ยังไม่กำหนด'}
                  </span>
                  {kids.length > 0 && <span className="text-[11px] text-[#515151] bg-slate-100 rounded-full px-1.5 py-0.5">งานย่อย {kids.length}</span>}
                </div>
                <div className="mt-2.5 flex items-center gap-2">
                  <button type="button" onClick={() => onView(t)} className="flex-1 h-8 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] inline-flex items-center justify-center gap-1 cursor-pointer">
                    <Eye size={14} /> ดูงาน
                  </button>
                  {(!canEdit || canEdit(t)) && <button type="button" onClick={() => onEdit(t)} className="flex-1 h-8 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] inline-flex items-center justify-center gap-1 cursor-pointer">
                    <Pencil size={14} /> แก้ไข
                  </button>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="hidden md:block overflow-x-auto -mx-1 px-1">
          <table className="w-full text-sm border-separate border-spacing-y-1 min-w-200">
            <thead>
              <tr className="text-left text-[13px] font-semibold text-[#272220]">
                <th className="px-3 py-2 bg-[#F9F9F9] rounded-l-xl">ชื่องาน</th>
                <th className="px-3 py-2 bg-[#F9F9F9]">ผู้รับผิดชอบ</th>
                <th className="px-3 py-2 bg-[#F9F9F9]">กำหนดส่ง</th>
                <th className="px-3 py-2 bg-[#F9F9F9]">สถานะ</th>
                <th className="px-3 py-2 bg-[#F9F9F9] w-[20%]">ความคืบหน้า</th>
                <th className="px-3 py-2 bg-[#F9F9F9] rounded-r-xl text-center">การกระทำ</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ task: t, depth }) => {
                const status = statusOf(t);
                const color = TASK_STATUS_COLOR[status];
                const Icon = TASK_STATUS_ICON[status];
                const kids = childrenOf.get(t.id) ?? [];
                const isOpen = expanded.has(t.id);
                const parentTitle = isFiltering && t.parentTaskId ? taskById.get(t.parentTaskId)?.title : undefined;
                const assignees = t.assigneeEmployeeIds.map((id) => employeeById.get(id)).filter((e): e is Employee => Boolean(e));
                const overdue = t.status !== 'done' && t.daysUntilDue !== undefined && t.daysUntilDue < 0;
                return (
                  <Fragment key={t.id}>
                    <tr onDoubleClick={() => onView(t)} className="group">
                      <td className="relative pl-4 pr-3 py-2.5 border-y border-l border-slate-100 rounded-l-xl group-hover:bg-[#F7FAFF]">
                        <span aria-hidden className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-full" style={{ backgroundColor: color }} />
                        <div className="flex items-center gap-1.5 min-w-0" style={{ paddingLeft: depth * 22 }}>
                          {!isFiltering && kids.length > 0 ? (
                            <button type="button" onClick={() => toggle(t.id)} aria-label={isOpen ? 'ย่องานย่อย' : 'ขยายงานย่อย'} aria-expanded={isOpen} className="text-[#6F6F6F] hover:text-[#0041B8] cursor-pointer shrink-0">
                              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            </button>
                          ) : depth > 0 ? (
                            <CornerDownRight size={13} className="text-[#6F6F6F] shrink-0" />
                          ) : null}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Tooltip content={t.description || undefined}>
                                <button type="button" onClick={() => onView(t)} className="font-bold text-[#272220] truncate max-w-72 text-left hover:text-[#0041B8] cursor-pointer">
                                  {t.title}
                                </button>
                              </Tooltip>
                              {kids.length > 0 && (
                                <span className="text-[11px] font-medium text-[#515151] bg-slate-100 rounded-full px-1.5 py-0.5 shrink-0">งานย่อย {kids.length}</span>
                              )}
                              <AckChip task={t} />
                              {!!t.commentCount && (
                                <span className="relative inline-flex text-[#6F6F6F] shrink-0 w-4 h-4" aria-label={`ความคิดเห็นใหม่ ${t.commentCount}`}>
                                  <MessageSquare size={14} />
                                  <CommentCountBadge count={t.commentCount} />
                                </span>
                              )}
                            </div>
                            {parentTitle && <p className="text-xs text-[#6F6F6F] truncate">งานย่อยของ: {parentTitle}</p>}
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
                      <td className="px-3 py-2.5 border-y border-slate-100 whitespace-nowrap group-hover:bg-[#F7FAFF]">
                        <Tooltip content={status === 'blocked' ? t.blockedReason : undefined}>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold" style={{ backgroundColor: `${color}14`, color }}>
                            <Icon size={13} />
                            {TASK_STATUS_LABEL[status]}
                          </span>
                        </Tooltip>
                      </td>
                      <td className="px-3 py-2.5 border-y border-slate-100 group-hover:bg-[#F7FAFF]">
                        <ProgressBar progress={t.progress} color={color} />
                      </td>
                      <td className="pl-3 pr-2 py-2.5 border-y border-r border-slate-100 rounded-r-xl whitespace-nowrap group-hover:bg-[#F7FAFF]">
                        <div className="flex items-center justify-center gap-1.5">
                          <button type="button" onClick={() => onView(t)} className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer transition-colors">
                            <Eye size={14} /> ดูงาน
                          </button>
                          {(!canEdit || canEdit(t)) && <button type="button" onClick={() => onEdit(t)} className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer transition-colors">
                            <Pencil size={13} /> แก้ไข
                          </button>}
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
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
