// Unit tests for the report numbers. Run: npm.cmd run test  (node's built-in runner + tsx, no extra packages)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProjectRow, ProjectTaskItem } from '../components/projectBoard/types';
import {
  REPORT_RULES, buildActions, buildReport, computeVerdict, dataQuality, groupProjects, isLate, lateBreakdown, monthlyTrend, taskBucket,
} from './reportModel';

const TODAY = '2026-11-23';
const names: Record<string, string> = { U1: 'เน็ต', U2: 'อุ๋ม', U3: 'Test2', BOSS: 'ตอง' };
const nameOf = (id: string) => names[id] ?? id;

const proj = (id: string, over: Partial<ProjectRow> = {}): ProjectRow => ({
  id, code: id, title: id, budget: null, ownerEmployeeIds: ['BOSS'], progress: 0, startDate: null, endDate: null,
  createdDate: null, status: 'in_progress', startDateISO: '2026-10-01', endDateISO: null, ...over,
});
let n = 0;
const task = (projectId: string, over: Partial<ProjectTaskItem> = {}): ProjectTaskItem => ({
  id: `T${++n}`, projectId, title: `งาน ${n}`, status: 'in_progress', assigneeEmployeeIds: ['U1'], dueDate: null,
  progress: 0, checklist: [], startDateISO: '2026-11-01', dueDateISO: '2026-11-30', ...over,
});

// A small company resembling the real report: one person holds most late work, one project is past
// its end date and has a task sent back, plus draft projects with no tasks.
function sample() {
  n = 0;
  const projects = [
    proj('WH', { title: 'WH ขายปีใหม่', endDateISO: '2027-01-10' }),
    proj('SMART', { title: 'smart test', endDateISO: '2026-11-20' }),
    proj('GROW', { title: 'Grow store' }),
    proj('DRAFT1', { title: 'test', status: 'draft', endDateISO: '2026-11-18' }),
    proj('DRAFT2', { title: 'Cash Van', status: 'draft' }),
    proj('OLD', { title: 'ยกเลิก', status: 'cancelled' }),
  ];
  const tasks = [
    task('WH', { assigneeEmployeeIds: ['U2'], dueDateISO: '2026-10-27', startDateISO: '2026-10-20' }), // 27 days late
    task('WH', { assigneeEmployeeIds: ['U2'], dueDateISO: '2026-10-30', startDateISO: '2026-10-20' }), // 24
    task('WH', { assigneeEmployeeIds: ['U2'], dueDateISO: '2026-11-10' }), // 13
    task('SMART', { title: 'smart test', reviewNote: 'แก้ตรงนี้', dueDateISO: '2026-11-20' }), // revise + late 3
    task('GROW', { assigneeEmployeeIds: ['U3'], dueDateISO: '2026-12-05' }),
    task('GROW', { status: 'review', reviewerEmployeeIds: ['BOSS'], dueDateISO: '2026-12-01' }),
    task('GROW', { status: 'done', dueDateISO: '2026-10-15', startDateISO: '2026-10-01' }), // done before this period
    task('OLD', { dueDateISO: '2026-11-01' }), // cancelled project → ignored
  ];
  return { projects, tasks };
}

test('late = not done and past due, including tasks sent back for revision', () => {
  const { tasks } = sample();
  assert.equal(tasks.filter((t) => isLate(t, TODAY) && t.projectId !== 'OLD').length, 4);
  assert.equal(taskBucket(tasks[3], TODAY), 'revise'); // late, but shown in the ต้องแก้ไข segment
});

test('one late count everywhere: KPI = table = status note', () => {
  const { projects, tasks } = sample();
  const r = buildReport({ projects, tasks, period: '30d', today: TODAY, nameOf });
  assert.equal(r.kpi.late, 4);
  assert.equal(r.late.rows.length, 4);
  const lateSegment = r.taskStatus.find((s) => s.id === 'late')!.count;
  assert.equal(lateSegment + r.late.reviseLate + r.late.reviewLate, r.kpi.late);
  // The status bar adds up to every task in the period.
  assert.equal(r.taskStatus.reduce((s, x) => s + x.count, 0), r.kpi.total);
});

test('cancelled projects and tasks outside the period are left out', () => {
  const { projects, tasks } = sample();
  const r = buildReport({ projects, tasks, period: '30d', today: TODAY, nameOf });
  assert.ok(!r.projects.some((p) => p.id === 'OLD'));
  assert.ok(!r.tasks.some((t) => t.projectId === 'OLD'));
  // The task finished in early October is not in the 30-day window — so the project table
  // (which uses the same tasks as the KPIs) must not count it either.
  const grow = r.projectGroups.noEnd.find((l) => l.project.id === 'GROW')!;
  assert.equal(grow.done, 0);
  assert.equal(grow.total, 2);
  const sumTable = [...r.projectGroups.withEnd, ...r.projectGroups.noEnd, ...r.projectGroups.waiting].reduce((s, l) => s + l.total, 0);
  assert.equal(sumTable, r.kpi.total);
});

test('verdict: red when late share is over 25%', () => {
  const { projects, tasks } = sample();
  const r = buildReport({ projects, tasks, period: '30d', today: TODAY, nameOf });
  assert.equal(r.verdict, 'urgent');
  assert.ok(r.reasons.length >= 2 && r.reasons.length <= 3);
  assert.match(r.reasons[1], /งานล่าช้า 4 จาก 6 งาน และ 3 งานในนั้นเป็นของ อุ๋ม/);
});

test('verdict rules in isolation', () => {
  const base = { rate: 50, ratePrev: 50, late: 0, latePrev: 0, total: 10, totalPrev: 10, projects: 1, projectsPrev: 1, active: 1, waiting: 0 };
  const ctx = { overdueProjects: [], revisions: 0, concentrated: null, lateOwnedByTop: 0 };
  assert.equal(computeVerdict(base, ctx).verdict, 'ok');
  assert.equal(computeVerdict({ ...base, late: 2 }, ctx).verdict, 'watch'); // 20% > 10%
  assert.equal(computeVerdict({ ...base, late: 3 }, ctx).verdict, 'urgent'); // 30% > 25%
  assert.equal(computeVerdict({ ...base, rate: 25 }, ctx).verdict, 'urgent'); // dropped 25 points
  assert.equal(computeVerdict({ ...base, rate: 35 }, ctx).verdict, 'watch'); // dropped 15 points
  assert.equal(computeVerdict(base, { ...ctx, revisions: 1 }).verdict, 'watch');
  // The thresholds come from config.
  const strict = { ...REPORT_RULES, red: { lateShareOver: 0.05, completionDropOver: 20 } };
  assert.equal(computeVerdict({ ...base, late: 1 }, ctx, strict).verdict, 'urgent');
});

test('workload note only when one person holds more than half', () => {
  const { projects, tasks } = sample();
  const b = lateBreakdown(tasks.filter((t) => t.projectId !== 'OLD'), projects, TODAY, nameOf);
  assert.equal(b.byOwner[0].name, 'อุ๋ม');
  assert.equal(b.concentrated?.count, 3); // 3 of 4
  assert.equal(b.maxDays, 27);
  const even = lateBreakdown(tasks.filter((t) => ['T1', 'T4'].includes(t.id)), projects, TODAY, nameOf);
  assert.equal(even.concentrated, null); // 1 of 2 = 50%, not over
});

test('actions: levels follow the rules and are sorted most urgent first', () => {
  const { projects, tasks } = sample();
  const live = projects.filter((p) => p.status !== 'cancelled');
  const ts = tasks.filter((t) => t.projectId !== 'OLD');
  const a = buildActions(live, ts, ts, TODAY, nameOf);
  const levels = a.map((x) => x.level);
  assert.deepEqual([...levels].sort((x, y) => ['urgent', 'week', 'month'].indexOf(x) - ['urgent', 'week', 'month'].indexOf(y)), levels);
  // > 14 days late → ด่วน; the 13-day one → สัปดาห์นี้
  assert.ok(a.some((x) => x.level === 'urgent' && /ติดตามงานล่าช้า 2 งานของอุ๋ม/.test(x.text) && x.why === 'เลยกำหนด 24–27 วัน'));
  assert.ok(a.some((x) => x.level === 'week' && /ติดตามงานล่าช้า 1 งานของอุ๋ม/.test(x.text)));
  // project past its end date → ด่วน
  assert.ok(a.some((x) => x.level === 'urgent' && x.text === 'ทบทวนแผนและกำหนดสิ้นสุดของ smart test'));
  // sent back → สัปดาห์นี้, with the reviewer's note
  assert.ok(a.some((x) => x.level === 'week' && x.text.includes('"smart test"') && x.why.includes('แก้ตรงนี้')));
  // drafts → ภายในเดือน
  const month = a.find((x) => x.level === 'month')!;
  assert.equal(month.text, 'ตัดสินใจเริ่มหรือปิดโครงการที่รอเริ่ม 2 โครงการ');
  assert.match(month.why, /ทั้ง 2 โครงการยังไม่มีงาน และ "test" เลยกำหนดแล้ว 5 วัน/);
});

test('project groups: with end date / running without one / drafts', () => {
  const { projects, tasks } = sample();
  const live = projects.filter((p) => p.status !== 'cancelled');
  const g = groupProjects(live, tasks, TODAY);
  assert.deepEqual(g.withEnd.map((l) => l.project.id), ['SMART', 'WH']);
  assert.deepEqual(g.noEnd.map((l) => l.project.id), ['GROW']);
  assert.deepEqual(g.waiting.map((l) => l.project.id), ['DRAFT1', 'DRAFT2']);
  assert.equal(g.withEnd[0].timeText, 'เลย 3 วัน');
  assert.equal(g.withEnd[0].timeTone, 'bad');
  assert.equal(g.withEnd[1].timeTone, 'neu'); // 48 days left (> 30)
  const soon = groupProjects([{ ...live[0], endDateISO: '2026-12-15' }], [], TODAY);
  assert.equal(soon.withEnd[0].timeTone, 'warn');
  assert.equal(soon.withEnd[0].timeText, 'เหลือ 22 วัน');
});

test('data quality counters and the team-section switch', () => {
  const { projects, tasks } = sample();
  const live = projects.filter((p) => p.status !== 'cancelled');
  const q = dataQuality(live, tasks);
  assert.equal(q.noTeam, 5);
  assert.equal(q.activeNoEnd, 1); // Grow store
  assert.equal(q.activeNoTasks.length, 0);
  const r = buildReport({ projects, tasks, period: '30d', today: TODAY, nameOf });
  assert.equal(r.showTeams, false);
  const withTeams = projects.map((p) => ({ ...p, department: 'IT' }));
  assert.equal(buildReport({ projects: withTeams, tasks, period: '30d', today: TODAY, nameOf }).showTeams, true);
});

test('monthly trend: always 6 months, the current one marked partial', () => {
  const { tasks } = sample();
  const m = monthlyTrend(tasks.filter((t) => t.projectId !== 'OLD'), TODAY);
  assert.equal(m.length, 6);
  assert.deepEqual(m.map((x) => x.label), ['มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.']);
  assert.equal(m[5].partialTo, '23 พ.ย.');
  const oct = m[4];
  assert.equal(oct.total, 3);
  assert.equal(oct.done, 1);
  assert.equal(oct.late, 2);
  assert.equal(oct.done + oct.late + oct.other, oct.total);
});
