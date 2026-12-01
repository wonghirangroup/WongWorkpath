import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';

// อนุมัติโครงการ — the rules shared by projects.ts, project-tasks.ts, change-requests.ts and
// project-approvals.ts. Must match src/lib/projectApproval.ts on the client.
//
// A project in one of these statuses has NOT been approved by ผู้บริหาร yet: the team may plan it
// (edit details, add tasks) but no task may start or be submitted until it is approved.
export const APPROVAL_GATED_STATUSES = ['draft', 'pending_review', 'idea'];

export function isApprovalGated(status: string | null | undefined): boolean {
  return !!status && APPROVAL_GATED_STATUSES.includes(status);
}

export async function projectStatusOf(projectId: string): Promise<string | null> {
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT status FROM project WHERE id = ?', [projectId]);
  return (row?.status as string | undefined) ?? null;
}

// Why a non-executive may not move a project from `current` to `next` by editing its status
// directly — null when the change is fine. Executives may set any status (they are the approvers).
//  · pending_review is only ever reached through the "ส่งขออนุมัติ" endpoint, never by editing.
//  · an unapproved project can't jump to a working status (กำลังดำเนินการ/เสร็จสิ้น/พัก/custom…);
//    it may still go between ร่าง/ไอเดีย, or be ยกเลิก.
export function projectStatusChangeError(current: string | null, next: string, isExecutive: boolean): string | null {
  if (isExecutive || next === current) return null;
  if (next === 'pending_review') return 'ส่งขออนุมัติผ่านปุ่ม "ส่งขออนุมัติ" ในหน้ารายละเอียดโครงการ';
  if (isApprovalGated(current) && !isApprovalGated(next) && next !== 'cancelled') {
    return 'โครงการนี้ยังไม่ได้รับอนุมัติจากผู้บริหาร — ส่งขออนุมัติก่อนจึงจะเริ่มดำเนินการได้';
  }
  return null;
}

export const TASK_BLOCKED_BY_APPROVAL_MESSAGE = 'โครงการนี้ยังไม่ได้รับอนุมัติจากผู้บริหาร — วางแผนงานได้ แต่ยังเริ่มงานหรือส่งงานไม่ได้';

// A task inside an unapproved project stays ยังไม่เริ่ม: moving it to any other status (กำลังทำ,
// ส่งงาน → รอตรวจ, เสร็จแล้ว, ติดปัญหา) is refused until the project is approved. Applies to everyone,
// executives included — they approve the project first instead. Re-saving a task with the status it
// already has is always fine (e.g. editing a legacy task's title).
export async function taskStatusChangeError(taskId: string, nextStatus: unknown): Promise<string | null> {
  if (typeof nextStatus !== 'string' || nextStatus === 'todo') return null;
  const [[row]] = await pool.query<RowDataPacket[]>(
    'SELECT t.status, p.status AS project_status FROM project_task t JOIN project p ON p.id = t.project_id WHERE t.id = ?',
    [taskId]
  );
  if (!row || row.status === nextStatus) return null;
  return isApprovalGated(row.project_status) ? TASK_BLOCKED_BY_APPROVAL_MESSAGE : null;
}

// Same two rules, for a change_request's proposed edit — checked when it's filed and again when
// it's approved (the project may have changed status in between).
export async function changeRequestApprovalError(
  entityType: string,
  entityId: string,
  changes: Record<string, unknown> | null | undefined,
  actorIsExecutive: boolean
): Promise<string | null> {
  if (!changes || typeof changes.status !== 'string') return null;
  if (entityType === 'project') return projectStatusChangeError(await projectStatusOf(entityId), changes.status, actorIsExecutive);
  if (entityType === 'project_task') return taskStatusChangeError(entityId, changes.status);
  return null;
}
