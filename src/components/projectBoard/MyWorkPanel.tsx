import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { MyWorkFilter, matchesMyWorkFilter, needsRevision } from '../../lib/myWork';
import { useTaskKeys } from '../../lib/useTaskKeys';
import { openTaskPopup } from '../../lib/taskPopup';
import { workflowStep } from '../../lib/taskWorkflow';
import { useAppData } from '../../context/AppDataContext';
import { Employee } from '../../types';
import { ProjectRow, ProjectTaskItem } from './types';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import CommentCountBadge from '../CommentCountBadge';
import PageFooter from '../PageFooter';
import { BTN_PRI, TONE } from '../ui/wp';
import { openStandaloneTask } from './StandaloneTaskHost';
import { NewsDot, NewsWhy } from '../ui/NewsDot';
import { isHandedOverStandalone } from '../../lib/pendingWork';

// "งานทั้งหมด" tab of จัดการงานและโครงการ (SYNCZAG mockup 2569-11-26): quick chips + three selects over
// one table — เลขงาน · งาน · สถานะ · ผู้รับผิดชอบ · เร่งด่วน · กำหนดส่ง. The whole row opens the task popup,
// where submitting / reviewing happens.

const PAGE_SIZE = 10;
const todayISO = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const isTaskOverdue = (t: ProjectTaskItem) => t.status !== 'done' && !!t.dueDateISO && t.dueDateISO < todayISO();

// Tasks assigned to `userId`, narrowed by the board's search box (task title or project title/code).
// userId = null → every task (the board's "ทั้งหมด" scope).
// แท็บ "งานทั้งหมด" = only tasks outside any project (ผู้ใช้ 2569-12-09: งานในโครงการอยู่ในหน้าโครงการแล้ว).
// Private ones live on the งานส่วนตัว tab.
// งานมอบหมาย (someone made it for someone else) is kept apart on งานมอบหมาย — ผู้ใช้ 23 ธ.ค. 2569
export const isLooseTask = (t: ProjectTaskItem) => !t.projectId && t.visibility !== 'private' && !isHandedOverStandalone(t);

export function myAssignedTasks(tasks: ProjectTaskItem[], userId: string | null, search: string, projectById: Map<string, ProjectRow>, keys?: Map<string, string>) {
  const q = search.trim().toLowerCase();
  return tasks.filter((t) => {
    if (!isLooseTask(t)) return false;
    if (userId !== null && !t.assigneeEmployeeIds.includes(userId)) return false;
    if (!q) return true;
    const p = projectById.get(t.projectId);
    return t.title.toLowerCase().includes(q) || !!keys?.get(t.id)?.toLowerCase().includes(q) || !!p?.title.toLowerCase().includes(q) || !!p?.code.toLowerCase().includes(q);
  });
}

// One status word per task, in the shared soft palette (CLAUDE.md §9.6).
export function taskTone(t: ProjectTaskItem): { tone: keyof typeof TONE; label: string } {
  if (needsRevision(t)) return { tone: 'revise', label: 'ต้องแก้ไข' };
  if (isTaskOverdue(t)) return { tone: 'late', label: 'เลยกำหนด' };
  if (t.status === 'review') return { tone: 'review', label: 'รอตรวจ' };
  if (t.status === 'done') return { tone: 'done', label: 'เสร็จแล้ว' };
  if (t.status === 'todo') return { tone: 'draft', label: 'ยังไม่เริ่ม' };
  if (t.status === 'blocked') return { tone: 'late', label: 'ติดปัญหา' };
  return { tone: 'work', label: 'กำลังทำ' };
}
export function TaskStatusPill({ task }: { task: ProjectTaskItem }) {
  const { tone, label } = taskTone(task);
  const c = TONE[tone];
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-medium whitespace-nowrap" style={{ backgroundColor: c.bg, color: c.fg }}>
      <i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c.dot }} />{label}
    </span>
  );
}
// ความเร่งด่วน as a word (user: ↑ / = / ↓ were unreadable). DB still stores 1-5 (สูง=1, กลาง=3, ต่ำ=5).
export const urgencyWord = (p?: number | null) => (p == null ? '—' : p <= 2 ? 'สูง' : p === 3 ? 'กลาง' : 'ต่ำ');
const urgencyClass = (p?: number | null) => (p != null && p <= 2 ? 'text-[#9E3A4B] font-semibold' : 'text-ink-2');
const isImportant = (t: ProjectTaskItem) => t.isImportant === true;

type Chip = 'mine' | 'review' | 'late' | 'important' | 'all';

interface MyWorkPanelProps {
  search: string;
  scope: 'mine' | 'all';
  // From หน้าของฉัน's summary cards (?filter=): ใกล้กำหนด / ต้องแก้ไข / รอตรวจ / อนุมัติแล้ว.
  presetFilter?: MyWorkFilter | null;
  onSelectProject: (projectId: string) => void;
}

export default function MyWorkPanel({ search, scope, presetFilter }: MyWorkPanelProps) {
  const { projects, projectTasks, employees, currentUser } = useAppData();
  const isExecutive = currentUser?.accountType === 'executive';
  const me = currentUser?.id ?? '';
  const [chip, setChip] = useState<Chip>(scope === 'all' ? 'all' : 'mine');
  const [preset, setPreset] = useState<MyWorkFilter | null>(presetFilter ?? null);
  useEffect(() => setPreset(presetFilter ?? null), [presetFilter]);
  const [personId, setPersonId] = useState('');
  const [urgency, setUrgency] = useState('');
  const [page, setPage] = useState(1);
  const keys = useTaskKeys();
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const reviewMine = (t: ProjectTaskItem) => t.status === 'review' && (workflowStep(t).step === 3 ? isExecutive : (t.reviewerEmployeeIds ?? []).includes(me));
  const chipMatch = (t: ProjectTaskItem) => chip === 'mine' ? t.assigneeEmployeeIds.includes(me)
    : chip === 'review' ? reviewMine(t)
    : chip === 'late' ? isTaskOverdue(t)
    : chip === 'important' ? isImportant(t) && t.status !== 'done'
    : true;
  const pool = useMemo(() => projectTasks.filter(isLooseTask), [projectTasks]);
  const counts: Record<Chip, number> = useMemo(() => ({
    mine: pool.filter((t) => t.assigneeEmployeeIds.includes(me)).length,
    review: pool.filter(reviewMine).length,
    late: pool.filter(isTaskOverdue).length,
    important: pool.filter((t) => isImportant(t) && t.status !== 'done').length,
    all: pool.length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [pool, me, isExecutive]);

  const list = useMemo(() => {
    const rank = (t: ProjectTaskItem) => (t.status === 'done' ? 2 : isTaskOverdue(t) || needsRevision(t) ? 0 : 1);
    return myAssignedTasks(projectTasks, null, search, projectById, keys)
      .filter((t) => chipMatch(t) && matchesMyWorkFilter(t, preset))
      .filter((t) => (!personId || t.assigneeEmployeeIds.includes(personId)) && (!urgency || urgencyWord(t.priority) === urgency))
      .sort((a, b) => rank(a) - rank(b) || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectTasks, search, projectById, keys, chip, preset, personId, urgency, me, isExecutive]);
  useEffect(() => setPage(1), [chip, search, personId, urgency, preset]);
  const showFilters = chip !== 'mine';
  useEffect(() => { if (chip === 'mine') { setPersonId(''); setUrgency(''); } }, [chip]);
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const rows = list.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const chips: [Chip, string][] = [['all', 'ทั้งหมด'], ['mine', 'งานของฉัน'], ['review', 'รอฉันตรวจ'], ['late', 'เลยกำหนด'], ['important', 'งานสำคัญ']];
  const selectCls = 'h-9 pl-3 pr-8 rounded-[10px] border border-line-2 bg-white text-[13px] text-ink focus:outline-none focus:border-ink-3 cursor-pointer';
  const who = (t: ProjectTaskItem) => t.assigneeEmployeeIds.map((id) => employeeById.get(id)).filter((e): e is Employee => !!e);

  return (
    <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
      {/* Phones (ผู้ใช้ 2569-12-09): the quick chips become one dropdown, beside the ถังขยะ; the three
          selects share one row below. */}
      <div className="sm:hidden px-3.5 pt-3.5 pb-3 flex items-center gap-2">
        <select aria-label="ตัวกรองด่วน" value={chip} onChange={(e) => { setChip(e.target.value as Chip); setPreset(null); }} className={`${selectCls} flex-1 min-w-0 font-semibold`}>
          {chips.map(([k, label]) => <option key={k} value={k}>{label}{k === 'review' && counts.review > 0 ? ` (${counts.review})` : ''}</option>)}
        </select>
        <button type="button" onClick={() => openStandaloneTask()} className={`${BTN_PRI} !h-9 !px-3 !rounded-[10px] !text-[13px] shrink-0 whitespace-nowrap`}><Plus size={14} /> เพิ่มงาน</button>
      </div>
      {/* Desktop: underline tabs with counts, same as the โครงการ tab's status tabs (ผู้ใช้ 2569-12-09). */}
      {/* เพิ่มงาน sits on the tab row's right (ผู้ใช้ 22 ธ.ค. 2569: the row of its own under the tabs looked empty — same header as งานประจำ). */}
      <div className="max-sm:hidden flex items-center gap-3 pl-3.5 pr-3.5 border-b border-line">
      <div className="flex items-center gap-1 min-w-0 overflow-x-auto scrollbar-none" role="tablist" aria-label="ตัวกรองด่วน">
        {chips.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={chip === k} onClick={() => { setChip(k); setPreset(null); }}
            className={`relative px-3 py-3 text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors ${chip === k ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
            {label} <span className={`ml-1 rounded-full px-1.5 text-[11px] tabular-nums ${k === 'review' && counts.review > 0 ? 'bg-[#FBEFF1] text-[#9E3A4B]' : 'bg-soft-2'}`}>{counts[k]}</span>
            {chip === k && <motion.span layoutId="work-chip" className="absolute left-2.5 right-2.5 -bottom-px h-0.5 rounded bg-brand" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
          </button>
        ))}
      </div>
        {/* เพิ่มงาน = a งานเดี่ยว of mine, like จดงานส่วนตัว on the งานส่วนตัว tab (ผู้ใช้ 2569-12-09) */}
        <button type="button" onClick={() => openStandaloneTask()} className={`${BTN_PRI} !h-8 !px-3 !rounded-[9px] !text-[12.5px] ml-auto shrink-0 whitespace-nowrap`}><Plus size={14} /> เพิ่มงาน</button>
      </div>
      {/* งานของฉัน (ผู้ใช้ 17 ธ.ค. 2569): only my own work → no ทุกคน / ความเร่งด่วน filters. */}
      <div className={`flex flex-wrap items-center gap-2 px-3.5 py-3 ${showFilters ? 'max-sm:grid max-sm:grid-cols-2' : ''} ${!showFilters && !preset ? 'hidden' : ''}`}>
        {showFilters && (
          <>
            <select aria-label="ผู้รับผิดชอบ" value={personId} onChange={(e) => setPersonId(e.target.value)} className={`${selectCls} max-sm:w-full max-sm:min-w-0 max-sm:pl-2 max-sm:pr-5 max-sm:text-[12px]`}>
              <option value="">ทุกคน</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{displayName(e)}</option>)}
            </select>
            <select aria-label="ความเร่งด่วน" value={urgency} onChange={(e) => setUrgency(e.target.value)} className={`${selectCls} max-sm:w-full max-sm:min-w-0 max-sm:pl-2 max-sm:pr-5 max-sm:text-[12px]`}>
              <option value="">ทุกความเร่งด่วน</option>
              {['สูง', 'กลาง', 'ต่ำ'].map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </>
        )}
        {preset && (
          <button type="button" onClick={() => setPreset(null)} className="max-sm:col-span-3 max-sm:justify-self-start h-8 px-3 rounded-full bg-soft-2 text-[12px] font-semibold text-ink cursor-pointer">ตัวกรองจากหน้าของฉัน ✕</button>
        )}
      </div>

      {list.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-ink-3 border-t border-line">{search ? 'ไม่พบงานที่ตรงกับการค้นหา' : 'ไม่มีงานในตัวกรองนี้'}</p>
      ) : (
        <>
          {/* Phone */}
          <ul className="md:hidden border-t border-line divide-y divide-line">
            {rows.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="w-full text-left px-4 py-3 flex items-center gap-3 active:bg-soft cursor-pointer">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[14px] font-semibold text-ink min-w-0"><NewsDot taskId={t.id} /><span className="truncate">{t.title}</span></span>
                    <NewsWhy taskId={t.id} className="block" />
                    <span className="block text-[12px] text-ink-3 truncate">{isImportant(t) && <b className="text-[#B42318] font-semibold">สำคัญ · </b>}{projectById.get(t.projectId)?.title ?? ''}{t.dueDate ? ` · ${t.dueDate}` : ''}</span>
                    <span className="mt-1 inline-flex"><TaskStatusPill task={t} /></span>
                  </span>
                  <ChevronRight size={16} className="text-ink-3 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
          {/* Straight under the tab row when there's no filter row — the tab row's line is the header's top line (ผู้ใช้ 23 ธ.ค. 2569: two lines looked untidy). */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full table-fixed text-sm border-collapse min-w-[860px]">
              <colgroup><col className="w-[10%]" /><col className="w-[36%]" /><col className="w-[14%]" /><col className="w-[16%]" /><col className="w-[10%]" /><col className="w-[14%]" /></colgroup>
              <thead>
                <tr className={`text-left text-[12px] text-ink-3 bg-soft border-b border-line whitespace-nowrap ${showFilters || preset ? 'border-t' : ''}`}>
                  <th className="pl-5 pr-3 py-2.5 font-medium">เลขงาน</th>
                  <th className="px-3 py-2.5 font-medium">งาน</th>
                  <th className="px-3 py-2.5 font-medium text-center">สถานะ</th>
                  <th className="px-3 py-2.5 font-medium">ผู้รับผิดชอบ</th>
                  <th className="px-3 py-2.5 font-medium text-center">เร่งด่วน</th>
                  <th className="px-3 py-2.5 font-medium text-center">กำหนดส่ง</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const people = who(t);
                  const late = isTaskOverdue(t);
                  return (
                    <tr key={t.id} onClick={() => openTaskPopup(t.id)} data-task-id={t.id} onKeyDown={(e) => { if (e.key === 'Enter') openTaskPopup(t.id); }} tabIndex={0}
                      className="group border-b border-line last:border-b-0 hover:bg-soft cursor-pointer transition-colors focus-visible:outline-none focus-visible:bg-soft">
                      <td className="pl-5 pr-3 py-3 text-[12px] text-ink-3 tabular-nums">{keys.get(t.id)}</td>
                      <td className="px-3 py-3">
                        <span className="relative flex items-center gap-2 min-w-0">
                          <NewsDot taskId={t.id} />
                          <span className="truncate font-semibold text-ink group-hover:text-brand-ink">{t.title}</span>
                          {!!t.commentCount && <span className="relative w-5 h-5 shrink-0"><CommentCountBadge count={t.commentCount} /></span>}
                        </span>
                        <span className="block text-[12px] text-ink-3 truncate">{isImportant(t) && <b className="text-[#B42318] font-semibold">สำคัญ · </b>}{projectById.get(t.projectId)?.title ?? ''}</span>
                        <NewsWhy taskId={t.id} className="block truncate" />
                      </td>
                      <td className="px-3 py-3 text-center"><TaskStatusPill task={t} /></td>
                      <td className="px-3 py-3">
                        {people[0] ? (
                          <span className="flex items-center gap-2 min-w-0">
                            {people[0].avatar ? <img src={people[0].avatar} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" /> : <EmployeeAvatar name={people[0].name} sizePx={24} />}
                            <span className="truncate text-ink">{displayName(people[0])}{people.length > 1 ? ` +${people.length - 1}` : ''}</span>
                          </span>
                        ) : <span className="text-ink-3">—</span>}
                      </td>
                      <td className={`px-3 py-3 text-center text-[12.5px] ${urgencyClass(t.priority)}`}>{urgencyWord(t.priority)}</td>
                      <td className={`px-3 py-3 text-center text-[12.5px] whitespace-nowrap ${late ? 'text-[#B42318] font-semibold' : 'text-ink-2'}`}>{t.dueDate ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 border-t border-line">
            <PageFooter page={safePage} totalPages={totalPages} onPage={setPage} totalItems={list.length} pageSize={PAGE_SIZE} prefix="แสดง " label="แบ่งหน้างาน" />
          </div>
        </>
      )}
    </section>
  );
}
