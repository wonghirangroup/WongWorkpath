import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight, Folder, Play, Users } from 'lucide-react';
import { Employee } from '../types';
import { useAppData } from '../context/AppDataContext';
import { ProjectRow, ProjectTaskItem } from './projectBoard/types';
import { displayName } from '../lib/people';
import EmployeeAvatar from './EmployeeAvatar';
import Tooltip from './Tooltip';
import { CompanyTags } from './ui/CompanyTags';
import MiniCalendarPopover from './MiniCalendarPopover';

// "ภาพรวมทั้งบริษัท" — one month of every team's work on a day-by-day timeline, grouped
// บริษัท → แผนก (ทีม) → โครงการ → งาน → ผู้รับผิดชอบ. A team row (collapsed) packs its projects'
// bars into lanes; expanding it lists each project, and expanding a project lists its tasks.
//
// Visibility: the server already lets every account read every project/task (by design — see
// CLAUDE.md), so this page shows the whole company to everyone. Narrowing it per role (team lead
// sees only their team, HR sees people not project detail…) needs server-side filtering and a
// "หัวหน้าทีม" field first — listed in docs/handoff/google-drive-backend.md §7.

export type CompanyStatus = 'not_started' | 'in_progress' | 'review' | 'due_soon' | 'overdue' | 'done';
export const COMPANY_STATUS_META: Record<CompanyStatus, { label: string; color: string; text: string }> = {
  not_started: { label: 'ยังไม่เริ่ม', color: '#94A3B8', text: '#5B6B82' },
  in_progress: { label: 'กำลังดำเนินการ', color: '#3B82F6', text: '#1D4ED8' },
  done: { label: 'เสร็จสิ้น', color: '#22C55E', text: '#15803D' },
  review: { label: 'อยู่ระหว่างตรวจสอบ', color: '#A855F7', text: '#7E22CE' },
  due_soon: { label: 'ใกล้ถึงกำหนด', color: '#F59E0B', text: '#B45309' },
  overdue: { label: 'เกินกำหนด', color: '#EF4444', text: '#B91C1C' },
};
const LEGEND_ORDER: CompanyStatus[] = ['in_progress', 'done', 'review', 'due_soon', 'overdue', 'not_started'];
export const COMPANY_STATUS_OPTIONS: { value: CompanyStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'ทั้งหมด' },
  ...LEGEND_ORDER.map((k) => ({ value: k, label: COMPANY_STATUS_META[k].label })),
];
export const NO_TEAM = 'ไม่ระบุทีม';
const DUE_SOON_DAYS = 3;
const WEEKDAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

const pad = (n: number) => String(n).padStart(2, '0');
const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MONTHS_TH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const fmtDay = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS_TH_SHORT[m - 1]} ${y + 543}`; };
const fmtRange = (a?: string | null, b?: string | null) => {
  const s = a || b; const e = b || a;
  if (!s || !e) return '';
  return s === e ? fmtDay(s) : `${fmtDay(s)} – ${fmtDay(e)}`;
};
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime()) / 86400000);

function classify(isDone: boolean, isReview: boolean, notStarted: boolean, endISO: string | null, todayISO: string): CompanyStatus {
  if (isDone) return 'done';
  if (isReview) return 'review';
  if (endISO) {
    const left = daysBetween(todayISO, endISO);
    if (left < 0) return 'overdue';
    if (left <= DUE_SOON_DAYS) return 'due_soon';
  }
  return notStarted ? 'not_started' : 'in_progress';
}
export const projectStatus = (p: ProjectRow, todayISO: string) =>
  classify(p.status === 'completed', p.status === 'pending_review', p.status === 'draft' || p.status === 'idea', p.endDateISO ?? null, todayISO);
export const taskStatus = (t: ProjectTaskItem, todayISO: string) =>
  classify(t.status === 'done', t.status === 'review', t.status === 'todo', t.dueDateISO ?? null, todayISO);

interface Span { start: number; end: number }
// What the hover card shows for a bar — same look as the calendar's chip preview.
interface BarInfo { kind: 'project' | 'task'; dates: string; projectTitle?: string; people: Employee[] }
interface TaskLine { task: ProjectTaskItem; span: Span | null; status: CompanyStatus; people: Employee[] }
interface ProjectLine { project: ProjectRow; span: Span | null; status: CompanyStatus; people: Employee[]; tasks: TaskLine[] }
interface TeamBlock { name: string; members: Employee[]; projects: ProjectLine[] }

interface CompanyTimelineProps {
  anchor: Date; // any day in the month shown
  onMonthStep: (dir: -1 | 1) => void;
  onPickDate: (d: Date) => void; // from the small calendar under the month name
  search: string;
  team: string; // 'all' or a section name
  projectId: string; // 'all' or a project id
  status: CompanyStatus | 'all';
  person: string; // 'all' | 'me' | employee id
  onOpenTask: (task: ProjectTaskItem) => void;
  onOpenProject: (projectId: string) => void;
}

function AvatarStack({ people, max = 3 }: { people: Employee[]; max?: number }) {
  if (people.length === 0) return <span className="text-xs text-[#6F6F6F]">—</span>;
  const names = people.map(displayName).join(', ');
  return (
    <Tooltip content={names}>
      <span className="flex items-center">
        {people.slice(0, max).map((p, i) => (
          <span key={p.id} className={`rounded-full ring-2 ring-white ${i > 0 ? '-ml-2' : ''}`}>
            {p.avatar ? <img src={p.avatar} alt="" className="w-7 h-7 rounded-full object-cover" /> : <EmployeeAvatar name={p.name} sizePx={28} />}
          </span>
        ))}
        {people.length > max && (
          <span className="-ml-2 w-7 h-7 rounded-full ring-2 ring-white bg-slate-100 text-[11px] font-bold text-[#515151] flex items-center justify-center">+{people.length - max}</span>
        )}
      </span>
    </Tooltip>
  );
}

export default function CompanyTimeline({ anchor, onMonthStep, onPickDate, search, team, projectId, status, person, onOpenTask, onOpenProject }: CompanyTimelineProps) {
  const { projects, projectTasks, employees, orgSections, currentUser } = useAppData();
  const currentUserId = currentUser?.id ?? '';
  const todayISO = toISO(new Date());
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const days = useMemo(() => {
    const count = new Date(year, month + 1, 0).getDate();
    return Array.from({ length: count }, (_, i) => new Date(year, month, i + 1));
  }, [year, month]);
  const N = days.length;
  const monthStart = toISO(days[0]);
  const monthEnd = toISO(days[N - 1]);
  const todayIdx = days.findIndex((d) => toISO(d) === todayISO);

  const [openTeams, setOpenTeams] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerBtn = useRef<HTMLButtonElement>(null);
  const [openProjects, setOpenProjects] = useState<Set<string>>(new Set());
  const [tip, setTip] = useState<{ top: number; left: number; label: string; status: CompanyStatus; info: BarInfo } | null>(null);
  const tipTimer = useRef<number | null>(null);
  const showTip = (el: HTMLElement, label: string, st: CompanyStatus, info: BarInfo) => {
    if (tipTimer.current) window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      const width = 272;
      const height = 120;
      const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
      const top = r.bottom + 6 + height > window.innerHeight ? r.top - 6 - height : r.bottom + 6;
      setTip({ top, left, label, status: st, info });
    }, 250);
  };
  const hideTip = () => { if (tipTimer.current) window.clearTimeout(tipTimer.current); setTip(null); };
  useEffect(() => () => { if (tipTimer.current) window.clearTimeout(tipTimer.current); }, []);
  const toggle = (set: Set<string>, id: string) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };

  const teams = useMemo<TeamBlock[]>(() => {
    const byId = new Map(employees.map((e) => [e.id, e]));
    const people = (ids: (string | undefined)[]) => Array.from(new Set(ids.filter(Boolean) as string[])).map((id) => byId.get(id)).filter((e): e is Employee => !!e);
    const spanOf = (startISO?: string | null, endISO?: string | null): Span | null => {
      const s = startISO || endISO;
      const e = endISO || startISO;
      if (!s || !e) return null;
      const [a, b] = s <= e ? [s, e] : [e, s];
      if (b < monthStart || a > monthEnd) return null;
      const start = a < monthStart ? 0 : daysBetween(monthStart, a);
      const end = b > monthEnd ? N - 1 : daysBetween(monthStart, b);
      return { start, end };
    };
    const personId = person === 'me' ? currentUserId : person;
    const q = search.trim().toLowerCase();
    const has = (text?: string) => !!text && text.toLowerCase().includes(q);
    const peopleMatch = (list: Employee[]) => list.some((e) => has(e.name) || has(e.nickname));
    const teamOf = (p: ProjectRow) => p.department?.trim() || byId.get(p.ownerEmployeeIds[0] ?? '')?.department || NO_TEAM;

    const tasksByProject = new Map<string, ProjectTaskItem[]>();
    projectTasks.forEach((t) => { const list = tasksByProject.get(t.projectId) ?? []; list.push(t); tasksByProject.set(t.projectId, list); });

    const blocks = new Map<string, ProjectLine[]>();
    projects.forEach((p) => {
      if (p.status === 'cancelled') return;
      if (projectId !== 'all' && p.id !== projectId) return;
      const teamName = teamOf(p);
      if (team !== 'all' && teamName !== team) return;
      const projectPeople = people([...p.ownerEmployeeIds, ...(p.memberEmployeeIds ?? [])]);
      const pStatus = projectStatus(p, todayISO);
      const projectHit = !q || has(teamName) || has(p.title) || has(p.code) || peopleMatch(projectPeople);
      const tasks: TaskLine[] = (tasksByProject.get(p.id) ?? [])
        .map((t) => ({ task: t, span: spanOf(t.startDateISO, t.dueDateISO), status: taskStatus(t, todayISO), people: people(t.assigneeEmployeeIds) }))
        .filter((l) => l.span)
        .filter((l) => !personId || personId === 'all' || l.task.assigneeEmployeeIds.includes(personId))
        .filter((l) => status === 'all' || l.status === status)
        .filter((l) => projectHit || has(l.task.title) || peopleMatch(l.people))
        .sort((a, b) => a.span!.start - b.span!.start);
      const span = spanOf(p.startDateISO, p.endDateISO);
      const personOk = !personId || personId === 'all' || projectPeople.some((e) => e.id === personId) || tasks.length > 0;
      const statusOk = status === 'all' || pStatus === status || tasks.length > 0;
      const visible = personOk && statusOk && (projectHit || tasks.length > 0) && (span || tasks.length > 0);
      if (!visible) return;
      const list = blocks.get(teamName) ?? [];
      list.push({ project: p, span, status: pStatus, people: projectPeople, tasks });
      blocks.set(teamName, list);
    });

    const filtering = !!q || projectId !== 'all' || status !== 'all' || (person !== 'all' && person !== '');
    // Teams in org-chart order, then any department not in the chart, then "ไม่ระบุทีม" last.
    const names = [...orgSections, ...Array.from(blocks.keys()).filter((n) => n !== NO_TEAM && !orgSections.includes(n)), NO_TEAM];
    return names
      .filter((n) => team === 'all' || n === team)
      .filter((n) => blocks.has(n) || (!filtering && n !== NO_TEAM))
      .map((n) => ({
        name: n,
        members: employees.filter((e) => e.department === n),
        projects: (blocks.get(n) ?? []).sort((a, b) => (a.span?.start ?? 99) - (b.span?.start ?? 99)),
      }));
  }, [projects, projectTasks, employees, orgSections, team, projectId, status, person, search, currentUserId, todayISO, monthStart, monthEnd, N]);

  // Collapsed team row: its projects' bars packed greedily into lanes so none overlap.
  // Bars shorter than this can't fit their name, so it's written beside the bar instead.
  const SHORT_DAYS = 6;
  const visualEnd = (sp: Span) => (sp.end - sp.start + 1 < SHORT_DAYS ? Math.min(N - 1, sp.end + 7) : sp.end);
  const lanesOf = (lines: ProjectLine[]) => {
    const ends: number[] = [];
    return lines.filter((l) => l.span).map((l) => {
      const end = visualEnd(l.span!);
      let lane = ends.findIndex((e) => e < l.span!.start);
      if (lane === -1) { lane = ends.length; ends.push(end); } else ends[lane] = end;
      return { line: l, lane };
    });
  };

  const GRID = 'grid grid-cols-[212px_104px_minmax(0,1fr)]';
  const stickyA = 'sticky left-0 z-10 bg-inherit';
  const stickyB = 'sticky left-[212px] z-10 bg-inherit';
  const bar = (key: string, span: Span, st: CompanyStatus, label: string, onClick: () => void, top: number, info: BarInfo) => {
    const meta = COMPANY_STATUS_META[st];
    const len = span.end - span.start + 1;
    const hover = {
      onMouseEnter: (e: React.MouseEvent<HTMLButtonElement>) => showTip(e.currentTarget, label, st, info),
      onMouseLeave: hideTip,
    };
    if (len < SHORT_DAYS) {
      const flip = span.end > N - 8;
      return (
        <Fragment key={key}>
          <button
            type="button"
            onClick={() => { hideTip(); onClick(); }}
            {...hover}
            onFocus={(e) => showTip(e.currentTarget, label, st, info)}
            onBlur={hideTip}
            aria-label={`${info.kind === 'project' ? 'โครงการ' : 'งาน'}: ${label} · ${meta.label}`}
            className="absolute h-7 rounded-lg flex items-center justify-center cursor-pointer hover:brightness-95 transition-[filter]"
            style={{
              top,
              left: `calc(${(span.start / N) * 100}% + 2px)`,
              width: `calc(${(len / N) * 100}% - 4px)`,
              backgroundColor: `${meta.color}29`,
              color: meta.text,
            }}
          >
            <Play size={10} className="fill-current" aria-hidden />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={() => { hideTip(); onClick(); }}
            {...hover}
            className="absolute h-7 max-w-[45%] flex items-center text-[13px] font-medium whitespace-nowrap cursor-pointer hover:underline"
            style={{
              top,
              color: meta.text,
              ...(flip
                ? { right: `calc(${((N - span.start) / N) * 100}% + 6px)` }
                : { left: `calc(${((span.end + 1) / N) * 100}% + 6px)` }),
            }}
          >
            <span className="truncate">{label}</span>
          </button>
        </Fragment>
      );
    }
    return (
      <button
        key={key}
        type="button"
        onClick={() => { hideTip(); onClick(); }}
        onMouseEnter={(e) => showTip(e.currentTarget, label, st, info)}
        onMouseLeave={hideTip}
        onFocus={(e) => showTip(e.currentTarget, label, st, info)}
        onBlur={hideTip}
        aria-label={`${info.kind === 'project' ? 'โครงการ' : 'งาน'}: ${label} · ${meta.label}`}
        className="absolute h-7 rounded-lg px-2.5 flex items-center gap-2 text-[13px] font-medium text-left cursor-pointer hover:brightness-95 transition-[filter] overflow-hidden"
        style={{
          top,
          left: `calc(${(span.start / N) * 100}% + 2px)`,
          width: `calc(${((span.end - span.start + 1) / N) * 100}% - 4px)`,
          backgroundColor: `${meta.color}29`,
          color: meta.text,
        }}
      >
        <Play size={10} className="shrink-0 fill-current" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
    );
  };
  const gridLines = { backgroundImage: 'linear-gradient(to right, #F1F2F4 1px, transparent 1px)', backgroundSize: `calc(100% / ${N}) 100%` };

  return (
    <div className="flex flex-col">
      {tip && createPortal(
        <div
          role="tooltip"
          style={{ top: tip.top, left: tip.left }}
          className="fixed z-60 w-68 bg-white border border-slate-200 rounded-2xl shadow-xl p-3.5 pointer-events-none"
        >
          <div className="flex items-start gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full mt-1.5 shrink-0" style={{ backgroundColor: COMPANY_STATUS_META[tip.status].color }} />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#272220] wrap-break-word">{tip.label}</p>
              <p className="text-xs text-[#515151] mt-0.5">
                {tip.info.kind === 'project' ? 'โครงการ' : 'งาน'} · <span style={{ color: COMPANY_STATUS_META[tip.status].text }} className="font-semibold">{COMPANY_STATUS_META[tip.status].label}</span>
              </p>
              {tip.info.dates && <p className="text-xs text-[#6F6F6F]">{tip.info.dates}</p>}
              {tip.info.projectTitle && <p className="text-xs text-[#6F6F6F] truncate">โครงการ: {tip.info.projectTitle}</p>}
              {tip.info.people.length > 0 && (
                <p className="text-xs text-[#6F6F6F] truncate">ผู้รับผิดชอบ: {tip.info.people.map(displayName).join(', ')}</p>
              )}
              <p className="text-[11px] text-[#0041B8] font-semibold mt-1">กดเพื่อดูรายละเอียด</p>
            </div>
          </div>
        </div>,
        document.body
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200" onScroll={() => { hideTip(); setPickerOpen(false); }}>
        <div className="relative" style={{ minWidth: 316 + N * 24 }}>
          {todayIdx >= 0 && (
            <span
              aria-hidden
              className="absolute bottom-0 w-0.5 -translate-x-1/2 bg-[#0066FF] z-[5] pointer-events-none"
              style={{ top: 74, left: `calc(316px + (100% - 316px) * ${(todayIdx + 0.5) / N})` }}
            />
          )}
          {/* Header */}
          <div className={`${GRID} bg-white border-b border-slate-200`}>
            <div className={`${stickyA} flex items-center px-6 text-sm font-bold text-[#272220] border-r border-slate-100`}>ทีม / โครงการ</div>
            <div className={`${stickyB} flex items-center px-3 text-sm font-bold text-[#272220] border-r border-slate-200`}>ผู้รับผิดชอบ</div>
            <div>
              <div className="flex items-center justify-center gap-3 py-2">
                <button type="button" onClick={() => onMonthStep(-1)} aria-label="เดือนก่อนหน้า" className="w-7 h-7 rounded-lg flex items-center justify-center text-[#272220] hover:bg-slate-100 cursor-pointer"><ChevronLeft size={17} /></button>
                <div className="relative">
                  <button
                    ref={pickerBtn}
                    type="button"
                    onClick={() => setPickerOpen((v) => !v)}
                    aria-haspopup="dialog"
                    aria-expanded={pickerOpen}
                    title="เลือกเดือน/วันที่"
                    className={`h-8 px-2 rounded-lg text-base font-bold tabular-nums cursor-pointer hover:bg-slate-100 ${pickerOpen ? 'text-[#0041B8] bg-[#E8F1FF]' : 'text-[#272220]'}`}
                  >
                    {MONTHS_TH[month]} {year + 543}
                  </button>
                  {pickerOpen && <MiniCalendarPopover value={anchor} onPick={onPickDate} onClose={() => setPickerOpen(false)} triggerEl={pickerBtn.current} />}
                </div>
                <button type="button" onClick={() => onMonthStep(1)} aria-label="เดือนถัดไป" className="w-7 h-7 rounded-lg flex items-center justify-center text-[#272220] hover:bg-slate-100 cursor-pointer"><ChevronRight size={17} /></button>
              </div>
              <div className="grid pb-2" style={{ gridTemplateColumns: `repeat(${N}, minmax(0, 1fr))` }}>
                {days.map((d, i) => (
                  <div key={i} className="flex flex-col items-center leading-tight">
                    <span className={`text-[13px] font-semibold tabular-nums ${i === todayIdx ? 'w-7 h-7 rounded-full bg-[#0066FF] text-white flex items-center justify-center' : 'h-7 flex items-center text-[#272220]'}`}>{d.getDate()}</span>
                    <span className={`text-[11px] ${i === todayIdx ? 'relative z-[6] px-0.5 rounded bg-white text-[#0041B8] font-semibold' : 'text-[#6F6F6F]'}`}>{WEEKDAY_SHORT[d.getDay()]}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {teams.length === 0 && (
            <p className="py-14 text-center text-sm text-[#6F6F6F]">ไม่พบงานหรือโครงการในเดือนนี้ที่ตรงกับการค้นหา/ตัวกรอง</p>
          )}

          {teams.map((t) => {
            const open = openTeams.has(t.name);
            const lanes = open ? [] : lanesOf(t.projects);
            const laneCount = Math.max(1, ...lanes.map((l) => l.lane + 1));
            return (
              <Fragment key={t.name}>
                <div className={`${GRID} bg-white border-b border-slate-100`}>
                  <button
                    type="button"
                    onClick={() => setOpenTeams((s) => toggle(s, t.name))}
                    aria-expanded={open}
                    className={`${stickyA} flex items-center gap-2.5 px-4 py-3 text-left cursor-pointer hover:bg-[#FAFAFA] border-r border-slate-100`}
                  >
                    <ChevronDown size={16} className={`shrink-0 text-[#515151] transition-transform ${open ? '' : '-rotate-90'}`} />
                    {t.name === NO_TEAM ? <Users size={17} className="shrink-0 text-[#6F6F6F]" /> : <Folder size={17} className="shrink-0 text-[#F59E0B]" fill="#FDE68A" />}
                    <span className="min-w-0 truncate text-sm font-semibold text-[#272220]" title={t.name}>{t.name}</span>
                    <span className="shrink-0 min-w-6 h-5 px-1.5 rounded-full bg-slate-100 text-[11px] font-bold text-[#515151] flex items-center justify-center">{t.projects.length}</span>
                  </button>
                  <div className={`${stickyB} flex items-center px-3 border-r border-slate-200`}>
                    <AvatarStack people={t.members} />
                  </div>
                  <div className="relative" style={{ ...gridLines, height: open ? 48 : 12 + laneCount * 36 }}>
                    {open
                      ? t.projects.length === 0 && <span className="absolute inset-0 flex items-center px-3 text-xs text-[#6F6F6F]">ยังไม่มีโครงการในเดือนนี้</span>
                      : lanes.map(({ line, lane }) => bar(line.project.id, line.span!, line.status, line.project.title, () => onOpenProject(line.project.id), 10 + lane * 36, { kind: 'project', dates: fmtRange(line.project.startDateISO, line.project.endDateISO), people: line.people }))}
                  </div>
                </div>

                {open && t.projects.map((pl) => {
                  const pOpen = openProjects.has(pl.project.id);
                  return (
                    <Fragment key={pl.project.id}>
                      <div className={`${GRID} bg-[#FCFCFD] border-b border-slate-100`}>
                        <button
                          type="button"
                          onClick={() => setOpenProjects((s) => toggle(s, pl.project.id))}
                          aria-expanded={pOpen}
                          className={`${stickyA} flex items-center gap-2 pl-8 pr-3 py-2 text-left cursor-pointer hover:bg-[#F5F6F8]`}
                        >
                          <ChevronDown size={14} className={`shrink-0 text-[#515151] transition-transform ${pOpen ? '' : '-rotate-90'} ${pl.tasks.length ? '' : 'invisible'}`} />
                          <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: COMPANY_STATUS_META[pl.status].color }} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-[#272220]" title={pl.project.title}>{pl.project.title}</span>
                            <span className="block truncate text-[11px] text-[#6F6F6F]">{pl.project.code} · {pl.tasks.length} งาน</span>
                            <CompanyTags ids={pl.project.companyIds} className="mt-0.5" />
                          </span>
                        </button>
                        <div className={`${stickyB} flex items-center px-3 border-r border-slate-200`}>
                          <AvatarStack people={pl.people} />
                        </div>
                        <div className="relative h-12" style={gridLines}>
                          {pl.span
                            ? bar(pl.project.id, pl.span, pl.status, pl.project.title, () => onOpenProject(pl.project.id), 10, { kind: 'project', dates: fmtRange(pl.project.startDateISO, pl.project.endDateISO), people: pl.people })
                            : <span className="absolute inset-0 flex items-center px-3 text-xs text-[#6F6F6F]">ยังไม่กำหนดวันที่โครงการ</span>}
                        </div>
                      </div>

                      {pOpen && pl.tasks.map((tl) => (
                        <div key={tl.task.id} className={`${GRID} bg-white border-b border-slate-100`}>
                          <button
                            type="button"
                            onClick={() => onOpenTask(tl.task)}
                            className={`${stickyA} flex items-center gap-2 pl-16 pr-3 py-2 text-left cursor-pointer hover:bg-[#FAFAFA]`}
                          >
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: COMPANY_STATUS_META[tl.status].color }} />
                            <span className="min-w-0 truncate text-[13px] text-[#272220]" title={tl.task.title}>{tl.task.title}</span>
                          </button>
                          <div className={`${stickyB} flex items-center px-3 border-r border-slate-200`}>
                            <AvatarStack people={tl.people} />
                          </div>
                          <div className="relative h-12" style={gridLines}>
                            {bar(tl.task.id, tl.span!, tl.status, tl.task.title, () => onOpenTask(tl.task), 10, { kind: 'task', dates: fmtRange(tl.task.startDateISO, tl.task.dueDateISO), projectTitle: pl.project.title, people: tl.people })}
                          </div>
                        </div>
                      ))}
                    </Fragment>
                  );
                })}
              </Fragment>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-7 gap-y-1.5 pt-4 px-1 text-[13px] text-[#272220]">
        <span className="font-bold">สถานะงาน:</span>
        {LEGEND_ORDER.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: COMPANY_STATUS_META[k].color }} />
            {COMPANY_STATUS_META[k].label}
          </span>
        ))}
      </div>
    </div>
  );
}
