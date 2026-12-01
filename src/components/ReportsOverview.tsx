import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowDown, ArrowUp, BarChart3, CalendarDays, CheckCircle2, CheckSquare, ChevronRight, Clock, Download,
  FileText, Folder, Lightbulb, ListChecks, RefreshCw, Target, X,
} from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { ProjectRow } from './projectBoard/types';
import { STATUS_LABEL, STATUS_PILL } from './projectBoard/statusMeta';
import { displayName } from './projectBoard/CreateProjectModal';
import { daysUntil, todayISO } from '../lib/myWork';
import { buildReport } from '../lib/reportModel';
import { issueStamp, printReportSheet } from './reports/ReportSheet';
import {
  PERIOD_LABEL, PROJECT_GROUPS, ProjectGroup, ReportPeriod, TASK_BUCKETS, 
  insightsFor, isApproved, isOpen, isOverdue, monthlyBuckets, periodWindow,
  projectGroup, projectInWindow, taskInWindow, thDate, 
} from '../lib/reports';

// "ภาพรวม / รายงาน" — the organisation-wide view: what the company is working on, how far along it
// is, and where the problems are. All numbers follow ONE set of filters (period · team · project) and
// come from lib/reports.ts, which also builds the PDF, so the screen and the printout always match.
// The KPI cards are display-only (filtering lives in the filter bar); "ดูรายละเอียด" opens the
// project's existing detail page.

const card = 'bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.08)]';
const selectCls = 'h-9 pl-3 pr-8 rounded-lg border border-slate-200 bg-white text-sm font-normal text-[#272220] focus:outline-none focus:border-[#0066FF] cursor-pointer max-w-[200px]';

function Head({ icon: Icon, title, subtitle, action }: { icon: typeof Target; title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 mb-3">
      <div className="flex items-start gap-2 min-w-0">
        <Icon size={20} className="shrink-0 text-[#0066FF] mt-0.5" />
        <div className="min-w-0">
          <h2 className="text-base font-bold text-[#272220] leading-snug">{title}</h2>
          {subtitle && <p className="text-xs text-[#515151]">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

function Delta({ now, before, unit = '' }: { now: number; before: number; unit?: string }) {
  const d = now - before;
  if (d === 0) return <span className="text-xs text-[#515151]">เท่ากับช่วงก่อนหน้า</span>;
  const up = d > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
      {up ? <ArrowUp size={13} /> : <ArrowDown size={13} />}{up ? '+' : ''}{d}{unit} จากช่วงก่อนหน้า
    </span>
  );
}

// ── Donut: projects by status group ─────────────────────────────────────────────────────────────
function ProjectDonut({ counts, total, selected, onSelect }: { counts: Record<ProjectGroup, number>; total: number; selected: ProjectGroup | null; onSelect: (g: ProjectGroup | null) => void }) {
  const R = 70; const C = 2 * Math.PI * R; const GAP = total > 1 ? 3 : 0;
  let acc = 0;
  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <svg viewBox="0 0 180 180" className="w-[170px] h-[170px] shrink-0" role="img" aria-label={`โครงการทั้งหมด ${total} โครงการ`}>
        <circle cx="90" cy="90" r={R} fill="none" stroke="#F1F5F9" strokeWidth="26" />
        {total > 0 && PROJECT_GROUPS.map((g) => {
          const n = counts[g.id]; if (!n) return null;
          const len = (n / total) * C;
          const seg = (
            <circle key={g.id} cx="90" cy="90" r={R} fill="none" stroke={g.color} strokeWidth="26"
              strokeDasharray={`${Math.max(len - GAP, 0.5)} ${C}`} strokeDashoffset={-acc} transform="rotate(-90 90 90)"
              opacity={selected && selected !== g.id ? 0.3 : 1} className="sz-dash cursor-pointer transition-opacity" onClick={() => onSelect(selected === g.id ? null : g.id)}>
              <title>{`${g.label}: ${n} โครงการ`}</title>
            </circle>
          );
          acc += len;
          return seg;
        })}
        <text x="90" y="88" textAnchor="middle" className="fill-[#272220]" style={{ fontSize: 32, fontWeight: 700 }}>{total}</text>
        <text x="90" y="110" textAnchor="middle" className="fill-[#515151]" style={{ fontSize: 13 }}>โครงการ</text>
      </svg>
      <ul className="space-y-1 w-full">
        {PROJECT_GROUPS.map((g) => {
          const n = counts[g.id];
          const active = selected === g.id;
          return (
            <li key={g.id}>
              <button type="button" onClick={() => onSelect(active ? null : g.id)} aria-pressed={active}
                className={`w-full flex items-start gap-2.5 rounded-lg px-2 py-1 text-left cursor-pointer transition-colors ${active ? 'bg-[#E8F1FF]' : 'hover:bg-slate-50'}`}>
                <span className="mt-1 w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                <span>
                  <span className="block text-sm font-bold text-[#272220]">{g.label}</span>
                  <span className="block text-xs text-[#515151]">{n} โครงการ ({total ? Math.round((n / total) * 100) : 0}%)</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── Stacked bars: tasks per due month by state ──────────────────────────────────────────────────
function MonthlyChart({ months }: { months: ReturnType<typeof monthlyBuckets> }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(4, ...months.map((m) => m.total));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const H = 150; const W = 100 / months.length;
  return (
    <div className="flex gap-4">
      <div className="relative flex-1 min-w-0">
        <div className="relative ml-8" style={{ height: H }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="absolute left-0 right-0 border-t border-slate-100" style={{ bottom: (i / 4) * H }}>
              <span className="absolute -left-8 -translate-y-1/2 w-6 text-right text-[11px] text-[#6F6F6F] tabular-nums">{i * step}</span>
            </div>
          ))}
          <div className="absolute inset-0 flex items-end">
            {months.map((m, i) => (
              <div key={m.key} className="h-full flex items-end justify-center relative" style={{ width: `${W}%` }}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                tabIndex={0} aria-label={`${m.fullLabel}: ${m.total} งาน, ${TASK_BUCKETS.map((b) => `${b.label} ${m.counts[b.id]}`).join(', ')}`}>
                <div className={`w-[46%] max-w-9 flex flex-col-reverse gap-[2px] ${hover === i ? 'opacity-100' : hover !== null ? 'opacity-60' : ''}`} style={{ height: (m.total / top) * H }}>
                  {TASK_BUCKETS.filter((b) => m.counts[b.id] > 0).map((b, bi, shown) => (
                    <div key={b.id} style={{ flexGrow: m.counts[b.id], backgroundColor: b.color }} className={bi === shown.length - 1 ? 'rounded-t' : ''} />
                  ))}
                </div>
                {hover === i && (
                  <div className="absolute bottom-full mb-1 z-10 w-44 rounded-lg bg-[#272220] text-white text-xs p-2.5 shadow-lg pointer-events-none" style={{ left: i > months.length / 2 ? 'auto' : '50%', right: i > months.length / 2 ? '50%' : 'auto' }}>
                    <p className="font-bold mb-1">{m.fullLabel} · {m.total} งาน</p>
                    {TASK_BUCKETS.map((b) => (
                      <p key={b.id} className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: b.color }} /><span className="flex-1">{b.label}</span><span className="tabular-nums">{m.counts[b.id]}</span></p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="ml-8 flex mt-1.5">
          {months.map((m) => <span key={m.key} className="text-center text-xs text-[#515151]" style={{ width: `${W}%` }}>{m.label}</span>)}
        </div>
      </div>
      <ul className="shrink-0 space-y-1.5 pt-2">
        {[...TASK_BUCKETS].reverse().map((b) => (
          <li key={b.id} className="flex items-center gap-1.5 text-xs text-[#272220]"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: b.color }} />{b.label}</li>
        ))}
      </ul>
    </div>
  );
}

export default function ReportsOverview() {
  const { projects, projectTasks, employees, currentUser, setTaskSelectedProjectId } = useAppData();
  const navigate = useNavigate();
  const today = todayISO();
  const [period, setPeriod] = useState<ReportPeriod>('30d');
  const [team, setTeam] = useState('');
  const [projectId, setProjectId] = useState('');
  const [group, setGroup] = useState<ProjectGroup | null>(null);

  const teams = useMemo(() => [...new Set(projects.map((p) => p.department).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'th')), [projects]);
  const teamProjects = useMemo(() => projects.filter((p) => p.status !== 'cancelled' && (!team || p.department === team)), [projects, team]);
  const scopeProjects = useMemo(() => (projectId ? teamProjects.filter((p) => p.id === projectId) : teamProjects), [teamProjects, projectId]);
  const scopeIds = useMemo(() => new Set(scopeProjects.map((p) => p.id)), [scopeProjects]);
  const scopeTasks = useMemo(() => projectTasks.filter((t) => scopeIds.has(t.projectId)), [projectTasks, scopeIds]);

  const { current, previous } = periodWindow(period, today);
  const proj = scopeProjects.filter((p) => projectInWindow(p, current, today));
  const projPrev = scopeProjects.filter((p) => projectInWindow(p, previous, today));
  const tasks = scopeTasks.filter((t) => taskInWindow(t, current, today));
  const tasksPrev = scopeTasks.filter((t) => taskInWindow(t, previous, today));
  const done = tasks.filter(isApproved).length;
  const late = tasks.filter(isOverdue).length;
  const working = tasks.length - done - late;
  const pct = (n: number) => (tasks.length ? Math.round((n / tasks.length) * 100) : 0);

  const groupCounts = Object.fromEntries(PROJECT_GROUPS.map((g) => [g.id, proj.filter((p) => projectGroup(p) === g.id).length])) as Record<ProjectGroup, number>;
  const months = useMemo(() => monthlyBuckets(scopeTasks, today), [scopeTasks, today]);
  const insights = insightsFor(proj, tasks);

  const tasksOf = (p: ProjectRow) => projectTasks.filter((t) => t.projectId === p.id);
  const tableProjects = proj
    .filter((p) => (group ? projectGroup(p) === group : projectGroup(p) === 'in_progress'))
    .sort((a, b) => (a.endDateISO ?? '9999').localeCompare(b.endDateISO ?? '9999'));


  const backTo = { backTo: { path: '/reports', label: 'ภาพรวม / รายงาน' } };
  const openProject = (id: string) => { setTaskSelectedProjectId(id); navigate('/tasks', { state: backTo }); };
  const nameOf = (id: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : '-'; };

  // ── PDF sections (formal report: summary → charts → detail → risks → recommendations → sign-off) ──

  const preparedBy = currentUser ? `${displayName(currentUser)}${currentUser.role ? ` (${currentUser.role})` : ''}` : undefined;
  // Full report (PDF): the formal "รายงานภาพรวมองค์กร" document (components/reports), numbers from
  // lib/reportModel.ts — verdict → actions → late work → status → trend → projects → data quality → sign-off.
  const exportAll = () => printReportSheet({
    model: buildReport({ projects: scopeProjects, tasks: scopeTasks, period, today, nameOf }),
    meta: { ...issueStamp(), preparedBy, team: team || 'ทั้งหมด', project: projectId ? projects.find((p) => p.id === projectId)?.title ?? '-' : 'ทั้งหมด' },
    employees,
  });

  const kpis = [
    { label: 'โครงการทั้งหมด', n: proj.length, unit: 'โครงการ', Icon: Folder, color: '#EA580C', tint: '#EEF5FF', foot: <Delta now={proj.length} before={projPrev.length} /> },
    { label: 'งานทั้งหมด', n: tasks.length, unit: 'งาน', Icon: CheckSquare, color: '#2563EB', tint: '#F1F6FF', foot: <Delta now={tasks.length} before={tasksPrev.length} /> },
    { label: 'งานที่เสร็จแล้ว', n: done, unit: 'งาน', Icon: RefreshCw, color: '#16A34A', tint: '#F0FBF3', foot: <span className="text-xs font-semibold text-[#15803D]">คิดเป็น {pct(done)}% ของงานทั้งหมด</span> },
    { label: 'งานที่ล่าช้า', n: late, unit: 'งาน', Icon: AlertTriangle, color: '#DC2626', tint: '#FFF3F3', foot: <span className="text-xs font-semibold text-[#B91C1C]">เลยกำหนดและยังไม่เสร็จ</span> },
  ];

  return (
    <div className="space-y-3.5">
      {/* Filters — one set for the whole page and the PDF. Phone: every filter is a dropdown of the
          same size, two per row (ช่วงข้อมูล · ทีม / โครงการ · PDF); the wide bar below is desktop only. */}
      <section className={`${card} sm:hidden p-3 grid grid-cols-2 gap-2`} aria-label="ตัวกรองรายงาน">
        {([
          ['ช่วงข้อมูล', period, (v: string) => setPeriod(v as ReportPeriod), (Object.keys(PERIOD_LABEL) as ReportPeriod[]).map((p) => [p, PERIOD_LABEL[p]] as [string, string])],
          ['ทีม / แผนก', team, (v: string) => { setTeam(v); setProjectId(''); }, [['', 'ทุกทีม'] as [string, string], ...teams.map((t) => [t, t] as [string, string])]],
          ['โครงการ', projectId, (v: string) => setProjectId(v), [['', 'ทุกโครงการ'] as [string, string], ...teamProjects.map((p) => [p.id, p.title] as [string, string])]],
        ] as const).map(([label, value, onChange, opts]) => (
          <label key={label} className="min-w-0">
            <span className="block text-[11px] font-semibold text-[#515151] mb-0.5">{label}</span>
            <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full h-10 pl-2.5 pr-1 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#272220] focus:outline-none focus:border-[#0066FF]">
              {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        ))}
        <div className="flex flex-col justify-end">
          <button type="button" onClick={exportAll} className="w-full h-10 rounded-xl border border-[#0066FF] text-xs font-bold text-[#0041B8] inline-flex items-center justify-center gap-1.5 cursor-pointer">
            <Download size={15} /> ส่งออก PDF
          </button>
        </div>
      </section>
      <section className={`${card} hidden sm:flex px-4 py-3 flex-wrap items-center gap-x-4 gap-y-2.5`}>
        <div className="flex items-center gap-2 flex-wrap" role="radiogroup" aria-label="ช่วงข้อมูล">
          <span className="text-sm font-bold text-[#272220]">ช่วงข้อมูล</span>
          {(Object.keys(PERIOD_LABEL) as ReportPeriod[]).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)}
              className={`h-9 px-4 rounded-full text-sm font-semibold cursor-pointer transition-colors ${period === p ? 'bg-[#0066FF] text-white' : 'border border-slate-200 text-[#272220] hover:bg-slate-50'}`}>
              {PERIOD_LABEL[p]}
            </button>
          ))}
        </div>
        <span className="hidden lg:block w-px h-7 bg-slate-200" />
        <label className="flex items-center gap-2 text-sm font-bold text-[#272220]">ทีม / แผนก
          <select value={team} onChange={(e) => { setTeam(e.target.value); setProjectId(''); }} className={selectCls}>
            <option value="">ทั้งหมด</option>
            {teams.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm font-bold text-[#272220]">โครงการ
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={selectCls}>
            <option value="">ทั้งหมด</option>
            {teamProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <button type="button" onClick={exportAll} className="ml-auto h-9 px-4 rounded-lg border border-[#0066FF] text-sm font-bold text-[#0041B8] hover:bg-[#F1F6FF] inline-flex items-center gap-2 cursor-pointer">
          <Download size={16} /> ส่งออกรายงาน (PDF)
        </button>
      </section>

      {/* KPI cards — display only */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3.5">
        {kpis.map(({ label, n, unit, Icon, color, tint, foot }) => (
          <div key={label} className="rounded-2xl border border-slate-100 px-3.5 sm:px-4 py-3 sm:py-3.5 flex items-center gap-3.5 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.06)]" style={{ backgroundColor: tint }}>
            {/* Phone: no icon circle — two cards per row leave no room for it. */}
            <span className="hidden sm:flex w-12 h-12 rounded-full bg-white/80 items-center justify-center shrink-0"><Icon size={26} style={{ color }} /></span>
            <div className="min-w-0">
              <p className="text-[13px] sm:text-sm font-bold text-[#272220]">{label}</p>
              <p className="text-xl sm:text-2xl font-semibold text-[#272220] leading-tight"><span className="tabular-nums">{n}</span> <span className="text-xs font-normal text-[#6F6F6F]">{unit}</span></p>
              {foot}
            </div>
          </div>
        ))}
      </section>

      {/* Two rows that line up edge to edge: charts + summary on top, project table + reports below. */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)_340px] gap-3.5">
          <section className={`${card} p-4`}>
            <Head icon={BarChart3} title="ความคืบหน้าโครงการ (ภาพรวม)" subtitle="สัดส่วนสถานะของโครงการ · กดเพื่อกรองตารางด้านล่าง" />
            <ProjectDonut counts={groupCounts} total={proj.length} selected={group} onSelect={setGroup} />
          </section>
          <section className={`${card} p-4`}>
            <Head icon={BarChart3} title="ปริมาณงานตามสถานะ (รายเดือน)" subtitle="จำนวนงานตามเดือนที่ครบกำหนด ย้อนหลัง 6 เดือน" />
            <MonthlyChart months={months} />
          </section>
        <section className={`${card} p-4`}>
          <Head icon={Target} title="สรุปภาพรวม" subtitle={`ประเด็นสำคัญจากช่วง ${PERIOD_LABEL[period]}`} />
          <ul className="space-y-1.5">
            {[
              { label: 'งานที่เสร็จแล้ว', v: pct(done), Icon: CheckCircle2, color: '#16A34A', bg: '#F0FBF3' },
              { label: 'งานที่อยู่ระหว่างดำเนินการ', v: pct(working), Icon: Clock, color: '#D97706', bg: '#FFF8EC' },
              { label: 'งานที่ล่าช้า', v: pct(late), Icon: AlertTriangle, color: '#DC2626', bg: '#FFF3F3' },
            ].map(({ label, v, Icon, color, bg }) => (
              <li key={label} className="flex items-center gap-2.5 rounded-lg px-3 py-2" style={{ backgroundColor: bg }}>
                <Icon size={18} style={{ color }} /><span className="flex-1 text-sm font-semibold text-[#272220]">{label}</span><span className="text-sm font-bold text-[#272220] tabular-nums">{v}%</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 border-t border-slate-100 pt-2 space-y-1">
            {insights.length === 0 ? (
              <p className="flex items-center gap-2 px-1 py-1 text-xs text-[#515151]"><Lightbulb size={16} className="text-[#D97706]" /> ไม่มีประเด็นที่ต้องติดตามในช่วงนี้</p>
            ) : insights.slice(0, 3).map((i) => {
              const body = <><Lightbulb size={16} className={`shrink-0 mt-0.5 ${i.tone === 'risk' ? 'text-[#DC2626]' : 'text-[#D97706]'}`} /><span className="flex-1">{i.text}</span>{i.projectId && <ChevronRight size={15} className="shrink-0 text-[#6F6F6F]" />}</>;
              return i.projectId
                ? <button key={i.text} type="button" onClick={() => openProject(i.projectId!)} className="w-full flex items-start gap-2 px-1 py-1 rounded-lg text-left text-xs text-[#272220] hover:bg-slate-50 cursor-pointer">{body}</button>
                : <p key={i.text} className="flex items-start gap-2 px-1 py-1 text-xs text-[#272220]">{body}</p>;
            })}
          </div>
        </section>

        <section className={`${card} p-4 min-w-0 lg:col-span-2`}>
          <Head icon={ListChecks}
            title={group ? `โครงการ: ${PROJECT_GROUPS.find((g) => g.id === group)!.label}` : 'โครงการที่กำลังดำเนินการ'}
            subtitle="เรียงตามกำหนดส่งที่ใกล้ที่สุด"
            action={
              <span className="flex items-center gap-3">
                {group && <button type="button" onClick={() => setGroup(null)} className="inline-flex items-center gap-1 h-7 pl-3 pr-2 rounded-full bg-[#E8F1FF] border border-[#A9C8FF] text-xs font-bold text-[#0041B8] cursor-pointer">ล้างตัวกรอง <X size={12} /></button>}
                <button type="button" onClick={() => navigate('/tasks')} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-[#6F6F6F] hover:text-[#272220] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap">ดูโครงการทั้งหมด <ChevronRight size={15} /></button>
              </span>
            } />
          {tableProjects.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-sm text-[#6F6F6F]">ไม่มีโครงการในขอบเขตนี้</p>
          ) : (
            <>
            {/* Phone: name, progress and "ดูรายละเอียด" only — the full table needs a wide screen. */}
            <ul className="md:hidden divide-y divide-slate-100">
              {tableProjects.slice(0, 6).map((p) => {
                const prog = p.progress ?? 0;
                const overdue = p.endDateISO && daysUntil(p.endDateISO) < 0 && p.status !== 'completed';
                return (
                  <li key={p.id} className="py-3 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[#272220] truncate">{p.title}</p>
                      <p className={`mt-0.5 flex items-center gap-2 text-xs ${overdue ? 'text-[#B91C1C] font-semibold' : 'text-[#515151]'}`}>
                        <span className="w-14 h-1.5 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full rounded-full bg-[#3B82F6]" style={{ width: `${prog}%` }} /></span>
                        {prog}% · {thDate(p.endDateISO)}
                      </p>
                    </div>
                    <button type="button" onClick={() => openProject(p.id)} className="shrink-0 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] cursor-pointer">ดูรายละเอียด</button>
                  </li>
                );
              })}
            </ul>
            <div className="hidden md:block overflow-x-auto overflow-y-hidden">
              {/* Fixed column shares: every header sits centred over its column (project name reads
                  from the left), so values line up under their headings and nothing drifts. */}
              <table className="w-full table-fixed text-sm min-w-[640px]">
                <colgroup>
                  <col className="w-[23%]" /><col className="w-[16%]" /><col className="w-[15%]" />
                  <col className="w-[9%]" /><col className="w-[8%]" /><col className="w-[14%]" /><col className="w-[15%]" />
                </colgroup>
                <thead>
                  <tr className="text-xs text-[#515151] whitespace-nowrap [&>th]:px-2 [&>th]:font-semibold [&>th]:text-center">
                    <th className="py-2 !text-left">โครงการ</th><th>ความคืบหน้า</th><th>สถานะ</th>
                    <th>งานทั้งหมด</th><th>คงเหลือ</th><th>กำหนดส่ง</th><th><span className="sr-only">การกระทำ</span></th>
                  </tr>
                </thead>
                <tbody>
                  {tableProjects.slice(0, 6).map((p) => {
                    const ts = tasksOf(p);
                    const pill = STATUS_PILL[p.status];
                    const prog = p.progress ?? 0;
                    const overdue = p.endDateISO && daysUntil(p.endDateISO) < 0 && p.status !== 'completed';
                    return (
                      <tr key={p.id} className="border-t border-slate-100 [&>td]:px-2 [&>td]:py-2.5 [&>td]:text-center">
                        <td className="!text-left"><span className="flex items-center gap-2 font-bold text-[#272220] min-w-0"><Folder size={17} className="text-[#6F6F6F] shrink-0" /><span className="truncate" title={p.title}>{p.title}</span></span></td>
                        <td>
                          <span className="inline-flex items-center justify-center gap-2">
                            <span className="w-14 2xl:w-20 h-2 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full rounded-full bg-[#3B82F6]" style={{ width: `${prog}%` }} /></span>
                            <span className="text-xs font-bold text-[#272220] tabular-nums w-9 text-left">{prog}%</span>
                          </span>
                        </td>
                        <td><span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold whitespace-nowrap" style={pill ? { backgroundColor: pill.bg, color: pill.text } : undefined}>{STATUS_LABEL[p.status] ?? p.status}</span></td>
                        <td className="tabular-nums">{ts.length}</td>
                        <td className="tabular-nums">{ts.filter(isOpen).length}</td>
                        <td><span className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-[13px] ${overdue ? 'text-[#B91C1C] font-bold' : 'text-[#272220]'}`}><CalendarDays size={14} className="text-[#6F6F6F]" />{thDate(p.endDateISO)}</span></td>
                        <td>
                          <button type="button" onClick={() => openProject(p.id)} className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 cursor-pointer whitespace-nowrap">ดูรายละเอียด</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {tableProjects.length > 6 && <p className="mt-2 text-xs text-[#515151]">แสดง 6 จาก {tableProjects.length} โครงการ · ดูทั้งหมดได้ในรายงาน PDF หรือหน้าจัดการงานและโครงการ</p>}
            </div>
            </>
          )}
        </section>

        <section className={`${card} p-4 flex flex-col`}>
          {/* One report only (redesign 2569-11-24): the four older single-topic PDFs were dropped —
              everything they covered is a section of the full report. */}
          <Head icon={FileText} title="รายงาน PDF" subtitle="ใช้ตัวกรองเดียวกับด้านบน" />
          <ul className="mb-3 space-y-1.5 text-[13px] text-ink-2 list-disc pl-5">
            <li>บทสรุปผู้บริหาร และสิ่งที่ต้องดำเนินการ</li>
            <li>งานล่าช้าพร้อมผู้รับผิดชอบ</li>
            <li>สถานะงาน/โครงการ และผลการตรวจ</li>
            <li>แนวโน้ม 6 เดือน และความคืบหน้าโครงการ</li>
            <li>ช่องลงนาม ผู้จัดทำ · ผู้ตรวจสอบ · ผู้อนุมัติ</li>
          </ul>
          <button type="button" onClick={exportAll} className="mt-auto w-full h-10 rounded-xl border border-[#0066FF] text-sm font-bold text-[#0041B8] hover:bg-[#F1F6FF] inline-flex items-center justify-center gap-1.5 cursor-pointer">
            <Download size={16} /> รายงานฉบับเต็ม (ทุกหัวข้อ)
          </button>
        </section>
      </div>
    </div>
  );
}
