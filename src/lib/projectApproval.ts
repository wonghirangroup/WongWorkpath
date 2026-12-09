import type { ProjectRow } from '../components/projectBoard/types';
import { isOwner } from './ownership';

// อนุมัติโครงการ — client mirror of server/lib/projectApproval.ts (keep the two in sync).
// A project in one of these statuses hasn't been approved by ผู้บริหาร yet: it can be planned
// (details, tasks) but no task may start or be submitted.
export const APPROVAL_GATED_STATUSES = ['draft', 'pending_review', 'idea'];

// On since 2569-12-01 — the approval backend exists (server/routes/project-approvals.ts, sql/056) and the
// server refuses starting / sending work in an unapproved project too. Planning (adding tasks) stays open.
export const SUBMIT_NEEDS_APPROVAL = true;
export const submitBlockedByApproval = (status: string | null | undefined) => SUBMIT_NEEDS_APPROVAL && isApprovalGated(status);

export function isApprovalGated(status: string | null | undefined): boolean {
  return !!status && APPROVAL_GATED_STATUSES.includes(status);
}

// Who may send the plan for approval / pull it back: a main owner or the project's creator
// (an unowned project is open to everyone — same rule as isOwner).
export function canSubmitProjectApproval(project: ProjectRow, userId: string): boolean {
  if (!userId) return false;
  return isOwner(project.ownerEmployeeIds, userId) || project.createdByEmployeeId === userId;
}

// Status choices a non-executive may pick by hand: only the unapproved ones (and ยกเลิก for a
// project that should be dropped). Mirrors projectStatusChangeError on the server.
// ไอเดีย is no longer offered (2569-12-09: it behaved exactly like ร่าง) — only a project already in it keeps it.
export function selectableProjectStatuses(all: string[], current: string | null, isExecutive: boolean): string[] {
  all = all.filter((s) => s !== 'idea' || current === 'idea');
  if (isExecutive) return all;
  return all.filter((s) => {
    if (s === current) return true;
    if (s === 'pending_review') return false;
    if (isApprovalGated(current) || current === null) return isApprovalGated(s) || s === 'cancelled';
    return true;
  });
}

export const TASK_BLOCKED_BY_APPROVAL_MESSAGE = 'โครงการนี้ยังไม่ได้รับอนุมัติจากผู้บริหาร — วางแผนงานได้ แต่ยังเริ่มงานหรือส่งงานไม่ได้';
