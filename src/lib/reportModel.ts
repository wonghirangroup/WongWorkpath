import type { ProjectRow, ProjectTaskItem } from '../components/projectBoard/types';
import { daysUntil } from './myWork';
import { periodWindow, taskInWindow, type ReportPeriod, type Window } from './reports';

// The numbers behind "รายงานภาพรวมองค์กร" (/reports and its PDF). Pure functions of (projects, tasks,
// today) — no React, no fetch — so they can be unit-tested (reportModel.test.ts) and the screen and
// the printout always show the same figures.
//
// ONE definition of "ล่าช้า" for the whole report: a task that is not done and whose due date has
// passed (as of `today`) — whatever else it is (กำลังทำ, ต้องแก้ไข, รอตรวจ).

// ── Rules (change here, nowhere else) ──────────────────────────────────────────────────────────
export interface ReportRules {
  red: { lateShareOver: number; completionDropOver: number };
  yellow: { lateShareOver: number; completionDropOver: number; anyOverdueProject: boolean; anyRevision: boolean };
  urgentLateDays: number;
  projectDueSoonDays: number;
  workloadConcentration: number;
  teamCoverageForTeamSection: number;
  maxRevisionActions: number;
}
export const REPORT_RULES: ReportRules = {
  /** สถานะรวม = แดง (ต้องติดตามเร่งด่วน) when any of these is true. */
  red: { lateShareOver: 0.25, completionDropOver: 20 },
  /** สถานะรวม = เหลือง (ต้องจับตา) when any of these is true (and it isn't red). */
  yellow: { lateShareOver: 0.1, completionDropOver: 10, anyOverdueProject: true, anyRevision: true },
  /** A late task older than this is "ด่วน"; a newer one is "สัปดาห์นี้". */
  urgentLateDays: 14,
  /** A project ending within this many days gets the yellow "เหลือ X วัน" tag. */
  projectDueSoonDays: 30,
  /** One person holding more than this share of the late tasks → "ทบทวนการกระจายงาน". */
  workloadConcentration: 0.5,
  /** Show "ผลงานรายทีม" (instead of "ความครบถ้วนของข้อมูล") when more than this share of projects has a team. */
  teamCoverageForTeamSection: 0.5,
  /** At most this many revision tasks are listed one by one in "สิ่งที่ต้องดำเนินการ"; more are grouped. */
  maxRevisionActions: 3,
};

// ── Small helpers ───────────────────────────────────────────────────────────────────────────────
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const pad = (n: number) => String(n).padStart(2, '0');
export const thDay = (s: string) => { const d = new Date(`${s}T00:00:00`); return `${d.getDate()} ${TH_MONTH[d.getMonth()]}`; };
export const thDate = (s: string | null | undefined) => {
  if (!s) return '-';
  const d = new Date(`${s}T00:00:00`);
  return `${d.getDate()} ${TH_MONTH[d.getMonth()]} ${d.getFullYear() + 543}`;
};
/** "25 ต.ค. – 23 พ.ย. 2569" (year once when both ends share it). */
export const thRange = (from: string, to: string) => {
  const a = new Date(`${from}T00:00:00`); const b = new Date(`${to}T00:00:00`);
  return a.getFullYear() === b.getFullYear() ? `${thDay(from)} – ${thDate(to)}` : `${thDate(from)} – ${thDate(to)}`;
};
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

export const isDone = (t: ProjectTaskItem) => t.status === 'done';
export const isLate = (t: ProjectTaskItem, today: string) => !isDone(t) && !!t.dueDateISO && daysUntil(t.dueDateISO, today) < 0;
export const lateDays = (t: ProjectTaskItem, today: string) => (t.dueDateISO ? -daysUntil(t.dueDateISO, today) : 0);
export const isRevision = (t: ProjectTaskItem) => t.status === 'in_progress' && !!t.reviewNote;
export const isInReview = (t: ProjectTaskItem) => t.status === 'review';

/** A project belongs to a period when its start → end overlaps it. A running project with no end date
 *  is still going, so it reaches up to today. Cancelled projects never count. */
export function projectInPeriod(p: ProjectRow, w: Window, today: string): boolean {
  if (p.status === 'cancelled') return false;
  const start = p.startDateISO || p.endDateISO;
  if (!start) return w.from <= today && today <= w.to;
  const end = p.endDateISO || (p.status === 'completed' ? start : (start > today ? start : today));
  return start <= w.to && end >= w.from;
}

// ── Groups ──────────────────────────────────────────────────────────────────────────────────────
// Colours are report CSS tokens (see components/reports/report.css), not hex, so dark mode works.
export type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'neu';

export type ProjectGroup = 'completed' | 'in_progress' | 'waiting' | 'on_hold';
export const PROJECT_GROUPS: { id: ProjectGroup; label: string; tone: Tone }[] = [
  { id: 'completed', label: 'เสร็จสิ้น', tone: 'ok' },
  { id: 'in_progress', label: 'กำลังดำเนินการ', tone: 'info' },
  { id: 'waiting', label: 'รอเริ่ม (ร่าง)', tone: 'neu' },
  { id: 'on_hold', label: 'พัก / ชะลอ', tone: 'warn' },
];
export function projectGroup(p: ProjectRow): ProjectGroup {
  if (p.status === 'completed') return 'completed';
  if (p.status === 'on_hold') return 'on_hold';
  if (p.status === 'draft' || p.status === 'pending_review' || p.status === 'idea') return 'waiting';
  return 'in_progress'; // in_progress + any custom status
}

// Each task lands in exactly one bucket (for the stacked bar). "late" here = late and not already
// shown as รอตรวจ / ต้องแก้ไข — the full late count is ReportModel.late.total.
export type TaskBucket = 'done' | 'review' | 'revise' | 'late' | 'working';
export const TASK_BUCKETS: { id: TaskBucket; label: string; tone: Tone }[] = [
  { id: 'done', label: 'เสร็จแล้ว', tone: 'ok' },
  { id: 'review', label: 'รอตรวจ', tone: 'info' },
  { id: 'revise', label: 'ต้องแก้ไข', tone: 'warn' },
  { id: 'late', label: 'ล่าช้า', tone: 'bad' },
  { id: 'working', label: 'กำลังทำ / ยังไม่เริ่ม', tone: 'neu' },
];
export function taskBucket(t: ProjectTaskItem, today: string): TaskBucket {
  if (isDone(t)) return 'done';
  if (isInReview(t)) return 'review';
  if (isRevision(t)) return 'revise';
  if (isLate(t, today)) return 'late';
  return 'working';
}

// ── Model types ─────────────────────────────────────────────────────────────────────────────────
export type Verdict = 'ok' | 'watch' | 'urgent';
export const VERDICT_LABEL: Record<Verdict, string> = { ok: 'ปกติ', watch: 'ต้องจับตา', urgent: 'ต้องติดตามเร่งด่วน' };

export type ActionLevel = 'urgent' | 'week' | 'month';
export const ACTION_LEVEL_LABEL: Record<ActionLevel, string> = { urgent: 'ด่วน', week: 'สัปดาห์นี้', month: 'ภายในเดือน' };
export interface ReportAction { level: ActionLevel; text: string; why: string; owner: string; projectId?: string }

export interface LateRow { task: ProjectTaskItem; projectTitle: string; owners: string; days: number; revise: boolean }
export interface OwnerLoad { id: string; name: string; count: number }

export interface ProjectLine {
  project: ProjectRow;
  progress: number;
  /** Tasks inside the report period (the same set as the KPIs). */
  done: number;
  total: number;
  /** Days to the end date (negative = past it); null = no end date. */
  daysLeft: number | null;
  timeTone: Tone;
  timeText: string;
}

export interface MonthRow { key: string; label: string; fullLabel: string; total: number; done: number; late: number; other: number; partialTo?: string }

export interface TeamRow { team: string; projects: number; total: number; done: number; review: number; revise: number; late: number; rate: number }

export interface ReportModel {
  period: Window;
  previous: Window;
  periodDays: number;
  today: string;
  projects: ProjectRow[];
  tasks: ProjectTaskItem[];
  verdict: Verdict;
  reasons: string[];
  kpi: {
    rate: number; ratePrev: number;
    late: number; latePrev: number;
    total: number; totalPrev: number;
    projects: number; projectsPrev: number;
    active: number; waiting: number;
  };
  actions: ReportAction[];
  late: { rows: LateRow[]; total: number; maxDays: number; byOwner: OwnerLoad[]; concentrated: OwnerLoad | null; reviseLate: number; reviewLate: number };
  taskStatus: { id: TaskBucket; label: string; tone: Tone; count: number }[];
  projectStatus: { id: ProjectGroup; label: string; tone: Tone; count: number }[];
  review: { approved: number; inReview: number; revise: number; latestNote: { task: string; note: string } | null };
  months: MonthRow[];
  projectGroups: { withEnd: ProjectLine[]; noEnd: ProjectLine[]; waiting: ProjectLine[] };
  dataQuality: { total: number; noTeam: number; activeNoEnd: number; activeNoTasks: ProjectRow[] };
  showTeams: boolean;
  teams: TeamRow[];
}

export interface BuildInput {
  projects: ProjectRow[];
  tasks: ProjectTaskItem[];
  period: ReportPeriod;
  today: string;
  /** Display name for an employee id. */
  nameOf: (id: string) => string;
  rules?: ReportRules;
}

// ── Pieces (exported so they can be tested one at a time) ──────────────────────────────────────

/** Overall status from the rules + the 2–3 data-driven reasons shown under it. */
export function computeVerdict(
  k: ReportModel['kpi'],
  ctx: { overdueProjects: { project: ProjectRow; days: number; revise: number }[]; revisions: number; concentrated: OwnerLoad | null; lateOwnedByTop: number },
  rules: ReportRules = REPORT_RULES,
): { verdict: Verdict; reasons: string[] } {
  const lateShare = k.total ? k.late / k.total : 0;
  const drop = k.ratePrev - k.rate; // positive = got worse
  let verdict: Verdict = 'ok';
  if (lateShare > rules.red.lateShareOver || drop > rules.red.completionDropOver) verdict = 'urgent';
  else if (
    lateShare > rules.yellow.lateShareOver || drop > rules.yellow.completionDropOver
    || (rules.yellow.anyOverdueProject && ctx.overdueProjects.length > 0)
    || (rules.yellow.anyRevision && ctx.revisions > 0)
  ) verdict = 'watch';

  const reasons: string[] = [];
  if (k.total === 0) reasons.push('ไม่มีงานในช่วงนี้');
  else if (k.rate === 0) reasons.push(`ยังไม่มีงานเสร็จในช่วงนี้${k.ratePrev > 0 ? ` อัตราเสร็จลดจาก ${k.ratePrev}% เหลือ 0%` : ''}`);
  else if (k.totalPrev === 0) reasons.push(`อัตรางานเสร็จ ${k.rate}% (ช่วงก่อนไม่มีงานให้เทียบ)`);
  else if (k.rate !== k.ratePrev) reasons.push(`อัตรางานเสร็จ${k.rate > k.ratePrev ? 'เพิ่มขึ้น' : 'ลดลง'}จาก ${k.ratePrev}% เป็น ${k.rate}%`);
  else reasons.push(`อัตรางานเสร็จ ${k.rate}% เท่ากับช่วงก่อน`);

  if (k.late > 0) {
    reasons.push(`งานล่าช้า ${k.late} จาก ${k.total} งาน${ctx.concentrated ? ` และ ${ctx.lateOwnedByTop} งานในนั้นเป็นของ ${ctx.concentrated.name}${ctx.lateOwnedByTop === k.late ? 'ทั้งหมด' : ' คนเดียว'}` : ''}`);
  } else if (k.total > 0) reasons.push('ไม่มีงานล่าช้า');

  const op = ctx.overdueProjects;
  if (op.length === 1) reasons.push(`โครงการ ${op[0].project.title} เลยกำหนดสิ้นสุดมา ${op[0].days} วัน${op[0].revise ? ' และมีงานถูกส่งกลับแก้ไข' : ''}`);
  else if (op.length > 1) reasons.push(`มีโครงการเลยกำหนดสิ้นสุด ${op.length} โครงการ (${op.slice(0, 2).map((x) => x.project.title).join(', ')}${op.length > 2 ? ' ฯลฯ' : ''})`);
  else if (ctx.revisions > 0) reasons.push(`มีงานถูกส่งกลับแก้ไข ${ctx.revisions} งาน`);

  return { verdict, reasons: reasons.slice(0, 3) };
}

/** Late tasks, worst first, and how they spread across people. */
export function lateBreakdown(tasks: ProjectTaskItem[], projects: ProjectRow[], today: string, nameOf: (id: string) => string, rules: ReportRules = REPORT_RULES) {
  const titleOf = (id: string) => projects.find((p) => p.id === id)?.title ?? '-';
  const late = tasks.filter((t) => isLate(t, today));
  const rows: LateRow[] = late
    .map((t) => ({ task: t, projectTitle: titleOf(t.projectId), owners: t.assigneeEmployeeIds.map(nameOf).join(', ') || 'ไม่ระบุ', days: lateDays(t, today), revise: isRevision(t) }))
    .sort((a, b) => b.days - a.days || a.task.title.localeCompare(b.task.title, 'th'));
  const counts = new Map<string, number>();
  late.forEach((t) => (t.assigneeEmployeeIds.length ? t.assigneeEmployeeIds : ['']).forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1)));
  const byOwner: OwnerLoad[] = [...counts].map(([id, count]) => ({ id, name: id ? nameOf(id) : 'ไม่ระบุผู้รับผิดชอบ', count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'th'));
  const top = byOwner[0];
  const concentrated = top && top.id && late.length > 1 && top.count / late.length > rules.workloadConcentration ? top : null;
  return {
    rows,
    total: late.length,
    maxDays: rows.reduce((m, r) => Math.max(m, r.days), 0),
    byOwner,
    concentrated,
    reviseLate: late.filter(isRevision).length,
    reviewLate: late.filter(isInReview).length,
  };
}

/** "สิ่งที่ต้องดำเนินการ" — generated from the rules, most urgent first. */
export function buildActions(
  projects: ProjectRow[], tasks: ProjectTaskItem[], allTasks: ProjectTaskItem[], today: string, nameOf: (id: string) => string, rules: ReportRules = REPORT_RULES,
): ReportAction[] {
  const out: ReportAction[] = [];
  const byId = new Map(projects.map((p) => [p.id, p]));
  const ownersOf = (ids: string[]) => {
    const names = [...new Set(ids.flatMap((pid) => byId.get(pid)?.ownerEmployeeIds ?? []))].map(nameOf);
    return names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ' ฯลฯ' : '') : 'หัวหน้าโครงการ';
  };
  const projectNames = (ids: string[]) => {
    const t = [...new Set(ids)].map((id) => byId.get(id)?.title ?? '-');
    return t.length <= 2 ? t.join(' และ ') : `${t.slice(0, 2).join(', ')} และอีก ${t.length - 2} โครงการ`;
  };
  const range = (ds: number[]) => (Math.min(...ds) === Math.max(...ds) ? `${ds[0]}` : `${Math.min(...ds)}–${Math.max(...ds)}`);

  // 1) Late tasks — grouped by the first person responsible. Older than urgentLateDays → ด่วน.
  //    Tasks waiting for review / sent back are handled by their own actions below.
  const late = tasks.filter((t) => isLate(t, today) && !isRevision(t) && !isInReview(t));
  for (const level of ['urgent', 'week'] as const) {
    const part = late.filter((t) => (lateDays(t, today) > rules.urgentLateDays) === (level === 'urgent'));
    const groups = new Map<string, ProjectTaskItem[]>();
    part.forEach((t) => { const k = t.assigneeEmployeeIds[0] ?? ''; groups.set(k, [...(groups.get(k) ?? []), t]); });
    [...groups].sort((a, b) => b[1].length - a[1].length).forEach(([who, ts]) => {
      const pids = ts.map((t) => t.projectId);
      out.push({
        level,
        text: `ติดตามงานล่าช้า ${ts.length} งาน${who ? `ของ${nameOf(who)}` : 'ที่ยังไม่มีผู้รับผิดชอบ'} ในโครงการ ${projectNames(pids)}`,
        why: `เลยกำหนด ${range(ts.map((t) => lateDays(t, today)))} วัน`,
        owner: ownersOf(pids),
        projectId: new Set(pids).size === 1 ? pids[0] : undefined,
      });
    });
  }

  // 2) Projects past their end date (still running) → ด่วน.
  projects
    .filter((p) => projectGroup(p) !== 'completed' && projectGroup(p) !== 'waiting' && p.endDateISO && daysUntil(p.endDateISO, today) < 0)
    .sort((a, b) => (a.endDateISO ?? '').localeCompare(b.endDateISO ?? ''))
    .forEach((p) => {
      const own = allTasks.filter((t) => t.projectId === p.id);
      const rev = own.filter(isRevision).length;
      out.push({
        level: 'urgent',
        text: `ทบทวนแผนและกำหนดสิ้นสุดของ ${p.title}`,
        why: `เลยกำหนด ${-daysUntil(p.endDateISO!, today)} วัน · งานเสร็จ ${own.filter(isDone).length} จาก ${own.length} งาน${rev ? ` · ถูกส่งกลับแก้ไข ${rev} งาน` : ''}`,
        owner: ownersOf([p.id]),
        projectId: p.id,
      });
    });

  // 3) Sent back for revision → สัปดาห์นี้.
  const revise = tasks.filter(isRevision);
  if (revise.length > rules.maxRevisionActions) {
    out.push({
      level: 'week',
      text: `ส่งงานที่ถูกส่งกลับแก้ไข ${revise.length} งาน กลับเข้าตรวจรอบใหม่`,
      why: `ในโครงการ ${projectNames(revise.map((t) => t.projectId))}`,
      owner: [...new Set(revise.flatMap((t) => t.assigneeEmployeeIds))].slice(0, 2).map(nameOf).join(', ') || 'ผู้รับผิดชอบงาน',
    });
  } else {
    revise.forEach((t) => out.push({
      level: 'week',
      text: `ส่งงาน "${t.title}" ที่แก้ไขแล้วกลับเข้าตรวจรอบใหม่`,
      why: `ผู้ตรวจระบุ: "${t.reviewNote}"${isLate(t, today) ? ` · เลยกำหนด ${lateDays(t, today)} วัน` : ''}`,
      owner: t.assigneeEmployeeIds.map(nameOf).join(', ') || 'ผู้รับผิดชอบงาน',
      projectId: t.projectId,
    }));
  }

  // 4) Waiting for review → สัปดาห์นี้ (so work doesn't stall at the reviewer).
  const review = tasks.filter(isInReview);
  if (review.length) {
    const reviewers = [...new Set(review.flatMap((t) => t.reviewerEmployeeIds ?? []))].map(nameOf);
    const lateN = review.filter((t) => isLate(t, today)).length;
    out.push({
      level: 'week',
      text: `ตรวจงานที่ส่งมาแล้ว ${review.length} งาน`,
      why: lateN ? `${lateN} งานในนั้นเลยกำหนดแล้ว` : 'งานรออยู่ที่ขั้นตรวจ',
      owner: reviewers.length ? reviewers.slice(0, 2).join(', ') + (reviewers.length > 2 ? ' ฯลฯ' : '') : 'ผู้ตรวจ',
    });
  }

  // 5) Draft projects not started → ภายในเดือน.
  const drafts = projects.filter((p) => projectGroup(p) === 'waiting');
  if (drafts.length) {
    const empty = drafts.filter((p) => !allTasks.some((t) => t.projectId === p.id)).length;
    const pastEnd = drafts.filter((p) => p.endDateISO && daysUntil(p.endDateISO, today) < 0);
    const bits = [
      empty ? (empty === drafts.length ? `${drafts.length === 1 ? 'โครงการนี้' : `ทั้ง ${drafts.length} โครงการ`}ยังไม่มีงาน` : `${empty} โครงการยังไม่มีงาน`) : '',
      pastEnd.length === 1 ? `"${pastEnd[0].title}" เลยกำหนดแล้ว ${-daysUntil(pastEnd[0].endDateISO!, today)} วัน` : pastEnd.length > 1 ? `${pastEnd.length} โครงการเลยกำหนดแล้ว` : '',
    ].filter(Boolean);
    out.push({
      level: 'month',
      text: `ตัดสินใจเริ่มหรือปิดโครงการที่รอเริ่ม ${drafts.length} โครงการ`,
      why: bits.join(' และ ') || 'ยังอยู่ในสถานะร่าง',
      owner: 'ผู้บริหาร',
      projectId: drafts.length === 1 ? drafts[0].id : undefined,
    });
  }

  const order: Record<ActionLevel, number> = { urgent: 0, week: 1, month: 2 };
  return out.map((a, i) => ({ a, i })).sort((x, y) => order[x.a.level] - order[y.a.level] || x.i - y.i).map((x) => x.a);
}

/** Splits projects into (ก) มีวันสิ้นสุด (ข) กำลังดำเนินการแต่ไม่มีวันสิ้นสุด (ค) รอเริ่ม (ร่าง). */
export function groupProjects(projects: ProjectRow[], periodTasks: ProjectTaskItem[], today: string, rules: ReportRules = REPORT_RULES) {
  const line = (p: ProjectRow): ProjectLine => {
    const ts = periodTasks.filter((t) => t.projectId === p.id);
    const daysLeft = p.endDateISO ? daysUntil(p.endDateISO, today) : null;
    const g = projectGroup(p);
    let timeTone: Tone = 'neu'; let timeText = '';
    if (g === 'completed') { timeTone = 'ok'; timeText = 'เสร็จสิ้น'; }
    else if (daysLeft === null) { timeTone = 'warn'; timeText = 'ยังไม่กำหนดวันสิ้นสุด'; }
    else if (daysLeft < 0) { timeTone = 'bad'; timeText = `เลย ${-daysLeft} วัน`; }
    else if (daysLeft <= rules.projectDueSoonDays) { timeTone = 'warn'; timeText = daysLeft === 0 ? 'ครบกำหนดวันนี้' : `เหลือ ${daysLeft} วัน`; }
    else { timeTone = 'neu'; timeText = `เหลือ ${daysLeft} วัน`; }
    return { project: p, progress: p.progress ?? 0, done: ts.filter(isDone).length, total: ts.length, daysLeft, timeTone, timeText };
  };
  const byEnd = (a: ProjectLine, b: ProjectLine) => (a.project.endDateISO ?? '9999').localeCompare(b.project.endDateISO ?? '9999') || a.project.title.localeCompare(b.project.title, 'th');
  const waiting = projects.filter((p) => projectGroup(p) === 'waiting').map(line).sort(byEnd);
  const rest = projects.filter((p) => projectGroup(p) !== 'waiting');
  const noEnd = rest.filter((p) => !p.endDateISO && projectGroup(p) === 'in_progress').map(line)
    .sort((a, b) => b.total - a.total || a.project.title.localeCompare(b.project.title, 'th'));
  const withEnd = rest.filter((p) => !noEnd.some((l) => l.project.id === p.id)).map(line).sort(byEnd);
  return { withEnd, noEnd, waiting };
}

/** What stops this report from being read fully. */
export function dataQuality(projects: ProjectRow[], allTasks: ProjectTaskItem[]) {
  const active = projects.filter((p) => projectGroup(p) === 'in_progress');
  return {
    total: projects.length,
    noTeam: projects.filter((p) => !p.department).length,
    activeNoEnd: active.filter((p) => !p.endDateISO).length,
    activeNoTasks: active.filter((p) => !allTasks.some((t) => t.projectId === p.id)),
  };
}

/** Tasks due in each of the last 6 months (this one included), by outcome. */
export function monthlyTrend(tasks: ProjectTaskItem[], today: string): MonthRow[] {
  const t = new Date(`${today}T00:00:00`);
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(t.getFullYear(), t.getMonth() - 5 + i, 1);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const inMonth = tasks.filter((x) => x.dueDateISO?.startsWith(key));
    const done = inMonth.filter(isDone).length;
    const late = inMonth.filter((x) => isLate(x, today)).length;
    return {
      key, label: TH_MONTH[d.getMonth()], fullLabel: `${TH_MONTH[d.getMonth()]} ${d.getFullYear() + 543}`,
      total: inMonth.length, done, late, other: inMonth.length - done - late,
      partialTo: i === 5 ? thDay(today) : undefined,
    };
  });
}

// ── The whole report ────────────────────────────────────────────────────────────────────────────
export function buildReport({ projects: scopeProjects, tasks: scopeTasks, period, today, nameOf, rules = REPORT_RULES }: BuildInput): ReportModel {
  const { current, previous } = periodWindow(period, today);
  const live = scopeProjects.filter((p) => p.status !== 'cancelled');
  const projects = live.filter((p) => projectInPeriod(p, current, today));
  const projectsPrev = live.filter((p) => projectInPeriod(p, previous, today));
  const liveIds = new Set(live.map((p) => p.id));
  const allTasks = scopeTasks.filter((t) => liveIds.has(t.projectId));
  const tasks = allTasks.filter((t) => taskInWindow(t, current, today));
  const tasksPrev = allTasks.filter((t) => taskInWindow(t, previous, today));

  const done = tasks.filter(isDone).length;
  const donePrev = tasksPrev.filter(isDone).length;
  const lateInfo = lateBreakdown(tasks, live, today, nameOf, rules);
  // Previous period's late count, as it stood at the end of that period.
  const latePrev = tasksPrev.filter((t) => isLate(t, previous.to)).length;
  const kpi: ReportModel['kpi'] = {
    rate: pct(done, tasks.length), ratePrev: pct(donePrev, tasksPrev.length),
    late: lateInfo.total, latePrev,
    total: tasks.length, totalPrev: tasksPrev.length,
    projects: projects.length, projectsPrev: projectsPrev.length,
    active: projects.filter((p) => projectGroup(p) === 'in_progress').length,
    waiting: projects.filter((p) => projectGroup(p) === 'waiting').length,
  };

  const overdueProjects = projects
    .filter((p) => projectGroup(p) === 'in_progress' && p.endDateISO && daysUntil(p.endDateISO, today) < 0)
    .map((p) => ({ project: p, days: -daysUntil(p.endDateISO!, today), revise: allTasks.filter((t) => t.projectId === p.id && isRevision(t)).length }))
    .sort((a, b) => b.days - a.days);
  const revisions = tasks.filter(isRevision);
  const { verdict, reasons } = computeVerdict(kpi, {
    overdueProjects, revisions: revisions.length, concentrated: lateInfo.concentrated, lateOwnedByTop: lateInfo.concentrated?.count ?? 0,
  }, rules);

  const latestRevision = revisions[revisions.length - 1];
  const teamNames = [...new Set(projects.map((p) => p.department || 'ไม่ระบุทีม'))];
  const teams: TeamRow[] = teamNames.map((team) => {
    const ids = new Set(projects.filter((p) => (p.department || 'ไม่ระบุทีม') === team).map((p) => p.id));
    const ts = tasks.filter((t) => ids.has(t.projectId));
    const d = ts.filter(isDone).length;
    return { team, projects: ids.size, total: ts.length, done: d, review: ts.filter(isInReview).length, revise: ts.filter(isRevision).length, late: ts.filter((t) => isLate(t, today)).length, rate: pct(d, ts.length) };
  }).sort((a, b) => b.total - a.total);
  const quality = dataQuality(projects, allTasks);

  return {
    period: current, previous, periodDays: daysUntil(current.to, current.from) + 1, today,
    projects, tasks, verdict, reasons, kpi,
    actions: buildActions(projects, tasks, allTasks, today, nameOf, rules),
    late: lateInfo,
    taskStatus: TASK_BUCKETS.map((b) => ({ ...b, count: tasks.filter((t) => taskBucket(t, today) === b.id).length })),
    projectStatus: PROJECT_GROUPS.map((g) => ({ ...g, count: projects.filter((p) => projectGroup(p) === g.id).length })),
    review: {
      approved: done, inReview: tasks.filter(isInReview).length, revise: revisions.length,
      latestNote: latestRevision ? { task: latestRevision.title, note: latestRevision.reviewNote ?? '' } : null,
    },
    months: monthlyTrend(allTasks, today),
    projectGroups: groupProjects(projects, tasks, today, rules),
    dataQuality: quality,
    showTeams: quality.total > 0 && (quality.total - quality.noTeam) / quality.total > rules.teamCoverageForTeamSection,
    teams,
  };
}
