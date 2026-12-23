import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, BarChart3, Calendar as CalendarIcon, CheckCircle2, ChevronRight, ClipboardList, Clock,
  FileText, Folder, LayoutGrid, List, MapPin, RotateCcw, Search, Video, X,
} from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { Employee, Meeting } from '../types';
import { ProjectRow, ProjectTaskItem } from './projectBoard/types';
import { displayName } from '../lib/people';
import { isResponsibleForProject } from '../lib/ownership';
import { formatRelativeTimeTh } from '../lib/datetime';
import { workflowStep } from '../lib/taskWorkflow';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import {
  DUE_SOON_DAYS, MyWorkFilter, daysUntil, inReview, isApproved, isDueSoon, isOpen, isOverdue,
  matchesMyWorkFilter, needsRevision, compareUrgency, nextActions, todayISO,
} from '../lib/myWork';
import EmployeeAvatar from './EmployeeAvatar';
import { EASE_OUT } from './Motion';
import SidePanel from './ui/SidePanel';
import { fetchLineStatus, fetchRecentTaskUpdates, RecentTaskUpdate } from '../lib/api';
import ExecutiveHome from './ExecutiveHome';
import { HeroBanner, StartRow, TaskRow, WeekCard, dueText, shortDate } from './home/HomeParts';
import ChangeRequestQueue from './approvals/ChangeRequestQueue';
import { BTN, BTN_PRI, CARD, CARD_H, CARD_SUB, CARD_TITLE, LINK, PILL, TONE } from './ui/wp';
import ProgressBar from './dashboard/ProgressBar';
import MeetingDetailModal from './projectBoard/MeetingDetailModal';
import { openTaskPopup } from '../lib/taskPopup';
import { meetingProvider } from './projectBoard/ProjectMeetingsTab';
import { AckInbox, ExecApprovalInbox } from './projectBoard/TaskAck';
import { MoveRequestInbox } from './projectBoard/MoveRequestInbox';
import { CompanyTags } from './ui/CompanyTags';
import { DelegatedCard } from './DelegatedView';
import { useOpenNotification } from '../lib/useOpenNotification';

// "หน้าของฉัน" — the personal home page after login. It only SUMMARISES and NAVIGATES: every number
// comes from the same project/task data as the rest of the app (lib/myWork.ts holds the bucket rules
// shared with the "งานของฉัน" tab). "ดูทั้งหมด" and the summary cards open a side panel on THIS page
// (filter tabs + search) instead of leaving it; only "ดูรายละเอียด" goes on to the task's own page
// (and from there "เข้าสู่ Template"). Nothing is submitted or ticked off from here.

const LINE_BANNER_KEY = 'wongworkpath_line_banner_hidden';
const WEEKDAY = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const dateLong = (iso: string) => { const d = new Date(`${iso}T00:00:00`); return `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]} ${d.getFullYear() + 543}`; };
const PROJECT_TINTS = ['#2563EB', '#16A34A', '#9333EA', '#0E7490', '#DB2777', '#4F46E5'];
const tintOf = (id: string) => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PROJECT_TINTS[h % PROJECT_TINTS.length]; };

function StatusPill({ t }: { t: ProjectTaskItem }) {
  const base = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold whitespace-nowrap';
  if (needsRevision(t)) return <span className={`${base} bg-red-50 text-[#B91C1C]`}><AlertTriangle size={12} /> ต้องแก้ไข</span>;
  if (inReview(t)) return <span className={`${base} bg-blue-50 text-[#1D4ED8]`}><Search size={12} /> รอตรวจ</span>;
  if (isApproved(t)) return <span className={`${base} bg-green-50 text-[#15803D]`}><CheckCircle2 size={12} /> อนุมัติแล้ว</span>;
  if (isOverdue(t)) return <span className={`${base} bg-red-50 text-[#B91C1C]`}><Clock size={12} /> เลยกำหนด</span>;
  if (t.status === 'todo') return <span className={`${base} bg-slate-100 text-[#5B6B82]`}>ยังไม่เริ่ม</span>;
  if (t.status === 'blocked') return <span className={`${base} bg-red-50 text-[#B91C1C]`}>ติดปัญหา</span>;
  return <span className={`${base} bg-[#E8F1FF] text-[#0041B8]`}><RotateCcw size={12} /> กำลังทำ</span>;
}
// A task card's colours, taken from its status — the same family as its StatusPill, so the card and
// its pill always match (top strip + progress bar / border).
function statusTheme(t: ProjectTaskItem) {
  if (needsRevision(t) || isOverdue(t) || t.status === 'blocked') return { accent: '#EF4444', border: '#FECACA' };
  if (inReview(t)) return { accent: '#3B82F6', border: '#BFDBFE' };
  if (isApproved(t)) return { accent: '#22C55E', border: '#BBF7D0' };
  if (t.status === 'todo') return { accent: '#94A3B8', border: '#E2E8F0' };
  return { accent: '#FB923C', border: '#FED7AA' };
}
function DueText({ t }: { t: ProjectTaskItem }) {
  if (!t.dueDateISO) return <span className="text-[#6F6F6F]">ยังไม่กำหนด</span>;
  const d = daysUntil(t.dueDateISO);
  return <span className={d <= 0 && isOpen(t) ? 'font-bold text-[#B91C1C]' : 'text-[#272220]'}>{d === 0 ? 'วันนี้' : dateLong(t.dueDateISO)}</span>;
}

// Secondary links stay gray (CLAUDE.md §9.3).
const linkBtn = LINK;

// Staggered "rise in" for cards/columns — capped so a long list doesn't keep animating.
const rise = (i: number, reduce: boolean | null) => (reduce ? {} : {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.3, ease: EASE_OUT, delay: 0.12 + Math.min(i, 10) * 0.035 },
});

// ── Side panel: "ดูทั้งหมด" without leaving หน้าของฉัน ─────────────────────────────────────────────
type DrawerState = { kind: 'tasks'; filter: MyWorkFilter | null } | { kind: 'projects' } | null;
type TaskSort = 'urgent' | 'due' | 'title' | 'project';
const SORT_LABEL: Record<TaskSort, string> = { urgent: 'ด่วนและสำคัญก่อน', due: 'กำหนดส่งใกล้สุด', title: 'ชื่องาน', project: 'โครงการ' };

// The five buckets, same look as หน้าของฉัน's summary — display only here (the tabs above filter).
const BUCKETS: { filter: MyWorkFilter | null; Icon: typeof Folder; label: string; color: string; tint: string; subColor: string }[] = [
  { filter: null, Icon: Folder, label: 'งานทั้งหมด', color: '#2563EB', tint: '#EFF6FF', subColor: '#515151' },
  { filter: 'due_soon', Icon: AlertTriangle, label: 'ใกล้กำหนด', color: '#DC2626', tint: '#FEF2F2', subColor: '#B91C1C' },
  { filter: 'revise', Icon: RotateCcw, label: 'ต้องแก้ไข', color: '#D97706', tint: '#FEF6EC', subColor: '#515151' },
  { filter: 'review', Icon: Search, label: 'รอตรวจ', color: '#475569', tint: '#F1F5F9', subColor: '#515151' },
  { filter: 'approved', Icon: CheckCircle2, label: 'อนุมัติแล้ว', color: '#16A34A', tint: '#F0FDF4', subColor: '#15803D' },
];

// งานคงเหลือ under a project card — red when any of those tasks is late (user: no separate
// "เลยกำหนด" line); none left reads as a calm "ไม่มีงานค้าง".
function RemainingLine({ remaining, late }: { remaining: number; late: number }) {
  return (
    <span className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
      <ClipboardList size={13} className="text-[#6F6F6F]" />
      {remaining === 0 ? <span className="text-[#6F6F6F]">ไม่มีงานค้าง</span> : <span className={late > 0 ? 'font-semibold text-[#DC2626]' : 'text-[#272220]'}>งานคงเหลือ {remaining} งาน</span>}
    </span>
  );
}

function AllDrawer({ state, onClose, tasks, projects, projectById, roleOf, remainingOf, lateOf, onOpenTask, onOpenProject, onOpenFullList }: {
  state: DrawerState;
  onClose: () => void;
  tasks: ProjectTaskItem[];
  projects: ProjectRow[];
  projectById: Map<string, ProjectRow>;
  roleOf: (p: ProjectRow) => string;
  remainingOf: (p: ProjectRow) => number;
  lateOf: (p: ProjectRow) => number;
  onOpenTask: (t: ProjectTaskItem) => void;
  onOpenProject: (id: string) => void;
  onOpenFullList: () => void;
}) {
  useEscapeToClose(Boolean(state), onClose);
  const { employees } = useAppData();
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const [filter, setFilter] = useState<MyWorkFilter | null>(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<TaskSort>('urgent');
  useEffect(() => { if (state?.kind === 'tasks') setFilter(state.filter); setQ(''); }, [state]);
  const reduce = useReducedMotion();
  // Keep showing the last content while the panel animates out (state is already null by then).
  const lastState = useRef<DrawerState>(null);
  if (state) lastState.current = state;
  const shownState = state ?? lastState.current;
  if (!shownState) return null;
  const query = q.trim().toLowerCase();
  const isTasks = shownState.kind === 'tasks';
  const projectTitle = (t: ProjectTaskItem) => projectById.get(t.projectId)?.title ?? (t.projectId ? 'โครงการ' : 'งานเดี่ยว');
  const searched = tasks.filter((t) => !query || t.title.toLowerCase().includes(query) || projectTitle(t).toLowerCase().includes(query));
  const shownTasks = searched
    .filter((t) => matchesMyWorkFilter(t, filter))
    .sort((a, b) => sort === 'urgent' ? compareUrgency(a, b)
      : sort === 'title' ? a.title.localeCompare(b.title, 'th')
      : sort === 'project' ? projectTitle(a).localeCompare(projectTitle(b), 'th') || a.title.localeCompare(b.title, 'th')
      : (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999'));
  const shownProjects = projects.filter((p) => !query || p.title.toLowerCase().includes(query) || p.code.toLowerCase().includes(query));
  const countOf = (f: MyWorkFilter | null) => tasks.filter((t) => matchesMyWorkFilter(t, f)).length;
  const projectCount = new Set(tasks.map((t) => t.projectId)).size;
  const subOf = (f: MyWorkFilter | null) => f === null ? `จาก ${projectCount} โครงการ` : f === 'due_soon' ? `ภายใน ${DUE_SOON_DAYS} วันข้างหน้า` : f === 'revise' ? 'ส่งกลับมาให้ปรับปรุง' : f === 'review' ? 'รอการตรวจสอบผล' : 'ผ่านการตรวจครบ';

  return (
    <SidePanel open={Boolean(state)} onClose={onClose} labelledBy="all-drawer-title" className="relative h-full w-full lg:w-[66vw] max-w-[1120px] bg-white shadow-2xl flex flex-col rounded-l-3xl overflow-hidden">
        {/* Header */}
        <div className="px-6 sm:px-8 pt-6 pb-4 shrink-0 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <span className="w-11 h-11 rounded-xl bg-[#E8F1FF] text-[#0066FF] flex items-center justify-center shrink-0">{isTasks ? <ClipboardList size={24} /> : <BarChart3 size={24} />}</span>
              <div className="min-w-0">
                <h2 id="all-drawer-title" className="text-2xl font-bold text-[#272220] leading-tight">{isTasks ? `งานทั้งหมดของฉัน (${tasks.length})` : `โครงการที่ฉันมีส่วนร่วม (${projects.length})`}</h2>
                <p className="text-sm text-[#515151]">{isTasks ? 'รายการงานทั้งหมดที่คุณเกี่ยวข้อง' : 'โครงการที่คุณเป็นผู้รับผิดชอบหรือมีงานอยู่'}</p>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="ปิด" className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer shrink-0"><X size={24} /></button>
          </div>

          {isTasks && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="กรองงาน" className="flex flex-wrap gap-2">
                {BUCKETS.map(({ filter: f, label }) => (
                  <button key={f ?? 'all'} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                    className={`h-10 px-4 rounded-full text-sm font-bold cursor-pointer transition-colors ${filter === f ? 'bg-[#0066FF] text-white shadow-sm' : 'bg-white border border-slate-200 text-[#272220] hover:bg-slate-50'}`}>
                    {f ? label : 'ทั้งหมด'} ({countOf(f)})
                  </button>
                ))}
              </div>
              <div className="flex items-center rounded-xl bg-slate-100 p-1" role="group" aria-label="มุมมอง">
                {([['grid', LayoutGrid, 'มุมมองการ์ด'], ['list', List, 'มุมมองรายการ']] as const).map(([v, Icon, label]) => (
                  <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} aria-label={label}
                    className={`w-10 h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${view === v ? 'bg-[#0066FF] text-white' : 'text-[#515151] hover:text-[#272220]'}`}>
                    <Icon size={18} />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="relative">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#6F6F6F] pointer-events-none" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={isTasks ? 'ค้นหางานหรือโครงการ...' : 'ค้นหาโครงการ...'} aria-label="ค้นหา"
              className="w-full h-12 pl-11 pr-4 bg-white border border-slate-200 rounded-xl text-base placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]" />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 sm:px-8 pb-6">
          {isTasks ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mb-5">
                {BUCKETS.map(({ filter: f, Icon, label, color, tint, subColor }) => (
                  <div key={label} className="rounded-xl px-3.5 py-3 flex items-center gap-3 min-w-0" style={{ backgroundColor: tint }}>
                    <Icon size={28} style={{ color }} className="shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-[#272220]">{label}</span>
                      <span className="block text-xl font-bold text-[#272220] leading-tight">{countOf(f)} <span className="text-sm">งาน</span></span>
                      <span className="block text-[11px] truncate" style={{ color: subColor }}>{subOf(f)}</span>
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between gap-3 mb-3">
                <h3 className="text-lg font-bold text-[#272220]">รายการงาน ({shownTasks.length})</h3>
                <label className="flex items-center gap-2 text-sm text-[#515151]">เรียงตาม :
                  <select value={sort} onChange={(e) => setSort(e.target.value as TaskSort)} className="h-10 pl-3 pr-8 rounded-xl border border-slate-200 bg-white text-sm text-[#272220] focus:outline-none focus:border-[#0066FF] cursor-pointer">
                    {(Object.keys(SORT_LABEL) as TaskSort[]).map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
                  </select>
                </label>
              </div>

              {shownTasks.length === 0 ? (
                <p className="py-12 text-center text-sm text-[#6F6F6F] rounded-2xl border border-dashed border-slate-200">{query ? 'ไม่พบงานที่ค้นหา' : 'ไม่มีงานในหมวดนี้'}</p>
              ) : view === 'grid' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {shownTasks.map((t, i) => {
                    // The card wears its STATUS colour — the same one as its status pill — so each card
                    // is one colour that means something. Variety comes from the content (progress, people).
                    const c = statusTheme(t);
                    const progress = Math.max(0, Math.min(100, Math.round(t.progress ?? 0)));
                    const people = t.assigneeEmployeeIds.map((id) => employeeById.get(id)).filter((e): e is Employee => Boolean(e));
                    return (
                      <motion.div key={t.id} {...rise(i, reduce)} className="relative overflow-hidden rounded-2xl border bg-white p-4 pt-5 flex flex-col shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.06)] transition-[translate,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0px_10px_22px_-10px_rgba(0,0,0,0.22)]"
                        style={{ borderColor: c.border }}>
                        <span aria-hidden className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: c.accent }} />
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 min-w-0 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-[#272220]">
                            <Folder size={14} className="shrink-0 text-[#515151]" /><span className="truncate">{projectTitle(t)}</span>
                          </span>
                          <StatusPill t={t} />
                        </div>
                        <p className="mt-3 text-[15px] font-bold text-[#272220] leading-snug line-clamp-2" title={t.title}>{t.title}</p>

                        <div className="mt-3 flex items-center gap-2.5">
                          <span className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="ความคืบหน้า">
                            <span className="sz-grow block h-full rounded-full" style={{ width: `${progress}%`, backgroundColor: c.accent }} />
                          </span>
                          <span className="text-xs font-bold text-[#272220] tabular-nums w-9 text-right">{progress}%</span>
                        </div>

                        <div className="mt-3 mb-4 flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 min-w-0"><CalendarIcon size={14} className="text-[#6F6F6F] shrink-0" /><DueText t={t} /></span>
                          <span className="flex items-center shrink-0" aria-label={`ผู้รับผิดชอบ ${people.map(displayName).join(', ')}`}>
                            {people.slice(0, 3).map((e, idx) => (
                              <span key={e.id} className={`rounded-full ring-2 ring-white ${idx ? '-ml-1.5' : ''}`} title={displayName(e)}>
                                {e.avatar ? <img src={e.avatar} alt="" className="w-6 h-6 rounded-full object-cover" /> : <EmployeeAvatar name={e.name} sizePx={24} />}
                              </span>
                            ))}
                            {people.length > 3 && <span className="-ml-1.5 h-6 min-w-6 px-1 rounded-full ring-2 ring-white bg-slate-100 text-[10px] font-bold text-[#272220] flex items-center justify-center">+{people.length - 3}</span>}
                          </span>
                        </div>

                        <button type="button" onClick={() => onOpenTask(t)} className="mt-auto w-full h-10 rounded-full border border-slate-200 bg-white text-sm font-medium text-[#6F6F6F] hover:text-[#272220] hover:bg-slate-50 hover:border-slate-300 inline-flex items-center justify-center gap-1 cursor-pointer transition-colors">
                          ดูรายละเอียด <ChevronRight size={16} />
                        </button>
                      </motion.div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  {shownTasks.map((t) => {
                    return (
                      <div key={t.id} className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center gap-3">
                        <FileText size={18} className="shrink-0 text-[#515151]" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-[#272220] truncate">{t.title}</p>
                          <p className="flex items-center gap-1.5 text-xs text-[#515151] min-w-0">
                            <Folder size={12} className="text-slate-500 shrink-0" /><span className="truncate">{projectTitle(t)}</span>
                            
                          </p>
                        </div>
                        <span className="hidden sm:inline-flex items-center gap-1 text-xs shrink-0"><CalendarIcon size={13} className="text-[#6F6F6F]" /><DueText t={t} /></span>
                        <span className="shrink-0"><StatusPill t={t} /></span>
                        <button type="button" onClick={() => onOpenTask(t)} className="shrink-0 h-9 px-3.5 rounded-full border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:bg-slate-50 hover:border-slate-300 inline-flex items-center gap-0.5 cursor-pointer transition-colors">
                          ดูรายละเอียด <ChevronRight size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            shownProjects.length === 0 ? <p className="py-10 text-center text-sm text-[#6F6F6F]">ไม่พบโครงการ</p> : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {shownProjects.map((p) => {
                  const tint = tintOf(p.id);
                  return (
                    <button key={p.id} type="button" onClick={() => onOpenProject(p.id)} className="text-left bg-white rounded-2xl border border-slate-200 p-4 hover:shadow-md transition-shadow cursor-pointer">
                      <span className="flex items-center gap-3 mb-3">
                        <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${tint}14`, color: tint }}><Folder size={20} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-[#272220] truncate">{p.title}</span>
                          <span className="block text-xs text-[#515151] truncate">{p.code} · {roleOf(p)}</span>
                          <CompanyTags ids={p.companyIds} className="mt-1" />
                        </span>
                      </span>
                      <ProgressBar progress={p.progress ?? 0} color={tint} />
                      <RemainingLine remaining={remainingOf(p)} late={lateOf(p)} />
                    </button>
                  );
                })}
              </div>
            )
          )}
        </div>

        <div className="border-t border-slate-100 px-6 sm:px-8 py-3 shrink-0 flex justify-end">
          <button type="button" onClick={onOpenFullList} className={linkBtn}>
            {isTasks ? 'เปิดในหน้าจัดการงานแบบตาราง' : 'ไปหน้าจัดการงานและโครงการ'} <ChevronRight size={15} />
          </button>
        </div>
    </SidePanel>
  );
}

// ── Board: "ดูทั้งหมด" of สิ่งที่ต้องทำต่อ — my work in soft pastel columns by status ─────────────────
// Every task sits in exactly ONE column (sent back wins over due-soon). "กำลังทำ" is a column too —
// most work is simply in progress, and leaving it out would hide it.
/** Small progress ring (project cards). */
function Ring({ pct }: { pct: number }) {
  const C = 2 * Math.PI * 18, p = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <span className="relative w-[46px] h-[46px] shrink-0">
      <svg viewBox="0 0 46 46" className="w-full h-full -rotate-90"><circle cx="23" cy="23" r="18" fill="none" stroke="var(--color-soft-2)" strokeWidth="5" />
        <circle cx="23" cy="23" r="18" fill="none" stroke="#0041B8" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C - (C * p) / 100} className="sz-ring" style={{ '--c': C } as React.CSSProperties} /></svg>
      <span className="absolute inset-0 grid place-items-center text-[11px] font-semibold tabular-nums text-ink">{p}%</span>
    </span>
  );
}

export default function MyHome() {
  const { currentUser } = useAppData();
  return currentUser?.accountType === 'executive' ? <ExecutiveHome /> : <EmployeeHome />;
}

function EmployeeHome() {
  const { currentUser, projects, projectTasks, meetings, notifications, employees, setTaskSelectedProjectId, setTaskSelectedTab, handleMarkNotificationRead, taskNews } = useAppData();
  const navigate = useNavigate();
  const openNotification = useOpenNotification();
  const me = currentUser?.id ?? '';
  const today = todayISO();
  const [viewingMeeting, setViewingMeeting] = useState<Meeting | null>(null);
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [hubTab, setHubTab] = useState<'do' | 'review'>('do');
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const myTasks = useMemo(() => projectTasks.filter((t) => t.assigneeEmployeeIds.includes(me)), [projectTasks, me]);
  const counts = {
    all: myTasks.length,
    allProjects: new Set(myTasks.map((t) => t.projectId)).size,
    dueSoon: myTasks.filter(isDueSoon).length,
    revise: myTasks.filter(needsRevision).length,
    review: myTasks.filter(inReview).length,
    approved: myTasks.filter(isApproved).length,
  };
  const actions = useMemo(() => nextActions(myTasks), [myTasks]);
  // Projects I'm on — owner/member, or with a task of mine — active ones first.
  const myProjects = useMemo(() => {
    const ids = new Set(myTasks.map((t) => t.projectId));
    const rank = (p: ProjectRow) => (p.status === 'completed' ? 1 : 0);
    return projects.filter((p) => p.status !== 'cancelled' && (isResponsibleForProject(p, me) || ids.has(p.id))).sort((a, b) => rank(a) - rank(b));
  }, [projects, myTasks, me]);
  const todaysMeetings = useMemo(
    () => meetings
      .filter((m) => m.date === today && m.status !== 'cancelled' && (m.attendeeIds.includes(me) || m.createdBy === me))
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [meetings, today, me]
  );
  // Review feed from where my tasks stand now: sent back → in review → approved. The time comes from
  // the matching review notification when there is one.
  const reviewFeed = useMemo(() => {
    const noteFor = (t: ProjectTaskItem, title: string) => notifications.find((n) => n.title === title && n.message.includes(`"${t.title}"`));
    return [
      ...myTasks.filter(needsRevision).map((t) => ({ t, kind: 'revise' as const, at: noteFor(t, 'งานของคุณถูกตีกลับ')?.timestamp })),
      ...myTasks.filter(inReview).map((t) => ({ t, kind: 'review' as const, at: undefined as string | undefined })),
      ...myTasks.filter(isApproved).map((t) => ({ t, kind: 'approved' as const, at: noteFor(t, 'งานของคุณผ่านการตรวจแล้ว')?.timestamp }))
        .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')),
    ];
  }, [myTasks, notifications]);

  const backTo = { backTo: { path: '/dashboard', label: 'หน้าของฉัน' } };
  const openTask = (t: ProjectTaskItem) => openTaskPopup(t.id);
  const openProject = (id: string, tab?: string) => { setTaskSelectedTab(tab ?? null); setTaskSelectedProjectId(id); navigate('/tasks', { state: backTo }); };
  const roleOf = (p: ProjectRow) => (p.ownerEmployeeIds.includes(me) ? 'ผู้รับผิดชอบหลัก' : p.memberDuties?.[me] || currentUser?.role || 'สมาชิก');
  const remainingOf = (p: ProjectRow) => projectTasks.filter((t) => t.projectId === p.id && isOpen(t)).length;
  const lateOf = (p: ProjectRow) => projectTasks.filter((t) => t.projectId === p.id && isOverdue(t)).length;

  const toReview = useMemo(
    () => projectTasks.filter((t) => t.status === 'review' && (t.reviewerEmployeeIds ?? []).includes(me) && workflowStep(t).step !== 3),
    [projectTasks, me]
  );
  // ความเคลื่อนไหวล่าสุด = notifications + อัปเดตงานใหม่ที่ยังไม่ได้เปิดดู (ผู้ใช้ 22 ธ.ค.: เรื่อง "มีอะไรใหม่" อยู่ตรงนี้)
  type Feed = { key: string; text: string; at: string; unread: boolean; open: () => void };
  const [recentUpdates, setRecentUpdates] = useState<RecentTaskUpdate[]>([]);
  const newUpdateCount = Object.values(taskNews).reduce((n, x) => n + x.updates, 0);
  useEffect(() => { fetchRecentTaskUpdates().then(setRecentUpdates).catch(() => {}); }, [newUpdateCount]);
  const recent = useMemo<Feed[]>(() => {
    const byId = new Map(employees.map((e) => [e.id, e]));
    const items: Feed[] = notifications.map((n) => ({ key: n.id, text: n.message || n.title, at: n.timestamp, unread: !n.read, open: () => openNotification(n) }));
    // Updates now come as a "มีอัปเดตงานใหม่" notification too (23 ธ.ค.) — only add the ones written before that (no matching notification).
    const notified = notifications.filter((n) => n.title === 'มีอัปเดตงานใหม่');
    const t = (s: string) => new Date(s.replace(' ', 'T')).getTime();
    for (const u of recentUpdates) {
      if (notified.some((n) => (n.taskId === u.taskId || n.message.includes(`"${u.taskTitle}"`)) && Math.abs(t(n.timestamp) - t(u.at)) < 5 * 60_000)) continue;
      const who = u.authorId && byId.get(u.authorId) ? displayName(byId.get(u.authorId)!) : 'มีคน';
      items.push({ key: `upd-${u.id}`, text: `${who} อัปเดตงาน "${u.taskTitle}": ${u.body}`, at: u.at, unread: !u.seen && (taskNews[u.taskId]?.updates ?? 0) > 0, open: () => openTaskPopup(u.taskId) });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifications, taskNews, employees, recentUpdates]);
  const [lineHidden, setLineHidden] = useState(() => { try { return localStorage.getItem(LINE_BANNER_KEY) === '1'; } catch { return false; } });
  const hideLine = () => { setLineHidden(true); try { localStorage.setItem(LINE_BANNER_KEY, '1'); } catch { /* per-device convenience only */ } };
  // Only for someone who hasn't linked LINE yet (and only once LINE is switched on) — null = still checking, show nothing.
  const [lineNeeded, setLineNeeded] = useState<boolean | null>(null);
  useEffect(() => { fetchLineStatus().then((st) => setLineNeeded(st.available && !st.linked)).catch(() => setLineNeeded(false)); }, []);

  const stats = [
    { filter: 'due_soon' as const, label: 'ใกล้ / เลยกำหนด', n: counts.dueSoon, dot: TONE.late.dot },
    { filter: 'revise' as const, label: 'ต้องแก้ไข', n: counts.revise, dot: TONE.revise.dot },
    { filter: 'review' as const, label: 'รอตรวจ', n: counts.review, dot: TONE.review.dot },
    { filter: 'approved' as const, label: 'อนุมัติแล้ว', n: counts.approved, dot: TONE.done.dot },
  ];
  const actionOf = (t: ProjectTaskItem) => (needsRevision(t) ? 'แก้ไขและส่งใหม่' : t.status === 'todo' ? 'เริ่มทำ' : 'ส่งงาน');
  const tab = hubTab === 'review' && toReview.length ? 'review' : 'do';
  const myMeetings = useMemo(() => meetings.filter((m) => m.status !== 'cancelled' && (m.attendeeIds.includes(me) || m.createdBy === me)), [meetings, me]);
  const scrollToTodo = () => document.getElementById('t-todo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="space-y-3.5">
      <HeroBanner
        name={currentUser ? displayName(currentUser) : ''}
        line={<>วันนี้มีงานต้องทำ <b className="tabular-nums">{actions.length}</b> งาน · ประชุม <b className="tabular-nums">{todaysMeetings.length}</b> นัด</>}
        button={{ label: 'ดูสิ่งที่ต้องทำ', onClick: scrollToTodo }}
      />

      {!lineHidden && lineNeeded && (
        <section className={`${CARD} px-4 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3`}>
          <span className="w-11 h-11 rounded-xl bg-[#06C755] text-white text-[11px] font-bold flex items-center justify-center shrink-0">LINE</span>
          <span className="min-w-0 flex-1">
            <b className="block text-[14px] text-ink">รับแจ้งเตือนงานทาง LINE</b>
            <small className="block text-[12.5px] text-ink-3">ประชุมและงานสำคัญ แจ้งเข้า LINE ทันที</small>
          </span>
          <span className="flex gap-2 shrink-0">
            <button type="button" onClick={hideLine} className={BTN}>ไว้ทีหลัง</button>
            <button type="button" onClick={() => navigate('/settings', { state: { tab: 'line' } })} className="inline-flex items-center justify-center h-9 px-3.5 rounded-[10px] bg-[#06C755] hover:bg-[#05B34C] text-white text-[13px] font-semibold cursor-pointer transition-colors">เชื่อมต่อ LINE</button>
          </span>
        </section>
      )}

      {/* Summary cards — display only (ผู้ใช้ 2569-12-09: กดได้แล้วงง) */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {stats.map((s) => (
          <div key={s.label} className={`${CARD} px-4 py-3.5`}>
            <span className="flex items-center gap-2 text-[12.5px] text-ink-2"><i className="w-2 h-2 rounded-full" style={{ backgroundColor: s.dot }} />{s.label}</span>
            <span className="mt-1 flex items-baseline gap-1.5"><b className="text-[28px] font-semibold text-ink tabular-nums">{s.n}</b><small className="text-[12.5px] text-ink-3">งาน</small></span>
          </div>
        ))}
      </section>

      <ChangeRequestQueue />
      <AckInbox />
      <ExecApprovalInbox />
      <MoveRequestInbox />

      {/* Two columns that end together: the shorter side's last card takes the remainder. */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-3.5 items-stretch">
        <div className="min-w-0 flex flex-col gap-3.5">
          {/* สิ่งที่ต้องทำ — one list: ต้องทำ / ต้องตรวจ; the most urgent sits on top as "เริ่มจากงานนี้ก่อน". */}
          <section className={`${CARD} overflow-hidden`} id="t-todo">
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>สิ่งที่ต้องทำ</h2>
              <button type="button" onClick={() => navigate('/tasks?tab=my_tasks')} className={LINK}>งานทั้งหมด <ChevronRight size={15} /></button>
            </div>
            {toReview.length > 0 && (
              <div className="flex gap-1 px-3.5 border-b border-line" role="tablist">
                {([['do', 'ต้องทำ', actions.length], ['review', 'ต้องตรวจ', toReview.length]] as const).map(([k, l, n]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setHubTab(k)}
                    className={`relative px-3 py-2.5 text-[13px] font-medium cursor-pointer ${tab === k ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
                    {l} <span className="ml-1 rounded-full bg-soft-2 px-1.5 text-[11px] tabular-nums">{n}</span>
                    {tab === k && <motion.span layoutId="hub-tab" className="absolute left-2.5 right-2.5 -bottom-px h-0.5 rounded bg-brand" />}
                  </button>
                ))}
              </div>
            )}
            {tab === 'review' ? (
              <ul className={toReview.length ? '' : 'border-t border-line'}>
                {toReview.slice(0, 6).map((t) => {
                  const who = employees.find((e) => e.id === t.assigneeEmployeeIds[0]);
                  return <TaskRow key={t.id} t={t} action="ตรวจงาน" onOpen={() => openTask(t)} sub={<><span className="truncate max-w-56">{projectById.get(t.projectId)?.title ?? ''}</span>{who && <><span aria-hidden>·</span><span>จาก{displayName(who)}</span></>}<span aria-hidden>·</span><span>{dueText(t.dueDateISO)}</span></>} />;
                })}
              </ul>
            ) : actions.length === 0 ? (
              <p className="mx-[18px] mb-4 rounded-xl border border-dashed border-line-2 py-6 text-center text-sm text-ink-3">ไม่มีงานที่ต้องลงมือทำตอนนี้</p>
            ) : (
              <>
                <StartRow t={actions[0]} project={projectById.get(actions[0].projectId)} action={actionOf(actions[0])} onOpen={() => openTask(actions[0])} />
                <ul>{actions.slice(1, 6).map((t) => <TaskRow key={t.id} t={t} project={projectById.get(t.projectId)} action={actionOf(t)} onOpen={() => openTask(t)} />)}</ul>
              </>
            )}
          </section>

          {/* โครงการของฉัน */}
          <section className={`${CARD} flex-1`}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>โครงการของฉัน</h2>
              <button type="button" onClick={() => setDrawer({ kind: 'projects' })} className={LINK}>ทั้งหมด <ChevronRight size={15} /></button>
            </div>
            {myProjects.length === 0 ? (
              <p className="mx-[18px] mb-4 rounded-xl border border-dashed border-line-2 py-6 text-center text-sm text-ink-3">ยังไม่มีโครงการ</p>
            ) : (
              <div className="px-[18px] pb-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {myProjects.slice(0, 4).map((p) => {
                  const late = lateOf(p) > 0;
                  return (
                    <button key={p.id} type="button" onClick={() => openProject(p.id)} className="text-left rounded-xl border border-line px-3.5 py-3 hover:border-line-2 hover:-translate-y-0.5 transition cursor-pointer min-w-0 grid grid-cols-[auto_minmax(0,1fr)] gap-3 items-center">
                      <Ring pct={p.progress ?? 0} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0 text-[13.5px] leading-5"><b className="text-ink truncate">{p.title}</b><CompanyTags ids={p.companyIds} dot className="shrink-0 max-w-[50%] gap-1.5" /></span>
                        {p.endDateISO && <small className="block text-[12px] text-ink-3">สิ้นสุด {shortDate(p.endDateISO)}</small>}
                        <small className={`block text-[12px] ${late ? 'text-[#B42318] font-semibold' : 'text-ink-3'}`}>งานคงเหลือ {remainingOf(p)} งาน</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right column */}
        <aside className="min-w-0 flex flex-col gap-3.5">
          <DelegatedCard />
          <WeekCard tasks={actions} meetings={myMeetings} onOpenTask={openTask} onOpenMeeting={setViewingMeeting} onOpenCalendar={() => navigate('/calendar')} />
          <section className={`${CARD} flex-1`}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>ความเคลื่อนไหวล่าสุด</h2>
              <button type="button" onClick={() => navigate('/notifications')} className={LINK}>ดูทั้งหมด <ChevronRight size={15} /></button>
            </div>
            {recent.length === 0 ? <p className="px-[18px] pb-4 text-sm text-ink-3">ยังไม่มีความเคลื่อนไหว</p> : (
              <ul className="px-2 pb-2">
                {recent.map((n) => (
                  <li key={n.key}>
                    <button type="button" onClick={n.open}
                      className="group w-full text-left rounded-[10px] px-2.5 py-2.5 hover:bg-soft cursor-pointer flex items-start gap-2.5">
                      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.unread ? 'bg-[#E5484D]' : 'bg-line-2'}`} aria-label={n.unread ? 'ยังไม่ได้เปิดดู' : undefined} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] text-ink line-clamp-2" title={n.text}>{n.text}</span>
                        <small className="block text-[11.5px] text-ink-3">{formatRelativeTimeTh(n.at)}</small>
                      </span>
                      <ChevronRight size={15} className="mt-1 text-ink-3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>


      <AllDrawer
        state={drawer}
        onClose={() => setDrawer(null)}
        tasks={myTasks}
        projects={myProjects}
        projectById={projectById}
        roleOf={roleOf}
        remainingOf={remainingOf}
        lateOf={lateOf}
        onOpenTask={(t) => { setDrawer(null); openTask(t); }}
        onOpenProject={(id) => { setDrawer(null); openProject(id); }}
        onOpenFullList={() => {
          const f = drawer?.kind === 'tasks' ? drawer.filter : null;
          setDrawer(null);
          navigate(drawer?.kind === 'tasks' ? `/tasks?tab=my_tasks${f ? `&filter=${f}` : ''}` : '/tasks');
        }}
      />

      <MeetingDetailModal
        meeting={viewingMeeting}
        employees={employees}
        onClose={() => setViewingMeeting(null)}
        onEdit={(m) => { setViewingMeeting(null); if (m.projectId) openProject(m.projectId, 'meetings'); else navigate('/calendar'); }}
        projectTitle={viewingMeeting?.projectId ? projectById.get(viewingMeeting.projectId)?.title : undefined}
        onGoToProject={viewingMeeting?.projectId ? () => { const id = viewingMeeting.projectId!; setViewingMeeting(null); openProject(id, 'meetings'); } : undefined}
      />
    </div>
  );
}
