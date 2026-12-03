import { ProjectTaskItem } from '../components/projectBoard/types';

// The route a task takes from ส่งงาน to finished (task lifecycle, server-driven — docs/handoff/task-lifecycle-backend.md):
//   ส่งงาน → ผู้ตรวจ ผ่าน/ส่งกลับ → เสร็จ · 🚩 งานสำคัญ: → ผู้บริหารอนุมัติ after the reviewer · no reviewer: the doer closes it.
// (2569-12-03: the old per-task templates "single_submit" / "handoff" were removed — the server never stored them,
// so that route never ran. แม่แบบการส่งงาน now only says who reviews — lib/reviewTemplates.ts.)

export type WorkflowStep = 1 | 2 | 3 | 'done';

// Where a task currently stands — 3 = waiting for the executive (review_stage 2).
export function workflowStep(task: ProjectTaskItem): { step: WorkflowStep; revising: boolean } {
  if (task.status === 'done') return { step: 'done', revising: false };
  if (task.status === 'review') return { step: task.reviewStage === 2 ? 3 : 2, revising: false };
  return { step: 1, revising: !!task.reviewNote };
}

export interface FlowStep {
  kind: 'submit' | 'review' | 'exec';
  label: string;
  people: string[]; // employee ids; empty for 'exec' (the assigning executive, or any)
}

// The whole route as one row of steps (what the stepper in the task popup draws).
export function flowSteps(task: ProjectTaskItem): FlowStep[] {
  const reviewers = task.reviewerEmployeeIds ?? [];
  // No reviewer (a งานเดี่ยว you keep for yourself): one step — the doer marks it done.
  if (reviewers.length === 0) return [{ kind: 'submit', label: 'ทำงาน', people: task.assigneeEmployeeIds }];
  return [
    { kind: 'submit', label: 'ส่งงาน', people: task.assigneeEmployeeIds },
    { kind: 'review', label: 'ตรวจงาน', people: reviewers },
    ...(task.isImportant ? [{ kind: 'exec' as const, label: 'ผู้บริหารอนุมัติ', people: [] }] : []),
  ];
}

// Index into flowSteps() of where the task stands now; === steps.length when finished.
export function flowPosition(task: ProjectTaskItem): number {
  const steps = flowSteps(task);
  const { step } = workflowStep(task);
  if (step === 'done') return steps.length;
  if (step === 3) return 2;
  return step === 1 ? 0 : 1;
}
