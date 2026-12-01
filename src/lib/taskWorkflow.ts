import { ProjectTaskItem } from '../components/projectBoard/types';

// Submission workflow ("template") a task follows from ส่งงาน to finished. Chosen per task when it's
// created (AddTaskModal). A task with no template keeps the original two-step loop:
// ส่งงาน → ผู้ตรวจงาน ผ่าน/ส่งกลับ → เสร็จ.
//
// Template 1 — "ส่งงานครั้งเดียว — ตรวจผ่านแล้วจบงาน" (IT):
//   1 ส่งงาน (assignee) → 2 หัวหน้า/พี่ในทีมตรวจ (the task's reviewers; any one decides)
//   → 3 ผู้บริหารอนุมัติ (any executive account; first to decide wins) → เสร็จ
//   A "ไม่ผ่าน" at step 2 or 3 sends it back to step 1 with a reason; resubmitting starts at step 2 again.
//
// ⚠️ Backend not built yet — see docs/handoff/task-workflow-backend.md. Until it is, the server
// doesn't store `workflowTemplate`, so every real task loads without one and runs the original loop;
// the step-3 calls below answer 404 and the UI says the step isn't enabled yet.

export type WorkflowTemplateId = 'single_submit' | 'handoff';

// Template 2 ("handoff"): the task is split into phases set up front, each with its own people and
// due date. Every phase runs ส่งงาน → หัวหน้าตรวจ → ผู้บริหารอนุมัติ; approving a phase hands the
// task to the next phase's people (server bumps currentPhase), and approving the last one finishes it.
export interface TaskPhase {
  name: string;
  assigneeIds: string[];
  dueDateISO?: string | null;
}

export interface WorkflowTemplateMeta {
  id: WorkflowTemplateId;
  name: string;
  short: string;
  description: string;
  steps: string[];
}

export const WORKFLOW_TEMPLATES: Record<WorkflowTemplateId, WorkflowTemplateMeta> = {
  single_submit: {
    id: 'single_submit',
    name: 'ส่งงานครั้งเดียว — ตรวจผ่านแล้วจบงาน',
    short: 'งานส่งครั้งเดียว',
    description: 'ส่งงาน → หัวหน้าในทีมตรวจ → ผู้บริหารอนุมัติ แนบไฟล์ ภาพ ลิงก์ หรือ Google Drive ได้ ไม่ผ่านขั้นไหนก็ส่งกลับให้แก้ไขแล้วส่งใหม่',
    steps: ['ส่งงาน', 'หัวหน้าตรวจ', 'ผู้บริหารอนุมัติ'],
  },
  handoff: {
    id: 'handoff',
    name: 'ส่งต่อเป็น phase — ตรวจผ่านแล้วส่งให้คนถัดไปทำต่อ',
    short: 'งานส่งต่อ',
    description: 'แบ่งงานเป็น phase ตามลำดับ (เช่น Design → Development) ส่งงาน → หัวหน้าตรวจ → ส่งต่อให้คนทำ phase ถัดไป · ผู้บริหารตรวจครั้งเดียวตอนท้าย',
    steps: ['ส่งงาน', 'หัวหน้าตรวจ', 'ทำต่อและส่งงาน', 'ผู้บริหารตรวจ'],
  },
};

// One entry in a task's review history (server-kept once the backend exists).
export interface WorkflowEvent {
  at: string; // "YYYY-MM-DD HH:mm"
  actorId: string;
  action: 'submit' | 'review_pass' | 'review_reject' | 'executive_approve' | 'executive_reject';
  note?: string;
  fileIds?: string[];
  phase?: number; // handoff template: which phase (0-based) this happened in
}

export const WORKFLOW_ACTION_LABEL: Record<WorkflowEvent['action'], string> = {
  submit: 'ส่งงาน',
  review_pass: 'หัวหน้าตรวจผ่าน',
  review_reject: 'ส่งกลับให้แก้ไข',
  executive_approve: 'ผู้บริหารอนุมัติ',
  executive_reject: 'ผู้บริหารส่งกลับให้แก้ไข',
};

export type WorkflowStep = 1 | 2 | 3 | 'done';

export function templateOf(task: ProjectTaskItem): WorkflowTemplateMeta | null {
  return task.workflowTemplate ? WORKFLOW_TEMPLATES[task.workflowTemplate] ?? null : null;
}

// Where a task currently stands. Step 3 only exists for templated tasks, flagged by the server via
// approvalStage === 'executive' while status stays 'review'.
export function workflowStep(task: ProjectTaskItem): { step: WorkflowStep; revising: boolean } {
  if (task.status === 'done') return { step: 'done', revising: false };
  if (task.status === 'review') return { step: (task.approvalStage === 'executive' && task.workflowTemplate) || task.reviewStage === 2 ? 3 : 2, revising: false };
  return { step: 1, revising: !!task.reviewNote };
}

export function stepLabels(task: ProjectTaskItem): string[] {
  return templateOf(task)?.steps ?? ['ส่งงาน', 'ผู้ตรวจงาน'];
}

// ── The whole route as one row of steps (what the stepper on the task page draws) ─────────────
// The server doesn't store a task's template yet, so a task created inside a project that was
// started from a template (lib/projectTemplates.ts, this browser only) follows that project's one.
// In a งานส่งต่อ project only the project's main task (same title as the project, opened via "ส่งงาน")
// follows the handoff route; other tasks added there are ordinary ส่งงาน → ผู้ตรวจ work.
export function effectiveTemplateId(task: ProjectTaskItem, projectTemplate?: WorkflowTemplateId | '', projectTitle?: string): WorkflowTemplateId | null {
  if (task.workflowTemplate) return task.workflowTemplate;
  if (projectTemplate === 'handoff') return projectTitle && task.title.trim() === projectTitle.trim() ? 'handoff' : null;
  return projectTemplate || null;
}

// งานส่งต่อ: the phases set on the task, or — when none are stored — two parts: the assignee does the
// first part, then the reviewing หัวหน้า checks it AND carries on with the rest (design 2569-11-16).
export function handoffPhases(task: ProjectTaskItem): TaskPhase[] {
  if (task.phases?.length) return task.phases;
  return [
    { name: 'ส่วนแรก', assigneeIds: task.assigneeEmployeeIds, dueDateISO: task.dueDateISO },
    { name: 'ทำต่อ', assigneeIds: task.reviewerEmployeeIds ?? [], dueDateISO: task.dueDateISO },
  ];
}

export interface FlowStep {
  kind: 'submit' | 'review' | 'exec';
  label: string;
  people: string[]; // employee ids; empty for 'exec' (any executive)
  phase?: number;
}

// งานส่งครั้งเดียว: เตรียมและส่งงาน → ตรวจงาน → อนุมัติสุดท้าย
// งานส่งต่อ (n parts): ส่งงาน → หัวหน้าตรวจ → ทำต่อและส่งงาน → … → ผู้บริหารตรวจ — the executive
//   checks ONCE at the very end (user decision 2569-11-16), not after every part.
// no template: ส่งงาน → ตรวจงาน
export function flowSteps(task: ProjectTaskItem, tplId: WorkflowTemplateId | null): FlowStep[] {
  const reviewers = task.reviewerEmployeeIds ?? [];
  if (tplId === 'handoff') {
    const phases = handoffPhases(task);
    const steps: FlowStep[] = [];
    phases.forEach((ph, i) => {
      steps.push({ kind: 'submit', label: i === 0 ? 'ส่งงาน' : 'ทำต่อและส่งงาน', people: ph.assigneeIds, phase: i });
      if (i < phases.length - 1) steps.push({ kind: 'review', label: 'หัวหน้าตรวจ', people: reviewers, phase: i });
    });
    steps.push({ kind: 'exec', label: 'ผู้บริหารตรวจ', people: [] });
    return steps;
  }
  if (tplId === 'single_submit') {
    return [
      { kind: 'submit', label: 'เตรียมและส่งงาน', people: task.assigneeEmployeeIds },
      { kind: 'review', label: 'ตรวจงาน', people: reviewers },
      { kind: 'exec', label: 'อนุมัติสุดท้าย', people: [] },
    ];
  }
  // No reviewer (a งานเดี่ยว you keep for yourself): one step — the doer marks it done.
  if (reviewers.length === 0) return [{ kind: 'submit', label: 'ทำงาน', people: task.assigneeEmployeeIds }];
  // 🚩 งานสำคัญ: the executive approves after the reviewer.
  return [
    { kind: 'submit', label: 'ส่งงาน', people: task.assigneeEmployeeIds },
    { kind: 'review', label: 'ตรวจงาน', people: reviewers },
    ...(task.isImportant ? [{ kind: 'exec' as const, label: 'ผู้บริหารอนุมัติ', people: [] }] : []),
  ];
}

// Index into flowSteps() of where the task stands now; === steps.length when finished.
export function flowPosition(task: ProjectTaskItem, tplId: WorkflowTemplateId | null): number {
  const steps = flowSteps(task, tplId);
  const { step } = workflowStep(task);
  if (step === 'done') return steps.length;
  if (tplId === 'handoff') {
    const n = handoffPhases(task).length;
    const cp = Math.min(task.currentPhase ?? 0, n - 1);
    const execIndex = steps.length - 1;
    if (step === 1) return 2 * cp;
    if (step === 3) return execIndex;
    // In review: a middle part goes to the หัวหน้า; the last part goes straight to the executive.
    return cp < n - 1 ? 2 * cp + 1 : execIndex;
  }
  if (step === 3) return 2;
  return step === 1 ? 0 : 1;
}

// ── Handoff (phases) helpers ──────────────────────────────────────────────────────────────────
export const phasesOf = (task: ProjectTaskItem): TaskPhase[] => (task.workflowTemplate === 'handoff' ? task.phases ?? [] : []);
export const currentPhaseIndex = (task: ProjectTaskItem) => Math.min(task.currentPhase ?? 0, Math.max(0, phasesOf(task).length - 1));
// Who is expected to submit right now: the current phase's people for a handoff task, else the task's assignees.
export function currentSubmitters(task: ProjectTaskItem): string[] {
  const phases = phasesOf(task);
  return phases.length ? phases[currentPhaseIndex(task)]?.assigneeIds ?? [] : task.assigneeEmployeeIds;
}
