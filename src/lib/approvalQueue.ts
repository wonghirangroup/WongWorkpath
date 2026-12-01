import { ProjectRow, ProjectTaskItem } from '../components/projectBoard/types';
import { workflowStep } from './taskWorkflow';
import type { ProjectApprovalLog } from './api';

// Everything waiting on an executive's decision, oldest submission first (it has waited longest).
// One source for the sidebar badge, "รออนุมัติ" and the executive home queue so the counts never disagree.
export type ApprovalItem =
  | { kind: 'task'; id: string; task: ProjectTaskItem; stage: 'final' | 'review'; at?: string }
  // request: open = a new project waiting for approval · close / reopen = the owner asks to close / reopen it.
  | { kind: 'project'; id: string; project: ProjectRow; request: 'open' | 'close' | 'reopen'; at?: string; by?: string; note?: string };

const lastSubmit = (t: ProjectTaskItem) => [...(t.workflowHistory ?? [])].reverse().find((h) => h.action === 'submit')?.at;

// executiveIds: who is an executive — a task an executive assigned waits only on THAT executive (แบบ ข, 30 พ.ย.).
export function buildApprovalQueue(projectTasks: ProjectTaskItem[], projects: ProjectRow[], me: string, executiveIds: string[] = [], requests: ProjectApprovalLog[] = []): ApprovalItem[] {
  type TaskItem = Extract<ApprovalItem, { kind: 'task' }>;
  const tasks = projectTasks.flatMap((t): TaskItem[] => {
    const { step } = workflowStep(t);
    const assigner = t.creatorEmployeeId && executiveIds.includes(t.creatorEmployeeId) ? t.creatorEmployeeId : null;
    if (step === 3) return !assigner || assigner === me ? [{ kind: 'task', id: t.id, task: t, stage: 'final', at: lastSubmit(t) }] : [];
    if (step === 2 && (t.reviewerEmployeeIds ?? []).includes(me)) return [{ kind: 'task', id: t.id, task: t, stage: 'review', at: lastSubmit(t) }];
    return [];
  });
  tasks.sort((a, b) => (a.at ?? '9999').localeCompare(b.at ?? '9999'));
  const projs: ApprovalItem[] = projects.filter((p) => p.status === 'pending_review').map((p) => ({ kind: 'project' as const, id: p.id, project: p, request: 'open' as const }));
  for (const r of requests) {
    const p = projects.find((x) => x.id === r.projectId);
    if (p) projs.push({ kind: 'project', id: p.id, project: p, request: r.action === 'reopen_requested' ? 'reopen' : 'close', at: r.createdAt, by: r.actorEmployeeId, note: r.note });
  }
  return [...tasks, ...projs];
}

// "ตัดสินใจแล้ววันนี้" (mockup): decisions made in this browser session, newest first. The server keeps
// the real record (notifications / audit log); this list is only for the executive's own overview.
export interface Decision { title: string; ok: boolean; reason?: string; at: string }
let decisions: Decision[] = [];
const decisionListeners = new Set<() => void>();
export function recordDecision(d: Omit<Decision, 'at'>) {
  const now = new Date();
  decisions = [{ ...d, at: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` }, ...decisions];
  decisionListeners.forEach((l) => l());
}
export function subscribeDecisions(l: () => void) { decisionListeners.add(l); return () => { decisionListeners.delete(l); }; }
export const getDecisions = () => decisions;
